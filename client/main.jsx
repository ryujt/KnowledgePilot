import React, { useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { session } from "./api";
import { useLoad, Notice } from "./ui";
import Chat from "./Chat";
import Library from "./Library";
import Settings from "./Settings";
import "./style.css";
const pages = { chat: "대화", library: "문서 관리", settings: "설정" };
function App() {
  const user = useLoad(session, []);
  const [route, setRoute] = useState(location.hash.slice(1));
  useEffect(() => {
    const change = () => setRoute(location.hash.slice(1));
    addEventListener("hashchange", change);
    return () => removeEventListener("hashchange", change);
  }, []);
  const [raw, section, id, version] = route.split("/");
  const page = Object.hasOwn(pages, raw) ? raw : "chat";
  const title = page === "chat" ? "워크스페이스 대화" : pages[page];
  useEffect(() => {
    document.title = title + " · KnowledgePilot";
  }, [title]);
  return (
    <>
      <header>
        <div className="bar">
          <a className="brand" href="#chat">
            KnowledgePilot
          </a>
          <nav aria-label="워크스페이스 메뉴">
            {Object.entries(pages).map(([key, label]) => (
              <a
                key={key}
                href={"#" + key}
                className={page === key ? "current" : ""}
                aria-current={page === key ? "page" : undefined}
              >
                {label}
              </a>
            ))}
          </nav>
        </div>
      </header>
      <main>
        <div className="heading">
          <p>
            {user.data?.workspace.name || "워크스페이스"}
            {page === "library" && " · 문서별 활용과 이력"}
          </p>
          <h1>{title}</h1>
        </div>
        {user.error ? (
          <Notice error={user.error} retry={user.reload} />
        ) : !user.data ? (
          <p>연결 중…</p>
        ) : page === "chat" ? (
          <Chat section={section} id={id} session={user.data} />
        ) : page === "library" ? (
          <Library section={section || "overview"} id={id} version={version} />
        ) : (
          <Settings
            key={section}
            section={section || "privacy"}
            session={user.data}
          />
        )}
      </main>
      <footer>{user.data?.user.name}</footer>
    </>
  );
}
createRoot(document.getElementById("root")).render(<App />);
