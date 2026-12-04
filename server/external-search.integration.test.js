import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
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
