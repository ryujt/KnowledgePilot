import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

const sessions = new Map();
const local = {
  id: "local-owner",
  role: "admin",
  workspaceId: "local",
  name: "로컬 관리자",
};
const accounts = process.env.KP_ACCOUNTS
  ? JSON.parse(process.env.KP_ACCOUNTS)
  : null;
const digest = (value) => createHash("sha256").update(value).digest();
const localHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function registerSession(app) {
  app.use((req, res, next) => {
    // Reject DNS rebinding and cross-origin commands on the local desktop service.
    if (!accounts && !localHosts.has(req.hostname)) return res.sendStatus(403);
    if (
      req.headers.origin &&
      req.headers.origin !== req.protocol + "://" + req.get("host")
    ) {
      return res.sendStatus(403);
    }
    const token = req.headers.cookie?.match(
      /(?:^|;\s*)kp_session=([a-f0-9]{64})(?:;|$)/,
    )?.[1];
    const session = sessions.get(token);
    if (session && session.until > Date.now()) req.user = session.user;
    else if (token) sessions.delete(token);
    next();
  });
  app.get("/api/session", (req, res) => {
    let user = req.user;
    if (!user && accounts) {
      const [id, ...parts] = Buffer.from(
        (req.get("authorization") || "").replace(/^Basic /i, ""),
        "base64",
      )
        .toString()
        .split(":");
      const account = accounts.find(
        (a) =>
          a.id === id &&
          a.password &&
          timingSafeEqual(digest(a.password), digest(parts.join(":"))),
      );
      if (!account)
        return res
          .set("WWW-Authenticate", 'Basic realm="KnowledgePilot"')
          .sendStatus(401);
      user = {
        id,
        name: account.name || id,
        role: account.role,
        workspaceId: account.workspaceId || "local",
      };
    }
    user ||= local;
    if (!req.user) {
      const token = randomBytes(32).toString("hex");
      for (const [key, session] of sessions)
        if (session.until <= Date.now()) sessions.delete(key);
      sessions.set(token, { user, until: Date.now() + 86400000 });
      res.cookie("kp_session", token, {
        httpOnly: true,
        sameSite: "strict",
        secure: req.secure,
        maxAge: 86400000,
      });
    }
    res
      .set("Cache-Control", "no-store")
      .json({
        user,
        workspace: { id: user.workspaceId, name: "KnowledgePilot" },
        model: process.env.OLLAMA_MODEL,
        model_base_url: process.env.OLLAMA_BASE_URL,
      });
  });
  app.use("/api/workspaces/:w", (req, res, next) => {
    if (!req.user)
      return res.status(401).json({ error: "세션을 다시 연결해 주세요." });
    if (req.params.w !== req.user.workspaceId) return res.sendStatus(404);
    next();
  });
}
