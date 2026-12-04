import React, { useState } from "react";
import { api } from "./api";
import { useLoad, useAction, Notice, FileRow, date, nav } from "./ui";
function Retention({ policy, save, busy }) {
  const [pressure, setPressure] = useState(policy.pressure);
  const fields = [
    ["low", "회수 시작 여유 공간 (%)", 1, 98],
    ["target", "회수 종료 여유 공간 (%)", 2, 99],
    ["minimum", "최소 보호 일수", 1],
  ];
  function number(name, label, min, max) {
    return (
      <label key={name}>
        {label}
        <input
          type="number"
          name={name}
          min={min}
          max={max}
          defaultValue={policy[name]}
          required
        />
      </label>
    );
  }
  return (
    <>
      <h2>삭제·교체 원본 보관</h2>
      <p className="hint">측정 대상 · 워크스페이스 원본 저장소</p>
      {policy.storage && (
        <p className="hint">
          {date(policy.storage.measured_at)} 측정 ·{" "}
          {(policy.storage.total_bytes / 1e9).toFixed(1)} GB 중{" "}
          {(policy.storage.free_bytes / 1e9).toFixed(1)} GB 여유 (
          {Math.round(
            (policy.storage.free_bytes * 100) / policy.storage.total_bytes,
          )}
          %)
        </p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const values = new FormData(e.currentTarget);
          const next = { pressure, expected_version: policy.version };
          for (const name of ["days", "low", "target", "minimum"])
            next[name] = Number(values.get(name) ?? policy[name]);
          save(next);
        }}
      >
        {number("days", "기간 만료까지 보관할 일수", 1)}
        <label className="check">
          <input
            type="checkbox"
            checked={pressure}
            onChange={(e) => setPressure(e.target.checked)}
          />
          여유 공간이 부족하면 오래된 원본부터 회수
        </label>
        <fieldset disabled={!pressure}>
          <legend>공간 회수 기준</legend>
          {fields.map((f) => number(...f))}
        </fieldset>
        <p className="hint">
          공간 회수를 켜면 최소 보호 일수가 지난 원본은 기간 만료 전에 회수될 수
          있습니다.
        </p>
        <button disabled={busy}>정책 저장</button>
      </form>
    </>
  );
}
const results = {
  reset: "개인화 요약을 초기화했습니다",
  saved: "보관 정책을 저장했습니다",
  "deleted-query": "질의 기록을 삭제했습니다",
};
export default function Settings({ section, session, refreshHistory }) {
  const { busy, run, error } = useAction();
  const denied = section === "retention" && session.user.role !== "admin";
  const {
    data,
    error: failure,
    reload,
  } = useLoad(
    () =>
      results[section] || denied
        ? Promise.resolve({})
        : api(
            section === "retention"
              ? "/retention-policy"
              : section === "queries"
                ? "/me/queries"
                : "/me/personalization",
          ),
    [section],
  );
  const action = (path, method, body, target) =>
    run(async () => {
      await api(path, method, body);
      if (method === "DELETE") refreshHistory();
      nav("settings/" + target);
    });
  return (
    <>
      <div className="actions">
        {[
          ["privacy", "개인화"],
          ["retention", "보관 정책"],
        ].map(([k, label]) => (
          <a
            className="pill"
            key={k}
            aria-current={section === k ? "page" : undefined}
            href={"#settings/" + k}
          >
            {label}
          </a>
        ))}
      </div>
      {error && <Notice error={error} />}
      {denied || failure?.status === 403 ? (
        <article>
          <h2>보관 정책을 변경할 권한이 없습니다</h2>
          <a href="#settings/privacy">개인화 설정으로</a>
        </article>
      ) : failure ? (
        <Notice error={failure} retry={reload} />
      ) : !data ? (
        <p>불러오는 중…</p>
      ) : (
        <article>
          {results[section] ? (
            <>
              <h2>{results[section]}</h2>
              <a
                className="secondary"
                href={
                  section === "saved"
                    ? "#settings/retention"
                    : "#settings/privacy"
                }
              >
                설정으로
              </a>
            </>
          ) : section === "retention" ? (
            <Retention
              policy={data}
              busy={busy}
              save={(body) =>
                action("/retention-policy", "PATCH", body, "saved")
              }
            />
          ) : section === "queries" ? (
            <>
              <h2>내 질의 기록</h2>
              {data.queries.map((q) => (
                <div key={q.query_id}>
                  <FileRow title={q.content}>{date(q.created_at)}</FileRow>
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() =>
                      action(
                        "/me/queries/" + q.query_id,
                        "DELETE",
                        undefined,
                        "deleted-query",
                      )
                    }
                  >
                    이 질의 삭제
                  </button>
                </div>
              ))}
              {!data.queries.length && <p>저장된 질의가 없습니다.</p>}
              <p>
                선택한 질의를 삭제하면 해당 기록을 사용한 개인화 요약을 다시
                계산합니다.
              </p>
            </>
          ) : (
            <>
              <h2>
                {data.enabled
                  ? "내 질문으로 답변 개인화"
                  : "개인화가 꺼져 있습니다"}
              </h2>
              <p>
                이 워크스페이스에서 내가 남긴 질문의 요약을 검색 순위와 답변
                표현에 반영합니다.
              </p>
              <div className="row">
                <span>개인화</span>
                <strong>{data.enabled ? "사용 중" : "꺼짐"}</strong>
              </div>
              <div className="row">
                <span>최근 최적화</span>
                <strong>{date(data.last_updated_at)}</strong>
              </div>
              {data.summary && <blockquote>{data.summary}</blockquote>}
              <div className="actions">
                <a className="secondary" href="#settings/queries">
                  내 질의 기록
                </a>
                <button
                  disabled={busy}
                  className="secondary"
                  onClick={() =>
                    run(async () => {
                      await api("/me/personalization", "PATCH", {
                        enabled: !data.enabled,
                      });
                      reload();
                    })
                  }
                >
                  {data.enabled ? "개인화 끄기" : "다시 켜기"}
                </button>
                <button
                  disabled={busy}
                  className="quiet"
                  onClick={() =>
                    action(
                      "/me/personalization",
                      "PATCH",
                      { reset: true },
                      "reset",
                    )
                  }
                >
                  질의 기반 요약 초기화
                </button>
              </div>
            </>
          )}
        </article>
      )}
      {section === "privacy" && (
        <article>
          <h2>모델 설정</h2>
          <div className="row">
            <span>모델</span>
            <strong>{session.model}</strong>
          </div>
          <div className="row">
            <span>제공자 URL</span>
            <strong>{session.model_base_url}</strong>
          </div>
        </article>
      )}
    </>
  );
}
