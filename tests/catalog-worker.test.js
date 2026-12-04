import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("publication, version conflicts, archived content protection and lease recovery", async (t) => {
  process.env.DATA_DIR = await mkdtemp(join(tmpdir(), "kp-worker-"));
  process.env.CATALOG_BACKEND = "sqlite";
  process.env.SEARCH_MODE = "local";
  const {
    db,
    commitVersion,
    getVersion,
    listPublished,
    get,
    put,
    operation,
    applyEdit,
    transaction,
    hash,
  } = await import("../server/catalog-store.js");
  const { drain, sweep, reconcile } = await import("../server/worker.js");
  t.after(async () => {
    db.close();
    await rm(process.env.DATA_DIR, { recursive: true, force: true });
  });
  const user = { id: "alice", role: "editor", workspaceId: "test" },
    w = user.workspaceId;
  const doc = {
    document_id: "doc",
    author: user.id,
    title: "Memo",
    epoch: 1,
    current_version: 0,
    published_generation: null,
  };
  const text = "Original policy.";
  const source_blob = hash(text);
  db.prepare("INSERT INTO blobs(w,id,bytes) VALUES(?,?,?)").run(
    w,
    source_blob,
    Buffer.from(text),
  );
  const first = transaction(() =>
    commitVersion(w, user, doc, {
      text,
      source_blob,
      filename: "memo.md",
      hash: source_blob,
      reason: "create",
    }),
  );
  const op = get(w, "op", first.operation_id);
  operation(
    w,
    { ...op, lease: Date.now() - 1, fence: "dead-worker" },
    "running",
  );
  await drain();
  assert.equal(listPublished(w, user)[0].version, 1);
  const second = applyEdit(w, user, "doc", 1, "Revised policy.");
  assert.equal(second.version, 2);
  assert.throws(() => applyEdit(w, user, "doc", 1, "Obsolete"), {
    status: 409,
  });
  const prev = get(w, "version", "doc/1");
  put(w, "version", "doc/1", {
    ...prev,
    retired_at: "2000-01-01T00:00:00.000Z",
  });
  sweep();
  assert.equal(getVersion(w, user, "doc", 1).text, text);
  assert.equal(listPublished(w, user)[0].version, 1);
  await drain();
  sweep();
  assert.throws(() => getVersion(w, user, "doc", 1), { status: 410 });
  assert.equal(getVersion(w, user, "doc", 2).source_blob, source_blob);
  const before = listPublished(w, user)[0];
  process.env.INDEX_CONFIG_VERSION = "test-changed";
  reconcile();
  await drain();
  const after = listPublished(w, user)[0];
  assert.equal(after.version, before.version);
  assert.notEqual(after.generation, before.generation);
});
