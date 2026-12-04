import React, { useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { api, session } from "./api";
import { useAction, useLoad, Notice, nav } from "./ui";
import Chat from "./Chat";
import Library from "./Library";
import Settings from "./Settings";
import "./style.css";

const pages = { chat: "대화", library: "문서 관리", settings: "설정" };

function Workspace({ sessionData }) {
  const [route, setRoute] = useState(location.hash.slice(1));
  const [open, setOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const storage =
    "kp.thread." + sessionData.workspace.id + "." + sessionData.user.id;
  const [selected, setSelected] = useState(() => localStorage.getItem(storage));
  const history = useLoad(() => api("/threads"), []);
  const action = useAction();
  useEffect(() => {
    const change = () => {
      setRoute(location.hash.slice(1));
      setOpen(false);
    };
    const escape = (e) => {
      if (e.key === "Escape") setOpen(false);
    };
    addEventListener("hashchange", change);
    addEventListener("keydown", escape);
    return () => {
      removeEventListener("hashchange", change);
      removeEventListener("keydown", escape);
    };
  }, []);
  const [raw, section, id, version] = route.split("/");
  const page = Object.hasOwn(pages, raw) ? raw : "chat";
  const threads = history.data?.threads || [];
  const thread = selected || threads[0]?.thread_id;
  useEffect(() => {
    if (
      history.data &&
      selected &&
      !threads.some((t) => t.thread_id === selected)
    ) {
      setSelected(null);
      localStorage.removeItem(storage);
    }
  }, [history.data]);
  function select(t) {
    localStorage.setItem(storage, t);
    setSelected(t);
    setOpen(false);
    nav("chat");
  }
  const title =
    page === "chat"
      ? threads.find((t) => t.thread_id === thread)?.title ||
        "워크스페이스 대화"
      : pages[page];
  useEffect(() => {
    document.title = title + " · KnowledgePilot";
  }, [title]);
  return (
    <div className="shell">
      <header className="topbar">
        <button
          className="menu-toggle"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          aria-controls="sidebar"
          aria-label="메뉴 및 대화 기록"
        >
          ☰
        </button>
        <a className="brand" href="#chat">
          <b>Knowledge</b>Pilot
        </a>
        <span className="identity">{sessionData.user.name}</span>
      </header>
      {open && (
        <button
          aria-label="메뉴 닫기"
          className="scrim"
          onClick={() => setOpen(false)}
        />
      )}
      <aside id="sidebar" className={open ? "rail open" : "rail"}>
        <button
          className="new-thread"
          disabled={sending || action.busy}
          onClick={() =>
            action.run(async () => {
              const { thread } = await api("/threads", "POST", {});
              select(thread.thread_id);
              history.reload();
            })
          }
        >
          <span aria-hidden="true">＋</span> 새 대화
        </button>
        <h2 className="rail-label">대화 기록</h2>
        <div className="thread-list">
          {history.error ? (
            <Notice error={history.error} retry={history.reload} />
          ) : threads.length ? (
            threads.map((t) => (
              <button
                key={t.thread_id}
                disabled={sending}
                aria-current={
                  page === "chat" && thread === t.thread_id ? "true" : undefined
                }
                title={t.title}
                onClick={() => select(t.thread_id)}
              >
                <span>{t.title}</span>
                <small>
                  {new Date(t.created_at).toLocaleDateString("ko-KR")}
                </small>
              </button>
            ))
          ) : (
            <p className="hint">
              {history.data ? "저장된 대화가 없습니다." : "불러오는 중…"}
            </p>
          )}
        </div>
        {action.error && <Notice error={action.error} />}
        <nav aria-label="워크스페이스 메뉴">
          {Object.entries(pages).map(([key, label]) => (
            <a
              key={key}
              href={"#" + key}
              onClick={() => setOpen(false)}
              aria-current={page === key ? "page" : undefined}
            >
              {label}
            </a>
          ))}
        </nav>
      </aside>
      <main className={page === "chat" ? "workspace chat-view" : "workspace"}>
        <div className="heading">
          <p>워크스페이스 / {pages[page]}</p>
          <h1>{title}</h1>
        </div>
        {page === "chat" ? (
          <Chat
            key={thread || "empty"}
            section={section}
            id={id}
            thread={thread}
            select={select}
            refreshHistory={history.reload}
            busyChanged={setSending}
          />
        ) : page === "library" ? (
          <Library section={section || "overview"} id={id} version={version} />
        ) : (
          <Settings
            key={section}
            section={section || "privacy"}
            refreshHistory={history.reload}
            session={sessionData}
          />
        )}
      </main>
    </div>
  );
}
function App() {
  const user = useLoad(session, []);
  return user.data ? (
    <Workspace sessionData={user.data} />
  ) : user.error ? (
    <Notice error={user.error} retry={user.reload} />
  ) : (
    <p>연결 중…</p>
  );
}
createRoot(document.getElementById("root")).render(<App />);
