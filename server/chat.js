import { canonicalJSON } from "./request-identity.js";
import express from "express";
import {
  all,
  get,
  put,
  transaction,
  db,
  fail,
  uuid,
  hash,
  now,
  operation,
  scope,
  listPublished,
  getVersion,
  applyEdit,
  recordUsage,
} from "./catalog-store.js";
import { canEdit, canRead, canRestore } from "./acl.js";
import { profile, eraseQuery, maintain } from "./chat-maintenance.js";
import { retrieve } from "./retrieval.js";
import { complete } from "./chat-llm.js";

const router = express.Router({ mergeParams: true });
export default router;
const noEvidence = "공개된 문서에서 답변을 뒷받침할 근거를 찾지 못했습니다.";
const inflight = new Map();
const owner = (w, kind, id, user) => {
  const value = get(w, kind, id);
  if (value?.owner !== user.id) fail(404, "항목을 찾을 수 없습니다.");
  return value;
};
const owned = (w, kind, user) =>
  all(w, kind).filter((row) => row.owner === user.id);
function publicMessage(w, user, id) {
  const m = owner(w, "chat-message", id, user);
  const { owner: ignored, dependencies, edit_id, ...rest } = m;
  try {
    for (const dep of dependencies || [])
      getVersion(w, user, dep.document_id, dep.version);
    if (edit_id) rest.edit = owner(w, "chat-edit", edit_id, user);
    if (rest.candidates) {
      const visible = new Set(listPublished(w, user).map((d) => d.document_id));
      rest.candidates = rest.candidates.filter((c) =>
        visible.has(c.document_id),
      );
    }
    return rest;
  } catch (e) {
    if (![403, 404, 410].includes(e.status)) throw e;
    return {
      message_id: id,
      role: m.role,
      thread_id: m.thread_id,
      created_at: m.created_at,
      content: "근거 문서를 열 수 없어 답변을 표시할 수 없습니다.",
      restricted: true,
      citations: [],
    };
  }
}
// Save only result identifiers so replay always passes through current authorization.
function change(path, method, prepare, render = (x) => x) {
  router[method](path, async (req, res) => {
    const w = req.params.w,
      user = req.user,
      body = req.body || {};
    const key = req.get("Idempotency-Key");
    if (!key) fail(400, "Idempotency-Key required");
    const action = JSON.stringify([w, user.id, method, req.path, key]);
    const fingerprint = hash(canonicalJSON(body));
    const replay = () => {
      const old = key && get(w, "chat-command", action);
      if (
        old &&
        old.fingerprint !== fingerprint &&
        (old.fingerprintVersion === 2 ||
          old.fingerprint !== hash(JSON.stringify(body)))
      )
        fail(409, "요청 키의 내용이 변경되었습니다.");
      return old;
    };
    let record = replay();
    if (!record) {
      const pending = key && inflight.get(action);
      if (pending && pending.fingerprint !== fingerprint)
        fail(409, "요청 키의 내용이 변경되었습니다.");
      if (pending) record = await pending.promise;
      else {
        const promise = (async () => {
          const commit = await prepare(w, user, body, req.params);
          return transaction(() => {
            const existing = replay();
            if (existing) return existing;
            const result = {
              fingerprint,
              fingerprintVersion: 2,
              value: commit(),
            };
            if (key) put(w, "chat-command", action, result);
            return result;
          });
        })();
        if (key) inflight.set(action, { fingerprint, promise });
        try {
          record = await promise;
        } catch (e) {
          if (e.chat_operation_id)
            stage(w, user, e.chat_operation_id, "failed");
          throw e;
        } finally {
          if (key) inflight.delete(action);
        }
      }
    }
    res.json(render(record.value, w, user));
  });
}
router.use((req, res, next) => {
  scope(req.params.w, req.user);
  res.set("Cache-Control", "no-store");
  next();
});
router.get("/threads", (req, res) =>
  res.json({ threads: owned(req.params.w, "chat-thread", req.user) }),
);
change(
  "/threads",
  "post",
  (w, user, b) => () => {
    const thread_id = uuid();
    put(w, "chat-thread", thread_id, {
      thread_id,
      title: String(b.title || "새 대화").slice(0, 160),
      owner: user.id,
      created_at: now(),
    });
    return thread_id;
  },
  (id, w, u) => ({ thread: owner(w, "chat-thread", id, u) }),
);
router.get("/threads/:id", (req, res) => {
  const { w, id } = req.params,
    u = req.user;
  maintain(w);
  const thread = owner(w, "chat-thread", id, u);
  res.json({
    thread,
    messages: owned(w, "chat-message", u)
      .filter((m) => m.thread_id === id)
      .reverse()
      .map((m) => publicMessage(w, u, m.message_id)),
  });
});
function stage(w, user, id, name) {
  transaction(() => {
    const op = get(w, "op", id) || {
      operation_id: id,
      kind: "chat",
      author: user.id,
      created_at: now(),
      attempt: 1,
      retryable: false,
    };
    operation(
      w,
      op,
      ["failed", "completed"].includes(name) ? name : "running",
      name,
    );
  });
}
function dependency(d) {
  return {
    document_id: d.document_id,
    version: d.version,
    generation: d.generation,
    epoch: d.epoch,
    acl_version: d.acl_version,
  };
}
function validate(w, u, deps) {
  const current = listPublished(w, u);
  for (const dep of deps) {
    const doc = current.find((d) => d.document_id === dep.document_id);
    if (!doc || Object.keys(dep).some((k) => doc[k] !== dep[k]))
      fail(409, "근거가 변경되었습니다. 다시 질문해 주세요.");
    getVersion(w, u, doc.document_id, doc.version);
  }
}
async function findEvidence(w, u, docs, question, p) {
  if (process.env.SEARCH_MODE === "external") {
    const { searchPublished } = await import("./external-search.js");
    const hits = await searchPublished(w, docs, question, 6);
    const evidence = hits.map((hit) => {
      const d = docs.find(
        (d) =>
          d.document_id === hit.document_id &&
          d.generation === hit.generation &&
          d.version === hit.version,
      );
      const c = d?.chunks.find((c) => c.chunk_id === hit.chunk_id);
      if (!c) fail(409, "검색 결과가 만료되었습니다.");
      return {
        ...dependency(d),
        ...c,
        title: d.title,
        text: c.text.slice(0, 3500),
      };
    });
    evidence.missing_routes = hits.missing_routes || [];
    return evidence;
  }
  return retrieve(docs, question, p.enabled ? p.topics : []);
}
change(
  "/threads/:id/messages",
  "post",
  async (w, user, b, { id }) => {
    owner(w, "chat-thread", id, user);
    const question = b.content?.trim?.();
    if (!question || question.length > 16000)
      fail(422, "질문은 1~16000자로 입력해 주세요.");
    const op = uuid(),
      p = profile(w, user),
      docs = listPublished(w, user);
    const editIntent =
      b.intent === "edit" ||
      /(?:수정|고쳐|바꿔|편집)(?:해|줘|해줘|\s*주)|^(?:edit|rewrite|update)\s/i.test(
        question,
      );
    let deps = [],
      citations = [],
      missing_routes = [],
      edit = null,
      candidates,
      occurrences,
      content = noEvidence;
    stage(w, user, op, "retrieving");
    try {
      if (editIntent) {
        const editable = docs.filter((d) => canEdit(user, d));
        const matches = editable.filter((d) =>
          b.document_id
            ? d.document_id === b.document_id
            : question.includes(d.title),
        );
        if (b.document_id && !matches.length)
          fail(404, "편집할 문서를 찾을 수 없습니다.");
        const target =
          matches.length === 1
            ? matches[0]
            : !matches.length && editable.length === 1
              ? editable[0]
              : null;
        if (!target) {
          candidates = (matches.length ? matches : editable).map(
            ({ document_id, title }) => ({ document_id, title }),
          );
          content = "편집할 문서를 선택해 주세요.";
        } else {
          const version = getVersion(
            w,
            user,
            target.document_id,
            target.version,
          );
          deps = [dependency(target)];
          if (target.current_version !== target.version)
            fail(409, "최신 문서의 색인 작업이 진행 중입니다.");
          const quoted = question.match(/["“‘']([^"”’'\n]{1,500})["”’']/u)?.[1];
          const needle =
            typeof b.target_text === "string" ? b.target_text : quoted;
          const choices = [];
          if (needle) {
            for (
              let i = version.text.indexOf(needle);
              i >= 0 && choices.length < 64;
              i = version.text.indexOf(needle, i + needle.length)
            ) {
              choices.push({
                document_id: target.document_id,
                base_version: target.version,
                start: i,
                end: i + needle.length,
                excerpt: version.text.slice(
                  Math.max(i - 40, 0),
                  i + needle.length + 40,
                ),
              });
            }
          }
          const selection =
            b.selection &&
            choices.find(
              (o) =>
                o.start === b.selection.start &&
                o.end === b.selection.end &&
                o.base_version === b.selection.base_version,
            );
          if (b.selection && !selection)
            fail(409, "선택한 구절이 변경되었습니다.");
          if (b.target_text && !choices.length)
            fail(409, "지정한 구절을 찾을 수 없습니다.");
          if (!selection && choices.length > 1) {
            occurrences = choices;
            content =
              "같은 구절이 여러 곳에 있습니다. 수정할 위치를 선택해 주세요.";
          } else {
            stage(w, user, op, "drafting");
            const fragment = selection || choices[0];
            const { text: replacement } = await complete(
              question,
              [
                {
                  text: fragment
                    ? version.text.slice(fragment.start, fragment.end)
                    : version.text,
                },
              ],
              true,
              [],
              user.id,
              w,
            );
            const text = fragment
              ? version.text.slice(0, fragment.start) +
                replacement +
                version.text.slice(fragment.end)
              : replacement;
            edit = {
              edit_id: uuid(),
              owner: user.id,
              document_id: target.document_id,
              base_version: target.version,
              before: version.text,
              after: text,
              status: "pending",
            };
            content = "편집 제안을 확인해 주세요.";
          }
        }
      } else {
        const followUp =
          /^(?:그럼|그러면|그 (?:문서|규정|내용)|앞서|위의|방금|what about|and (?:what|how|when)|in that case)\b/iu.test(
            question,
          ) ||
          /^(?:그럼|그러면|앞서|방금|그 문서|그 규정|그 내용)/u.test(question);
        const previous =
          followUp &&
          owned(w, "chat-message", user).find(
            (m) => m.thread_id === id && m.role === "user",
          );
        const searchText = previous
          ? previous.content.slice(0, 500) + " " + question
          : question;
        const evidence = await findEvidence(w, user, docs, searchText, p);
        missing_routes = evidence.missing_routes || [];
        deps = docs
          .filter((d) => evidence.some((c) => c.document_id === d.document_id))
          .map(dependency);
        validate(w, user, deps);
        if (evidence.length) {
          stage(w, user, op, "drafting");
          const out = await complete(
            previous
              ? {
                  previous_question: previous.content.slice(0, 500),
                  current_question: question,
                }
              : question,
            evidence,
            false,
            p.enabled ? p.topics : [],
            user.id,
            w,
          );
          if (out.sources.length) {
            content = out.answer;
            citations = [...new Set(out.sources)].map((n) => {
              const { document_id, version, title, chunk_id, locator, text } =
                evidence[n - 1];
              return {
                citation_id: uuid(),
                document_id,
                version,
                title,
                chunk_id,
                locator,
                text,
              };
            });
          }
        }
      }
    } catch (e) {
      stage(w, user, op, "failed");
      throw e;
    }
    return () => {
      try {
        validate(w, user, deps);
        if (profile(w, user).version !== p.version)
          fail(409, "개인화 설정이 변경되었습니다. 다시 질문해 주세요.");
      } catch (e) {
        e.chat_operation_id = op;
        throw e;
      }
      const thread = owner(w, "chat-thread", id, user);
      const userId = uuid(),
        answerId = uuid(),
        created_at = now(),
        base = { owner: user.id, thread_id: id, created_at };
      put(w, "chat-message", userId, {
        ...base,
        message_id: userId,
        role: "user",
        personalization_version: p.enabled ? p.version : null,
        content: question,
      });
      for (const c of citations)
        put(w, "chat-citation", c.citation_id, {
          ...c,
          owner: user.id,
          answer_id: answerId,
        });
      if (edit) put(w, "chat-edit", edit.edit_id, edit);
      put(w, "chat-message", answerId, {
        ...base,
        message_id: answerId,
        role: "assistant",
        content,
        dependencies: deps,
        missing_routes,
        candidates,
        occurrences,
        edit_id: edit?.edit_id,
        operation_id: op,
        profile_version: p.enabled ? p.version : null,
        retrieval_version: "rrf-60-v1",
        citations: citations.map(({ text, ...c }) => c),
      });
      for (const d of new Set(citations.map((c) => c.document_id)))
        recordUsage(w, user, d, "citation", answerId);
      if (thread.title === "새 대화")
        put(w, "chat-thread", id, {
          ...thread,
          title: question.slice(0, 60),
          title_query_id: userId,
        });
      stage(w, user, op, "completed");
      return answerId;
    };
  },
  (id, w, u) => ({ message: publicMessage(w, u, id) }),
);
for (const action of ["apply", "cancel"])
  change(
    "/edits/:id/" + action,
    "post",
    (w, u, b, { id }) =>
      () => {
        const e = owner(w, "chat-edit", id, u);
        getVersion(w, u, e.document_id, e.base_version);
        if (e.status !== "pending") fail(409, "이미 처리된 제안입니다.");
        const result =
          action === "apply"
            ? applyEdit(w, u, e.document_id, e.base_version, e.after)
            : {};
        e.status = action === "apply" ? "applied" : "cancelled";
        put(w, "chat-edit", id, e);
        return { status: e.status, ...result, edit_id: id };
      },
    (result, w, u) => {
      const edit = owner(w, "chat-edit", result.edit_id, u);
      getVersion(w, u, edit.document_id, edit.base_version);
      return result;
    },
  );
router.get("/citations/:id", (req, res) => {
  const { w, id } = req.params,
    u = req.user;
  const c = owner(w, "chat-citation", id, u);
  getVersion(w, u, c.document_id, c.version);
  const m = publicMessage(w, u, c.answer_id);
  if (m.restricted) fail(404, "근거를 열 수 없습니다.");
  recordUsage(
    w,
    u,
    c.document_id,
    "view",
    req.get("Idempotency-Key") || req.query.event_id || uuid(),
  );
  const { owner: ignored, ...citation } = c;
  res.json({ citation });
});
router.get("/me/queries", (req, res) => {
  maintain(req.params.w);
  res.json({
    queries: owned(req.params.w, "chat-message", req.user)
      .filter((m) => m.role === "user")
      .map((m) => ({
        query_id: m.message_id,
        thread_id: m.thread_id,
        content: m.content,
        created_at: m.created_at,
      })),
  });
});
change("/me/queries/:id", "delete", (w, u, b, { id }) => () => {
  const q = owner(w, "chat-message", id, u);
  if (q.role !== "user") fail(404, "질문을 찾을 수 없습니다.");
  eraseQuery(w, q);
  return { deleted: true };
});
router.get("/me/personalization", (req, res) =>
  res.json(profile(req.params.w, req.user)),
);
change(
  "/me/personalization",
  "patch",
  (w, u, b) => () => {
    if (typeof b.enabled !== "boolean" && b.reset !== true)
      fail(422, "설정을 확인해 주세요.");
    const p = profile(w, u);
    const enabling = !p.enabled && b.enabled === true;
    p.enabled = b.enabled ?? p.enabled;
    if (b.reset || !p.enabled || enabling)
      Object.assign(p, {
        topics: [],
        summary: "",
        boundary: now(),
        minimum_query_version: p.version + 1,
        checkpoint: null,
        last_updated_at: null,
      });
    p.version++;
    put(w, "chat-profile", u.id, p);
    return u.id;
  },
  (_, w, u) => profile(w, u),
);
router.get("/events", (req, res) => {
  const { w } = req.params,
    u = req.user;
  let seq = Number(req.get("Last-Event-ID") || req.query.last_event_id || 0);
  if (!Number.isSafeInteger(seq) || seq < 0)
    fail(400, "잘못된 이벤트 순번입니다.");
  res.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();
  // Limit replay per subscriber even when the operations audit is retained longer.
  const latest = Number(
    db
      .prepare("SELECT MAX(seq) AS seq FROM events WHERE w=? AND user=?")
      .get(w, u.id).seq || 0,
  );
  const edge = db
    .prepare(
      "SELECT seq FROM events WHERE w=? AND user=? ORDER BY seq DESC LIMIT 1 OFFSET 1000",
    )
    .get(w, u.id);
  if (seq > latest || (edge && seq < Number(edge.seq))) {
    const reason = seq > latest ? "cursor_ahead" : "cursor_expired";
    seq = seq > latest ? latest : Number(edge.seq);
    res.write(
      "id: " +
        seq +
        "\nevent: reset\ndata: " +
        JSON.stringify({ reason, refresh: "/operations" }) +
        "\n\n",
    );
  }
  let heartbeat = 0;
  function poll() {
    if (res.writableNeedDrain) return;
    const rows = db
      .prepare(
        "SELECT seq,operation_id,stage,at FROM events WHERE w=? AND user=? AND seq>? ORDER BY seq LIMIT 100",
      )
      .all(w, u.id, seq);
    for (const row of rows) {
      seq = row.seq;
      const op = get(w, "op", row.operation_id);
      if (!op || op.author !== u.id) continue;
      if (op.document_id) {
        const doc = get(w, "doc", op.document_id);
        if (
          !canRead(u, doc) ||
          (doc.lifecycle !== "active" && !canRestore(u, doc))
        )
          continue;
      }
      if (
        !res.write(
          "id: " +
            seq +
            "\nevent: stage\ndata: " +
            JSON.stringify({ ...row, status: row.stage }) +
            "\n\n",
        )
      )
        break;
    }
    if (++heartbeat % 30 === 0) res.write(": heartbeat\n\n");
  }
  poll();
  const timer = setInterval(() => {
    try {
      poll();
    } catch {
      res.end();
    }
  }, 500);
  res.on("close", () => clearInterval(timer));
});
