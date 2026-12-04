// Local retrieval over the catalog's ACL-filtered, published snapshot.
const synonyms = [
  ["영수증", "증빙", "receipt"],
  ["출장", "여비", "travel"],
  ["제출", "접수", "submit"],
  ["기한", "기간", "마감", "deadline"],
  ["휴가", "연차", "leave"],
  ["비용", "경비", "expense"],
];
export function terms(text = "") {
  return (
    text
      .normalize("NFKC")
      .toLowerCase()
      .match(/[\p{L}\p{N}]+(?:[-_.][\p{L}\p{N}]+)*/gu) || []
  );
}
function vector(tokens) {
  const values = new Map();
  for (const word of tokens) {
    const concept = synonyms.find((group) =>
      group.some((alias) => word.startsWith(alias)),
    )?.[0];
    const features = [concept || word];
    for (let i = 1; i < word.length; i++)
      features.push(word.slice(i - 1, i + 1));
    for (const f of features) values.set(f, (values.get(f) || 0) + 1);
  }
  return values;
}
function cosine(a, b) {
  let dot = 0;
  for (const [f, v] of a) dot += v * (b.get(f) || 0);
  const norm = (m) => Math.sqrt([...m.values()].reduce((s, v) => s + v * v, 0));
  return dot / (norm(a) * norm(b) || 1);
}
export function retrieve(documents, question, preferences = []) {
  const rows = documents.flatMap((d) =>
    d.chunks
      .filter((c) => c.text?.trim())
      .map((c) => ({
        document_id: d.document_id,
        title: d.title,
        version: d.version,
        generation: d.generation,
        ...c,
        tokens: terms(
          c.text + " " + d.title + " " + d.title + " " + (d.description || ""),
        ),
      })),
  );
  const query = [...new Set(terms(question))];
  const qv = vector(query);
  const avg =
    rows.reduce((sum, r) => sum + r.tokens.length, 0) / (rows.length || 1);
  const df = new Map(
    query.map((t) => [t, rows.filter((r) => r.tokens.includes(t)).length]),
  );
  const ranked = (score) =>
    rows
      .map((r, i) => [i, score(r)])
      .filter(([, s]) => s > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 40);
  const bm25 = ranked((r) =>
    query.reduce((score, t) => {
      const tf = r.tokens.filter((word) => word === t).length;
      return (
        score +
        (Math.log(1 + (rows.length - df.get(t) + 0.5) / (df.get(t) + 0.5)) *
          tf *
          2.2) /
          (tf + 1.2 * (0.25 + (0.75 * r.tokens.length) / avg))
      );
    }, 0),
  );
  const semantic = ranked((r) =>
    Math.max(0, cosine(qv, vector(r.tokens)) - 0.09),
  );
  // Traverse query -> named entity -> source chunk, with an additional co-occurrence hop for relational questions.
  const entities = (text) => [
    ...new Set(
      text.match(
        /[A-Z][A-Za-z0-9-]*(?:사|팀)?|[가-힣]{2,}(?:회사|공사|규정|계약|협회)/g,
      ) || [],
    ),
  ];
  const seeds = new Set(entities(question));
  const related = new Set();
  if (/관계|관련|연결|계약|규정|relat|contract/i.test(question))
    for (const r of rows) {
      const names = entities(r.text);
      if (names.some((n) => seeds.has(n)))
        for (const n of names) if (related.size < 64) related.add(n);
    }
  const graph = ranked((r) =>
    entities(r.text).reduce(
      (s, n) => s + (seeds.has(n) ? 2 : related.has(n) ? 1 : 0),
      0,
    ),
  );
  const fused = new Map();
  for (const rank of [bm25, semantic, graph])
    rank.forEach(([i], k) => fused.set(i, (fused.get(i) || 0) + 1 / (61 + k)));
  const affinity = (i) =>
    preferences.filter((t) => rows[i].tokens.includes(t)).length;
  return [...fused]
    .sort(([a, x], [b, y]) => y - x || affinity(b) - affinity(a) || a - b)
    .slice(0, 6)
    .map(([i]) => {
      const { tokens, ...chunk } = rows[i];
      return { ...chunk, text: chunk.text.slice(0, 3500) };
    });
}
