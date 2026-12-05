const starterDocs = [
  {
    id: "onboarding",
    name: "신규 입사자 온보딩 가이드",
    type: "PDF",
    team: "피플팀",
    date: "2026-12-04",
    section: "첫 주 체크리스트",
    body: "첫날에는 사내 계정을 활성화하고 협업 도구에 로그인합니다. 수요일까지 버디와 팀 업무를 살펴보고, 금요일에는 팀 리드와 첫 주 회고를 진행합니다.",
    tags: ["온보딩", "입사", "첫날", "첫 주", "버디", "체크리스트"],
  },
  {
    id: "roadmap",
    name: "4분기 제품 로드맵",
    type: "MD",
    team: "프로덕트팀",
    date: "2026-12-03",
    section: "핵심 마일스톤",
    body: "10월에는 문서 통합 검색을 출시하고, 11월에는 답변에 버전별 출처를 연결합니다. 12월의 우선순위는 베타 고객 피드백을 반영해 검색 품질을 개선하는 것입니다.",
    tags: ["로드맵", "우선순위", "마일스톤", "4분기", "제품"],
  },
  {
    id: "meeting",
    name: "프로덕트 주간 회의록",
    type: "DOCX",
    team: "프로덕트팀",
    date: "2026-12-02",
    section: "결정 사항과 후속 작업",
    body: "이번 주에는 검색 결과 화면의 개선안을 확정했습니다. 디자인팀은 금요일까지 시안을 공유하고, 개발팀은 다음 스프린트에 출처 미리보기를 반영합니다.",
    tags: ["회의", "결정", "후속", "스프린트", "시안"],
  },
  {
    id: "travel",
    name: "출장비 정산 안내",
    type: "PDF",
    team: "운영팀",
    date: "2026-11-28",
    section: "정산 절차",
    body: "출장 종료 후 영업일 5일 이내에 경비 내역과 영수증을 제출합니다. 팀 리드 승인 후 다음 급여일에 지급합니다.",
    tags: ["출장", "정산", "경비", "영수증"],
  },
  {
    id: "writing",
    name: "팀 문서 작성 원칙",
    type: "MD",
    team: "디자인팀",
    date: "2026-11-25",
    section: "문서 구조",
    body: "문서 첫 문단에 목적과 독자를 기록합니다. 본문에는 결정 근거를 남기고, 마지막에는 담당자와 다음 검토일을 명시합니다.",
    tags: ["작성", "원칙", "목적", "독자"],
  },
];
const prompts = [
  {
    id: "onboarding",
    icon: "flag",
    color: "mint",
    title: "첫 주 온보딩",
    question: "입사 첫 주에 무엇을 해야 하나요?",
  },
  {
    id: "roadmap",
    icon: "route",
    color: "sand",
    title: "제품 로드맵",
    question: "4분기 제품의 우선순위는 무엇인가요?",
  },
  {
    id: "meeting",
    icon: "chat",
    color: "lilac",
    title: "회의 요약",
    question: "주간 회의의 결정 사항을 알려주세요.",
  },
];
function initialState() {
  const docs = starterDocs.map(({ body, section, date, ...doc }) => ({
    ...doc,
    archived: false,
    versions: [{ body, section, date }],
  }));
  const threads = [
    ["expense", "출장비 정산 절차", "출장비는 어떻게 정산하나요?", "travel"],
    [
      "writing-guide",
      "팀 문서 작성 원칙",
      "팀 문서 작성 원칙을 알려주세요.",
      "writing",
    ],
  ].map(([id, title, question, docId]) => {
    const doc = docs.find((d) => d.id === docId);
    return {
      id,
      title,
      messages: [{ question, answer: doc.versions[0].body, docId, version: 1 }],
    };
  });
  return { docs, threads, personalized: true };
}
