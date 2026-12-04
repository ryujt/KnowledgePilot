import {
  all,
  get,
  put,
  remove,
  transaction,
  db,
  policy,
  now,
} from "./catalog-store.js";
import { terms } from "./retrieval.js";
const owned = (w, k, u) => all(w, k).filter((r) => r.owner === u.id);
export const profile = (w, user) =>
  get(w, "chat-profile", user.id) || {
    enabled: false,
    summary: "",
    topics: [],
    version: 1,
    last_updated_at: null,
    boundary: "",
    owner: user.id,
  };
export function eraseQuery(w, msg) {
  remove(w, "chat-message", msg.message_id);
  const thread = get(w, "chat-thread", msg.thread_id);
  if (thread?.title_query_id === msg.message_id)
    put(w, "chat-thread", msg.thread_id, {
      ...thread,
      title: "새 대화",
      title_query_id: null,
    });
  const p = profile(w, { id: msg.owner });
  put(w, "chat-profile", msg.owner, {
    ...p,
    summary: "",
    topics: [],
    checkpoint: null,
    last_updated_at: null,
    version: p.version + 1,
  });
}
export function maintain(w) {
  transaction(() => {
    const cutoff = Date.now() - policy(w).days * 86400000;
    for (const m of all(w, "chat-message")) {
      if (Date.parse(m.created_at) >= cutoff) continue;
      if (m.role === "user") eraseQuery(w, m);
      else {
        remove(w, "chat-message", m.message_id);
        for (const c of m.citations || [])
          remove(w, "chat-citation", c.citation_id);
        if (m.edit_id) remove(w, "chat-edit", m.edit_id);
      }
    }
    for (const p of all(w, "chat-profile").filter((p) => p.enabled))
      refreshProfile(w, p);
  });
}
function refreshProfile(w, p) {
  const questions = owned(w, "chat-message", { id: p.owner }).filter(
    (m) =>
      m.role === "user" &&
      (m.personalization_version === undefined
        ? m.created_at > p.boundary
        : m.personalization_version !== null &&
          m.personalization_version >= (p.minimum_query_version || 1)),
  );
  const latest = questions[0]?.message_id || null;
  if (latest === p.checkpoint && p.last_updated_at) return;
  const previous = questions.findIndex((m) => m.message_id === p.checkpoint);
  const fresh = previous < 0 ? questions : questions.slice(0, previous);
  const tokens = terms(fresh.map((m) => m.content).join(" "));
  // Only predefined subject and style labels may enter a profile.
  const topics = [
    "출장",
    "여비",
    "규정",
    "계약",
    "보안",
    "운영",
    "일정",
    "인사",
    "비용",
    "요약",
    "표",
    "목록",
  ].filter(
    (t) =>
      (previous >= 0 && p.topics.includes(t)) ||
      tokens.some((s) => s.startsWith(t)),
  );
  put(w, "chat-profile", p.owner, {
    ...p,
    topics,
    summary: topics.join(", "),
    checkpoint: latest,
    last_updated_at: now(),
    version: p.version + 1,
  });
}
export function maintainChat() {
  for (const { w } of db
    .prepare("SELECT DISTINCT w FROM records WHERE k='chat-message'")
    .all())
    maintain(w);
}
