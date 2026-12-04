import { maintainChat } from "./chat-maintenance.js";
import { pathToFileURL } from "node:url";
import { canRead, canEdit, canCreate } from "./acl.js";
import { extname } from "node:path";
import { statfsSync } from "node:fs";
import mammoth from "mammoth";
import parsePdf from "pdf-parse/lib/pdf-parse.js";
import {
  db,
  directory,
  get,
  all,
  put,
  remove,
  now,
  uuid,
  blob,
  version,
  document,
  policy,
  operation,
  newOp,
  transaction,
  commitVersion,
  fail,
  queueIndex,
  indexConfig,
} from "./catalog-store.js";

const DAY = 86400000;
async function extract(upload, bytes) {
  const buffer = Buffer.from(bytes);
  switch (extname(upload.filename).toLowerCase()) {
    case ".md":
    case ".txt":
    case ".markdown":
      return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
    case ".pdf": {
      const pages = [];
      await parsePdf(buffer, {
        pagerender: async (page) => {
          const content = await page.getTextContent();
          const text = content.items.map((i) => i.str).join(" ");
          pages[page.pageNumber - 1] = text;
          return text;
        },
      });
      return pages.join("\f");
    }
    case ".docx":
      return (await mammoth.extractRawText({ buffer })).value;
    default:
      fail(422, "지원 형식은 TXT, Markdown, 텍스트 PDF, DOCX입니다.");
  }
}
const terms = (s) =>
  new Set(
    s
      .toLowerCase()
      .normalize("NFKC")
      .match(/[\p{L}\p{N}]+/gu) || [],
  );
export function candidates(w, u) {
  const words = terms(u.text);
  return all(w, "doc")
    .filter((d) => canRead(u.actor, d) && d.lifecycle === "active")
    .flatMap((d) => {
      const v = version(w, d.document_id, d.current_version),
        other = terms(v.text);
      let common = 0;
      for (const word of words) if (other.has(word)) common++;
      const similarity = common / (words.size + other.size - common || 1);
      if (v.hash !== u.hash && similarity < 0.55 && d.title !== u.filename)
        return [];
      const oldLines = v.text.split(/\n+/),
        newLines = u.text.split(/\n+/);
      const oldSet = new Set(oldLines),
        newSet = new Set(newLines);
      return [
        {
          document_id: d.document_id,
          title: d.title,
          version: v.version,
          similarity,
          exact: v.hash === u.hash,
          excerpt: (oldLines.find((line) => !newSet.has(line)) || v.text).slice(
            0,
            200,
          ),
          incoming_excerpt: (
            newLines.find((line) => !oldSet.has(line)) || u.text
          ).slice(0, 200),
          shared_excerpt: (
            oldLines.find((line) => line.trim() && newSet.has(line)) || ""
          ).slice(0, 200),
        },
      ];
    })
    .sort(
      (a, b) =>
        Number(b.exact) - Number(a.exact) || b.similarity - a.similarity,
    );
}
export function acceptUpload(w, u, op, target) {
  if (!canCreate(u.actor) || (target && !canEdit(u.actor, target)))
    fail(403, "Upload permission denied");
  const doc = target || {
    author: u.author,
    document_id: uuid(),
    title: u.filename,
    epoch: 1,
    current_version: 0,
    created_at: now(),
    published_generation: null,
  };
  doc.description = u.description;
  const result = commitVersion(
    w,
    { id: u.author },
    doc,
    {
      text: u.text,
      source_blob: u.source_blob,
      filename: u.filename,
      format: extname(u.filename).slice(1),
      hash: u.hash,
      reason: target ? "replace" : "create",
    },
    op,
  );
  put(w, "upload", u.upload_id, {
    ...u,
    ...result,
    text: undefined,
    source_blob: undefined,
    candidates: [],
    status: "completed",
  });
  return result;
}
function chunks(text) {
  const items = [];
  for (const [page, body] of text.split("\f").entries()) {
    let heading = "";
    for (const paragraph of body.split(/\n\s*\n|\n(?=#)/)) {
      const section = paragraph.match(/^#{1,6}\s+([^\n]+)/);
      if (section) heading = section[1];
      for (let offset = 0; offset < paragraph.length; offset += 900) {
        const part = paragraph.slice(offset, offset + 1000).trim();
        if (part)
          items.push({
            chunk_id: String(items.length + 1),
            text: part,
            locator: heading || "p. " + (page + 1) + " · " + (items.length + 1),
          });
      }
    }
  }
  return items;
}
export function cleanupIndex(w, user, d, g) {
  const index = g && get(w, "index", g);
  if (!index) return;
  const job = newOp(w, user, {
    kind: "cleanup",
    document_id: d,
    generation: g,
    version: index.version,
    external: Boolean(index.manifest?.scope),
  });
  return job;
}
const current = (w, op) => {
  const saved = get(w, "op", op.operation_id);
  return (
    saved?.status === "running" &&
    saved.fence === op.fence &&
    saved.lease > Date.now()
  );
};
async function perform(w, op) {
  if (op.kind === "analyze") {
    const u = get(w, "upload", op.upload_id);
    const bytes = blob(w, u.source_blob);
    try {
      u.text = (await extract(u, bytes)).trim();
    } catch (error) {
      fail(422, error.message || "문서에서 텍스트를 추출할 수 없습니다.");
    }
    if (!u.text || u.text.includes("\0"))
      fail(
        422,
        "추출 가능한 텍스트가 없습니다. 텍스트가 있는 파일로 교체하세요.",
      );
    return transaction(() => {
      if (!current(w, op)) return;
      u.candidates = candidates(w, u);
      if (!u.candidates.length) return acceptUpload(w, u, op);
      u.status = "awaiting_decision";
      put(w, "upload", u.upload_id, u);
      operation(w, op, u.status);
    });
  }
  const external =
    (op.external ?? process.env.SEARCH_MODE === "external")
      ? await import("./external-search.js")
      : null;
  if (op.kind === "cleanup") {
    if (external && op.generation) await external.deleteGeneration(w, op);
    return transaction(() => {
      if (!current(w, op)) return;
      if (op.generation) remove(w, "index", op.generation);
      operation(w, op, "completed");
    });
  }
  const doc = document(w, op.document_id),
    v = version(w, doc.document_id, op.version);
  const matches = (d) =>
    d.lifecycle === "active" &&
    d.desired_generation === op.generation &&
    d.current_version === op.version &&
    d.epoch === op.epoch;
  if (!matches(doc))
    return transaction(() => {
      if (!current(w, op)) return;
      if (external)
        newOp(
          w,
          { id: op.author },
          {
            kind: "cleanup",
            external: true,
            document_id: op.document_id,
            version: op.version,
            generation: op.generation,
          },
        );
      operation(w, op, "cancelled", "superseded");
    });
  const index = {
    document_id: doc.document_id,
    title: doc.title,
    description: doc.description,
    version: v.version,
    generation: op.generation,
    chunks: chunks(v.text),
  };
  if (!index.chunks.length) fail(422, "No indexable text");
  index.config = doc.index_config;
  index.summary = v.text.slice(0, 320);
  if (external)
    index.manifest = await external.indexGeneration(w, index, {
      checkpoint: op.checkpoint,
      save(checkpoint) {
        transaction(() => {
          if (!current(w, op) || !matches(document(w, op.document_id))) {
            throw new Error("Index generation superseded");
          }
          op.checkpoint = checkpoint;
          put(w, "op", op.operation_id, op);
        });
      },
    });
  else index.manifest = { chunk_count: index.chunks.length };
  transaction(() => {
    if (!current(w, op)) return;
    const latest = document(w, doc.document_id);
    put(w, "index", op.generation, index);
    if (!matches(latest)) {
      cleanupIndex(w, { id: op.author }, doc.document_id, op.generation);
      return operation(w, op, "cancelled", "superseded");
    }
    cleanupIndex(
      w,
      { id: op.author },
      doc.document_id,
      latest.published_generation,
    );
    const versionKey = doc.document_id + "/" + v.version;
    put(w, "version", versionKey, {
      ...version(w, doc.document_id, v.version),
      summary: index.summary,
    });
    latest.published_generation = op.generation;
    latest.published_since ||= now();
    put(w, "doc", latest.document_id, latest);
    operation(w, op, "completed", "published");
  });
}
function claim() {
  return transaction(() => {
    const row = db
      .prepare(
        `SELECT w,value FROM records WHERE k='op' AND ((json_extract(value,'$.status')='queued' AND COALESCE(CAST(json_extract(value,'$.next_at') AS BIGINT),0)<=?) OR
      (json_extract(value,'$.status')='running' AND json_extract(value,'$.lease')<?)) ORDER BY rowid LIMIT 1`,
      )
      .get(Date.now(), Date.now());
    if (!row) return;
    const op = JSON.parse(row.value);
    delete op.error;
    delete op.next_at;
    delete op.retryable;
    Object.assign(op, { lease: Date.now() + 120000, fence: uuid() });
    operation(row.w, op, "running", op.kind);
    return { w: row.w, op };
  });
}
let busy = false;
export async function drain() {
  if (busy) return;
  busy = true;
  try {
    for (let item; (item = claim());) {
      const { w, op } = item;
      const heartbeat = setInterval(
        () =>
          transaction(() => {
            if (current(w, op)) {
              op.lease = Date.now() + 120000;
              put(w, "op", op.operation_id, op);
            }
          }),
        30000,
      );
      try {
        await perform(w, op);
      } catch (error) {
        transaction(() => {
          if (!current(w, op)) return;
          op.error = String(error.message).slice(0, 500);
          op.retryable = !(error.status >= 400 && error.status < 500);
          if (op.retryable && op.attempt <= 5) {
            op.next_at = Date.now() + 1000 * 2 ** (op.attempt - 1);
            op.attempt++;
            return operation(w, op, "queued", "retry_wait");
          }
          if (op.kind === "index" && process.env.SEARCH_MODE === "external")
            newOp(
              w,
              { id: op.author },
              {
                kind: "cleanup",
                external: true,
                document_id: op.document_id,
                version: op.version,
                generation: op.generation,
              },
            );
          if (op.kind === "analyze") {
            const u = get(w, "upload", op.upload_id);
            put(w, "upload", u.upload_id, {
              ...u,
              status: "failed",
              error: op.error,
            });
          }
          operation(w, op, "failed");
        });
      } finally {
        clearInterval(heartbeat);
      }
    }
  } finally {
    busy = false;
  }
}
export function reconcile() {
  for (const { w } of db.prepare("SELECT DISTINCT w FROM records").all())
    transaction(() => {
      for (const doc of all(w, "doc")) {
        if (doc.lifecycle !== "active") continue;
        const missing =
          doc.published_generation === doc.desired_generation &&
          !get(w, "index", doc.desired_generation);
        if (missing || doc.index_config !== indexConfig())
          queueIndex(w, { id: doc.author }, doc);
      }
    });
}
export function storageStatus() {
  const disk = statfsSync(process.env.OBJECT_STORE_DIR || directory);
  return {
    total_bytes: disk.blocks * disk.bsize,
    free_bytes: disk.bavail * disk.bsize,
    measured_at: now(),
  };
}
export function sweep() {
  const clock = Date.now();
  for (const { w } of db.prepare("SELECT DISTINCT w FROM records").all())
    transaction(() => {
      const p = policy(w),
        disk = storageStatus(),
        diskBytes = disk.total_bytes;
      let free = disk.free_bytes;
      const previous = get(w, "retention-run", "latest");
      const pressure =
        p.pressure &&
        (free * 100) / diskBytes <
          (previous?.pressure_active ? p.target : p.low);
      let reclaimed = 0;
      for (const u of all(w, "upload")) {
        if (
          Date.parse(u.expires_at) > clock ||
          !["failed", "awaiting_decision"].includes(u.status)
        )
          continue;
        put(w, "upload", u.upload_id, {
          ...u,
          status: "expired",
          source_blob: undefined,
          text: undefined,
          candidates: [],
        });
        operation(w, get(w, "op", u.operation_id), "expired");
      }
      const versions = all(w, "version")
        .filter((v) => v.retired_at && v.text != null)
        .sort((a, b) => a.retired_at.localeCompare(b.retired_at));
      for (const v of versions) {
        const age = (clock - Date.parse(v.retired_at)) / DAY;
        if (
          age < p.days &&
          !(pressure && age >= p.minimum && (free * 100) / diskBytes < p.target)
        )
          continue;
        const doc = document(w, v.document_id);
        if (
          doc.published_generation &&
          get(w, "index", doc.published_generation)?.version === v.version
        )
          continue;
        put(w, "version", v.document_id + "/" + v.version, {
          ...v,
          text: null,
          summary: null,
          source_blob: null,
          expired_at: now(),
        });
        put(w, "audit", uuid(), {
          document_id: v.document_id,
          version: v.version,
          at: now(),
          reason: "content_expired",
          author: "worker",
        });
        free += Buffer.byteLength(v.text);
        reclaimed++;
      }
      put(w, "retention-run", "latest", {
        measured_at: disk.measured_at,
        pressure_active: pressure,
        reclaimed_versions: reclaimed,
      });
      db.prepare(
        `DELETE FROM blobs WHERE w=? AND NOT EXISTS(SELECT 1 FROM records WHERE records.w=blobs.w AND k IN ('version','upload') AND json_extract(value,'$.source_blob')=blobs.id)`,
      ).run(w);
    });
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  setInterval(() => void drain().catch(console.error), 350);
  setInterval(() => {
    try {
      sweep();
    } catch (error) {
      console.error(error);
    }
  }, 60000);
  setInterval(() => {
    try {
      reconcile();
    } catch (error) {
      console.error(error);
    }
  }, 86400000);
  setInterval(() => {
    try {
      maintainChat();
    } catch (error) {
      console.error(error);
    }
  }, 900000);
  maintainChat();
  reconcile();
  sweep();
  await drain();
}
