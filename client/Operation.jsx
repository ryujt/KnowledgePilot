import React, { useEffect, useState } from "react";
import { api, eventsUrl } from "./api";
import { FileRow, Notice, useAction } from "./ui";
export default function Operation({ id }) {
  const [state, set] = useState({}),
    [rev, refresh] = useState(0);
  const { run, busy, error } = useAction();
  useEffect(() => {
    let active = true,
      inFlight = false;
    async function read() {
      if (inFlight) return;
      inFlight = true;
      try {
        const op = await api("/operations/" + id);
        const upload = op.upload_id
          ? await api("/uploads/" + op.upload_id)
          : null;
        if (active) set({ op, upload });
      } catch (error) {
        if (active) set({ error });
      } finally {
        inFlight = false;
      }
    }
    read();
    const events = new EventSource(eventsUrl());
    events.addEventListener("stage", read);
    events.addEventListener("reset", read);
    events.onopen = read;
    const timer = setInterval(read, 4000);
    return () => {
      active = false;
      clearInterval(timer);
      events.close();
    };
  }, [id, rev]);
  const { op, upload } = state;
  if (state.error)
    return <Notice error={state.error} retry={() => refresh((n) => n + 1)} />;
  if (!op) return <p>작업 상태 확인 중…</p>;
  const status = op.status;
  const title =
    {
      completed: "이제 문서를 검색할 수 있습니다",
      cancelled: "요청을 취소했습니다",
      failed: "문서 처리가 중단되었습니다",
      awaiting_decision: "기존 문서의 새 버전인가요?",
    }[status] ||
    (op.kind === "index"
      ? "문서를 검색용으로 준비하고 있습니다"
      : "문서를 접수했습니다");
  function decide(decision, candidate) {
    run(async () => {
      try {
        await api("/uploads/" + op.upload_id + "/decision", "POST", {
          decision,
          target_document_id: candidate?.document_id,
          expected_version: candidate?.version,
        });
      } finally {
        refresh((n) => n + 1);
      }
    });
  }
  return (
    <article aria-live="polite">
      <h2>{title}</h2>
      <FileRow title={upload?.filename || "문서 처리"}>
        {op.stage} · {op.operation_id}
      </FileRow>
      {status === "awaiting_decision" && (
        <>
          {upload?.candidates?.map((c) => (
            <div key={c.document_id}>
              <FileRow title={c.title}>기존 문서 · v{c.version}</FileRow>
              <div className="diff">
                <p>
                  <small>기존 문서</small>
                  {c.excerpt}
                </p>
                <p>
                  <small>첨부한 문서</small>
                  {c.incoming_excerpt}
                </p>
              </div>
              <button disabled={busy || !c.can_replace} onClick={() => decide("replace", c)}>
                기존 문서 교체
              </button>
            </div>
          ))}
          <div className="actions">
            <button
              className="secondary"
              disabled={busy}
              onClick={() => decide("keep_both")}
            >
              별도 문서로 등록
            </button>
            <button
              className="quiet"
              disabled={busy}
              onClick={() => decide("cancel")}
            >
              접수 취소
            </button>
          </div>
        </>
      )}
      {status === "failed" && (
        <>
          <p>{op.error}</p>
          {op.retryable !== false && (
            <button
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await api("/operations/" + id + "/retry", "POST", {});
                  refresh((n) => n + 1);
                })
              }
            >
              색인 다시 시도
            </button>
          )}
        </>
      )}
      {status === "completed" && (
        <a className="action" href="#library">
          문서 관리 열기
        </a>
      )}
      {error && <Notice error={error} />}
    </article>
  );
}
