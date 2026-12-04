// Run against an isolated workspace with the model configured in .env.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { randomUUID } from "node:crypto";
import { chromium } from "playwright-core";

const directory = await mkdtemp(join(tmpdir(), "knowledgepilot-browser-"));
const external = process.env.TEST_EXTERNAL_BROWSER === "1";
const database = "kp_browser_" + randomUUID().replaceAll("-", "");
const admin = external
  ? new pg.Client({ connectionString: process.env.TEST_POSTGRES_ADMIN_URL })
  : null;
const backend = { SEARCH_MODE: "local", CATALOG_BACKEND: "sqlite" };
if (admin) {
  await admin.connect();
  await admin.query("CREATE DATABASE " + database);
  const url = new URL(process.env.TEST_POSTGRES_ADMIN_URL);
  url.pathname = "/" + database;
  Object.assign(backend, {
    CATALOG_BACKEND: "postgres",
    CATALOG_DATABASE_URL: url.href,
    OBJECT_STORE_DIR: join(directory, "objects"),
    SEARCH_MODE: "external",
  });
}
const app = spawn(process.execPath, ["server/start.js"], {
  env: {
    ...process.env,
    DATA_DIR: directory,
    PORT: "0",
    ...backend,
    KP_ACCOUNTS: "",
  },
  stdio: ["ignore", "pipe", "inherit"],
});
let browser;
try {
  const address = await new Promise((resolve, reject) => {
    app.stdout.on("data", (chunk) => {
      const match = String(chunk).match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) resolve(match[0]);
    });
    app.once("exit", (code) => reject(Error("Server exited: " + code)));
  });
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage();
  page.setDefaultTimeout(90000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(address);
  await page.locator("input[type=file]").setInputFiles({
    name: "경비지침.md",
    mimeType: "text/markdown",
    buffer: Buffer.from(
      "# 경비 지침\n\n영수증 제출 기한은 출장 종료 후 7일입니다.",
    ),
  });
  const send = page.locator("form button");
  await send.click();
  await page.getByText("이제 문서를 검색할 수 있습니다").first().waitFor();
  await page.locator("#question").fill("영수증 제출 기한은 며칠인가요?");
  await send.click();
  await page.getByRole("link", { name: /출처 1/ }).click();
  await page
    .locator("blockquote")
    .filter({ hasText: "출장 종료 후 7일" })
    .waitFor();
  await page.getByRole("link", { name: "설정", exact: true }).click();
  await page
    .getByText(process.env.OLLAMA_MODEL, { exact: false })
    .first()
    .waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
    0,
  );
  assert.deepEqual(errors, []);
  console.log(
    "Browser smoke passed: upload, publication, model answer, versioned citation, settings.",
  );
} finally {
  await browser?.close();
  if (app.exitCode === null && !app.signalCode)
    await new Promise((resolve) => {
      app.once("exit", resolve);
      app.kill();
    });
  if (admin) {
    // Remove only the generations owned by this isolated test catalog.
    const catalog = new pg.Client({
      connectionString: backend.CATALOG_DATABASE_URL,
    });
    await catalog.connect();
    try {
      const { rows } = await catalog.query(
        "SELECT w,value FROM kp_catalog.records WHERE k='op'",
      );
      const search = await import("../server/external-search.js");
      try {
        for (const { w, value } of rows) {
          const op = typeof value === "string" ? JSON.parse(value) : value;
          if (op.kind === "index" && op.generation)
            await search.deleteGeneration(w, op);
        }
      } finally {
        await search.closeExternalSearch();
      }
    } finally {
      await catalog.end();
    }
    await admin.query("DROP DATABASE " + database);
    await admin.end();
  }
  await rm(directory, { recursive: true, force: true });
}
