# Rocket Scanner — Active Working Instructions

Work as a business and technical partner. Keep releases fast, scoped, and verified. Superseded Nov–Dec 2026 historical policies are archived verbatim in `docs/ARCHIVE_POLICY.md`.

## 1. Live System Architecture (Dec 2026)

- **Unified 15-Model Continuous Paper League:** All 15 distinct models (3 duplicate entry clones retired) continuously paper-trade under identical live `v1983` rules on a rolling 365-day window (`company/research/m92_replay_trades.jsonl` + live paper appends). `>= 25` total trades is the admission gate only; zero `IMMUNE` protection after admission.
- **One Regime Formula Everywhere:** `% of NSE stocks > Today's Open` classified against rolling 250-day `P33/P67` terciles into **7 transition regimes** (`PURE_BULL`, `NEUTRAL_TO_BULL`, `BULL_TO_NEUTRAL`, `PURE_NEUTRAL`, `BEAR_TO_NEUTRAL`, `NEUTRAL_TO_BEAR`, `PURE_BEAR`), with a 30-minute intraday latch in live trading.
- **One Metric Everywhere — Signed MTM Capital Velocity (`dev/capital-velocity.cjs`):**
  - `Velocity (₹/₹L/h) = (Realized last-25 closed trades in regime + Open MTM of positions entered in that regime, after fees & slippage) ÷ ((Live Equity / 100,000) × NSE Session Hours Held)`.
  - Top 8 inducted models by current-regime Capital Velocity earn `ACTIVE` slots feeding the Rankings grid and Combined Score; `#9+` stay in `BENCH` / `RETIRE` (continuously paper-trading).
  - Positive Active models split `+100%` weight; negative Active models carry negative veto weights without crushing positive winners. Zero positive models → Combined `<= 0%` → Auto-Buy sits in cash.
- **Live Execution (`executionMode: 'combined' | 'single'`, default `'combined'`):**
  - Live Kite Auto-Buy executes positive Combined-Score stocks clearing exact Zerodha delivery round-trip cost drag (`dev/combined-exec.cjs`), logging pro-rata `contributors[{model, share}]` to `Scanner Uploads/combined_buy_audit.jsonl`.
  - No Grid model is switched into a `LIVE` mirror segment in `'combined'` mode.

## 2. Sacred Trading, Risk & Data Invariants (Never Violate)

- **Universal Profit-Funded Partial SL (`v1983`):** Every loss-bearing exit (new or carried, live or paper) requires today's available booked-profit allowance (`LOSS_BUDGET`, `50%` share, zero prior-session carryover, `₹3,186` min-trim DP guard). Zero booked profit today = no loss-bearing sell authorization.
- **Green Arming & Trailing Ratchet:** Sacred `BE + ₹75..₹300` (min `0.29%` floor) green arming + monotonic upward ratchet (100% full qty on green exits). Confirmed stops are never lowered.
- **Entry & Data Gates:**
  - NSE complete price-band report: require `>= 20%` or explicit `No Band` (block missing/stale).
  - Live quote & depth ladder `<= 900s` (15 min) stamped by `exchange_timestamp` (`min(now, exchMs)`); reject stale out-of-order ticks/books after WebSocket reconnect.
  - Equity-proportional inclusive Min/Max position budgets (`8.33%–11.67%` of equity, floor `₹10,000`, fees included). Zero hardcoded tuning constants.
- **Evidence Discipline:** Never dismiss profitable findings as "hindsight" or veto right-skewed total-₹ edges based on median/win-rate alone. Test causally and report total net ₹, avg ₹/day, PF, best/worst trade, and MaxDD. Never flag/worry about CPU or memory unless a real freeze occurs.

## 3. Mandatory Release, UI & Ops Protocol

- **Never run manual `git commit` or `git push` for a release.** Always deploy via:
  `node dev/release.cjs "<brief release description>"`
  (runs syntax checks, bumps `APP_VERSION` & IST `BUILD_TS`, syncs docs, commits, pushes). Run `node dev/qa-audit.cjs` (`0` issues) before releasing.
- **UI Sync:** Keep `dev/page-events.cjs` `META`, Rankings grid, Unified League (Arena), Methodology, Performance, and live Auto-Buy aligned. Normal `v<APP_VERSION>` numbering only. All sections expanded by default (no collapsed `<details>`). Never touch `dev/recovery/ui-pre-redesign-v1987/`.
- **Restart & Disk Hygiene:** On helper restart, ONLY stop `node.exe` matching `dev[\\/]server\.js` (zero extra console windows). Always delete any auto-generated `recording.mp4` immediately after Browser QA. Windows PowerShell 5.1 syntax (`;`, no `&&`/`||`).

## 4. Token Optimization & Tiered Agent Routing Protocol

- **Tiered Model Routing:**
  - **Main Model (`inherit` — Neon Medium / Pro):** Strategy/quant design, architecture, risk/execution changes, final synthesis.
  - **Fast / Low-Cost Subagents (`Model: "flash"` or `"flash_lite"`):** Codebase searches, log/file forensics, routine QA checks, syntax/test runs, data audits.
  - **Full Multi-Agent Meetings (3+ agents):** Reserve strictly for major strategy, architecture, or risk changes — handle scoped 1–2 file fixes directly in 1–2 batched parallel turns.
- **Subagent Reuse:** Reuse an active subagent via `send_message(conversationId)` for follow-ups on the **same task/files** within the same session and model; start a fresh `flash` subagent for unrelated routine tasks.
- **Context Hygiene:** Batch independent `read_file`, `edit_file`, and `run_command` calls in parallel to minimize turns. Use targeted `Select-String` + small line slices on large files (`app.js`, `dev/server.js`) and keep shell output concise. Start a fresh chat per trading day / major initiative or run `/compact` before context bloats.
