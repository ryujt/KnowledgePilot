const paths = {
  compass: '<circle cx="12" cy="12" r="9"/><path d="m16 7-2.5 6.5L7 17l3-7z"/>',
  chat: '<path d="M21 11a8 8 0 0 1-8 8H8l-5 3 1.4-5.4A8 8 0 0 1 3 11a9 9 0 0 1 18 0Z"/>',
  library:
    '<path d="M3 6a1 1 0 0 1 1-1h6l2 2h8a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1Z"/>',
  settings:
    '<path d="m9 4 1-2h4l1 2 2 1 2 .1 2 3-1 2v3l1 2-2 3-2 .1-2 1-1 2h-4l-1-2-2-1-2-.1-2-3 1-2v-3L3 8l2-3L7 5Z"/><circle cx="12" cy="11.5" r="3"/>',
  flag: '<path d="M5 21V4c5-4 9 4 15 0l-2 6 2 4c-6 4-10-4-15 0"/>',
  route:
    '<circle cx="5" cy="17" r="2"/><circle cx="19" cy="6" r="2"/><path d="M5 15v-3a3 3 0 0 1 3-3h5a3 3 0 0 1 0 6h-2a3 3 0 0 0 0 6h5a3 3 0 0 0 3-3V8"/>',
  add: '<path d="M12 5v14M5 12h14"/>',
  panel: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/>',
  workspace:
    '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  arrow: '<path d="M4 12h15m-5-5 5 5-5 5"/>',
  northeast: '<path d="M6 18 18 6M7 6h11v11"/>',
  up: '<path d="M12 19V5m-6 6 6-6 6 6"/>',
  next: '<path d="m9 5 7 7-7 7"/>',
  clip: '<path d="m8 14 7-7a3 3 0 0 1 4 4L9 21a5 5 0 0 1-7-7L13 3a3 3 0 0 1 4.5 0"/>',
  file: '<path d="M5 3h9l5 5v13H5zM14 3v6h5M8 13h8m-8 4h6"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  search: '<circle cx="10" cy="10" r="6"/><path d="m15 15 6 6"/>',
  book: '<path d="M12 5c-3-2-6-2-10-1v15c4-1 7-1 10 1 3-2 6-2 10-1V4c-4-1-7-1-10 1Zm0 0v15"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
};
function icon(name, size = 18) {
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg>`;
}
function esc(value) {
  return String(value).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
}
const $ = (selector) => document.querySelector(selector);
const storageKey = "knowledgepilot.prototype.v1";
let state;
try {
  state = JSON.parse(localStorage.getItem(storageKey));
} catch {}
state ||= initialState();
const main = $("#content"),
  dialog = $("#detail");
let query = "",
  draft = "",
  attachment = null,
  feedbackTimer,
  modalOrigin;
const activeDocs = () => state.docs.filter((d) => !d.archived);
const currentVersion = (doc) => doc.versions.at(-1);
const today = () => new Intl.DateTimeFormat("sv-SE").format(new Date());
const formatDate = (date) => date.replaceAll("-", ". ");
const makeId = () => crypto.randomUUID();
function save() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(state));
  } catch {
    notify("브라우저 저장 공간이 부족해 이번 변경은 현재 화면에만 유지됩니다.");
  }
}
function notify(message) {
  clearTimeout(feedbackTimer);
  $("#feedback").textContent = message;
  feedbackTimer = setTimeout(() => ($("#feedback").textContent = ""), 3800);
}
function route() {
  const [page, id] = location.hash.slice(1).split("/");
  return {
    page: ["chat", "library", "settings"].includes(page) ? page : "chat",
    id,
  };
}
function navigate(hash) {
  if (location.hash === "#" + hash) render();
  else location.hash = hash;
}
const names = { chat: "지식 대화", library: "문서 관리", settings: "설정" };
function sidebar(page, id) {
  const nav = Object.entries(names)
    .map(
      ([key, name]) =>
        `<a class="nav-item ${key === page ? "selected" : ""}" href="#${key}" ${key === page ? 'aria-current="page"' : ""}>${icon(key)}${name}</a>`,
    )
    .join("");
  $("#sidebar").innerHTML =
    `<div class="rail-top"><a href="#chat" class="brand"><span class="logo">${icon("compass", 24)}</span>KnowledgePilot</a><button class="icon mobile" data-action="menu" aria-label="메뉴 닫기">${icon("close")}</button></div>
    <button class="new-chat" data-action="new">${icon("add")}새 대화</button>
    <nav aria-label="주 메뉴"><div class="rail-label">워크스페이스</div>${nav}</nav>
    <section class="history"><div class="rail-label">최근 대화</div>${state.threads.map((t) => `<a href="#chat/${t.id}" class="history-item ${id === t.id ? "current" : ""}">${icon("chat", 15)}<span>${esc(t.title)}</span></a>`).join("") || '<p class="muted">아직 대화가 없습니다.</p>'}</section>
    <a class="profile" href="#settings"><span class="avatar">서</span><span><strong>서지안</strong><small>워크스페이스 관리자</small></span>${icon("settings", 17)}</a>`;
}
function topbar(page) {
  $("#topbar").innerHTML =
    `<div class="crumb"><button class="icon mobile" aria-label="메뉴 열기" aria-controls="sidebar" data-action="menu">${icon("panel")}</button><span class="desk">${icon("workspace", 15)}</span><span>팀 워크스페이스</span><i>/</i><b>${names[page]}</b></div><span class="online"><i></i>브라우저에 저장</span>`;
}
function composer() {
  return `<form id="composer"><label class="sr" for="question">문서에 대해 질문하기</label><textarea rows="2" id="question" maxlength="2000" placeholder="팀 문서에 대해 질문하세요…">${esc(draft)}</textarea>
  <div class="compose-tools"><label class="attach">${icon("clip", 16)}문서 첨부<input id="upload" type="file" accept=".txt,.md,text/plain,text/markdown"></label>
  <button type="button" id="attached" data-action="detach" ${attachment ? "" : "hidden"}>${attachment ? esc(attachment.name) : ""} ×</button><button type="submit" class="send" aria-label="전송" ${draft.trim() || attachment ? "" : "disabled"}>${icon("up", 19)}</button></div></form>`;
}
function fileIcon(type) {
  return `<span class="file-icon ${type === "PDF" ? "pdf" : type === "DOCX" ? "docx" : "md"}">${icon("file", 22)}</span>`;
}
function rows(docs) {
  return (
    docs
      .map(
        (
          d,
        ) => `<button class="doc-row" data-action="document" data-id="${d.id}">
    ${fileIcon(d.type)}<span class="doc-info"><strong>${esc(d.name)}</strong><small>${esc(d.type)}<i>·</i>${esc(d.team)}</small></span>
    <span class="row-date">${formatDate(currentVersion(d).date)}</span>${icon("next", 15)}</button>`,
      )
      .join("") || '<div class="empty">표시할 문서가 없습니다.</div>'
  );
}
function home() {
  const docs = activeDocs();
  return `<section class="hero"><canvas id="atlas" aria-hidden="true"></canvas><div class="hero-copy"><span class="eyeline"><i></i>검색 가능한 문서 ${docs.length}개</span>
    <h1>무엇이 궁금한가요?</h1><p>팀 문서에서 답을 찾고, 출처까지 확인하세요.</p></div></section>
    ${composer()}
    <section class="suggest"><div class="section-head"><h2>추천 질문</h2></div><div class="suggestions">${
      prompts
        .filter((p) => docs.some((d) => d.id === p.id))
        .map(
          (p) =>
            `<button data-action="prompt" data-id="${p.id}" class="prompt"><span class="prompt-top"><span class="tile ${p.color}">${icon(p.icon, 18)}</span>${icon("northeast", 14)}</span><b>${p.title}</b><span class="prompt-q">${p.question}</span></button>`,
        )
        .join("") || '<p class="muted">문서를 첨부해 대화를 시작하세요.</p>'
    }</div></section>
    <section><div class="section-head"><h2>최근 문서</h2><a href="#library">전체 보기 ${icon("arrow", 15)}</a></div><div class="doc-list">${rows(sorted(docs).slice(0, 3))}</div></section>`;
}
function sorted(docs) {
  return [...docs].sort((a, b) =>
    currentVersion(b).date.localeCompare(currentVersion(a).date),
  );
}
function conversation(thread) {
  return `<div class="page-heading"><h1>${esc(thread.title)}</h1></div>
    <div class="messages">${thread.messages.map((m) => `<article><div class="user-message">${esc(m.question)}</div><div class="answer-label"><span class="mini-logo">${icon("compass", 17)}</span>KnowledgePilot</div><p class="answer">${esc(m.answer)}</p>${m.docId ? `<button class="source" data-action="source" data-id="${m.docId}" data-version="${m.version}">${icon("book", 16)}${esc(state.docs.find((d) => d.id === m.docId)?.name || "문서")} · v${m.version}${icon("next", 14)}</button>` : ""}</article>`).join("")}</div>${composer()}`;
}
function library(archived) {
  const list = state.docs.filter((d) => d.archived === archived);
  return `<div class="page-heading"><h1>문서 관리</h1><p>팀 문서의 원문과 버전 이력을 확인하세요.</p></div>
  <div class="library-tools"><div class="tabs"><a href="#library" ${!archived ? 'aria-current="page"' : ""}>전체 문서 ${activeDocs().length}</a><a href="#library/archive" ${archived ? 'aria-current="page"' : ""}>보관함 ${state.docs.length - activeDocs().length}</a></div>
  <label class="search">${icon("search", 16)}<input id="doc-search" type="search" aria-label="문서 검색" placeholder="문서 이름 검색" value="${esc(query)}"></label></div>
  <div class="doc-list" id="doc-list">${rows(sorted(list.filter((d) => d.name.toLowerCase().includes(query.toLowerCase()))))}</div>`;
}
function settings() {
  return `<div class="page-heading"><h1>설정</h1></div>
  <section class="setting-card"><h2>개인화</h2><div class="setting-row"><div><b>최근 질문 우선 표시</b><p>이전에 질문한 문서를 관련도가 같을 때 먼저 보여줍니다.</p></div><button class="switch" data-action="personalize" role="switch" aria-checked="${state.personalized}" aria-label="최근 질문 우선 표시"><i></i></button></div></section>
  <section class="setting-card"><h2>워크스페이스</h2><div class="setting-row"><b>계정</b><span>서지안 · 관리자</span></div><div class="setting-row"><b>검색 가능한 문서</b><span>${activeDocs().length}개</span></div></section>`;
}
function render() {
  const { page, id } = route(),
    thread = page === "chat" && state.threads.find((t) => t.id === id);
  sidebar(page, id);
  topbar(page);
  main.className = thread ? "thread" : "";
  main.innerHTML =
    page === "library"
      ? library(id === "archive")
      : page === "settings"
        ? settings()
        : thread
          ? conversation(thread)
          : home();
  document.title = (thread?.title || names[page]) + " · KnowledgePilot";
  drawAtlas($("#atlas"));
}
function showDialog(html) {
  if (!dialog.open) modalOrigin = document.activeElement;
  dialog.innerHTML = `<button class="icon dialog-x" aria-label="닫기" data-action="close">${icon("close")}</button>${html}`;
  if (!dialog.open) dialog.showModal();
}
function documentDetail(doc, version, source = false) {
  if (!doc || (source && doc.archived)) {
    showDialog(
      '<h2 id="dialog-title">출처를 열 수 없습니다</h2><p>보관된 문서의 원문은 보관함에서 복원한 뒤 확인할 수 있습니다.</p>',
    );
    return;
  }
  const index = Number(version) || doc.versions.length,
    v = doc.versions[index - 1];
  showDialog(`${fileIcon(doc.type)}<div class="modal-label">${source ? "답변 출처" : "문서 상세"} · ${esc(doc.type)}</div><h2 id="dialog-title">${esc(doc.name)}</h2>
    <p class="modal-meta">${esc(doc.team)} · ${formatDate(v.date)} · v${index}</p>
    ${doc.archived ? "<p>보관된 문서입니다. 복원하면 다시 대화에서 검색할 수 있습니다.</p>" : `<div class="excerpt"><b>${esc(v.section)}</b><p>${esc(v.body)}</p></div>`}
    ${
      !source
        ? `<details><summary>버전 이력 (${doc.versions.length})</summary>${doc.versions
            .map(
              (entry, i) =>
                `<p>v${i + 1} · ${formatDate(entry.date)} · ${esc(entry.reason || "최초 등록")}</p>`,
            )
            .reverse()
            .join("")}</details>
    <div class="modal-foot"><button class="secondary" data-action="confirm-archive" data-id="${doc.id}">${doc.archived ? "문서 복원" : "보관함으로 이동"}</button></div>`
        : ""
    }`);
}
function addMessage(question, answer, doc) {
  const { page, id } = route();
  let thread = page === "chat" && state.threads.find((t) => t.id === id);
  if (!thread) {
    thread = { id: makeId(), title: question.slice(0, 38), messages: [] };
    state.threads.unshift(thread);
  }
  thread.messages.push({
    question,
    answer,
    ...(doc && { docId: doc.id, version: doc.versions.length }),
  });
  state.threads = [thread, ...state.threads.filter((t) => t !== thread)];
  draft = "";
  attachment = null;
  save();
  navigate("chat/" + thread.id);
  requestAnimationFrame(() => {
    const input = $("#question");
    input?.scrollIntoView({ block: "nearest" });
    input?.focus({ preventScroll: true });
  });
}
function ask(question) {
  const terms = question
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 2);
  const recent = state.personalized
    ? state.threads.flatMap((t) =>
        [...t.messages].reverse().map((m) => m.docId),
      )
    : [];
  const matches = activeDocs()
    .map((doc) => {
      const content = (doc.name + " " + currentVersion(doc).body).toLowerCase();
      const score =
        doc.tags.filter((tag) => question.toLowerCase().includes(tag)).length *
          3 +
        terms.filter((t) => content.includes(t)).length;
      return { doc, score, rank: recent.indexOf(doc.id) };
    })
    .filter((m) => m.score > 0)
    .sort(
      (a, b) =>
        b.score - a.score ||
        (a.rank < 0 ? Infinity : a.rank) - (b.rank < 0 ? Infinity : b.rank),
    );
  const doc = matches[0]?.doc;
  addMessage(
    question,
    doc
      ? currentVersion(doc).body
      : "검색 가능한 문서에서 질문의 근거를 찾지 못했습니다. 문서 이름이나 핵심 단어를 넣어 다시 질문하거나 관련 문서를 첨부해 주세요.",
    doc,
  );
}
function registerFile(existing) {
  const { name, body } = attachment;
  const version = {
    body,
    section: "첨부 문서 본문",
    date: today(),
    reason: existing ? "파일 교체" : "최초 등록",
  };
  const doc = existing || {
    id: makeId(),
    name,
    type: name.split(".").pop().toUpperCase(),
    team: "서지안",
    tags: [],
    versions: [],
    archived: false,
  };
  doc.versions.push(version);
  if (!existing) state.docs.unshift(doc);
  const question = draft.trim();
  addMessage(
    "문서 첨부 · " + name,
    "문서를 등록했습니다. 이제 " + name + "의 내용을 검색할 수 있습니다.",
    doc,
  );
  if (question) {
    // The route change is synchronous even before hashchange renders.
    ask(question);
  }
}
async function pickFile(input) {
  const file = input.files[0];
  if (!file) return;
  if (!/\.(txt|md)$/i.test(file.name) || file.size > 100000) {
    notify("100 KB 이하의 TXT 또는 MD 파일을 선택하세요.");
    input.value = "";
    return;
  }
  try {
    const body = (await file.text()).trim();
    if (!input.isConnected) return;
    if (!body) {
      notify("본문이 있는 문서를 선택하세요.");
      input.value = "";
      return;
    }
    attachment = { name: file.name, body };
    $("#attached").textContent = file.name + " ×";
    $("#attached").hidden = false;
    $(".send").disabled = false;
  } catch {
    notify("파일을 읽을 수 없습니다. 다시 선택하세요.");
  }
}
document.addEventListener("input", (e) => {
  if (e.target.id === "question") {
    draft = e.target.value;
    $(".send").disabled = !draft.trim() && !attachment;
  }
  if (e.target.id === "doc-search") {
    query = e.target.value;
    $("#doc-list").innerHTML = rows(
      sorted(
        state.docs.filter(
          (d) =>
            d.archived === (route().id === "archive") &&
            d.name.toLowerCase().includes(query.toLowerCase()),
        ),
      ),
    );
  }
});
document.addEventListener("change", (e) => {
  if (e.target.id === "upload") pickFile(e.target);
});
document.addEventListener("submit", (e) => {
  if (e.target.id !== "composer") return;
  e.preventDefault();
  if (!attachment) {
    if (draft.trim()) ask(draft.trim());
    return;
  }
  const existing = activeDocs().find((d) => d.name === attachment.name);
  if (!existing) {
    registerFile();
    return;
  }
  showDialog(
    `<h2 id="dialog-title">같은 이름의 문서가 있습니다</h2><p>${esc(existing.name)}의 새 버전을 등록할까요?</p><div class="modal-foot"><button class="secondary" data-action="close">취소</button><button class="primary" data-action="replace" data-id="${existing.id}">새 버전 등록</button></div>`,
  );
});
function menu(open) {
  document.body.classList.toggle("menu-open", open);
  $("#shade").hidden = !open;
  if (open) $("#sidebar .mobile").focus();
  else $("#topbar .mobile")?.focus();
}
document.addEventListener("click", (e) => {
  if (e.target.closest(".skip")) {
    e.preventDefault();
    main.focus();
    return;
  }
  if (
    e.target.closest("#sidebar a") &&
    document.body.classList.contains("menu-open")
  )
    menu(false);
  if (e.target.id === "shade") {
    menu(false);
    return;
  }
  if (e.target === dialog && e.target === e.currentTarget.activeElement) {
    const b = dialog.getBoundingClientRect();
    if (
      e.clientX < b.left ||
      e.clientX > b.right ||
      e.clientY < b.top ||
      e.clientY > b.bottom
    )
      dialog.close();
  }
  const button = e.target.closest("[data-action]");
  if (!button) return;
  const { action, id, version } = button.dataset,
    doc = state.docs.find((d) => d.id === id);
  switch (action) {
    case "menu":
      menu(!document.body.classList.contains("menu-open"));
      break;
    case "new":
      draft = "";
      attachment = null;
      if (!$("#shade").hidden) menu(false);
      navigate("chat");
      requestAnimationFrame(() => $("#question")?.focus());
      break;
    case "prompt":
      ask(prompts.find((p) => p.id === id).question);
      break;
    case "detach":
      attachment = null;
      $("#attached").hidden = true;
      $("#upload").value = "";
      $(".send").disabled = !draft.trim();
      break;
    case "document":
      documentDetail(doc);
      break;
    case "source":
      documentDetail(doc, version, true);
      break;
    case "close":
      dialog.close();
      break;
    case "replace":
      dialog.close();
      registerFile(doc);
      break;
    case "confirm-archive":
      showDialog(
        `<h2 id="dialog-title">${doc.archived ? "문서를 복원할까요?" : "보관함으로 이동할까요?"}</h2><p>${esc(doc.name)}</p><p>${doc.archived ? "현재 본문을 새 버전으로 복원하고 검색에 포함합니다." : "대화 검색에서 제외됩니다. 보관함에서 다시 복원할 수 있습니다."}</p><div class="modal-foot"><button class="secondary" data-action="document" data-id="${id}">취소</button><button class="primary" data-action="archive" data-id="${id}">${doc.archived ? "복원" : "보관"}</button></div>`,
      );
      break;
    case "archive":
      doc.archived = !doc.archived;
      if (!doc.archived)
        doc.versions.push({
          ...currentVersion(doc),
          date: today(),
          reason: "보관함에서 복원",
        });
      dialog.close();
      save();
      render();
      main.focus();
      notify(
        doc.archived
          ? "문서를 보관함으로 이동했습니다."
          : "문서를 복원했습니다.",
      );
      break;
    case "personalize":
      state.personalized = !state.personalized;
      save();
      button.setAttribute("aria-checked", state.personalized);
      notify("개인화 설정을 저장했습니다.");
      break;
  }
});
dialog.addEventListener("close", () => {
  if (modalOrigin?.isConnected) modalOrigin.focus();
});
document.addEventListener("keydown", (e) => {
  if (
    e.target.id === "question" &&
    e.key === "Enter" &&
    !e.shiftKey &&
    !e.isComposing &&
    e.keyCode !== 229
  ) {
    e.preventDefault();
    $("#composer").requestSubmit();
  }
  if (e.key === "Escape" && !$("#shade").hidden) menu(false);
  if (e.key === "Tab" && !$("#shade").hidden) {
    const items = [...$("#sidebar").querySelectorAll("button,a")],
      first = items[0],
      last = items.at(-1);
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }
});
window.addEventListener("hashchange", () => {
  query = "";
  draft = "";
  attachment = null;
  if (dialog.open) dialog.close();
  render();
  window.scrollTo(0, 0);
});
window.addEventListener("resize", () => {
  if (innerWidth > 760 && !$("#shade").hidden) menu(false);
  drawAtlas($("#atlas"));
});
render();
