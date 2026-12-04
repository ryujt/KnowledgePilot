import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("parallel upload, competing replacements and durable publication retry", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "kp-races-"));
  Object.assign(process.env, {
    DATA_DIR: directory,
    CATALOG_BACKEND: "sqlite",
    SEARCH_MODE: "local",
  });
  const { db, all, get, put } = await import("../server/catalog-store.js");
  const { default: router } = await import("../server/catalog.js");
  const app = express();
  app.use(express.json(), (req, res, next) => {
    req.user = { id: "alice", workspaceId: "w", role: "admin" };
    next();
  });
  app.use("/w/:w", router);
  app.use((error, req, res, next) =>
    res.status(error.status || 500).json({ error: error.message }),
  );
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
    await rm(directory, { recursive: true, force: true });
  });
  const runWorker = () =>
    promisify(execFile)(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        "import {drain} from './server/worker.js'; await drain()",
      ],
      { timeout: 15000 },
    );
  async function post(path, key, body) {
    const headers = { "Idempotency-Key": key };
    if (!(body instanceof FormData)) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(body);
    }
    const res = await fetch(
      "http://127.0.0.1:" + server.address().port + "/w/w" + path,
      { method: "POST", headers, body },
    );
    return { status: res.status, data: await res.json() };
  }
  const upload = (key) => {
    const body = new FormData();
    body.append("file", new Blob(["identical text"]), "memo.md");
    return post("/uploads", key, body);
  };
  const replies = await Promise.all(["one", "one", "two", "three"].map(upload));
  assert.ok(replies.every((r) => r.status === 202));
  assert.deepEqual(replies[0], replies[1]);
  assert.equal(all("w", "upload").length, 3);
  await Promise.all([runWorker(), runWorker()]);
  const docs = all("w", "doc");
  assert.equal(docs.length, 1);
  const [doc] = docs;
  assert.ok(doc.published_generation);
  const pending = all("w", "upload").filter(
    (u) => u.status === "awaiting_decision",
  );
  assert.equal(pending.length, 2);
  const decision = {
    decision: "replace",
    target_document_id: doc.document_id,
    expected_version: 1,
  };
  const paths = pending.map((u) => "/uploads/" + u.upload_id + "/decision");
  const decisions = await Promise.all(
    paths.map((path) => post(path, "replace", decision)),
  );
  assert.deepEqual(decisions.map((r) => r.status).sort(), [202, 409]);
  const winner = decisions.findIndex((r) => r.status === 202);
  const retryOp = decisions[winner].data.operation_id;
  const sameUpload = paths[1 - winner];
  const race = await Promise.all(
    ["cancel", "keep_both"].map((decision) =>
      post(sameUpload, decision, { decision }),
    ),
  );
  assert.equal(race.filter((r) => r.status === 409).length, 1);
  assert.ok(race.some((r) => [200, 202].includes(r.status)));
  await t.test("equivalent replacement replay after commit", async () => {
    assert.deepEqual(
      await post(paths[winner], "replace", {
        expected_version: 1,
        target_document_id: doc.document_id,
        decision: "replace",
      }),
      decisions[winner],
    );
  });
  db.exec(
    "CREATE TRIGGER publication_fault BEFORE INSERT ON records WHEN NEW.k='index' BEGIN SELECT RAISE(ABORT,'injected publication failure'); END",
  );
  await runWorker();
  const queued = get("w", "op", retryOp);
  assert.equal(queued.stage, "retry_wait");
  assert.match(queued.error, /injected publication failure/);
  assert.equal(
    get("w", "doc", doc.document_id).published_generation,
    doc.published_generation,
  );
  db.exec("DROP TRIGGER publication_fault");
  put("w", "op", retryOp, { ...queued, next_at: 0 });
  await Promise.all([runWorker(), runWorker()]);
  const done = get("w", "op", retryOp);
  assert.equal(done.stage, "published");
  assert.equal(
    get("w", "doc", doc.document_id).published_generation,
    done.generation,
  );
  assert.equal(
    all("w", "version").filter((v) => v.document_id === doc.document_id).length,
    2,
  );
  assert.equal(done.error, undefined);
  assert.equal(done.next_at, undefined);
});
