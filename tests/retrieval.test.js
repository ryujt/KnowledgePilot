import { test } from "node:test";
import assert from "node:assert/strict";
import { retrieve } from "../server/retrieval.js";

const documents = [
  ["travel", "출장 지침", "영수증 제출 기한은 출장 종료 후 7일이다."],
  ["leave", "연차 규정", "휴가 신청은 사내 포털에서 접수한다."],
  ["contract", "구매 계약", "NordicLabs 공급 계약은 구매팀이 관리한다."],
  [
    "security",
    "정보보안 절차",
    "SEC-410 절차는 분실 단말의 원격 잠금을 요구한다.",
  ],
].map(([id, title, text]) => ({
  document_id: id,
  title,
  version: 1,
  generation: "g1",
  chunks: [{ chunk_id: "c1", locator: "1절", text }],
}));

test("labeled Korean questions retrieve the correct source and section", (t) => {
  const cases = [
    ["영수증 제출 기한", "travel"],
    ["연차 신청", "leave"],
    ["NordicLabs 계약 담당", "contract"],
    ["SEC-410", "security"],
  ];
  let found = 0;
  for (const [query, expected] of cases) {
    const [top] = retrieve(documents, query);
    if (top?.document_id === expected && top.locator === "1절") found++;
    assert.equal(top?.document_id, expected, query);
  }
  t.diagnostic("Recall@1 = " + found + "/" + cases.length);
  assert.deepEqual(retrieve(documents, "천왕성 대기압"), []);
});
