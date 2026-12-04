import React, { useEffect, useRef, useState } from "react";
export function useLoad(load, deps) {
  const [result, set] = useState({});
  const [revision, retry] = useState(0);
  useEffect(() => {
    let active = true;
    set({});
    load().then(
      (data) => active && set({ data }),
      (error) => active && set({ error }),
    );
    return () => {
      active = false;
    };
  }, [...deps, revision]);
  return { ...result, reload: () => retry((n) => n + 1) };
}
export function useAction() {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function run(fn) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(e.message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return { busy, run, error };
}
export function Notice({ error, retry }) {
  return (
    <article role="alert">
      <p>{error?.message || error}</p>
      {retry && <button onClick={retry}>다시 시도</button>}
    </article>
  );
}
export function FileRow({ title, children }) {
  return (
    <div className="file">
      <span aria-hidden="true">▤</span>
      <div>
        <strong>{title}</strong>
        <small>{children}</small>
      </div>
    </div>
  );
}
export const date = (value) =>
  value ? new Date(value).toLocaleString("ko-KR") : "—";
export const nav = (path) => {
  location.hash = path;
};
