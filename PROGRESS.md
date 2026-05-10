# Cast — 진행 상황

> 최종 업데이트: 2026-05-10 (P3.6 + concurrent session 격리)
> Plan 원본: [PLAN.md](./PLAN.md)
> Cast 저장소: `cast/` (microsoft/vscode fork)
> Plugin 저장소: [github.com/ruucm/claude-code-cast](https://github.com/ruucm/claude-code-cast)

범례: ✅ 완료 · 🟡 진행 중 · ⚪ 미시작

---

## Phase 0 — 빌드 환경 & 디자인 결정 ✅

| 작업 | 상태 |
|---|---|
| VS Code 빌드 환경 셋업 (Node 22.22.1 via asdf, npm install) | ✅ |
| VS Code 코드 구조 탐색 (terminal, workbench, theme) | ✅ |
| 디자인 방향 결정 (Cursor 풍 다크 미니멀 + 4축 차별화) | ✅ (PLAN.md §1.1) |
| 에디터 이름 결정 — **Cast** | ✅ |
| 라이선스 / 마켓플레이스 / 사이닝 체크리스트 | ✅ |

---

## Phase 1 — Fork 셋업 & 브랜딩 ✅

| 작업 | 상태 | commit |
|---|---|---|
| microsoft/vscode 직접 import + 우리 main 브랜치 | ✅ | (clone) |
| product.json 오버라이드 (이름/CLI/dataFolder/bundle id) | ✅ | `82e1b734f03` |
| 브랜딩 로고: Fragment C (light variant) → `.icns` | ✅ | `07a3d8747b0` |
| Cast Light theme 작성 + default 등록 | ✅ | `07a3d8747b0`, `a186d5fd539` |
| Anthropic SVG brand mark (사이드바) | ✅ | `7309619e35c` |
| 알림 emoji 제거 (Rams brand discipline) | ✅ | `7309619e35c` |
| Welcome page 첫 launch 비활성 | ✅ | `c4bfdaf76b5` |
| macOS arm64 빌드 자동화 (`gulp vscode-darwin-arm64-min`) | ✅ | (명령) |
| Code sign helper (`build/cast-sign.mjs`) | ✅ | `9fcd00ef503` |
| 자동 업데이트 인프라 | ⚪ | — |
| Apple Developer ID Application 인증서 | ✅ (`NAN24D758Z`) | (사용자) |
| Notarization 자동화 (`build/cast-release.sh`) | ✅ | `6aab7150458` |
| **첫 alpha 배포** (`Cast.dmg` 친구한테 줄 수 있음) | ✅ | (`/Users/yongmin/Downloads/_personals/my-agents/Cast.dmg`) |

---

## Phase 2 — 에이전트 터미널 v1 ✅

핵심 차별화 — 멀티 에이전트 사이드바 + turn 단위 알림. 모두 작동.

| 작업 | 상태 | commit |
|---|---|---|
| 데이터 모델 + interfaces (`ICastAgent`, `ICastAgentService`) | ✅ | (초기) |
| Shell-integration 기반 자동 감지 (11개 agent kind) | ✅ | (초기) |
| 명시적 마킹 + ⌘⇧A 키바인딩 | ✅ | (초기) |
| OSC 777 ;notify 핸들러 (xterm parser) | ✅ | (초기) |
| **file-based IPC** (events.jsonl + IFileService.watch) | ✅ | `446ff0f4cb4`, `80651af8066` |
| **사이드바 turn 단위 update** (working / done / awaiting-input) | ✅ | (위 두 commit) |
| 도구 표시 (`working · 8s · Bash`) | ✅ | (위) |
| OS 알림 (Web Notification, Cast 브랜딩) | ✅ | `7a2bf6cf63f` |
| Heartbeat + osascript dedupe (Cast 활성 시 osascript skip) | ✅ | `114c3b72179` |
| In-app 토스트 + Focus terminal 액션 | ✅ | (초기) |
| `claude-code-cast` plugin (별도 GitHub repo) | ✅ | [ruucm/claude-code-cast](https://github.com/ruucm/claude-code-cast) |
| session_id 기반 이벤트 라우팅 + agent terminal 우선 fallback | ✅ | `b917a450a20` |
| 같은 cwd에 두 Claude 동시 실행 시 session 격리 (보강) | ✅ | `fc0c2850acb` |
| 외부 터미널/다른 Cast의 Claude hook 무시 (cwd 미매칭 → drop) | ✅ | `7ce5e0b81bc` |
| ActivityBar 최상단 + 첫 launch 시 Cast 자동 open | ✅ | `c56f5a0475a` |
| Codex/Cursor/Gemini brand SVG + 이모지 변경해도 brand 유지 | ✅ | `98499223d1a` |
| ActivityBar reorder migration (기존 install도 Cast 최상단으로) | ✅ | `fb0a6f2e0bc` |
| 사이드바에서 brand SVG + emoji 동시 렌더 | ✅ | `f687983170f` |

---

## Phase 3 — 디자인 시스템 🟡

부분 완료. light theme + 로고는 끝, dark variant 등은 미시작.

| 작업 | 상태 | commit |
|---|---|---|
| 디자인 토큰 레이어 (Cast 브랜드 컬러 정의) | ✅ (theme JSON 안) | `07a3d8747b0` |
| **Cast Light theme** (default — 흰/검정/빨강 액센트, Rams) | ✅ | `07a3d8747b0` |
| Cast Dark theme (사용자 dark mode 시) | ⚪ | — |
| 사이드바 / 액티비티바 / 상태바 / 타이틀바 색감 | ✅ (Light에 한해) | `07a3d8747b0` |
| 타이포그래피 (Pretendard/Geist 번들) | ⚪ | — |
| 자체 아이콘 시스템 (Lucide 등으로 Codicon 부분 교체) | ⚪ | — |
| 마이크로 인터랙션 (transitions, sounds) | ⚪ | — |
| Anthropic Claude SVG mark (사이드바, 첫 brand asset) | ✅ | `7309619e35c` |
| aider/Cursor/Codex/Gemini 등 진짜 brand SVG 추가 | ⚪ | (점진) |

---

## Phase 4 — 차별화 강화 ⚪

다음 우선순위에 따라 결정. 현재 모두 미시작.

| 작업 | 상태 | 메모 |
|---|---|---|
| 에이전트 간 메시지 패스 / 협업 | ⚪ | 한 agent 결과를 다른 agent에 전달 |
| 작업 → PR 자동 변환 | ⚪ | — |
| 멀티 에이전트 오케스트레이션 뷰 (간트) | ⚪ | — |
| AI 아바타 자동 생성 | ⚪ | — |
| 작업 히스토리 / 타임라인 | ⚪ | — |
| 토큰/비용 트래킹 통합 뷰 | ⚪ | — |

---

## Phase 5 — 배포 & 마케팅 🟡

배포 파이프라인 완성, 마케팅 사이트 등은 미시작.

| 작업 | 상태 | 메모 |
|---|---|---|
| Notarized `.dmg` 친구 배포 가능 | ✅ | `Cast.dmg` 452MB |
| 자동 업데이트 (Squirrel.Mac / electron-updater) | ⚪ | — |
| Intel Mac 빌드 (`vscode-darwin-x64-min`) → universal `.dmg` | ⚪ | — |
| GitHub Releases 자동 업로드 (CI) | ⚪ | — |
| 랜딩 페이지 (`cast.dev` 등) | ⚪ | — |
| 한국어/영어 데모 영상 | ⚪ | — |
| Product Hunt / HN 런치 | ⚪ | — |

---

## 이번 세션 commit 누적 (cast 저장소)

| commit | 작업 |
|---|---|
| `446ff0f4cb4` | P1: file-based IPC for turn-by-turn sidebar |
| `7a2bf6cf63f` | P2 partial: heartbeat + Web Notification diagnostics |
| `114c3b72179` | P2 dedupe: osascript skip when Cast is active |
| `80651af8066` | P2 fix: trailing newline + directory watch |
| `82e1b734f03` | P3: Cast 브랜딩 (product.json) |
| `07a3d8747b0` | P3.5: Fragment C light icon + Cast Light theme |
| `7309619e35c` | P3.6: Anthropic SVG mark + emoji 제거 |
| `9fcd00ef503` | P4: cast-sign.mjs (Developer ID 사인 helper) |
| `60a4fc5e927` | chore: vendored claude-code-cast plugin 제거 (별도 repo) |
| `a186d5fd539` | fix(theme): cast-light.json `</content>` 제거 |
| `c4bfdaf76b5` | feat(branding): startupEditor default = 'none' |
| `6aab7150458` | build: cast-release.sh — one-shot dmg pipeline |
| `32236b61716` | feat(castAgent): per-session character + context menu + active highlight |
| `ba25e697fa5` | docs: cast development quickstart + PROGRESS.md |
| `b917a450a20` | fix(castAgent): stable session routing across cwd changes (P3.6) |
| `fc0c2850acb` | fix(castAgent): isolate concurrent Claude sessions sharing a cwd |
| `7ce5e0b81bc` | fix(castAgent): drop hooks from claude sessions outside this window |
| `c56f5a0475a` | feat(castAgent): top of activity bar + open on first run |
| `98499223d1a` | feat(castAgent): brand SVGs for codex/cursor/gemini + preserve on emoji edit |
| `fb0a6f2e0bc` | fix(castAgent): also reorder activity bar on first run for existing installs |
| `f687983170f` | fix(castAgent): show brand SVG *and* emoji together in sidebar |

---

## 다음 작업 후보

| P | 작업 | 가치 | 추정 시간 |
|---|---|---|---|
| P5.1 | Intel Mac 빌드 + universal `.dmg` | x64 친구 배포 가능 | 30분 |
| P5.2 | 자동 업데이트 인프라 (electron-updater + GitHub Releases) | 사용자 매번 dmg 다운로드 안 함 | 반나절 |
| P3.1 | Cast Dark theme 작성 (사용자 dark mode 사용 시) | UX 완성도 | 1시간 |
| P5.3 | 다른 에이전트 brand SVG (aider/Cursor/Codex/Gemini) | 시각 일관성 | 1시간 |
| P5.4 | Welcome page에 "Install Claude Code integration" 자동화 | 친구 onboarding 매끄러움 | 1~2시간 |
| P4.1 | 멀티 에이전트 오케스트레이션 뷰 (간트 / 타임라인) | Cast 차별화 강화 | 4~6시간 |
| P5.5 | 랜딩 페이지 (cast.dev) | 외부 유입 | 반나절 |

---

## 알려진 제약 / TODO

- ⚠️ macOS arm64 only 배포. Intel Mac 친구는 별도 빌드 필요
- ⚠️ Cast plugin install은 사용자가 수동 (`/plugin marketplace add ruucm/claude-code-cast`)
- ⚠️ aider, Cursor 같은 Claude Code 외 에이전트는 hook 없어서 turn 단위 update 안 됨 (자동 감지로 시작 표시만)
- ⚠️ 시스템 dark mode에서도 Cast Light theme 강제 (사용자 manual로 dark theme 변경 가능)
