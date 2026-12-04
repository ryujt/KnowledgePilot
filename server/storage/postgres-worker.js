import pg from "pg";
import { workerData } from "node:worker_threads";
import { join } from "node:path";
import { ObjectStore } from "./object-store.js";

const { port, signal, directory } = workerData;
const store = new ObjectStore(
  process.env.OBJECT_STORE_DIR || join(directory, "objects"),
);
const pool = new pg.Pool({
  connectionString: process.env.CATALOG_DATABASE_URL,
  options:
    "-c search_path=kp_catalog,pg_catalog -c statement_timeout=60000 -c lock_timeout=30000",
  connectionTimeoutMillis: 10000,
  max: 1,
});
pool.on("error", (error) =>
  console.error("PostgreSQL catalog pool error", error.message),
);
let client;
let nextCollection = 0;

async function finish(command) {
  const connection = client;
  client = undefined;
  try {
    await connection.query(command);
    connection.release();
  } catch (error) {
    connection.release(error);
    throw error;
  }
}

async function begin() {
  client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Match SQLite BEGIN IMMEDIATE across independent API/worker processes.
    await client.query("SELECT pg_advisory_xact_lock(1263551316, 1)");
  } catch (error) {
    await finish("ROLLBACK");
    throw error;
  }
}

async function initialize() {
  if (!process.env.CATALOG_DATABASE_URL)
    throw new Error("CATALOG_DATABASE_URL required");
  await store.initialize();
  await begin();
  try {
    await client.query(`
      CREATE SCHEMA IF NOT EXISTS kp_catalog;
      CREATE TABLE IF NOT EXISTS records (
        w text NOT NULL, k text NOT NULL, id text NOT NULL, value text NOT NULL,
        rowid bigint GENERATED ALWAYS AS IDENTITY, body jsonb, PRIMARY KEY(w,k,id)
      );
      CREATE INDEX IF NOT EXISTS records_queue ON records(k,rowid);
      CREATE TABLE IF NOT EXISTS blobs (
        w text NOT NULL,id text NOT NULL,object jsonb NOT NULL,PRIMARY KEY(w,id)
      );
      CREATE TABLE IF NOT EXISTS events (
        seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,w text NOT NULL,
        "user" text NOT NULL,operation_id text,stage text,at text
      );
      CREATE INDEX IF NOT EXISTS events_cursor ON events(w,"user",seq);
    `);
    await finish("COMMIT");
  } catch (error) {
    if (client) await finish("ROLLBACK");
    throw error;
  }
}

async function collect() {
  if (Date.now() < nextCollection) return;
  const result = await client.query(`SELECT object->>'key' AS key FROM blobs
    UNION SELECT body->>'key' FROM records WHERE body IS NOT NULL`);
  await store.collect(new Set(result.rows.map((row) => row.key)));
  nextCollection = Date.now() + 60000;
}

function pgSQL(sql) {
  let parameter = 0;
  return sql
    .replace(/\?/g, () => "$" + ++parameter)
    .replace(/\buser\b/gi, '"user"')
    .replace(
      /json_extract\(value,'\$\.lease'\)/gi,
      "(value::jsonb->>'lease')::bigint",
    )
    .replace(/json_extract\(value,'\$\.(\w+)'\)/gi, "(value::jsonb->>'$1')");
}

async function statement(sql, args) {
  if (/^INSERT (?:OR IGNORE )?INTO blobs/i.test(sql)) {
    const [w, id, bytes] = args;
    const exists = await client.query(
      "SELECT 1 FROM blobs WHERE w=$1 AND id=$2",
      [w, id],
    );
    if (exists.rowCount) return { rows: [], rowCount: 0 };
    const object = await store.write(Buffer.from(bytes));
    return client.query("INSERT INTO blobs(w,id,object) VALUES($1,$2,$3)", [
      w,
      id,
      object,
    ]);
  }
  if (/^SELECT bytes FROM blobs/i.test(sql)) {
    const result = await client.query(
      "SELECT object FROM blobs WHERE w=$1 AND id=$2",
      args,
    );
    for (const row of result.rows) row.bytes = await store.read(row.object);
    return result;
  }
  if (/^INSERT INTO records/i.test(sql)) {
    const [w, k, id, json] = args;
    const value = JSON.parse(json);
    let body = null;
    if (k === "version" && typeof value.text === "string") {
      const old = await client.query(
        "SELECT body FROM records WHERE w=$1 AND k=$2 AND id=$3",
        [w, k, id],
      );
      const previous = old.rows[0]?.body;
      body =
        previous && (await store.read(previous)).toString() === value.text
          ? previous
          : await store.write(Buffer.from(value.text));
      delete value.text;
    }
    return client.query(
      `INSERT INTO records(w,k,id,value,body) VALUES($1,$2,$3,$4,$5)
      ON CONFLICT(w,k,id) DO UPDATE SET value=excluded.value,body=excluded.body`,
      [w, k, id, JSON.stringify(value), body],
    );
  }
  const query = pgSQL(sql).replace(
    /^SELECT value FROM records/i,
    "SELECT value,body FROM records",
  );
  const result = await client.query(query, args);
  for (const row of result.rows) {
    if (row.body) {
      const value = JSON.parse(row.value);
      value.text = (await store.read(row.body)).toString();
      row.value = JSON.stringify(value);
    }
    delete row.body;
    if (row.seq !== undefined) row.seq = Number(row.seq);
  }
  return result;
}

async function dispatch({ method, sql, args }) {
  if (method === "initialize") return initialize();
  if (method === "exec") {
    if (sql === "BEGIN IMMEDIATE") return begin();
    if (sql === "COMMIT" || sql === "ROLLBACK") {
      if (client) return finish(sql);
      return;
    }
    throw new Error("Unknown catalog transaction command");
  }
  const standalone = !client;
  if (standalone) await begin();
  try {
    // Always collect before the first change in a separate transaction. Scanning
    // after an uncommitted DELETE could remove an object needed after rollback.
    if (standalone) await collect();
    const result = await statement(sql, args);
    if (standalone) await finish("COMMIT");
    if (method === "run") return { changes: result.rowCount };
    return method === "get" ? result.rows[0] : result.rows;
  } catch (error) {
    if (standalone && client) await finish("ROLLBACK");
    throw error;
  }
}

port.on("message", async (request) => {
  try {
    port.postMessage({ value: await dispatch(request) });
  } catch (error) {
    port.postMessage({ error: { message: error.message, code: error.code } });
  } finally {
    Atomics.store(signal, 0, 1);
    Atomics.notify(signal, 0);
  }
});
