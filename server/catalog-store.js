import { openCatalog } from "./storage/catalog.js";
import { canRead, canEdit } from "./acl.js";
import { mkdirSync } from "node:fs";
import { randomUUID, createHash } from "node:crypto";

export const directory = process.env.DATA_DIR || "data";
mkdirSync(directory, { recursive: true });
export const db = openCatalog(directory);
export const now = () => new Date().toISOString();
export const uuid = randomUUID;
export const hash = (data) => createHash("sha256").update(data).digest("hex");
export const fail = (status, message) => {
  throw Object.assign(new Error(message), { status });
};
export function transaction(fn) {
  if (db.isTransaction) return fn();
  db.exec("BEGIN IMMEDIATE");
  try {
    const value = fn();
    db.exec("COMMIT");
    return value;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
export function get(w, k, id) {
  const row = db
    .prepare("SELECT value FROM records WHERE w=? AND k=? AND id=?")
    .get(w, k, id);
  return row && JSON.parse(row.value);
}
export function all(w, k) {
  return db
    .prepare("SELECT value FROM records WHERE w=? AND k=? ORDER BY rowid DESC")
    .all(w, k)
    .map((r) => JSON.parse(r.value));
}
export function put(w, k, id, value) {
  db.prepare(
    "INSERT INTO records VALUES(?,?,?,?) ON CONFLICT(w,k,id) DO UPDATE SET value=excluded.value",
  ).run(w, k, id, JSON.stringify(value));
  return value;
}
export function remove(w, k, id) {
  db.prepare("DELETE FROM records WHERE w=? AND k=? AND id=?").run(w, k, id);
}
export function blob(w, id) {
  return db.prepare("SELECT bytes FROM blobs WHERE w=? AND id=?").get(w, id)
    ?.bytes;
}
export function scope(w, user) {
  if (!user?.id || user.workspaceId !== w) fail(403, "Workspace access denied");
}
export function operation(w, op, status, stage = status) {
  Object.assign(op, { status, stage, updated_at: now() });
  put(w, "op", op.operation_id, op);
  db.prepare(
    "INSERT INTO events(w,user,operation_id,stage,at) VALUES(?,?,?,?,?)",
  ).run(w, op.author, op.operation_id, stage, op.updated_at);
  return op;
}
export const newOp = (w, user, fields) =>
  operation(
    w,
    {
      operation_id: uuid(),
      author: user.id,
      created_at: now(),
      attempt: 1,
      ...fields,
    },
    "queued",
  );
export const policy = (w) =>
  get(w, "policy", "settings") || {
    days: 30,
    pressure: false,
    low: 10,
    target: 15,
    minimum: 7,
    version: 1,
  };
export function document(w, d) {
  return get(w, "doc", d) || fail(404, "Document unavailable");
}
export function version(w, d, v) {
  return get(w, "version", d + "/" + v) || fail(404, "Version unavailable");
}
export function getVersion(w, user, d, v) {
  scope(w, user);
  const doc = document(w, d);
  if (!canRead(user, doc) || doc.lifecycle !== "active")
    fail(404, "Document unavailable");
  const item = version(w, d, v ?? doc.current_version);
  if (item.text == null) fail(410, "Version content expired");
  return { ...item, title: doc.title };
}
export function listPublished(w, user) {
  scope(w, user);
  return transaction(() =>
    all(w, "doc")
      .filter(
        (d) =>
          canRead(user, d) &&
          d.lifecycle === "active" &&
          d.published_generation,
      )
      .map((d) => {
        const index = get(w, "index", d.published_generation);
        return {
          ...d,
          version: index.version,
          generation: d.published_generation,
          chunks: index.chunks,
        };
      }),
  );
}
export function recordUsage(w, user, d, kind, event_id) {
  scope(w, user);
  const doc = document(w, d);
  if (!canRead(user, doc) || doc.lifecycle !== "active")
    fail(404, "Document unavailable");
  const id = JSON.stringify([d, kind, event_id]);
  if (!get(w, "usage", id))
    put(w, "usage", id, { document_id: d, kind, at: now() });
}
export function indexConfig() {
  return hash(
    JSON.stringify([
      process.env.SEARCH_MODE || "local",
      process.env.SEARCH_EMBED_MODEL || "bge-m3",
      process.env.INDEX_CONFIG_VERSION || "1",
    ]),
  );
}
export function queueIndex(w, user, doc, op) {
  doc.desired_generation = uuid();
  doc.index_config = indexConfig();
  put(w, "doc", doc.document_id, doc);
  const fields = {
    kind: "index",
    external: process.env.SEARCH_MODE === "external",
    document_id: doc.document_id,
    version: doc.current_version,
    generation: doc.desired_generation,
    epoch: doc.epoch,
  };
  return op
    ? operation(w, Object.assign(op, fields), "queued", "indexing")
    : newOp(w, user, fields);
}
export function retire(w, d, v) {
  const prev = version(w, d, v);
  put(w, "version", d + "/" + v, { ...prev, retired_at: now() });
}
export function commitVersion(w, user, doc, input, op) {
  const d = doc.document_id,
    parent = doc.current_version;
  if (parent && doc.lifecycle === "active") retire(w, d, parent);
  const v = parent + 1;
  const item = {
    ...input,
    document_id: d,
    version: v,
    parent_v: parent || null,
    at: now(),
    author: user.id,
    retired_at: null,
  };
  put(w, "version", d + "/" + v, item);
  Object.assign(doc, {
    current_version: v,
    lifecycle: "active",
    updated_at: item.at,
  });
  const job = queueIndex(w, user, doc, op);
  return { document_id: d, version: v, operation_id: job.operation_id };
}
export function applyEdit(w, user, d, base_version, text) {
  return transaction(() => {
    const old = getVersion(w, user, d, base_version),
      doc = document(w, d);
    if (!canEdit(user, doc)) fail(403, "Edit access denied");
    if (doc.current_version !== base_version)
      fail(409, "Document version changed");
    if (typeof text !== "string" || !text.trim()) fail(422, "Empty document");
    return commitVersion(w, user, doc, {
      source_blob: old.source_blob,
      filename: old.filename,
      format: "md",
      text,
      hash: hash(text),
      reason: "edit",
    });
  });
}
