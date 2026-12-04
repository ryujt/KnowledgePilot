// Object key order can change between retries. Array order is part of the payload.
export function canonicalJSON(payload) {
  return JSON.stringify(payload, (_key, value) => {
    if (!value || typeof value !== "object" || Array.isArray(value))
      return value;
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, value[key]]),
    );
  });
}
