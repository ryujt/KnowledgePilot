import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";

test("chat fences drafts, authorizes replay and scopes repeated-text edits", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "kp-chat-"));
  Object.assign(process.env, {
    DATA_DIR: dir,
    CATALOG_BACKEND: "sqlite",
    SEARCH_MODE: "local",
  });
  const catalog = await import("../server/catalog-store.js");
  const { default: router } = await import("../server/chat.js");
  const w = "local",
    u = { id: "editor", role: "editor", workspaceId: w };
  const doc = {
    document_id: "travel",
    title: "Travel",
    current_version: 1,
    lifecycle: "active",
    published_generation: "g1",
    epoch: 1,
    acl_version: 0,
  };
  const save = () => catalog.put(w, "doc", "travel", doc);
  save();
  catalog.put(w, "index", "g1", {
    version: 1,
    chunks: [
      {
        chunk_id: "c1",
        text: "Travel deadline is seven days.",
        locator: "p. 1",
      },
    ],
  });
  catalog.put(w, "version", "travel/1", {
    document_id: "travel",
    version: 1,
    text: "Travel deadline is seven days. Travel again.",
  });
  let duringInference = () => {},
    calls = 0;
  const provider = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const request = JSON.parse(raw);
    calls++;
    const override = await duringInference(request);
    if (override === false) return res.destroy();
    if (override !== undefined) return res.end(override);
    const reply = request.messages[0].content.includes("revised document")
      ? { text: "Journey" }
      : { answer: "Seven days.", sources: [1] };
    res.end(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify(reply) } }],
      }),
    );
  });
  const app = express();
  app.use(express.json());
  app.use(
    "/api/workspaces/:w",
    (req, res, next) => {
      req.user = { ...u, id: req.get("X-Test-User") || u.id };
      next();
    },
    router,
  );
  app.use((e, req, res, next) =>
    res.status(e.status || 500).json({ error: e.message }),
  );
  const api = createServer(app);
  for (const s of [provider, api])
    await new Promise((resolve) => s.listen(0, "127.0.0.1", resolve));
  process.env.OLLAMA_BASE_URL =
    "http://127.0.0.1:" + provider.address().port + "/v1";
  t.after(async () => {
    await Promise.all(
      [api, provider].map((s) => new Promise((resolve) => s.close(resolve))),
    );
    catalog.db.close();
    await rm(dir, { recursive: true, force: true });
  });
  async function request(
    path,
    method = "GET",
    body,
    key = crypto.randomUUID(),
    actor = u.id,
  ) {
    const res = await fetch(
      "http://127.0.0.1:" + api.address().port + "/api/workspaces/local" + path,
      {
        method,
        headers: {
          "Content-Type": "application/json",
          "X-Test-User": actor,
          ...(key && { "Idempotency-Key": key }),
        },
        body: JSON.stringify(body),
      },
    );
    return [res.status, await res.json()];
  }
  const [, created] = await request("/threads", "POST", {});
  const path = "/threads/" + created.thread.thread_id + "/messages";
  await request("/me/personalization", "PATCH", { enabled: true });
  const q = { content: "Travel deadline? 요약" };
  const [ok, answer] = await request(path, "POST", q, "ask");
  assert.equal(ok, 200);
  assert.equal(answer.message.citations.length, 1);
  assert.equal(
    (await request(path, "POST", q, "ask"))[1].message.message_id,
    answer.message.message_id,
  );
  assert.equal(calls, 1);
  assert.equal(
    (await request(path, "POST", { content: "another" }, "ask"))[0],
    409,
  );
  const cite = "/citations/" + answer.message.citations[0].citation_id;
  assert.equal(
    (await request(cite))[1].citation.text,
    "Travel deadline is seven days.",
  );
  const { maintainChat } = await import("../server/chat-maintenance.js");
  maintainChat();
  assert.equal((await request("/me/personalization"))[1].summary, "요약");
  await request("/me/personalization", "PATCH", { reset: true });
  maintainChat();
  assert.equal((await request("/me/personalization"))[1].summary, "");
  for (const [id, lifecycle, acl] of [
    ["revoked", "active", {}],
    ["archive", "deleted", { [u.id]: "reader" }],
    ["permitted", "deleted", { [u.id]: "restorer" }],
  ]) {
    catalog.put(w, "doc", id, { document_id: id, lifecycle, acl });
    catalog.operation(
      w,
      { operation_id: id, author: u.id, document_id: id },
      "completed",
    );
  }
  const controller = new AbortController();
  const stream = await fetch(
    "http://127.0.0.1:" + api.address().port + "/api/workspaces/local/events",
    { signal: controller.signal, headers: { "Last-Event-ID": "1" } },
  );
  const packet = new TextDecoder().decode(
    (await stream.body.getReader().read()).value,
  );
  controller.abort();
  assert.match(packet, /id: 2/);
  assert.match(packet, /event: stage/);
  assert.doesNotMatch(packet, /Seven days|revoked|archive/);
  assert.match(packet, /permitted/);
  const edit = {
    intent: "edit",
    content: 'Change "Travel" to Journey',
    document_id: "travel",
  };
  const [, clarify] = await request(path, "POST", edit);
  assert.equal(clarify.message.occurrences.length, 2);
  const [, proposal] = await request(path, "POST", {
    ...edit,
    selection: clarify.message.occurrences[1],
  });
  assert.equal(
    proposal.message.edit.after,
    "Travel deadline is seven days. Journey again.",
  );
  duringInference = () => {
    doc.acl_version++;
    save();
  };
  assert.equal((await request(path, "POST", q))[0], 409);
  doc.acl = {};
  save();
  assert.equal((await request(cite))[0], 404);
  assert.equal(
    (await request(path, "POST", q, "ask"))[1].message.restricted,
    true,
  );
  const [, history] = await request("/me/queries");
  const original = history.queries.find((m) => m.content === q.content);
  await request("/me/queries/" + original.query_id, "DELETE");
  assert.equal((await request("/threads"))[1].threads[0].title, "새 대화");

  delete doc.acl;
  save();
  const settings = "/me/personalization";
  const patch = (body) => request(settings, "PATCH", body);
  const queries = async () => (await request("/me/queries"))[1].queries;

  await t.test(
    "malformed provider envelope fails cleanly and same key retries once",
    async () => {
      const before = (await queries()).length;
      duringInference = () => "bad upstream JSON";
      const [status] = await request(path, "POST", q, "retry");
      assert.equal(catalog.all(w, "op")[0].stage, "failed");
      assert.equal((await queries()).length, before);
      assert.equal(status, 502);
      duringInference = () => {};
      const count = calls;
      const replies = await Promise.all(
        [1, 2].map(() => request(path, "POST", q, "retry")),
      );
      assert.equal(replies[0][0], 200);
      assert.deepEqual(replies[0], replies[1]);
      assert.equal(calls, count + 1);
      assert.equal((await queries()).length, before + 1);
    },
  );

  await t.test(
    "dropped provider connection releases the request for retry",
    async () => {
      duringInference = () => false;
      assert.equal((await request(path, "POST", q, "disconnect"))[0], 502);
      duringInference = () => {};
      assert.equal((await request(path, "POST", q, "disconnect"))[0], 200);
    },
  );

  for (const [label, initial, update] of [
    ["opt-in", false, { enabled: true }],
    ["withdrawal", true, { enabled: false }],
    ["reset", true, { reset: true }],
  ]) {
    await t.test("in-flight " + label + " discards draft", async () => {
      await patch({ enabled: initial });
      const before = (await queries()).length;
      duringInference = async () => {
        await patch(update);
      };
      assert.equal((await request(path, "POST", q))[0], 409);
      assert.equal(catalog.all(w, "op")[0].stage, "failed");
      assert.equal((await queries()).length, before);
    });
  }

  await t.test(
    "disabled questions stay out of profile after opt-in",
    async () => {
      duringInference = () => {};
      await patch({ enabled: false });
      await request(path, "POST", { content: "Travel deadline? 목록" });
      await patch({ enabled: true });
      maintainChat();
      assert.deepEqual((await request(settings))[1].topics, []);
      await request(path, "POST", { content: "Travel deadline? 표" });
      maintainChat();
      let preferences;
      duringInference = (r) => {
        preferences = JSON.parse(r.messages[1].content).format_preferences;
      };
      await request(path, "POST", q);
      assert.deepEqual(preferences, ["표"]);
      const [first] = await queries();
      assert.deepEqual(
        (await request("/me/queries", "GET", undefined, undefined, "other"))[1]
          .queries,
        [],
      );
      assert.equal(
        (
          await request(
            "/me/queries/" + first.query_id,
            "DELETE",
            undefined,
            undefined,
            "other",
          )
        )[0],
        404,
      );
      assert.equal(
        (await request(settings, "GET", undefined, undefined, "other"))[1]
          .enabled,
        false,
      );
    },
  );

  await t.test(
    "SSE resumes after disconnect and recovers an ahead-of-log cursor",
    async () => {
      const url =
        "http://127.0.0.1:" +
        api.address().port +
        "/api/workspaces/local/events";
      const append = (id) =>
        catalog.operation(w, { operation_id: id, author: u.id }, "completed");
      const latest = () =>
        catalog.db.prepare("SELECT MAX(seq) AS seq FROM events").get().seq;
      const cursor = latest();
      append("after-disconnect");
      async function packet(last) {
        const signal = AbortSignal.timeout(1500);
        const res = await fetch(url, {
          headers: { "Last-Event-ID": String(last) },
          signal,
        });
        const reader = res.body.getReader();
        try {
          return new TextDecoder().decode((await reader.read()).value);
        } finally {
          await reader.cancel().catch(() => {});
        }
      }
      assert.match(await packet(cursor), /after-disconnect/);
      const next = latest();
      append("after-reconnect");
      const resumed = await packet(next);
      assert.match(resumed, /after-reconnect/);
      assert.doesNotMatch(resumed, /after-disconnect/);
      assert.match(await packet(latest() + 1000), /event: reset/);
      const boundary = latest();
      catalog.transaction(() => {
        catalog.operation(
          w,
          { operation_id: "private", author: "other" },
          "completed",
        );
        for (let i = 0; i < 1000; i++) append("window-" + i);
      });
      const atBoundary = await packet(boundary);
      assert.match(atBoundary, /window-0"/);
      assert.doesNotMatch(atBoundary, /event: reset|private/);
      const expired = await packet(boundary - 1);
      assert.match(expired, /cursor_expired/);
      assert.doesNotMatch(expired, /private/);
    },
  );
});
