# Docktron

Docktron is Ahmad's phone-first assistant, forked from OpenUltron (Apache-2.0;
see LICENSE/NOTICE and android/CREDITS.md for OpenPhoneUse MIT credit).
Built in GitHub Actions inside this repository — see
`.github/workflows/docktron-android.yml` (Actions tab → Docktron Android APK →
Run workflow → download the Docktron-debug-apk artifact).

Principles: online on conditions (Offline / Ask-first / Online), approval
before send/buy/post/delete, Pilot refuses banking/payment/password apps,
audit log, no cloud backend, no silent payments or sending.

## Status (source, phone-only)

All Docktron UI lives under the **Docktron** tab in the app
(`frontend/src/pages/DocktronPage.tsx`, panels in
`frontend/src/components/docktron/`, logic in `frontend/src/lib/docktron-*.ts`
with vitest coverage per phase).

- **Phase 0** — rebrand + safety foundation + Actions APK build.
- **Phase 1 — Presence**: editable IDENTITY/SOUL/USER/MEMORY files,
  safety centre wired to `docktron-safety.ts` (modes, decision table, audit
  log, kill switch), chat cards (options/confirm/sources/list), instant
  commands, i18n en/ar/ur/bn/es with RTL, floating bubble overlay
  (`BubbleService.kt`) + Quick Settings tile.
- **Phase 2 — Browser/research/memory**: BYOK search (Tavily/Exa/Brave),
  reading panel + page watches, memory facts with tombstones, document RAG
  (on-phone TF-IDF, cited, abstains), deterministic routines, notification
  triage (`DocktronNotificationListener.kt`, codes scrubbed, on-device).
- **Phase 3 — Connectors/scheduled/docs**: connector catalogue with honest
  limits, BYO OAuth PKCE, GitHub PAT + Home Assistant reads, Gmail/Maps
  hand-offs, governed remote MCP client (allowlist, write approval),
  scheduled briefs/reminders/checks, local doc generation
  (MD/Word/CSV/slides/.ics/PDF-via-print), spaces (custom tools).
- **Phase 4 — Voice/models**: push-to-talk STT/TTS UI, voice settings,
  transcripts + SRT export, OpenAI-compatible providers (badged
  local/cloud, gated), Pals, model manager over the fork's LiteRT-LM Gemma.
- **Phase 5 — Life admin**: goals, negotiation drafts inside a hard max
  price, price tracking, Reed job search (BYOK, no auto-apply) + CV
  invented-claim check, tutor cloze quizzes, RSS news, podcast briefing
  via on-phone TTS.

## Honest partials / not promised

- Bubble opens the app; it does not host full chat over other apps
  (assistant-role session is a later native step).
- Wake word is opt-in settings only — no always-on keyword model yet;
  Android 14+ also blocks boot-start mic services.
- GGUF dual-engine is catalogue + RAM badges only; the native GGUF plugin
  is not in the tree. LiteRT-LM Gemma is the on-device engine today.
- RAG ranking is lexical TF-IDF; PDF/DOCX need text extraction before
  import (.txt/.md/paste today).
- Scheduled/background work is inexact (Android ≥15 min, no server push);
  exact reminders hand off to clock/calendar.
- Gmail reading, Spotify control, banking automation, silent
  send/buy/apply/post, voice cloning: not built, by policy/design.
- BYOK keys/tokens are stored on-phone (localStorage today; Keystore vault
  migration is the hardening step — the fork's vault covers PC-link keys).
