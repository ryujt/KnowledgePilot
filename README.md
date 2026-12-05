# KnowledgePilot
스스로 지식을 축적하고 관리하며 최적화하는 자율형 지식 관리 시스템

[채팅형 KMS TO-BE 설계](docs/design/20261204-165020/to-be/system-design-to-be.md) · [설계 검증 이력](tests/test-history/README.md)

[프론트엔드 프로토타입 실행 및 체험 안내](prototypes/knowledge-workspace/README.md)

## 실행

### Docker로 전체 실행

`.env.example`을 `.env`로 복사하고 `OLLAMA_API_KEY`를 입력한 뒤 실행합니다.

```sh
docker compose up -d --build
```

처음 실행할 때는 임베딩 모델 다운로드가 끝나면 앱이 시작됩니다. [KnowledgePilot 열기](http://127.0.0.1:4317)에서 접속할 수 있습니다. API와 Worker는 `app` 컨테이너에서 실행되며, 문서와 검색 데이터는 Docker 볼륨에 저장됩니다. 로그는 `docker compose logs -f app`, 종료는 `docker compose down`을 사용합니다.

### Node.js로 직접 실행

Node.js 22.19 이상에서 실행합니다.

```sh
npm ci
cp .env.example .env
# .env에 OLLAMA_API_KEY 입력
npm run build
npm start
```

브라우저에서 [KnowledgePilot 열기](http://127.0.0.1:4317). `npm start`는 HTTP API와 백그라운드 Worker를 별도 프로세스로 실행합니다. 각각 실행하려면 `npm run start:api`, `npm run start:worker`를 사용합니다. 포트는 `PORT`로 변경할 수 있습니다. 저장소에는 설정 예시만 포함됩니다.

### 문서에서 답을 찾는 방법

1. **대화**에서 TXT, Markdown, 텍스트 PDF 또는 DOCX를 첨부해 전송합니다. 유사한 문서가 발견되면 비교 후 처리 방법을 선택합니다.
2. 검색 준비 완료 후 문서 내용에 대해 질문합니다. 답변 아래 출처를 열면 인용한 버전의 구절을 확인할 수 있습니다.
3. 대화에서 수정을 요청하면 변경 전후 내용을 확인하고 적용합니다. **문서 관리**에서는 버전 이력, 다운로드, 활용도, 보관함과 복원을 확인합니다.
4. **설정**에서 연결된 모델, 개인화 설정과 질의 기록을 확인합니다. 관리자는 보관 정책을 변경할 수 있습니다.

### 저장소와 검색 설정

기본 실행은 로컬 SQLite와 내장 검색을 사용합니다. 내장 검색은 키워드, 어휘·문자 단위 유사도, 개체 동시출현을 결합합니다. 설계의 외부 검색 구성을 사용하려면 Docker Compose 서비스를 실행합니다.

```sh
docker compose up -d postgres opensearch neo4j provision-model
docker compose logs -f provision-model
```

임베딩 모델 다운로드가 완료되면 아래 값을 서버와 Worker의 공통 `.env`에 추가하고 실행합니다.

```dotenv
CATALOG_BACKEND=postgres
CATALOG_DATABASE_URL=postgres://knowledge:knowledge-local@127.0.0.1:5442/knowledge
OBJECT_STORE_DIR=./data/objects
SEARCH_MODE=external
```

이 구성은 PostgreSQL 카탈로그, pgvector, OpenSearch, Neo4j와 로컬 임베딩 서비스를 사용합니다. 원본과 버전 본문은 API와 Worker가 공유하는 파일시스템 객체 저장소에 보관합니다. 각 모드는 독립된 카탈로그를 사용합니다. 기존 자료를 유지하려면 같은 모드와 데이터 경로로 다시 시작하세요.

### 사용자와 권한

기본 주소는 루프백이며 로컬 관리자 세션으로 시작합니다. 여러 계정으로 시험하려면 `KP_ACCOUNTS`에 `id`, `name`, `password`, `workspaceId`, `role`을 가진 객체의 JSON 배열을 설정합니다. 역할은 `admin`, `editor`, `reader`입니다. 설정한 계정은 브라우저의 HTTP Basic 인증으로 세션을 발급받습니다. 세션은 서버 재시작 시 만료됩니다.

관리자는 `PATCH /api/workspaces/{w}/documents/{id}/acl`에 `Idempotency-Key`와 `{"expected_acl_version":0,"acl":{"user-id":"reader"}}` 형식의 JSON을 보내 문서 권한을 설정할 수 있습니다. `acl: null`이면 워크스페이스 역할을 상속하고, 빈 객체면 관리자만 접근합니다.

### 검증

`npm test`는 임시 데이터로 세션, 업로드 재전송, 색인 공개, 인용, 권한 회수, 중복 결정, 보관을 검증합니다. PostgreSQL 통합 테스트는 임시 데이터베이스를 생성할 수 있는 연결 문자열을 `TEST_POSTGRES_ADMIN_URL`에 지정해 실행합니다. 모델 인증 정보와 워크스페이스 데이터는 커밋에서 제외합니다.

Chrome이 설치되어 있고 모델 키가 설정되어 있으면 `npm run test:browser`로 실제 모델 응답과 인용 열기를 확인할 수 있습니다. Compose 검색 테스트는 `SEARCH_INTEGRATION_TEST=1 npm test`로 실행합니다. 브라우저 검증에 외부 검색을 사용하려면 `TEST_EXTERNAL_BROWSER=1`과 `TEST_POSTGRES_ADMIN_URL`을 함께 설정합니다. 검증 과정은 임시 카탈로그를 생성하고 종료 후 정리합니다.
