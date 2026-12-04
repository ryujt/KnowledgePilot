import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("archive visibility follows restore permission on every catalog read", async (t) => {
  process.env.DATA_DIR = await mkdtemp(join(tmpdir(), "kp-archive-"));
  process.env.CATALOG_BACKEND = "sqlite";
  const { db, put } = await import("../server/catalog-store.js");
  const { default: router } = await import("../server/catalog.js");
  const app = express(),
    user = { id: "member", workspaceId: "w", role: "reader" };
  app.use((req, res, next) => {
    req.user = user;
    next();
  });
  app.use("/api/workspaces/:w", router);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
    await rm(process.env.DATA_DIR, { recursive: true, force: true });
  });
  const read = (path) =>
    fetch(
      "http://127.0.0.1:" + server.address().port + "/api/workspaces/w" + path,
    );
  const d = {
    document_id: "d",
    title: "Shared",
    lifecycle: "active",
    current_version: 1,
    acl: { member: "reader", admin: "editor" },
  };
  put("w", "doc", "d", d);
  put("w", "version", "d/1", {
    version: 1,
    document_id: "d",
    text: "Shared text",
  });
  put("w", "op", "o", {
    operation_id: "o",
    document_id: "d",
    author: "member",
  });
  put("w", "upload", "u", {
    upload_id: "u",
    operation_id: "o",
    document_id: "d",
    author: "member",
  });
  assert.equal(
    Object.hasOwn(await (await read("/documents/d")).json(), "acl"),
    false,
  );
  put("w", "doc", "d", { ...d, lifecycle: "deleted", acl: null });
  for (const [path, key] of [
    ["/documents", "documents"],
    ["/uploads", "uploads"],
    ["/operations", "operations"],
    ["/usage/documents", "documents"],
  ]) {
    assert.deepEqual((await (await read(path)).json())[key], []);
  }
  for (const path of [
    "/documents/d",
    "/documents/d/versions",
    "/uploads/u",
    "/operations/o",
  ])
    assert.equal((await read(path)).status, 404);
  user.role = "admin";
  assert.equal((await read("/documents/d/versions")).status, 200);
});
