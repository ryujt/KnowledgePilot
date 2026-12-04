# 화면 배치와 장면

| 화면 ID | 페이지 | 제안 경로 · 접근 조건 | 과업 | 배치 · HTML | 근거 |
| --- | --- | --- | --- | --- | --- |
| `chat` | 대화 | `/w/{w}/chat/{thread}` · 대화 소유자·워크스페이스 구성원. 작업마다 대상 문서 권한 확인. | 등록·질의·수정 | [배치](#chat) · [대화](details/screens/chat.html) | 요구사항 기반 제안 |
| `library` | 문서 관리 | `/w/{w}/documents` · 현재 구성원. 사용 통계는 허용된 범위로 집계. 삭제·복원은 대상 관리 권한 필요. | 활용·이력·삭제·복원 | [배치](#library) · [문서 관리](details/screens/library.html) | 요구사항 기반 제안 |
| `settings` | 설정 | `/w/{w}/settings` · 본인 개인화 설정. 보관 정책 조회·변경은 워크스페이스 관리자. | 개인화·최적화·보관 정책 | [배치](#settings) · [설정](details/screens/settings.html) | 요구사항 기반 제안 |

세 화면은 로그인한 워크스페이스 구성원을 전제로 한다. 파일을 직접 열면 예시 데이터를 사용한다. 하단의 장면 선택기로 처리 완료, 재시도, 권한 회수처럼 서버 통지가 필요한 상태를 재현할 수 있다. 미리보기는 서버에 연결하지 않는다.

넓은 화면은 상단 메뉴와 최대 폭 840px의 단일 읽기 영역을 사용한다. 520px 이하에서는 메뉴와 버튼이 줄바꿈되며 이력의 날짜와 상태를 세로로 쌓는다. 모든 결정은 텍스트로 표시하고 키보드로 선택할 수 있다.

<a id="chat"></a>
## 대화

```layout
Screen V Header, Conversation, Preview
Header > Brand, Menu
Conversation V Thread title, Transcript, Composer
Transcript V Request, Answer or decision
Composer V Input, Attachment and send
```

대화 본문에는 접수증, 출처, 변경안과 결정 버튼이 메시지에 붙는다. 하단 입력창은 파일을 선택한 뒤 설명을 비워도 전송할 수 있다. 로딩 중에는 처리 단계를 보여 준다. 근거가 없으면 질문을 바꿀 수 있고, 사라진 출처를 열면 원문을 숨긴다.

| 장면 | 진입 조건 | 표시 · 다음 행동 | HTML |
| --- | --- | --- | --- |
| `start` · 새 대화 | 워크스페이스의 대화 열기 | 문서 첨부 또는 질문 작성 | [열기](details/screens/chat.html#start) |
| `received` · 파일 접수 | 설명과 파일 또는 파일만 전송 | 접수 확인 후 채팅을 계속하거나 상태 확인 | [열기](details/screens/chat.html#received) |
| `indexing` · 색인 중 | 유사 후보 없음 또는 사용자 결정 완료 | 최초 등록은 공개 대기, 교체는 기존 공개 버전 사용 | [열기](details/screens/chat.html#indexing) |
| `ready` · 검색 가능 | 필수 색인 생성과 게시 성공 | 문서 관리 또는 새 질문 | [열기](details/screens/chat.html#ready) |
| `failed` · 처리 실패 | 원본 접수 후 색인 실패 | 실패 단계 확인 후 같은 작업 재시도 | [열기](details/screens/chat.html#failed) |
| `duplicate` · 유사 문서 선택 | 유사도 검사에서 수정 가능한 후보 발견 | 후보를 교체하거나 별도 문서로 유지 또는 접수 취소 | [열기](details/screens/chat.html#duplicate) |
| `cancelled` · 요청 취소 | 유사 문서 등록 또는 변경안 취소 | 취소 결과 확인 후 대화로 복귀 | [열기](details/screens/chat.html#cancelled) |
| `answer` · 답변과 인용 | 근거가 있는 질문 완료 | 버전과 문단이 표시된 출처 열기 | [열기](details/screens/chat.html#answer) |
| `source` · 출처 문단 | 답변에서 출처 선택 후 읽기 권한 재확인 | 해당 버전의 위치와 문맥 열람 후 답변 복귀 | [열기](details/screens/chat.html#source) |
| `no-evidence` · 근거 부족 | 열람 가능한 검색 결과 부족 | 사실 답변 생략 후 질문 수정 또는 자료 첨부 | [열기](details/screens/chat.html#no-evidence) |
| `unavailable` · 출처 열람 불가 | 이전 답변의 출처가 삭제되거나 권한 변경 | 출처 원문을 숨기고 대화로 복귀 | [열기](details/screens/chat.html#unavailable) |
| `edit` · 변경안 확인 | 채팅에서 특정 문단 수정 요청 | 대상 버전과 변경 전후를 검토한 후 적용 또는 취소 | [열기](details/screens/chat.html#edit) |
| `clarify` · 대상 확인 | 수정할 문서 또는 문단이 여럿 일치 | 버전 및 문단을 선택해 변경안 생성 | [열기](details/screens/chat.html#clarify) |
| `stale` · 기준 버전 변경 | 확인하는 동안 타 사용자가 새 버전 작성 | 최신 버전으로 변경안을 다시 작성하거나 취소 | [열기](details/screens/chat.html#stale) |

<a id="library"></a>
## 문서 관리

```layout
Screen V Header, Library, Preview
Header > Brand, Menu
Library V Period, Filters, Documents, Actions
Documents V Metric or history, Selection
```

기본 목록은 최근 30일 기준이다. 문서 행에서 이력을 열면 현재 공개 버전, 보관 버전, 본문이 만료된 버전을 구별한다. 정리 중에도 삭제된 문서의 가시성은 즉시 차단된다. 기한이 끝난 원본에는 복원 불가 사유를 표시한다.

| 장면 | 진입 조건 | 표시 · 다음 행동 | HTML |
| --- | --- | --- | --- |
| `overview` · 활용 현황 | 문서 관리 메뉴 열기 | 기간과 분류 확인, 문서 이력 조회 | [열기](details/screens/library.html#overview) |
| `unused` · 미사용 문서 | 미사용 목록 선택 | 관찰 기간·사용 내역을 확인한 후 이력과 삭제 검토 | [열기](details/screens/library.html#unused) |
| `history` · 버전 이력 | 문서 또는 출처에서 이력 열기 | 버전·변경자·사유 확인, 보관 중 버전의 복원 검토 | [열기](details/screens/library.html#history) |
| `delete` · 미사용 문서 삭제 확인 | 미사용 목록에서 문서 선택 | 삭제 범위 확인 후 보관함 또는 목록으로 복귀 | [열기](details/screens/library.html#delete) |
| `delete-current` · 현재 문서 삭제 확인 | 현재 문서 이력에서 삭제 선택 | 대상 확인 후 보관함 또는 목록으로 복귀 | [열기](details/screens/library.html#delete-current) |
| `archived` · 보관함 | 문서 삭제 또는 메뉴에서 보관함 열기 | 검색 제외, 색인 정리 상태와 원본의 복원 가능 여부 확인 | [열기](details/screens/library.html#archived) |
| `restore` · 복원 확인 | 보관함 또는 이력에서 복원할 버전 선택 | 복원본을 새 버전으로 생성 후 재색인 상태 확인 | [열기](details/screens/library.html#restore) |
| `expired` · 복원 기한 종료 | 복원 제출과 원본 회수 경합 | 복원 불가 표시, 남은 변경 이력 확인 | [열기](details/screens/library.html#expired) |
| `empty` · 활용 내역 없음 | 조건에 맞는 가시 문서가 없음 | 빈값 표시 후 조건 재선택 | [열기](details/screens/library.html#empty) |
| `restore-document` · 삭제한 문서 복원 | 보관함에서 삭제한 문서 선택 | 권한과 원본 보존 상태 확인 후 재색인 | [열기](details/screens/library.html#restore-document) |

<a id="settings"></a>
## 설정

```layout
Screen V Header, Settings, Preview
Header > Brand, Menu
Settings V Tabs, Policy or profile, Submission
Policy or profile V Current settings, Fields or summary
```

개인화 탭은 현재 사용자에게 적용되는 질의 기반 요약과 최근 실행 상태를 보여 준다. 보관 탭은 기간 만료와 선택적 공간 회수를 구분하고 입력 관계가 성립할 때 저장한다. 저장 예산과 잔여 공간의 측정 시점을 함께 보여 준다. 역할이 바뀌면 정책 값을 숨기고 권한 안내를 표시한다.

| 장면 | 진입 조건 | 표시 · 다음 행동 | HTML |
| --- | --- | --- | --- |
| `privacy` · 개인화 설정 | 설정에서 내 개인화 열기 | 본인 질의 기반 개인화와 자동 작업의 적용 범위 확인 | [열기](details/screens/settings.html#privacy) |
| `off` · 개인화 중지 | 개인화 해제 저장 | 다음 질문과 대기 중인 최적화에 중지 설정 반영 | [열기](details/screens/settings.html#off) |
| `reset` · 요약 초기화 | 본인 개인화 요약 초기화 | 요약을 비우고 이전 질의의 재반영 차단 | [열기](details/screens/settings.html#reset) |
| `retention` · 보관 정책 | 관리자의 보관 정책 열기 | 보관 기간 및 선택적 공간 회수 조건을 수정하고 저장 | [열기](details/screens/settings.html#retention) |
| `saved` · 정책 저장 완료 | 허용된 범위로 정책 저장 | 적용한 기준을 확인하고 설정으로 복귀 | [열기](details/screens/settings.html#saved) |
| `denied` · 관리자 권한 필요 | 정책 접근 또는 저장 시 관리 권한 없음 | 정책 내용을 숨기고 본인 설정으로 복귀 | [열기](details/screens/settings.html#denied) |
| `queries` · 내 질의 기록 | 본인 개인화 설정에서 기록 열기 | 질문별 시각 확인 후 선택한 기록 삭제 | [열기](details/screens/settings.html#queries) |
| `deleted-query` · 질의 삭제 | 내 기록에서 질의 삭제 | 남아 있는 질의로 요약을 다시 계산 | [열기](details/screens/settings.html#deleted-query) |
