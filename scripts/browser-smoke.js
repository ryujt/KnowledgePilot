// Run against an isolated workspace with the model configured in .env.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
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
  const filename = "경비지침.md";
  const first = "# 경비 지침\n\n영수증 제출 기한은 출장 종료 후 7일입니다.\n";
  const second = first.replace("7일", "14일");
  const send = page.locator("form button");
  const link = (name) => page.getByRole("link", { name, exact: true });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const published = page.getByRole("heading", {
    name: "이제 문서를 검색할 수 있습니다",
  });
  async function upload(source) {
    await page.locator("input[type=file]").setInputFiles({
      name: filename,
      mimeType: "text/markdown",
      buffer: Buffer.from(source),
    });
    await send.click();
  }
  async function downloads(version, source, body = source.trim()) {
    const row = page
      .locator(".row")
      .filter({ hasText: new RegExp("^v" + version + " ·") });
    for (const [label, expected] of [
      ["원본 다운로드", source],
      ["정규 본문 다운로드", body],
    ]) {
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        row.getByRole("link", { name: label }).click(),
      ]);
      assert.deepEqual(
        await readFile(await download.path()),
        Buffer.from(expected),
      );
    }
  }
  await upload(first);
  await published.waitFor();
  await page.locator("#question").fill("영수증 제출 기한은 며칠인가요?");
  await send.click();
  await page.getByRole("link", { name: /출처 1/ }).click();
  await page
    .locator("blockquote")
    .filter({ hasText: "출장 종료 후 7일" })
    .waitFor();
  await link("대화").click();
  await upload(second);
  await page
    .getByRole("heading", { name: "기존 문서의 새 버전인가요?" })
    .waitFor();
  const pendingUrl = page.url();
  await page.reload();
  await page
    .getByRole("heading", { name: "기존 문서의 새 버전인가요?" })
    .waitFor();
  assert.equal(page.url(), pendingUrl);
  const comparison = page.locator(".diff");
  await comparison.getByText(/기존 문서.*7일입니다/).waitFor();
  await comparison.getByText(/첨부한 문서.*14일입니다/).waitFor();
  await button("기존 문서 교체").click();
  await published.waitFor();
  await link("문서 관리 열기").click();
  await link(filename).click();
  await downloads(1, first);
  await downloads(2, second);
  await link("현재 문서 삭제").click();
  await button("문서 삭제").click();
  await link("문서 이력").click();
  await page.getByText("문서 삭제", { exact: true }).waitFor();
  assert.equal(await link("원본 다운로드").count(), 0);
  await page
    .locator(".row")
    .filter({ hasText: /^v1 ·/ })
    .getByRole("link", { name: "복원 검토" })
    .click();
  await button("새 버전으로 복원").click();
  await published.waitFor();
  await link("문서 관리 열기").click();
  await link(filename).click();
  await page
    .locator(".row")
    .filter({ hasText: /^v3 ·/ })
    .getByText(/복원.*현재 공개/)
    .waitFor();
  await downloads(1, first);
  await downloads(2, second);
  await downloads(3, first);
  const before = "영수증 제출 기한은 출장 종료 후 7일입니다.";
  const after = "영수증 제출 기한은 출장 종료 후 21일입니다.";
  const revised = first.trim().replace(before, after);
  async function previewEdit() {
    await page
      .locator("#question")
      .fill(
        `edit ${filename}: Replace "${before}" with "${after}". Return the exact replacement sentence.`,
      );
    await send.click();
    const preview = page
      .locator("article")
      .filter({ has: button("새 버전으로 적용") });
    await preview.getByText("기준 v3", { exact: true }).waitFor();
    assert.equal(await preview.locator("del").textContent(), first.trim());
    assert.equal(await preview.locator("ins").textContent(), revised);
    return preview;
  }
  await link("대화").click();
  const cancelled = await previewEdit();
  await cancelled.getByRole("button", { name: "취소", exact: true }).click();
  await page.getByText("요청 취소", { exact: true }).waitFor();
  const accepted = await previewEdit();
  await accepted.getByRole("button", { name: "새 버전으로 적용" }).click();
  await published.waitFor();
  await link("문서 관리 열기").click();
  await link(filename).click();
  await page
    .locator(".row")
    .filter({ hasText: /^v4 ·/ })
    .getByText(/문구 수정.*현재 공개/)
    .waitFor();
  await downloads(3, first);
  await downloads(4, first, revised);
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
  const menu = button("메뉴 및 대화 기록");
  await menu.click();
  await button("새 대화").click();
  await page
    .getByRole("heading", { name: "어떤 문서를 찾아볼까요?" })
    .waitFor();
  await menu.click();
  await page
    .locator(".thread-list button")
    .filter({ hasText: "영수증 제출 기한은 며칠인가요?" })
    .click();
  await page.reload();
  await page
    .locator(".timeline .user")
    .filter({ hasText: "영수증 제출 기한은 며칠인가요?" })
    .first()
    .waitFor();
  assert.equal(await menu.getAttribute("aria-expanded"), "false");
  const composer = await page.locator(".composer").boundingBox();
  assert.ok(composer.y + composer.height <= 844);
  assert.deepEqual(errors, []);
  console.log(
    "Browser smoke passed: upload, publication, model answer, versioned citation, reloaded duplicate replacement, chat edit preview/cancel/apply, archive, historical restore, immutable downloads, settings.",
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
