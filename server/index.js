import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import catalog from "./catalog.js";
import chat from "./chat.js";
import acl from "./acl-router.js";
import { registerSession } from "./session.js";

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "2mb" }));
registerSession(app);
app.use("/api/workspaces/:w", acl, catalog, chat);
app.use("/api", (_req, res) =>
  res.status(404).json({ error: "API 경로를 찾을 수 없습니다." }),
);
const dist = fileURLToPath(new URL("../client/dist/", import.meta.url));
app.use(express.static(dist));
app.get("/{*path}", (_req, res) => res.sendFile(path.join(dist, "index.html")));
app.use((error, _req, res, next) => {
  if (res.headersSent) return next(error);
  const status = Number(error.status || 500);
  res
    .status(status)
    .json({
      error: status < 500 ? error.message : "요청을 처리할 수 없습니다.",
    });
});
const port = Number(process.env.PORT || 4317);
const host = process.env.BIND_HOST || "127.0.0.1";
const server = app.listen(port, host, () => {
  console.log(
    "KnowledgePilot listening on http://" + host + ":" + server.address().port,
  );
});
