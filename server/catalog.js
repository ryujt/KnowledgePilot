import { canonicalJSON } from "./request-identity.js";
import express from "express";
import multer from "multer";
import { basename } from "node:path";
import { canRead, canEdit, canRestore, canCreate } from "./acl.js";
import {
  db,
  get,
  all,
  put,
  uuid,
  now,
  hash,
  transaction,
  scope,
  fail,
  operation,
  newOp,
  document,
  version,
  policy,
  queueIndex,
  retire,
  blob,
  commitVersion,
  recordUsage,
} from "./catalog-store.js";
import {
  candidates,
  acceptUpload,
  cleanupIndex,
  storageStatus,
} from "./worker.js";

const router = express.Router({ mergeParams: true });
const receive = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024, files: 1, fields: 4, fieldSize: 65536 },
}).single("file");
router.use((req, res, next) => {
  scope(req.params.w, req.user);
  next();
});
function write(handler) {
  return (req, res) => {
    const w = req.params.w,
      user = req.user,
      body = req.body || {};
    const response = transaction(() => {
      const key = req.get("Idempotency-Key");
      if (!key) fail(400, "Idempotency-Key required");
      const payload = [
        body,
        req.file?.originalname,
        req.file && hash(req.file.buffer),
      ];
      const fingerprint = hash(canonicalJSON(payload));
      const id = JSON.stringify([user.id, req.method, req.path, key]);
      const prior = key && get(w, "request", id);
      if (prior) {
        if (prior.data?.document_id) allowed(w, user, prior.data.document_id);
        if (prior.data?.upload_id) own(w, user, "upload", prior.data.upload_id);
        if (prior.data?.operation_id)
          own(w, user, "op", prior.data.operation_id);
        if (
          prior.fingerprint !== fingerprint &&
          (prior.fingerprintVersion === 2 ||
            prior.fingerprint !== hash(JSON.stringify(payload)))
        )
          fail(409, "Idempotency key already used for another request");
        if (user.role !== "admin" && prior.data?.acl) delete prior.data.acl;
        return prior;
      }
      const [status, data] = handler(w, user, body, req);
      const result = { status, data, fingerprint, fingerprintVersion: 2 };
      if (key) put(w, "request", id, result);
      return result;
    });
    res.status(response.status).json(response.data);
  };
}
function catalogVisible(user, doc) {
  return (
    canRead(user, doc) && (doc.lifecycle === "active" || canRestore(user, doc))
  );
}
function allowed(w, user, id, check = canRead) {
  const doc = document(w, id);
  if (!catalogVisible(user, doc)) fail(404, "Document unavailable");
  if (!check(user, doc)) fail(403, "Permission denied");
  return doc;
}
function expected(doc, b) {
  if (
    Number(b.expected_version) !== doc.current_version ||
    (b.expected_epoch != null && Number(b.expected_epoch) !== doc.epoch)
  )
    fail(409, "Document version or lifecycle changed");
}
function own(w, user, k, id) {
  const item = get(w, k, id);
  if (
    !item ||
    item.author !== user.id ||
    (item.document_id && !catalogVisible(user, document(w, item.document_id)))
  )
    fail(404, "Item unavailable");
  return item;
}
function uploadView(w, user, u) {
  const { text, source_blob, actor, ...view } = u;
  view.candidates = (
    u.status === "awaiting_decision"
      ? candidates(w, { ...u, actor: user })
      : view.candidates || []
  )
    .filter((c) => {
      const d = document(w, c.document_id);
      return canRead(user, d) && d.lifecycle === "active";
    })
    .map((c) => ({
      ...c,
      can_replace: canEdit(user, document(w, c.document_id)),
    }));
  return view;
}
router.post(
  "/uploads",
  receive,
  write((w, user, b, req) => {
    if (!canCreate(user)) fail(403, "Upload denied");
    if (!req.file) fail(400, "Select a file");
    const bytes = req.file.buffer,
      source_blob = hash(bytes),
      upload_id = uuid();
    const raw = req.file.originalname;
    const decoded = Buffer.from(raw, "latin1").toString("utf8");
    const filename = basename(decoded.includes("\ufffd") ? raw : decoded);
    db.prepare(
      "INSERT INTO blobs(w,id,bytes) VALUES(?,?,?) ON CONFLICT(w,id) DO NOTHING",
    ).run(w, source_blob, bytes);
    const op = newOp(w, user, { kind: "analyze", upload_id });
    put(w, "upload", upload_id, {
      upload_id,
      author: user.id,
      actor: user,
      filename,
      description: b.description || "",
      thread_id: b.thread_id || null,
      hash: source_blob,
      source_blob,
      size: bytes.length,
      status: "queued",
      operation_id: op.operation_id,
      created_at: now(),
      expires_at: new Date(Date.now() + 86400000).toISOString(),
    });
    return [
      202,
      { upload_id, operation_id: op.operation_id, status: "queued" },
    ];
  }),
);
router.get("/uploads", (req, res) =>
  res.json({
    uploads: all(req.params.w, "upload")
      .filter(
        (u) =>
          u.author === req.user.id &&
          (!u.document_id ||
            catalogVisible(req.user, document(req.params.w, u.document_id))),
      )
      .map((u) => uploadView(req.params.w, req.user, u)),
  }),
);
router.get("/uploads/:id", (req, res) =>
  res.json(
    uploadView(
      req.params.w,
      req.user,
      own(req.params.w, req.user, "upload", req.params.id),
    ),
  ),
);
router.post(
  "/uploads/:id/decision",
  write((w, user, b, req) => {
    const u = own(w, user, "upload", req.params.id),
      op = own(w, user, "op", u.operation_id);
    if (Date.parse(u.expires_at) <= Date.now() || u.status === "expired")
      fail(410, "Decision expired");
    if (u.status !== "awaiting_decision")
      fail(409, "Decision already finalized");
    if (b.decision === "cancel") {
      put(w, "upload", u.upload_id, {
        ...u,
        status: "cancelled",
        text: undefined,
        source_blob: undefined,
        candidates: [],
      });
      return [200, operation(w, op, "cancelled")];
    }
    u.actor = user;
    let target;
    if (b.decision === "replace") {
      target = allowed(w, user, b.target_document_id || b.document_id, canEdit);
      if (
        target.lifecycle !== "active" ||
        !candidates(w, u).some(
          (c) =>
            c.document_id === target.document_id &&
            c.version === Number(b.expected_version),
        )
      )
        fail(409, "Review latest candidates");
      expected(target, b);
    } else if (b.decision !== "keep_both") fail(400, "Invalid decision");
    return [202, acceptUpload(w, u, op, target)];
  }),
);
router.get("/operations", (req, res) =>
  res.json({
    operations: all(req.params.w, "op").filter(
      (op) =>
        op.author === req.user.id &&
        (!op.document_id ||
          catalogVisible(req.user, document(req.params.w, op.document_id))),
    ),
  }),
);
router.get("/operations/:id", (req, res) =>
  res.json(own(req.params.w, req.user, "op", req.params.id)),
);
router.post(
  "/operations/:id/retry",
  write((w, user, b, req) => {
    const op = own(w, user, "op", req.params.id);
    if (op.status !== "failed" || !op.retryable)
      fail(409, "Operation cannot be retried");
    if (op.document_id) {
      const doc = allowed(w, user, op.document_id, canEdit);
      if (op.kind === "index") {
        if (
          doc.desired_generation !== op.generation ||
          doc.lifecycle !== "active"
        )
          fail(409, "Operation superseded");
        return [202, queueIndex(w, user, doc)];
      }
    }
    op.attempt++;
    delete op.error;
    op.next_at = 0;
    return [202, operation(w, op, "queued")];
  }),
);
const visible = (w, user) =>
  all(w, "doc").filter((d) => catalogVisible(user, d));
function summary(w, user, d) {
  const item = version(w, d.document_id, d.current_version);
  const { acl, ...fields } = d;
  return {
    ...fields,
    ...(user.role === "admin" ? { acl } : {}),
    published_version: d.published_generation
      ? get(w, "index", d.published_generation)?.version
      : null,
    can_edit: canEdit(user, d),
    can_restore: canRestore(user, d) && item.text != null,
    restorable: item.text != null,
    status:
      d.lifecycle === "deleted"
        ? "deleted"
        : d.published_generation === d.desired_generation
          ? "published"
          : "indexing",
  };
}
router.get("/documents", (req, res) =>
  res.json({
    documents: visible(req.params.w, req.user).map((d) =>
      summary(req.params.w, req.user, d),
    ),
  }),
);
router.get("/documents/:id", (req, res) => {
  const w = req.params.w;
  res.json(summary(w, req.user, allowed(w, req.user, req.params.id)));
});
router.get("/documents/:id/versions", (req, res) => {
  const w = req.params.w,
    d = allowed(w, req.user, req.params.id);
  const versions = all(w, "version")
    .filter((v) => v.document_id === d.document_id)
    .map(({ text, source_blob, ...v }) => ({
      ...v,
      restorable: text != null,
      can_restore: text != null && canRestore(req.user, d),
    }));
  res.json({
    versions,
    events: all(w, "audit").filter((e) => e.document_id === d.document_id),
  });
});
router.get(
  ["/documents/:id/download", "/documents/:id/versions/:v/download"],
  (req, res) => {
    const w = req.params.w,
      d = allowed(w, req.user, req.params.id);
    if (d.lifecycle !== "active") fail(404, "Document unavailable");
    const v = version(
      w,
      d.document_id,
      req.params.v || req.query.version || d.current_version,
    );
    if (v.text == null) fail(410, "Content expired");
    const original =
      (req.query.format || req.query.type || "original") === "original";
    const bytes = original ? blob(w, v.source_blob) : Buffer.from(v.text);
    if (!bytes) fail(410, "Source unavailable");
    recordUsage(
      w,
      req.user,
      d.document_id,
      "view",
      req.get("Idempotency-Key") || uuid(),
    );
    res
      .attachment(original ? v.filename : v.filename + ".md")
      .send(Buffer.from(bytes));
  },
);
router.delete(
  "/documents/:id",
  write((w, user, b, req) => {
    const d = allowed(w, user, req.params.id, canEdit);
    expected(d, b);
    if (d.lifecycle !== "active") fail(409, "Document already deleted");
    const job =
      cleanupIndex(w, user, d.document_id, d.published_generation) ||
      newOp(w, user, {
        kind: "cleanup",
        document_id: d.document_id,
        generation: null,
      });
    retire(w, d.document_id, d.current_version);
    Object.assign(d, {
      lifecycle: "deleted",
      epoch: d.epoch + 1,
      published_generation: null,
      desired_generation: null,
      published_since: null,
      updated_at: now(),
    });
    put(w, "doc", d.document_id, d);
    put(w, "audit", uuid(), {
      document_id: d.document_id,
      version: d.current_version,
      reason: "delete",
      author: user.id,
      at: now(),
    });
    return [200, { ...summary(w, user, d), operation_id: job.operation_id }];
  }),
);
router.post(
  "/documents/:id/restore",
  write((w, user, b, req) => {
    const d = allowed(w, user, req.params.id, canRestore);
    expected(d, b);
    if (Number(b.expected_epoch) !== d.epoch)
      fail(409, "Review current catalog state");
    const v = version(w, d.document_id, b.version ?? b.restore_version);
    if (v.text == null) fail(410, "Content expired");
    d.epoch++;
    return [
      202,
      commitVersion(w, user, d, {
        source_blob: v.source_blob,
        filename: v.filename,
        format: v.format,
        hash: v.hash,
        text: v.text,
        reason: "restore",
        restored_from_v: v.version,
      }),
    ];
  }),
);
router.post(
  "/documents/:id/reindex",
  write((w, user, b, req) => {
    const d = allowed(w, user, req.params.id, canEdit);
    if (d.lifecycle !== "active") fail(409, "Document deleted");
    return [202, queueIndex(w, user, d)];
  }),
);
router.get("/usage/documents", (req, res) => {
  const w = req.params.w,
    days = Number(req.query.days || 30);
  if (!Number.isInteger(days) || days < 1 || days > 3650)
    fail(400, "Invalid observation window");
  const start = Date.now() - days * 86400000;
  const events = all(w, "usage").filter((e) => Date.parse(e.at) >= start);
  const documents = visible(w, req.user)
    .filter((d) => d.lifecycle === "active")
    .map((d) => {
      const rows = events.filter((e) => e.document_id === d.document_id),
        citations = rows.filter((e) => e.kind === "citation");
      const observed = Date.parse(d.published_since) <= start;
      return {
        ...summary(w, req.user, d),
        citation_count: citations.length,
        view_count: rows.filter((e) => e.kind === "view").length,
        last_cited_at: citations[0]?.at || null,
        unused: observed && !rows.length,
        observation_sufficient: observed,
      };
    })
    .sort(
      (a, b) =>
        b.citation_count - a.citation_count ||
        (b.last_cited_at || "").localeCompare(a.last_cited_at || ""),
    );
  res.json({ documents, days, updated_at: now() });
});
router.get("/retention-policy", (req, res) =>
  res.json({
    ...policy(req.params.w),
    storage: storageStatus(),
    last_run: get(req.params.w, "retention-run", "latest"),
  }),
);
router.patch(
  "/retention-policy",
  write((w, user, b) => {
    if (user.role !== "admin") fail(403, "Admin access required");
    const prev = policy(w),
      p = { ...prev };
    if (b.expected_version != null && b.expected_version !== p.version)
      fail(409, "Policy version changed");
    for (const k of ["days", "minimum", "low", "target", "pressure"])
      if (k in b) p[k] = b[k];
    if (
      typeof p.pressure !== "boolean" ||
      !["days", "minimum", "low", "target"].every(
        (k) => Number.isInteger(p[k]) && p[k] >= 1,
      ) ||
      p.days > 3650 ||
      p.low >= p.target ||
      p.target > 99 ||
      (p.pressure && p.minimum > p.days)
    )
      fail(400, "Invalid retention policy");
    p.version++;
    p.author = user.id;
    p.updated_at = now();
    put(w, "policy_history", String(p.version), p);
    return [200, put(w, "policy", "settings", p)];
  }),
);
router.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err.status || (err instanceof multer.MulterError ? 413 : 500);
  res
    .status(status)
    .json({ error: status === 500 ? "Catalog operation failed" : err.message });
  if (status === 500) console.error(err);
});
export default router;
