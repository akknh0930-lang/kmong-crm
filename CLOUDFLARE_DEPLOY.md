# ☁️ Cloudflare Pages 1분 온라인 배포 가이드 (`kmong-crm v2.4.0`)

GitHub 저장소(`akknh0930-lang/kmong-crm`) 하나를 Cloudflare Pages에 연결하면 **모바일·PC 겸용 PIN 잠금 온라인 대시보드** + **크롬 확장 프로그램 자동 동기화 API**가 무료로 24시간 실행됩니다.

---

## 1단계. KV 저장소 생성 (10초)
1. Cloudflare 대시보드 → 왼쪽 메뉴 **`Storage & Databases`** → **`Workers KV`**
2. **`Create a namespace`** 클릭 → 이름에 **`kmong-crm-kv`** 입력 후 생성

## 2단계. Cloudflare Pages에 GitHub 연결 (20초)
1. 왼쪽 메뉴 **`Workers & Pages`** → **`Create`** → **`Pages`** 탭 → **`Connect to Git`**
2. 저장소 **`akknh0930-lang/kmong-crm`** 선택
3. 빌드 설정 (그대로 비워두면 됩니다):
   - **Production branch**: `main`
   - **Framework preset**: `None`
   - **Build command**: *(비움)*
   - **Build output directory**: *(비움 또는 `/`)*
4. **`Save and Deploy`** 클릭 → `https://kmong-crm.pages.dev` (또는 유사 주소) 발급 완료!

## 3단계. KV 바인딩 + 접속 비밀번호(PIN) 설정 (20초)
생성된 Pages 프로젝트 → **`Settings`** 메뉴에서 딱 2가지만 추가합니다:

1. **`Bindings` (또는 `Functions` → `KV namespace bindings`)**
   - Variable name: **`KMONG_KV`** *(대문자 정확히 일치!)*
   - KV namespace: 방금 만든 **`kmong-crm-kv`** 선택 → 저장
2. **`Variables and Secrets` (또는 `Environment variables`)**
   - Variable name: **`DASHBOARD_PIN`**
   - Value: 본인이 사용할 접속 비밀번호 (예: `2026kmong!`) → **Encrypt(비밀)** 체크 후 저장
   - *(선택)* 온라인에서도 텔레그램 버튼 1번으로 바로 보내려면 아래 2개도 추가(Encrypt):
     - `TELEGRAM_BOT_TOKEN`: 텔레그램 봇 토큰
     - `TELEGRAM_CHAT_ID`: `8285810002`
3. **`Deployments`** 탭에서 최신 배포 우측 `···` → **`Retry deployment`** 1회 클릭 (환경변수·KV 반영)

## 4단계. 크롬 확장 프로그램과 연결 (10초)
1. `https://본인주소.pages.dev` 접속 → **`✅ Cloudflare KV + PIN 보안 정상 연결됨`** 확인 후 PIN 입력해 잠금 해제
2. PC 크롬 확장 프로그램(`v2.4.0`) → **`☁️ 클라우드 · 텔레그램`** 탭 →
   - **Cloudflare Pages URL**: `https://본인주소.pages.dev` (커스텀 도메인 연결 시 그 주소)
   - **접속 비밀번호**: 설정한 `DASHBOARD_PIN`
   - **`[연동 설정 저장]`** → **`[☁️ 지금 클라우드로 올리기]`** 클릭!
3. 끝! 앞으로 강남 PC 크롬에서 크몽 대화를 수집하거나 메모·발송상태를 바꾸면 **3.5초 내 자동 동기화**되어 휴대폰·김포 PC 어디서나 실시간으로 확인·수정할 수 있습니다.
