import { createServer } from "node:http";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";

test(
  "upload replay, publication, workspace ACL, duplicate decision and archive",
  { timeout: 45000 },
  async (t) => {
    const directory = await mkdtemp(join(tmpdir(), "knowledgepilot-"));
    let calls = 0;
    const model = createServer(async (req, res) => {
      const data = [];
      for await (const chunk of req) data.push(chunk);
      const input = JSON.parse(Buffer.concat(data));
      assert.match(input.messages.at(-1).content, /seven days/i);
      calls++;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  answer: "Seven days.",
                  sources: [1],
                }),
              },
            },
          ],
        }),
      );
    });
    await new Promise((resolve) => model.listen(0, "127.0.0.1", resolve));
    t.after(() => new Promise((resolve) => model.close(resolve)));
    const env = {
      ...process.env,
      DATA_DIR: directory,
      PORT: "0",
      OLLAMA_API_KEY: "test",
      OLLAMA_BASE_URL: "http://127.0.0.1:" + model.address().port + "/v1",
      SEARCH_MODE: "local",
      CATALOG_BACKEND: "sqlite",
      KP_ACCOUNTS: JSON.stringify(
        ["admin", "reader"].map((role) => ({ id: role, password: role, role })),
      ),
    };
    const api = spawn(process.execPath, ["server/index.js"], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const worker = spawn(process.execPath, ["server/worker.js"], {
      env,
      stdio: ["ignore", "ignore", "pipe"],
    });
    let logs = "";
    for (const child of [api, worker])
      child.stderr.on("data", (data) => (logs += data));
    t.after(async () => {
      await Promise.all(
        [api, worker].map(
          (child) =>
            new Promise((resolve) => {
              if (child.exitCode != null || child.signalCode) return resolve();
              child.once("exit", resolve);
              child.kill();
            }),
        ),
      );
      await rm(directory, { recursive: true, force: true });
    });
    const base = await new Promise((resolve, reject) => {
      api.stdout.on("data", (chunk) => {
        const match = String(chunk).match(/http:\/\/127\.0\.0\.1:\d+/);
        if (match) resolve(match[0]);
      });
      api.once("exit", () => reject(Error(logs)));
    });
    async function client(name) {
      const s = await fetch(base + "/api/session", {
        headers: {
          authorization:
            "Basic " + Buffer.from(name + ":" + name).toString("base64"),
        },
      });
      assert.equal(s.status, 200);
      const cookie = s.headers.get("set-cookie").split(";")[0];
      return async (path, method = "GET", body, key = randomUUID()) => {
        const headers = { cookie, "Idempotency-Key": key };
        if (body && !(body instanceof FormData)) {
          headers["content-type"] = "application/json";
          body = JSON.stringify(body);
        }
        const response = await fetch(base + "/api/workspaces/local" + path, {
          method,
          headers,
          body,
        });
        return {
          status: response.status,
          data: await response.json().catch(() => null),
        };
      };
    }
    const admin = await client("admin"),
      reader = await client("reader");
    const file = new FormData();
    file.append(
      "file",
      new Blob(["# Travel\n\nReceipt deadline is seven days."]),
      "Travel.md",
    );
    const key = randomUUID();
    const acceptance = await admin("/uploads", "POST", file, key);
    assert.equal(acceptance.status, 202, JSON.stringify(acceptance));
    const replay = await admin("/uploads", "POST", file, key);
    assert.equal(replay.data.operation_id, acceptance.data.operation_id);
    async function waitFor(read, accept) {
      for (let n = 0; n < 100; n++) {
        const value = await read();
        if (accept(value)) return value;
        await pause(100);
      }
      assert.fail("timed out waiting for worker: " + logs);
    }
    const documents = async (c) => (await c("/documents")).data.documents;
    const [doc] = await waitFor(
      () => documents(admin),
      (rows) => rows.some((row) => row.published_generation),
    );
    assert.equal((await documents(reader)).length, 1);
    const { thread } = (await reader("/threads", "POST", {})).data;
    const threadPath = "/threads/" + thread.thread_id;
    const messageKey = randomUUID();
    const question = "What is the receipt deadline?";
    const response = await reader(
      threadPath + "/messages",
      "POST",
      {
        content: question,
        intent: "question",
      },
      messageKey,
    );
    const replayMessage = await reader(
      threadPath + "/messages",
      "POST",
      { intent: "question", content: question },
      messageKey,
    );
    assert.equal(replayMessage.status, 200);
    assert.equal(
      replayMessage.data.message.message_id,
      response.data.message.message_id,
    );
    assert.equal(response.status, 200, JSON.stringify(response));
    assert.equal(response.data.message.content, "Seven days.");
    assert.equal(calls, 1);
    const citationPath =
      "/citations/" + response.data.message.citations[0].citation_id;
    assert.equal((await reader(citationPath)).status, 200);
    assert.equal((await admin(threadPath)).status, 404);
    const aclKey = randomUUID();
    const permission = await admin(
      "/documents/" + doc.document_id + "/acl",
      "PATCH",
      { acl: { alice: "reader", bob: "editor" }, expected_acl_version: 0 },
      aclKey,
    );
    assert.equal(permission.status, 200);
    assert.equal(
      (
        await admin(
          "/documents/" + doc.document_id + "/acl",
          "PATCH",
          { expected_acl_version: 0, acl: { bob: "editor", alice: "reader" } },
          aclKey,
        )
      ).status,
      200,
    );
    assert.equal((await documents(reader)).length, 0);
    assert.equal(
      (await reader("/documents/" + doc.document_id + "/versions")).status,
      404,
    );
    assert.ok([403, 404].includes((await reader(citationPath)).status));
    const history = (await reader(threadPath)).data.messages;
    assert.equal(history.find((m) => m.role === "assistant").restricted, true);
    const second = await admin("/uploads", "POST", file);
    assert.equal(second.status, 202);
    await waitFor(
      async () => (await admin("/operations/" + second.data.operation_id)).data,
      (op) => op.status === "awaiting_decision",
    );
    const cancel = await admin(
      "/uploads/" + second.data.upload_id + "/decision",
      "POST",
      { decision: "cancel" },
    );
    assert.ok(cancel.status < 300, JSON.stringify(cancel));
    const remove = await admin("/documents/" + doc.document_id, "DELETE", {
      expected_version: doc.current_version,
    });
    assert.ok(remove.status < 300, JSON.stringify(remove));
    const [archived] = await documents(admin);
    assert.notEqual(archived.lifecycle, "active");
    assert.ok(!archived.published_generation);
    const restorePath = "/documents/" + doc.document_id + "/restore";
    const restore = {
      version: 1,
      expected_version: 1,
      expected_epoch: archived.epoch,
    };
    assert.equal(
      (
        await admin(restorePath, "POST", {
          ...restore,
          expected_epoch: doc.epoch,
        })
      ).status,
      409,
    );
    const restored = await admin(restorePath, "POST", restore);
    assert.equal(restored.status, 202, JSON.stringify(restored));
    assert.equal(restored.data.version, 2);
    const [active] = await waitFor(
      () => documents(admin),
      (rows) =>
        rows.some(
          (row) => row.current_version === 2 && row.published_generation,
        ),
    );
    assert.equal(active.lifecycle, "active");
    const versions = (
      await admin("/documents/" + doc.document_id + "/versions")
    ).data.versions;
    assert.equal(versions.find((v) => v.version === 2).restored_from_v, 1);
  },
);
