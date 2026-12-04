# 워크스페이스 화면 이동

채팅에서 문서를 추가하고 답변 근거를 확인한다. 문서별 활용과 복구는 문서 관리에서, 보관 기준과 내 개인화는 설정에서 다룬다. 아래 API 경로는 워크스페이스 기준 상대 경로다. 각 예시는 실제 라우팅과 API 구현 전에 검토할 제안이다. [시스템 계약](system-design-to-be.md)

## 파일 접수와 검색 준비

```navigation
Chat --> (/uploads) : 파일 전송
(/uploads) --> Chat : 접수됨
Chat --> (/operations/{id}) : 작업 상태 확인
(/operations/{id}) --> Chat : 확인 대기 또는 처리 중 또는 실패
(/operations/{id}) --> Chat : 검색 가능
Chat --> Library : 문서 관리 열기
```

입력창은 파일만으로도 전송할 수 있다. 서버의 202에는 접수 ID와 상태 조회 위치가 온다. SSE로 진행을 받고 재접속 시 작업 상태를 다시 읽는다. 일시 실패는 접수된 작업부터 다시 시작한다. 새 문서는 게시가 끝난 뒤 답변의 출처가 된다. 교체 작업은 그때까지 이전 공개 버전을 사용한다.

### 화면 확인 링크

| 페이지 | 화면 HTML | Layout |
| --- | --- | --- |
| 대화 | [기본](details/screens/chat.html) · [파일 접수](details/screens/chat.html#received) · [색인 중](details/screens/chat.html#indexing) · [검색 가능](details/screens/chat.html#ready) · [처리 실패](details/screens/chat.html#failed) | [배치](screen-layout.md#chat) |
| 문서 관리 | [기본](details/screens/library.html) | [배치](screen-layout.md#library) |

## 유사한 업로드의 처리

```navigation
Chat --> Chat(Duplicate) : 유사 후보 도착
Chat(Duplicate) --> (/uploads/{id}/decision) : 교체 또는 별도 등록 또는 취소
(/uploads/{id}/decision) --> Chat : 처리 접수 또는 취소
(/uploads/{id}/decision) --> Chat(Duplicate) : 대상 갱신 후 재선택
```

후보로 표시할 수 있는 문서와 서버의 권한 판정이 먼저 일치해야 한다. 사용자는 대상 이름·버전·비슷한 문구를 보고 교체(replace), 별도 등록(keep_both), 취소(cancel)를 선택한다. 취소하면 기존 버전은 유지된다. 기준 버전이 바뀌면 새 후보 화면에서 다시 결정한다.

### 화면 확인 링크

| 페이지 | 화면 HTML | Layout |
| --- | --- | --- |
| 대화 | [기본](details/screens/chat.html) · [유사 문서 선택](details/screens/chat.html#duplicate) · [색인 중](details/screens/chat.html#indexing) · [요청 취소](details/screens/chat.html#cancelled) | [배치](screen-layout.md#chat) |

## 답변의 출처 읽기

```navigation
Chat --> (/threads/{id}/messages) : 질문 전송
(/threads/{id}/messages) --> Chat : 답변 또는 근거 부족
Chat --> (open_citation) : 출처 선택
(open_citation) --> Chat(Source) : 읽기 허용
(open_citation) --> Chat : 열람 불가
Chat(Source) --> Chat : 답변으로 복귀
Chat(Source) --> Library(History) : 문서 이력
```

검색 가능한 자료가 부족하면 해당 사실을 표시하고 새 질문이나 첨부를 받는다. 출처는 답변을 만든 문서의 버전과 위치를 가리킨다. 출처를 다시 열 때는 현재 권한과 보존 상태를 확인한다. 삭제되거나 권한이 회수된 문서는 원문과 발췌문을 표시하지 않는다. 해당 근거를 사용한 기존 답변도 재표시 전에 가시성을 확인한다.

### 화면 확인 링크

| 페이지 | 화면 HTML | Layout |
| --- | --- | --- |
| 대화 | [기본](details/screens/chat.html) · [답변과 인용](details/screens/chat.html#answer) · [출처 문단](details/screens/chat.html#source) · [근거 부족](details/screens/chat.html#no-evidence) · [출처 열람 불가](details/screens/chat.html#unavailable) | [배치](screen-layout.md#chat) |
| 문서 관리 | [기본](details/screens/library.html) · [버전 이력](details/screens/library.html#history) | [배치](screen-layout.md#library) |

## 대화로 문서 수정

```navigation
Chat --> (/threads/{id}/messages) : 수정 요청
(/threads/{id}/messages) --> Chat(Clarify) : 대상 확인 필요
Chat(Clarify) --> Chat(Edit) : 대상 특정
(/threads/{id}/messages) --> Chat(Edit) : 변경안 준비
Chat(Edit) --> (/edits/{id}/apply) : 적용 승인
Chat(Edit) --> Chat : 취소
(/edits/{id}/apply) --> Chat : 새 버전 접수
(/edits/{id}/apply) --> Chat(Clarify) : 기준 버전 변경
```

변경 위치가 모호하면 문서·버전·문단을 먼저 특정한다. 변경 전후를 보고 승인해야 새 버전을 쓴다. 그사이 다른 사람이 수정했다면 만료된 변경안과 충돌 사유를 보여 주고 최신 문단에서 다시 시작한다. 승인 후 검색 공개는 색인의 완료 상태에서 확인한다.

### 화면 확인 링크

| 페이지 | 화면 HTML | Layout |
| --- | --- | --- |
| 대화 | [기본](details/screens/chat.html) · [대상 확인](details/screens/chat.html#clarify) · [변경안 확인](details/screens/chat.html#edit) · [기준 버전 변경](details/screens/chat.html#stale) · [색인 중](details/screens/chat.html#indexing) · [요청 취소](details/screens/chat.html#cancelled) | [배치](screen-layout.md#chat) |

## 인용·미사용 문서와 이력

```navigation
Library --> (/usage/documents) : 기간과 분류 조회
(/usage/documents) --> Library : 활용 현황 또는 미사용 또는 빈 목록
Library --> (/documents/{id}/versions) : 문서 선택
(/documents/{id}/versions) --> Library(History) : 이력 조회
Library(History) --> Library : 목록 복귀
```

기본 관찰 기간은 최근 30일이다. 동일 답변이 한 문서를 여러 번 인용해도 한 번만 센다. 전체 관찰 기간 동안 검색 가능했고 열람과 인용이 모두 0인 문서를 미사용으로 표시한다. 이력에서는 최초 등록·교체·채팅 수정·복원에 참여한 시각과 버전을 식별한다.

### 화면 확인 링크

| 페이지 | 화면 HTML | Layout |
| --- | --- | --- |
| 문서 관리 | [기본](details/screens/library.html) · [활용 현황](details/screens/library.html#overview) · [미사용 문서](details/screens/library.html#unused) · [활용 내역 없음](details/screens/library.html#empty) · [버전 이력](details/screens/library.html#history) | [배치](screen-layout.md#library) |

## 삭제와 보관 원본 복원

```navigation
Library --> Library(Delete) : 문서 삭제 검토
Library(Delete) --> (/documents/{id}) : 삭제 확인
Library(Delete) --> Library : 취소
(/documents/{id}) --> Library(Archived) : 삭제 반영
Library(Archived) --> Library(Restore) : 보관 원본 선택
Library(History) --> Library(Restore) : 과거 버전 선택
Library(Restore) --> (/documents/{id}/restore) : 복원 확인
(/documents/{id}/restore) --> Chat : 색인 작업 접수
(/documents/{id}/restore) --> Library : 원본 회수 완료
```

삭제 승인이 커밋되면 검색과 기존 출처의 열람을 막고, 보관함에는 원본 복원 가능 여부와 파생 색인 정리 진행을 표시한다. 보관 중인 삭제 문서와 교체 버전 모두 복원을 요청할 수 있다. 회수에 먼저 진입한 버전은 본문 복원이 불가능하며 이력에서 사유를 확인한다.

### 화면 확인 링크

| 페이지 | 화면 HTML | Layout |
| --- | --- | --- |
| 문서 관리 | [기본](details/screens/library.html) · [미사용 문서 삭제 확인](details/screens/library.html#delete) · [현재 문서 삭제 확인](details/screens/library.html#delete-current) · [보관함](details/screens/library.html#archived) · [버전 이력](details/screens/library.html#history) · [복원 확인](details/screens/library.html#restore) · [삭제한 문서 복원](details/screens/library.html#restore-document) · [복원 기한 종료](details/screens/library.html#expired) | [배치](screen-layout.md#library) |
| 대화 | [기본](details/screens/chat.html) · [색인 중](details/screens/chat.html#indexing) | [배치](screen-layout.md#chat) |

## 개인화 설정과 백그라운드 실행

```navigation
Settings --> (/me/personalization) : 개인화 끄기 또는 다시 켜기
(/me/personalization) --> Settings : 설정 반영
Settings --> Settings(Queries) : 내 질의 기록
Settings(Queries) --> Settings : 선택한 질의 삭제
Settings --> (/me/personalization) : 내 요약 초기화
(/me/personalization) --> Settings : 초기화 적용
Settings --> Chat : 새 질문
```

본인 워크스페이스 범위의 요약과 최근 최적화 시각·결과를 확인할 수 있다. 개인화를 끄면 다음 질의에서 개인 요약을 사용하지 않는다. 내 기록에서 질문 하나를 삭제하면 이를 재료로 삼은 요약을 무효화한다. 요약 초기화는 이전 개인화 결과를 비우고 초기화 이후의 질문부터 다시 쌓는다.

### 화면 확인 링크

| 페이지 | 화면 HTML | Layout |
| --- | --- | --- |
| 설정 | [기본](details/screens/settings.html) · [개인화 설정](details/screens/settings.html#privacy) · [내 질의 기록](details/screens/settings.html#queries) · [질의 삭제](details/screens/settings.html#deleted-query) · [개인화 중지](details/screens/settings.html#off) · [요약 초기화](details/screens/settings.html#reset) | [배치](screen-layout.md#settings) |
| 대화 | [기본](details/screens/chat.html) | [배치](screen-layout.md#chat) |

## 보관 기간과 공간 기준 변경

```navigation
Settings --> (check_admin) : 보관 정책 열기
(check_admin) --> Settings(Retention) : 허용
(check_admin) --> Settings : 접근 거부
Settings(Retention) --> (validate_policy) : 저장
(validate_policy) --> Settings(Retention) : 범위 오류
(validate_policy) --> (/retention-policy) : 입력 유효
(/retention-policy) --> Settings : 저장 완료 또는 권한 변경
```

기본 보관 기간은 30일로 제안한다. 공간 회수 모드를 선택하면 시작 여유 공간이 종료 여유 공간보다 작은지, 최소 보호 기간이 전체 보관 기간 이내인지 확인한다. 예시 값은 10% 미만에서 회수를 시작해 15%에서 종료하고 최초 7일을 보호한다. 최종 판정은 서버가 수행한다.

### 화면 확인 링크

| 페이지 | 화면 HTML | Layout |
| --- | --- | --- |
| 설정 | [기본](details/screens/settings.html) · [보관 정책](details/screens/settings.html#retention) · [정책 저장 완료](details/screens/settings.html#saved) · [관리자 권한 필요](details/screens/settings.html#denied) | [배치](screen-layout.md#settings) |
