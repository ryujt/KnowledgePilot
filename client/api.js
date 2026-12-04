let base;
export async function session() {
  const response = await fetch("/api/session");
  if (!response.ok) throw new Error("세션을 연결할 수 없습니다.");
  const data = await response.json();
  base = "/api/workspaces/" + encodeURIComponent(data.workspace.id);
  return data;
}
export const eventsUrl = () => base + "/events";
export const workspaceUrl = (path) => base + path;
const pending = new Map();
export async function api(path, method = "GET", body) {
  const multipart = body instanceof FormData;
  const identifier =
    method +
    path +
    JSON.stringify(
      multipart
        ? Array.from(body, ([k, v]) => [
            k,
            v instanceof File ? [v.name, v.size, v.lastModified] : v,
          ])
        : body,
    );
  const headers = {};
  if (method !== "GET") {
    if (!pending.has(identifier)) pending.set(identifier, crypto.randomUUID());
    headers["Idempotency-Key"] = pending.get(identifier);
  }
  if (body && !multipart) headers["Content-Type"] = "application/json";
  const response = await fetch(base + path, {
    method,
    headers,
    body: multipart ? body : JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (response.ok || response.status < 500) pending.delete(identifier);
  if (!response.ok)
    throw Object.assign(
      new Error(
        data.message ||
          data.error?.message ||
          (typeof data.error === "string" && data.error) ||
          "요청을 처리하지 못했습니다.",
      ),
      { status: response.status },
    );
  return data;
}
