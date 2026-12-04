import React, { useState } from "react";
import { api, workspaceUrl } from "./api";
import { useLoad, useAction, FileRow, Notice, date, nav } from "./ui";
const tabs = { overview: "활용 현황", unused: "미사용", archived: "보관함" };
export default function Library({ section, id, version }) {
  const [days, setDays] = useState("30");
  const { run, busy, error } = useAction();
  const {
    data,
    error: failure,
    reload,
  } = useLoad(async () => {
    const [catalog, usage, history] = await Promise.all([
      api("/documents"),
      api("/usage/documents?days=" + days),
      id ? api("/documents/" + id + "/versions") : {},
    ]);
    return {
      docs: catalog.documents,
      usage,
      list: history.versions || [],
      events: history.events || [],
    };
  }, [section, id, days]);
  const doc = data?.docs.find((d) => d.document_id === id);
  const link = (section, d, v) =>
    "#library/" + section + "/" + d + (v ? "/" + v : "");
  function mutate(method, path, body) {
    run(async () => {
      try {
        const result = await api(path, method, body);
        nav(
          method === "DELETE"
            ? "library/archived"
            : "chat/operation/" + result.operation_id,
        );
      } catch (e) {
        if (e.status === 410) nav("library/expired/" + id);
        else {
          if (e.status === 409) nav("library/history/" + id);
          throw e;
        }
      }
    });
  }
  let content;
  if (data) {
    const archived = data.docs.filter((d) => d.lifecycle !== "active");
    const rows = data.usage.documents.filter(
      (d) => section !== "unused" || d.unused,
    );
    if (section === "history" && doc)
      content = (
        <>
          <h2>{doc.title}</h2>
          <p className="hint">문서 이력</p>
          {[...data.list]
            .sort((a, b) => b.version - a.version)
            .map((v) => (
              <div className="row" key={v.version}>
                <span>
                  v{v.version} · {date(v.at)} · {v.author}
                </span>
                <strong>
                  {{
                    create: "최초 등록",
                    edit: "문구 수정",
                    restore: "복원",
                    replace: "파일 교체",
                  }[v.reason] || v.reason}{" "}
                  {v.version === doc.current_version ? "최신 승인" : ""}{" "}
                  {v.version === doc.published_version ||
                  (v.version === doc.current_version &&
                    doc.status === "published")
                    ? "현재 공개"
                    : ""}
                </strong>
                {v.summary && doc.lifecycle === "active" && (
                  <details>
                    <summary>버전 요약</summary>
                    <p>{v.summary}</p>
                  </details>
                )}
                {doc.lifecycle === "active" && v.restorable && (
                  <div className="actions">
                    {[
                      ["original", "원본 다운로드"],
                      ["text", "정규 본문 다운로드"],
                    ].map(([format, label]) => (
                      <a
                        key={format}
                        className="secondary"
                        download
                        href={workspaceUrl(
                          "/documents/" +
                            id +
                            "/versions/" +
                            v.version +
                            "/download?format=" +
                            format,
                        )}
                      >
                        {label}
                      </a>
                    ))}
                  </div>
                )}
                {(v.can_restore || !v.restorable) &&
                  (v.version !== doc.current_version ||
                    doc.lifecycle !== "active") && (
                    <a
                      className="secondary"
                      href={link(
                        v.restorable === false ? "expired" : "restore",
                        id,
                        v.version,
                      )}
                    >
                      {v.restorable === false ? "본문 만료" : "복원 검토"}
                    </a>
                  )}
              </div>
            ))}
          {data.events.length > 0 && (
            <section>
              <h3>작업 기록</h3>
              {[...data.events]
                .sort((a, b) => b.at.localeCompare(a.at))
                .map((event, i) => (
                  <div className="row" key={i}>
                    <span>
                      v{event.version} · {date(event.at)} · {event.author}
                    </span>
                    <strong>
                      {{
                        delete: "문서 삭제",
                        content_expired: "보관 본문 만료",
                      }[event.reason] || event.reason}
                    </strong>
                  </div>
                ))}
            </section>
          )}
          {doc.lifecycle === "active" && doc.can_edit && (
            <div className="actions">
              <a className="secondary" href={link("delete", id)}>
                현재 문서 삭제
              </a>
              <button
                className="secondary"
                disabled={busy}
                onClick={() =>
                  mutate("POST", "/documents/" + id + "/reindex", {
                    expected_version: doc.current_version,
                  })
                }
              >
                색인 다시 만들기
              </button>
            </div>
          )}
        </>
      );
    else if (section === "expired")
      content = (
        <>
          <h2>보관한 원본의 복원 기한이 끝났습니다</h2>
          <a className="secondary" href={link("history", id)}>
            이력 보기
          </a>
        </>
      );
    else if (
      (section === "restore" &&
        !data.list.find((v) => v.version === Number(version))?.can_restore) ||
      (section === "delete" && (!doc?.can_edit || doc.lifecycle !== "active"))
    )
      content = (
        <>
          <h2>이 작업을 진행할 수 없습니다</h2>
          <a href={link("history", id)}>문서 이력</a>
        </>
      );
    else if (["restore", "delete"].includes(section) && doc)
      content = (
        <>
          <h2>
            {section === "delete"
              ? "문서를 삭제할까요?"
              : "v" + version + " 내용을 새 버전으로 복원할까요?"}
          </h2>
          <FileRow title={doc.title}>v{version || doc.current_version}</FileRow>
          <p>
            {section === "delete"
              ? "검색과 인용 열람에서 즉시 숨겨집니다. 원본은 보관 정책에 따라 회수됩니다."
              : "복원 이력을 기록하고 검색 색인을 다시 만듭니다."}
          </p>
          <div className="actions">
            <button
              disabled={busy}
              className={section === "delete" ? "danger" : "action"}
              onClick={() =>
                mutate(
                  section === "delete" ? "DELETE" : "POST",
                  "/documents/" +
                    id +
                    (section === "restore" ? "/restore" : ""),
                  {
                    expected_version: doc.current_version,
                    expected_epoch: doc.epoch,
                    ...(section === "restore"
                      ? { version: Number(version) }
                      : {}),
                  },
                )
              }
            >
              {section === "delete" ? "문서 삭제" : "새 버전으로 복원"}
            </button>
            <a className="secondary" href={link("history", id)}>
              취소
            </a>
          </div>
        </>
      );
    else if (section === "archived")
      content = (
        <>
          <h2>보관함</h2>
          {archived.map((d) => (
            <FileRow key={d.document_id} title={d.title}>
              {d.can_restore ? (
                <a href={link("restore", d.document_id, d.current_version)}>
                  삭제한 문서 복원 검토
                </a>
              ) : d.restorable ? (
                "복원 권한 필요"
              ) : (
                "본문 만료"
              )}{" "}
              · <a href={link("history", d.document_id)}>문서 이력</a>
            </FileRow>
          ))}
          {!archived.length && <p>삭제 보관 중인 문서가 없습니다.</p>}
          {data.docs
            .filter((d) => d.lifecycle === "active" && d.current_version > 1)
            .map((d) => (
              <div key={d.document_id}>
                <a href={link("history", d.document_id)}>
                  {d.title} · 교체 버전 이력
                </a>
              </div>
            ))}
        </>
      );
    else
      content = (
        <>
          <h2>
            {section === "unused"
              ? "사용 기록이 없는 문서"
              : "인용이 많은 문서"}
          </h2>
          <label>
            관찰 기간{" "}
            <select value={days} onChange={(e) => setDays(e.target.value)}>
              <option value="30">최근 30일</option>
              <option value="90">최근 90일</option>
            </select>
          </label>
          <p className="hint">
            {section === "unused"
              ? "관찰 기간 전체에 걸쳐 검색 가능했던 문서입니다."
              : data.usage.updated_at && date(data.usage.updated_at) + " 집계"}
          </p>
          {rows.length ? (
            <div className="tablewrap">
              <table>
                <thead>
                  <tr>
                    <th>문서</th>
                    <th>인용한 답변 수</th>
                    <th>마지막 인용</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((d) => (
                    <tr key={d.document_id}>
                      <td>
                        <a href={link("history", d.document_id)}>{d.title}</a>
                        {section === "unused" && d.can_edit && (
                          <a
                            className="quiet"
                            href={link("delete", d.document_id)}
                          >
                            삭제 검토
                          </a>
                        )}
                      </td>
                      <td>{d.citation_count}</td>
                      <td>{date(d.last_cited_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p>이 조건에 맞는 문서가 없습니다.</p>
          )}
        </>
      );
  }
  return (
    <>
      <div className="actions">
        {Object.entries(tabs).map(([k, label]) => (
          <a
            className="pill"
            key={k}
            aria-current={k === section ? "page" : undefined}
            href={"#library/" + k}
          >
            {label}
          </a>
        ))}
      </div>
      {error && <Notice error={error} />}{" "}
      {failure ? (
        <Notice error={failure} retry={reload} />
      ) : data ? (
        <article>{content}</article>
      ) : (
        <p>불러오는 중…</p>
      )}
    </>
  );
}
