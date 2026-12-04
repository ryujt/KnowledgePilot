import React, { useState, useRef } from "react";
import { api } from "./api";
import { useAction, useLoad, Notice, FileRow, nav } from "./ui";
import Operation from "./Operation";
function Source({ id }) {
  const { data, error, reload } = useLoad(() => api("/citations/" + id), [id]);
  if (error)
    return [403, 404, 410].includes(error.status) ? (
      <article>
        <h2>이 출처를 열 수 없습니다</h2>
        <a href="#chat">대화로</a>
      </article>
    ) : (
      <Notice error={error} retry={reload} />
    );
  if (!data) return <p>출처 확인 중…</p>;
  const c = data.citation;
  return (
    <article>
      <h2>{c.title}</h2>
      <p className="hint">
        v{c.version} · {c.locator}
      </p>
      <blockquote>{c.text}</blockquote>
      <div className="actions">
        <a className="secondary" href="#chat">
          답변으로
        </a>
        <a className="secondary" href={"#library/history/" + c.document_id}>
          문서 이력
        </a>
      </div>
    </article>
  );
}
export default function Chat({ section, id, session }) {
  const storage = "kp.thread." + session.workspace.id + "." + session.user.id;
  const [thread, setThread] = useState(
    () => localStorage.getItem(storage) || "",
  );
  const [content, setContent] = useState(""),
    [file, setFile] = useState(null),
    [stale, setStale] = useState("");
  const input = useRef(null),
    { run, busy, error } = useAction();
  const {
    data,
    error: failure,
    reload,
  } = useLoad(async () => {
    const { threads } = await api("/threads");
    const selected = threads.some((t) => t.thread_id === thread)
      ? thread
      : threads[0]?.thread_id;
    const [conversation, uploads] = await Promise.all([
      selected ? api("/threads/" + selected) : { messages: [] },
      api("/uploads"),
    ]);
    return {
      threads,
      selected,
      messages: conversation.messages,
      uploads: uploads.uploads.filter((u) => u.thread_id === selected),
    };
  }, [thread, section, id]);
  const select = (t) => {
    localStorage.setItem(storage, t);
    setThread(t);
    setStale("");
    nav("chat");
  };
  async function create() {
    return (await api("/threads", "POST", {})).thread.thread_id;
  }
  async function send(body, attachment) {
    const tid = data?.selected || (await create());
    let operation;
    if (attachment) {
      const form = new FormData();
      form.set("thread_id", tid);
      form.set("description", body.content);
      form.set("file", attachment);
      operation = (await api("/uploads", "POST", form)).operation_id;
    } else await api("/threads/" + tid + "/messages", "POST", body);
    select(tid);
    setContent("");
    setFile(null);
    if (input.current) input.current.value = "";
    if (operation) nav("chat/operation/" + operation);
    reload();
  }
  function edit(m, apply) {
    run(async () => {
      try {
        const result = await api(
          "/edits/" + m.edit.edit_id + "/" + (apply ? "apply" : "cancel"),
          "POST",
          { base_version: m.edit.base_version },
        );
        if (result.operation_id) nav("chat/operation/" + result.operation_id);
        reload();
      } catch (e) {
        if (e.status === 409) {
          setStale(m.edit.edit_id);
          reload();
        } else throw e;
      }
    });
  }
  const sample = (value) => {
    setContent(value);
    document.getElementById("question")?.focus();
  };
  return (
    <>
      {failure && <Notice error={failure} retry={reload} />}
      {data?.threads.length > 0 && (
        <div className="actions">
          <select
            aria-label="대화 선택"
            disabled={busy}
            value={data.selected}
            onChange={(e) => select(e.target.value)}
          >
            {data.threads.map((t) => (
              <option key={t.thread_id} value={t.thread_id}>
                {t.title || "새 대화"}
              </option>
            ))}
          </select>
          <button
            className="secondary"
            disabled={busy}
            onClick={() =>
              run(async () => {
                select(await create());
                reload();
              })
            }
          >
            새 대화
          </button>
        </div>
      )}
      {section === "source" ? (
        <Source id={id} />
      ) : section === "operation" ? (
        <>
          <Operation key={id} id={id} />
          <a className="quiet" href="#chat">
            대화로
          </a>
        </>
      ) : !data ? (
        <p>대화 불러오는 중…</p>
      ) : (
        <>
          {!data.messages.length && !data.uploads.length && (
            <article>
              <h2>어떤 문서를 찾아볼까요?</h2>
              <p>
                업무 문서를 첨부하거나, 이 워크스페이스의 문서를 바탕으로
                질문하세요.
              </p>
              <div className="actions">
                <button
                  className="secondary"
                  onClick={() => sample("출장 정산 기한이 언제인가요?")}
                >
                  출장 정산 기한 알아보기
                </button>
                <button
                  className="secondary"
                  onClick={() =>
                    sample(
                      "출장비 정산 지침에서 영수증 제출 기한을 10일로 바꿔줘.",
                    )
                  }
                >
                  문서 수정 예시 보기
                </button>
              </div>
            </article>
          )}
          {data.uploads.map((u) => (
            <FileRow key={u.upload_id} title={u.filename}>
              <a href={"#chat/operation/" + u.operation_id}>
                접수 현황 보기 · {u.status}
              </a>
            </FileRow>
          ))}
          {data.messages.map((m, i) => {
            const question = data.messages
              .slice(0, i)
              .reverse()
              .find((x) => x.role === "user")?.content;
            return m.role === "user" ? (
              <div className="user prose" key={m.message_id}>
                {m.content}
              </div>
            ) : (
              <article key={m.message_id}>
                <p className="prose">{m.content}</p>
                {m.missing_routes?.length > 0 && (
                  <small>
                    일부 검색 경로를 사용할 수 없습니다 ·{" "}
                    {m.missing_routes.join(", ")}
                  </small>
                )}
                {m.citations?.map((c, k) => (
                  <a
                    key={c.citation_id}
                    className="secondary"
                    href={"#chat/source/" + c.citation_id}
                  >
                    출처 {k + 1} · {c.title} v{c.version}, {c.locator}
                  </a>
                ))}
                {m.occurrences?.map((o) => (
                  <button
                    key={o.start}
                    disabled={busy}
                    className="secondary"
                    onClick={() =>
                      run(() =>
                        send({
                          content: question,
                          intent: "edit",
                          document_id: o.document_id,
                          selection: {
                            start: o.start,
                            end: o.end,
                            base_version: o.base_version,
                          },
                        }),
                      )
                    }
                  >
                    {o.excerpt}
                  </button>
                ))}
                {m.candidates?.map((c) => (
                  <button
                    key={c.document_id}
                    disabled={busy}
                    className="secondary"
                    onClick={() =>
                      run(() =>
                        send({
                          content: question,
                          intent: "edit",
                          document_id: c.document_id,
                        }),
                      )
                    }
                  >
                    {c.title}
                  </button>
                ))}
                {m.edit && (
                  <>
                    <h2>변경할 내용을 확인하세요</h2>
                    <FileRow title={m.edit.title || "문서 변경안"}>
                      기준 v{m.edit.base_version}
                    </FileRow>
                    <div className="diff">
                      <p>
                        <small>변경 전</small>
                        <del>{m.edit.before}</del>
                      </p>
                      <p>
                        <small>변경 후</small>
                        <ins>{m.edit.after}</ins>
                      </p>
                    </div>
                    {stale === m.edit.edit_id ? (
                      <>
                        <p>검토 중에 문서가 변경되었습니다</p>
                        <button
                          disabled={busy}
                          onClick={() =>
                            run(() =>
                              send({
                                content: question,
                                intent: "edit",
                                document_id: m.edit.document_id,
                              }),
                            )
                          }
                        >
                          대상 다시 선택
                        </button>
                      </>
                    ) : !["applied", "cancelled"].includes(m.edit.status) ? (
                      <div className="actions">
                        <button disabled={busy} onClick={() => edit(m, true)}>
                          새 버전으로 적용
                        </button>
                        <button
                          disabled={busy}
                          className="secondary"
                          onClick={() => edit(m, false)}
                        >
                          취소
                        </button>
                      </div>
                    ) : (
                      <p>
                        {m.edit.status === "applied"
                          ? "적용 완료"
                          : "요청 취소"}
                      </p>
                    )}
                  </>
                )}
              </article>
            );
          })}
        </>
      )}
      {error && <Notice error={error} />}
      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          if (file || content.trim())
            run(() => send({ content: content.trim() }, file));
        }}
      >
        <label htmlFor="question" className="visually-hidden">
          질문, 수정 요청 또는 파일 설명
        </label>
        <textarea
          id="question"
          disabled={busy}
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder="질문, 수정 요청 또는 파일 설명을 입력하세요"
        />
        <div className="toolbar">
          <label className="attachment">
            ＋ 파일 첨부
            <input
              ref={input}
              disabled={busy}
              type="file"
              accept=".txt,.md,.markdown,.pdf,.docx"
              onChange={(e) => setFile(e.target.files[0])}
            />
          </label>
          <span id="attachment-name">{file?.name}</span>
          <button disabled={busy || !data || (!file && !content.trim())}>
            {busy ? "처리 중…" : "전송"}
          </button>
        </div>
      </form>
    </>
  );
}
