import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import express from "express";
import { registerSession } from "../server/session.js";

let server, url;
before(async () => {
  const app = express();
  registerSession(app);
  app.get("/api/workspaces/:w/check", (req, res) => res.json(req.user));
  await new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
  url = "http://127.0.0.1:" + server.address().port;
});
after(() => new Promise((resolve) => server.close(resolve)));

test("workspace requests use the server-issued session and workspace membership", async () => {
  const anonymous = await fetch(url + "/api/workspaces/local/check", {
    headers: { "x-user-id": "local-owner" },
  });
  assert.equal(anonymous.status, 401);
  const session = await fetch(url + "/api/session");
  assert.equal(session.status, 200);
  const cookie = session.headers.get("set-cookie").split(";")[0];
  const allowed = await fetch(url + "/api/workspaces/local/check", {
    headers: { cookie },
  });
  assert.equal((await allowed.json()).id, "local-owner");
  const denied = await fetch(url + "/api/workspaces/other/check", {
    headers: { cookie },
  });
  assert.equal(denied.status, 404);
});
test("a foreign origin cannot start a local session", async () => {
  const response = await fetch(url + "/api/session", {
    headers: { origin: "http://elsewhere.invalid" },
  });
  assert.equal(response.status, 403);
});
