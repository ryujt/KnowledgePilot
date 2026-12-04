import { canonicalJSON } from "./request-identity.js";
import { Router } from "express";
import { document, get, put, transaction, fail } from "./catalog-store.js";

const router = Router({ mergeParams: true });
router.patch("/documents/:id/acl", (req, res) => {
  if (req.user.role !== "admin") return res.sendStatus(403);
  const { acl, expected_acl_version } = req.body || {};
  if (
    acl !== null &&
    (typeof acl !== "object" ||
      Array.isArray(acl) ||
      Object.values(acl).some(
        (v) => !["reader", "editor", "restorer"].includes(v),
      ))
  ) {
    return res.status(400).json({ error: "올바른 문서 권한을 지정하세요." });
  }
  if (!Number.isSafeInteger(expected_acl_version)) return res.sendStatus(400);
  const key = req.get("Idempotency-Key");
  if (!key) return res.status(400).json({ error: "요청 식별자가 필요합니다." });
  const w = req.params.w,
    d = req.params.id;
  const result = transaction(() => {
    const ref = JSON.stringify([req.user.id, d, key]);
    const signature = canonicalJSON([acl, expected_acl_version]);
    const previous = get(w, "acl-request", ref);
    if (previous) {
      if (canonicalJSON(JSON.parse(previous.signature)) !== signature)
        fail(409, "요청 내용이 달라졌습니다.");
      return previous.result;
    }
    const doc = document(w, d);
    if ((doc.acl_version || 0) !== expected_acl_version)
      fail(409, "문서 권한이 변경되었습니다.");
    doc.acl = acl;
    doc.acl_version = expected_acl_version + 1;
    put(w, "doc", d, doc);
    const result = { document_id: d, acl_version: doc.acl_version, acl };
    put(w, "acl-request", ref, {
      signature,
      result,
      at: new Date().toISOString(),
    });
    return result;
  });
  res.json(result);
});
export default router;
