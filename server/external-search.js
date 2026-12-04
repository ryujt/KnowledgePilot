import { createHash } from "node:crypto";

const env = process.env;
const index = "knowledge-chunks-v1";
const model = () => env.SEARCH_EMBED_MODEL || "bge-m3";
const digest = (values) =>
  createHash("sha256").update(JSON.stringify(values)).digest("hex");
function scopeKey(workspace, doc) {
  const parts = [workspace, doc.document_id, doc.version, doc.generation];
  if (parts.some((part) => part == null))
    throw Error("Missing generation identity");
  return digest(parts.map(String));
}
export const externalSearchEnabled = () => env.SEARCH_MODE === "external";

async function request(url, options) {
  const res = await fetch(url, {
    ...options,
    signal: AbortSignal.timeout(120000),
  });
  if (!res.ok) {
    const error = Error(`Search backend returned HTTP ${res.status}`);
    error.status = res.status;
    error.details = await res.text();
    throw error;
  }
  return res.json();
}
function os(path, method, body, bulk = false) {
  const headers = {
    "Content-Type": bulk ? "application/x-ndjson" : "application/json",
  };
  if (env.OPENSEARCH_USERNAME)
    headers.Authorization =
      "Basic " +
      Buffer.from(
        env.OPENSEARCH_USERNAME + ":" + (env.OPENSEARCH_PASSWORD || ""),
      ).toString("base64");
  return request((env.OPENSEARCH_URL || "http://127.0.0.1:9200") + path, {
    method,
    headers,
    body: bulk ? body : JSON.stringify(body),
  });
}
async function embed(input, embeddingModel) {
  const result = await request(
    (env.SEARCH_EMBED_URL || "http://127.0.0.1:11435") + "/api/embed",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: embeddingModel, input, truncate: false }),
    },
  );
  if (
    result.embeddings?.length !== input.length ||
    result.embeddings.some(
      (v) =>
        !Array.isArray(v) ||
        !v.length ||
        v.length !== result.embeddings[0]?.length ||
        !v.every(Number.isFinite) ||
        !v.some((n) => n !== 0),
    )
  )
    throw Error("Invalid embedding response");
  return result.embeddings;
}
let pool, driver;
async function pg() {
  const { Pool } = await import("pg");
  return (pool ??= new Pool(
    env.SEARCH_DATABASE_URL
      ? {
          connectionString: env.SEARCH_DATABASE_URL,
          statement_timeout: 30000,
          connectionTimeoutMillis: 5000,
        }
      : {
          host: "127.0.0.1",
          port: 5442,
          user: "knowledge",
          database: "knowledge",
          password: env.SEARCH_DB_PASSWORD || "knowledge-local",
          statement_timeout: 30000,
          connectionTimeoutMillis: 5000,
        },
  ));
}
async function cypher(query, params = {}) {
  const { default: neo } = await import("neo4j-driver");
  driver ??= neo.driver(
    env.NEO4J_URI || "bolt://127.0.0.1:7687",
    neo.auth.basic(
      env.NEO4J_USER || "neo4j",
      env.SEARCH_GRAPH_PASSWORD || "knowledge-local",
    ),
    { connectionAcquisitionTimeout: 8000 },
  );
  const session = driver.session();
  try {
    return await session.run(query, params, { timeout: 30000 });
  } finally {
    await session.close();
  }
}

let schemaPromise;
async function schema() {
  schemaPromise ??= Promise.all([
    os("/" + index, "PUT", {
      mappings: {
        properties: {
          scope: { type: "keyword" },
          chunk: { type: "keyword" },
          title: { type: "text" },
          description: { type: "text" },
          text: { type: "text" },
        },
      },
    }).catch((error) => {
      if (!error.details?.includes("resource_already_exists_exception"))
        throw error;
    }),
    pg().then(async (db) => {
      await db.query("CREATE EXTENSION IF NOT EXISTS vector");
      await db.query(
        "CREATE TABLE IF NOT EXISTS kp_vectors (scope text, chunk text, model text NOT NULL, embedding vector NOT NULL, PRIMARY KEY(scope,chunk))",
      );
    }),
    cypher(
      "CREATE CONSTRAINT kp_chunk IF NOT EXISTS FOR (c:KPChunk) REQUIRE c.id IS UNIQUE",
    ),
    cypher(
      "CREATE CONSTRAINT kp_entity IF NOT EXISTS FOR (e:KPEntity) REQUIRE (e.workspace,e.name) IS UNIQUE",
    ),
    cypher("CREATE INDEX kp_scope IF NOT EXISTS FOR (c:KPChunk) ON (c.scope)"),
  ]).catch((error) => {
    schemaPromise = undefined;
    throw error;
  });
  await schemaPromise;
}

// Co-mentions share a source chunk. Each traversal checks the source generation.
function terms(text) {
  const tokens =
    text
      .normalize("NFKC")
      .toLowerCase()
      .match(/[\p{L}\p{N}][\p{L}\p{N}_-]+/gu) || [];
  return [
    ...new Set(
      tokens.map((token) =>
        token.replace(
          /(?<=[가-힣]{2})(?:에서|으로|에게|은|는|이|가|을|를|의|에|와|과)$/u,
          "",
        ),
      ),
    ),
  ].slice(0, 64);
}
async function identities(scope, expectedCount) {
  const [lex, vec, graph] = await Promise.all([
    os("/" + index + "/_count", "POST", { query: { term: { scope } } }),
    (await pg()).query(
      "SELECT count(*)::int AS n, count(DISTINCT (model,vector_dims(embedding)))::int AS shapes FROM kp_vectors WHERE scope=$1",
      [scope],
    ),
    cypher("MATCH (c:KPChunk {scope:$scope}) RETURN count(c) AS n", { scope }),
  ]);
  if (expectedCount && vec.rows[0].shapes !== 1)
    throw Error("Inconsistent embedding dimensions in generation");
  if (
    [lex.count, vec.rows[0].n, graph.records[0].get("n").toNumber()].some(
      (n) => n !== expectedCount,
    )
  )
    throw Error("Incomplete external search generation");
}
async function verifyChunkKeys(scope, chunks) {
  const db = await pg();
  for (let offset = 0; offset < chunks.length; offset += 512) {
    const keys = chunks
      .slice(offset, offset + 512)
      .map((c) => String(c.chunk_id));
    const [lexical, vectors, graph] = await Promise.all([
      os("/" + index + "/_mget", "POST", {
        ids: keys.map((key) => digest([scope, key])),
      }),
      db.query(
        "SELECT chunk FROM kp_vectors WHERE scope=$1 AND chunk=ANY($2)",
        [scope, keys],
      ),
      cypher(
        "MATCH (c:KPChunk {scope:$scope}) WHERE c.chunk IN $keys RETURN c.chunk AS chunk",
        { scope, keys },
      ),
    ]);
    const readable = [
      new Set(
        lexical.docs
          .filter((row) => row.found && row._source.scope === scope)
          .map((row) => row._source.chunk),
      ),
      new Set(vectors.rows.map((row) => row.chunk)),
      new Set(graph.records.map((row) => row.get("chunk"))),
    ];
    if (readable.some((found) => keys.some((key) => !found.has(key))))
      throw Error("Unreadable external chunk key");
  }
}
// pgvector supports HNSW on full-precision vectors up to 2,000 dimensions.
// A partial expression index keeps models with different dimensions compatible.
async function ensureVectorIndex(db, name, dimensions) {
  if (dimensions > 2000) return;
  const { rows } = await db.query("SELECT quote_literal($1::text) AS literal", [
    name,
  ]);
  const id = digest([name, dimensions]).slice(0, 24);
  await db.query(`CREATE INDEX IF NOT EXISTS kp_ann_${id} ON kp_vectors
    USING hnsw ((embedding::vector(${dimensions})) vector_cosine_ops)
    WHERE model=${rows[0].literal} AND vector_dims(embedding)=${dimensions}`);
}
export async function indexGeneration(workspace, doc, progress = {}) {
  const scope = scopeKey(workspace, doc);
  await schema();
  const db = await pg();
  const embeddingModel = model();
  const chunks = doc.chunks;
  if (
    !chunks.length ||
    new Set(chunks.map((c) => String(c.chunk_id))).size !== chunks.length
  )
    throw Error("Invalid chunk identities");
  const resume = progress.checkpoint || { offset: 0, step: 0 };
  const advance = (offset, step) => progress.save?.({ offset, step });
  for (let offset = resume.offset; offset < chunks.length; offset += 32) {
    const batch = chunks.slice(offset, offset + 32);
    const step = offset === resume.offset ? resume.step : 0;
    const rows = batch.map((c) => ({
      chunk: String(c.chunk_id),
      id: digest([scope, String(c.chunk_id)]),
      terms: terms(c.text),
    }));
    const lines = batch.flatMap((c, i) => [
      { index: { _id: rows[i].id } },
      {
        scope,
        chunk: rows[i].chunk,
        title: doc.title,
        description: doc.description || "",
        text: c.text,
      },
    ]);
    if (step < 1) {
      const bulk = await os(
        "/" + index + "/_bulk",
        "POST",
        lines.map((x) => JSON.stringify(x)).join("\n") + "\n",
        true,
      );
      if (bulk.errors) throw Error("OpenSearch rejected chunk batch");
      advance(offset, 1);
    }
    if (step < 2) {
      const vectors = await embed(
        batch.map((c) => c.text),
        embeddingModel,
      );
      if (offset === 0)
        await ensureVectorIndex(db, embeddingModel, vectors[0].length);
      await db.query(
        `INSERT INTO kp_vectors SELECT $1, chunk, $2, value::vector
      FROM unnest($3::text[], $4::text[]) AS data(chunk,value)
      ON CONFLICT(scope,chunk) DO UPDATE SET model=excluded.model, embedding=excluded.embedding`,
        [
          scope,
          embeddingModel,
          rows.map((r) => r.chunk),
          vectors.map((v) => JSON.stringify(v)),
        ],
      );
      advance(offset, 2);
    }
    await cypher(
      `UNWIND $rows AS row MERGE (c:KPChunk {id:row.id}) SET c.scope=$scope,c.chunk=row.chunk
      FOREACH (name IN row.terms | MERGE (e:KPEntity {workspace:$workspace,name:name}) MERGE (c)-[:MENTIONS]->(e))`,
      { workspace: String(workspace), scope, rows },
    );
    advance(offset + batch.length, 0);
  }
  await os("/" + index + "/_refresh", "POST");
  await identities(scope, chunks.length);
  await verifyChunkKeys(scope, chunks);
  return {
    scope,
    embedding_model: embeddingModel,
    chunk_count: chunks.length,
    chunk_keys: chunks.map((c) => String(c.chunk_id)),
    entity_mentions: chunks.reduce((n, c) => n + terms(c.text).length, 0),
  };
}
export async function deleteGeneration(workspace, doc) {
  const scope = scopeKey(workspace, doc);
  await schema();
  const deleted = await os(
    "/" + index + "/_delete_by_query?refresh=true",
    "POST",
    { query: { term: { scope } } },
  );
  if (deleted.failures?.length || deleted.timed_out)
    throw Error("Incomplete OpenSearch cleanup");
  await (await pg()).query("DELETE FROM kp_vectors WHERE scope=$1", [scope]);
  await cypher(
    `MATCH (c:KPChunk {scope:$scope}) OPTIONAL MATCH (c)-[:MENTIONS]->(e)
    WITH collect(DISTINCT c) AS chunks,collect(DISTINCT e) AS entities
    FOREACH (chunk IN chunks | DETACH DELETE chunk)
    WITH entities UNWIND entities AS entity WITH entity WHERE NOT (entity)<-[:MENTIONS]-() DELETE entity`,
    { scope },
  );
  await identities(scope, 0);
}

async function lexicalSearch(scopes, query, size) {
  const response = await os("/" + index + "/_search", "POST", {
    size,
    _source: ["scope", "chunk"],
    query: {
      bool: {
        filter: [{ terms: { scope: scopes } }],
        must: [
          {
            multi_match: { query, fields: ["text", "title^2", "description"] },
          },
        ],
      },
    },
  });
  if (response.timed_out || response._shards?.failed)
    throw Error("Incomplete lexical results");
  return response.hits.hits.map((hit) => hit._source);
}
async function vectorSearch(scopes, query, size) {
  const db = await pg();
  const models = await db.query(
    "SELECT DISTINCT model,vector_dims(embedding) AS dimensions FROM kp_vectors WHERE scope=ANY($1)",
    [scopes],
  );
  const groups = await Promise.all(
    models.rows.map(async ({ model: name, dimensions }) => {
      const [vector] = await embed([query], name);
      if (vector.length !== dimensions)
        throw Error("Query embedding dimensions changed");
      const { rows } = await db.query(
        `SELECT scope,chunk,embedding::vector(${vector.length}) <=> $3::vector AS distance
      FROM kp_vectors WHERE scope=ANY($1) AND model=$2 AND vector_dims(embedding)=${vector.length} ORDER BY distance LIMIT $4`,
        [scopes, name, JSON.stringify(vector), size],
      );
      return rows;
    }),
  );
  return groups
    .flat()
    .sort((a, b) => a.distance - b.distance)
    .slice(0, size);
}
async function graphSearch(workspace, scopes, query, size) {
  const result = await cypher(
    `UNWIND $terms AS term MATCH (start:KPEntity {workspace:$workspace,name:term})
    MATCH (start)<-[:MENTIONS]-(source:KPChunk) WHERE source.scope IN $scopes
    WITH start,source LIMIT 256
    CALL {
      WITH source RETURN source AS candidate, 2 AS weight
      UNION ALL
      WITH source,start MATCH (source)-[:MENTIONS]->(via:KPEntity)<-[:MENTIONS]-(other:KPChunk)
      WHERE $expand AND via <> start AND other <> source AND other.scope IN $scopes
      RETURN other AS candidate,1 AS weight LIMIT 32
    }
    RETURN candidate.scope AS scope,candidate.chunk AS chunk,sum(weight) AS score
    ORDER BY score DESC,scope,chunk LIMIT toInteger($size)`,
    {
      workspace: String(workspace),
      scopes,
      terms: terms(query),
      expand: /관계|관련|연결|계약|규정|relat|contract/i.test(query),
      size,
    },
  );
  return result.records.map((record) => record.toObject());
}
export async function searchPublished(workspace, docs, query, limit = 12) {
  if (!query.trim() || !docs.length) return [];
  const allowed = new Map();
  const scopes = docs.map((doc) => {
    const scope = scopeKey(workspace, doc);
    for (const chunk of doc.chunks)
      allowed.set(digest([scope, String(chunk.chunk_id)]), {
        document_id: doc.document_id,
        version: doc.version,
        generation: doc.generation,
        title: doc.title,
        ...chunk,
      });
    return scope;
  });
  const size = Math.min(200, Math.max(1, limit * 3));
  const routes = ["lexical", "vector", "graph"];
  const results = await Promise.allSettled([
    lexicalSearch(scopes, query, size),
    vectorSearch(scopes, query, size),
    graphSearch(workspace, scopes, query, size),
  ]);
  const fused = new Map();
  const missing = [];
  results.forEach((result, i) => {
    if (result.status === "rejected") {
      missing.push(routes[i]);
      return;
    }
    result.value.forEach(({ scope, chunk }, rank) => {
      const key = digest([scope, chunk]);
      if (!allowed.has(key)) return;
      const hit = fused.get(key) || {
        ...allowed.get(key),
        score: 0,
        routes: [],
      };
      hit.score += 1 / (61 + rank);
      hit.routes.push(routes[i]);
      fused.set(key, hit);
    });
  });
  if (missing.length)
    console.warn("Unavailable external search routes:", missing.join(", "));
  if (missing.length === routes.length)
    throw Object.assign(Error("External search unavailable"), { status: 503 });
  const hits = [...fused.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
  hits.missing_routes = missing;
  return hits;
}

export async function closeExternalSearch() {
  try {
    await Promise.all([pool?.end(), driver?.close()]);
  } finally {
    pool = undefined;
    driver = undefined;
    schemaPromise = undefined;
  }
}
