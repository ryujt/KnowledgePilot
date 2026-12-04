import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createServer } from "node:http";
import {
  closeExternalSearch,
  deleteGeneration,
  indexGeneration,
  searchPublished,
} from "./external-search.js";

test(
  "external hybrid search scopes each route to the current published generation",
  {
    skip: process.env.SEARCH_INTEGRATION_TEST !== "1",
  },
  async () => {
    const workspace = randomUUID();
    const visible = {
      document_id: "travel",
      title: "Travel policy",
      version: 1,
      generation: "published",
      chunks: [
        {
          chunk_id: "1",
          text: "AlphaCorp travel expenses require original receipts within seven days.",
          locator: "p1",
        },
      ],
    };
    const hidden = { ...visible, generation: "pending" };
    const connected = {
      ...visible,
      document_id: "finance",
      chunks: [
        {
          chunk_id: "2",
          text: "The finance coordinator audits receipts.",
          locator: "p2",
        },
      ],
    };
    try {
      let checkpoint;
      await assert.rejects(
        indexGeneration(workspace, visible, {
          save(position) {
            checkpoint = position;
            if (position.step === 2) throw Error("simulated interruption");
          },
        }),
        /simulated interruption/,
      );
      assert.deepEqual(checkpoint, { offset: 0, step: 2 });
      await indexGeneration(workspace, visible, { checkpoint });
      await indexGeneration(workspace, visible);
      await indexGeneration(workspace, hidden);
      await indexGeneration(workspace, connected);
      const related = await searchPublished(
        workspace,
        [visible, connected],
        "AlphaCorp contract",
      );
      assert.ok(
        related
          .find((hit) => hit.document_id === "finance")
          ?.routes.includes("graph"),
      );
      const restricted = await searchPublished(
        workspace,
        [connected],
        "AlphaCorp contract",
      );
      assert.ok(restricted.every((hit) => !hit.routes.includes("graph")));
      const question = "AlphaCorp travel receipts";
      const hits = await searchPublished(workspace, [visible], question);
      assert.deepEqual(hits.missing_routes, []);
      assert.equal(hits.length, 1);
      assert.deepEqual(hits[0].routes.sort(), ["graph", "lexical", "vector"]);
      assert.equal(hits[0].generation, visible.generation);
      // Inject HTTP failures for this test process only, keeping the graph live.
      const broken = createServer((_req, res) => res.writeHead(503).end());
      await new Promise((resolve) => broken.listen(0, "127.0.0.1", resolve));
      const unavailable = "http://127.0.0.1:" + broken.address().port;
      const original = [
        process.env.OPENSEARCH_URL,
        process.env.SEARCH_EMBED_URL,
      ];
      try {
        process.env.OPENSEARCH_URL = unavailable;
        const partial = await searchPublished(workspace, [visible], question);
        assert.deepEqual(partial.missing_routes, ["lexical"]);
        assert.deepEqual(partial[0].routes.sort(), ["graph", "vector"]);
        process.env.SEARCH_EMBED_URL = unavailable;
        const graphOnly = await searchPublished(workspace, [visible], question);
        assert.deepEqual(graphOnly.missing_routes, ["lexical", "vector"]);
        assert.equal(graphOnly.length, 1);
        assert.deepEqual(graphOnly[0].routes, ["graph"]);
        assert.equal(graphOnly[0].generation, visible.generation);
      } finally {
        for (const [i, key] of [
          "OPENSEARCH_URL",
          "SEARCH_EMBED_URL",
        ].entries()) {
          if (original[i] === undefined) delete process.env[key];
          else process.env[key] = original[i];
        }
        await new Promise((resolve) => broken.close(resolve));
      }
      const recovered = await searchPublished(workspace, [visible], question);
      assert.deepEqual(recovered.missing_routes, []);
      assert.equal(recovered[0].routes.length, 3);
      await deleteGeneration(workspace, visible);
      assert.equal(
        (await searchPublished(workspace, [visible], question)).length,
        0,
      );
      assert.equal(
        (await searchPublished(workspace, [hidden], question))[0].generation,
        hidden.generation,
      );
    } finally {
      try {
        await deleteGeneration(workspace, visible);
        await deleteGeneration(workspace, hidden);
        await deleteGeneration(workspace, connected);
      } finally {
        await closeExternalSearch();
      }
    }
  },
);

test(
  "invalid embedding shapes cannot publish a generation or silently remove a search route",
  {
    skip: process.env.SEARCH_INTEGRATION_TEST !== "1",
  },
  async () => {
    const workspace = randomUUID();
    const doc = {
      document_id: "shape",
      generation: "shape-test",
      version: 1,
      title: "Embedding contract",
      chunks: [
        { chunk_id: "a", text: "Travel AlphaCorp", locator: "1" },
        { chunk_id: "b", text: "Travel Finance", locator: "2" },
      ],
    };
    let output = [
      [1, 0],
      [1, 0, 0],
    ];
    const server = createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ embeddings: output }));
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const oldUrl = process.env.SEARCH_EMBED_URL;
    const oldModel = process.env.SEARCH_EMBED_MODEL;
    process.env.SEARCH_EMBED_URL = "http://127.0.0.1:" + server.address().port;
    process.env.SEARCH_EMBED_MODEL = "test-vector-shape";
    try {
      await assert.rejects(indexGeneration(workspace, doc), /embedding/i);
      output = [
        [0, 0],
        [0, 0],
      ];
      await assert.rejects(indexGeneration(workspace, doc), /embedding/i);
      output = [
        [1, 0],
        [0, 1],
      ];
      await indexGeneration(workspace, doc);
      output = [[1, 0, 0]];
      const hits = await searchPublished(workspace, [doc], "Travel");
      assert.deepEqual(hits.missing_routes, ["vector"]);
      assert.ok(hits.length);
    } finally {
      try {
        await deleteGeneration(workspace, doc);
      } finally {
        await closeExternalSearch();
        for (const [key, value] of [
          ["SEARCH_EMBED_URL", oldUrl],
          ["SEARCH_EMBED_MODEL", oldModel],
        ]) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
      }
    }
  },
);
