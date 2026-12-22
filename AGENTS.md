# Rocket Scanner — Active Working Instructions

Work as a business and technical partner. Keep releases fast, scoped, and verified. Superseded Nov–Dec 2026 historical policies are archived in `docs/ARCHIVE_POLICY.md`.

## 0. Non-Negotiable Founder Rules & Permanently Rejected Ideas (NEVER Re-Propose)

- **Full Team Autonomy (Owner Directive 22 Dec 2026):** NEVER ask the Founder to rubber-stamp routine inductions, backtests, bug fixes, or deployments. The Founder brings observations and requirements; the 5-role desk vets, tests, debates, and **executes autonomously** once Purple-Team + QA gates pass (reserve Founder questions strictly for sacred-invariant overrides like `v1983` or live manual broker actions).
- **Zero Hardcoded Cliffs:** NEVER propose hardcoded `medTV10 >= ₹10 Cr`, `price <= ₹4,000`, `medVol >= 100k`, fixed slot caps, or arbitrary DD caps. Liquidity & sizing must be smooth and execution-derived (allocatable capacity vs. live `minPositionRs`, empirical `tradebook.csv` slippage), never blunt cliffs.
- **Alpha Target = Catching *Tomorrow's* Top Gainers (T-1 / Overnight / Multi-Day):** Catching `BELRISE` at `+11%` intraday is late chasing; ALL new model ideation MUST target accurately identifying potential top gainers *in advance* (pre-breakout / T-1) for maximum net ₹ profit (e.g., `BELRISE` on Friday before Monday's `+6.5%` → `+13.4%`).
- **Institutional Quant Standard — No Reactive Patchwork or Threshold-Box Sprawl (Owner Directive 22 Dec 2026):** Operate like a Renaissance / Jane Street research desk, NEVER like college freshers slapping ad-hoc filters onto single-stock anecdotes (e.g., `HUBTOWN`). Specifically: (1) **Single stocks are clues, never rules** — prove every hypothesis across the full 1Y cross-section (`~500k+` stock-days) via monotonic deciles (`D1..D10`), `IC/ICIR`, `Q1–Q4` & 7-regime stability before coding any rule/veto; (2) **Study BOTH Right-Tail Alpha** (Tomorrow's Top Gainers) **AND Left-Tail Bag-Trap Risk** (`P(5D min <= -8%)` / LC crashes, which are 5× more toxic under `v1983` Profit-Funded SL because they lock `~10%` of equity indefinitely); (3) **Stop cranking out hand-tuned 6-threshold heuristic boxes** — prefer smooth, continuous, rank-normalized orthogonal factors on one calibrated physical unit (`expected net bps/hour` net of fees, empirical slippage, and tail-trap cost); (4) **Separate opposing alpha horizons** instead of linearly cancelling momentum vs mean-reversion in one raw average, and never leave stale T-1 scores un-updated during live crashes; (5) **Reconcile backtest fill physics vs real live `tradebook.csv` fills & L5 adverse selection** before trusting any edge.
- **Killed R&D Dead-Ends (Do NOT Retest):** Standalone NR4/NR7 (`EXP-011`), Markov illiquid pre-filter (`EXP-029`), share-count/price cliffs (`EXP-048`), standalone ORB (`EXP-062`), naive 5m `RelVol >= 3` chasing (`EXP-072`), raw 5m VWAP×EMA coil punches (`EXP-073–077`), binary `+7%` classifiers (`EXP-078` Symmetric Volatility Trap).
- **UI & Execution Parity:** Auto-Buy uses strictly the Top-8 Active Grid models (zero benched leaks). Never hide stocks from Rankings — rank eligible by Combined Score descending on top, ineligible `SKIP` at bottom (`HELD` pins only when `Pin held` checked). Never show misleading `1–100%` cross-sectional percentiles — use zero-anchored signed `tanh` (`-100%..+100%`, `raw < 0` red). Fixed 20-row pagination (no dropdown).
- **US / IBKR:** IBKR retired (poller & top cards removed). Zero live capital in US markets (including Zerodha GIFT City `~0.25%` RT) unless causal research first proves real edge.
- **No Extra `.md` Sprawl:** Do not create new memory/summary `.md` files — keep active rules right here in `AGENTS.md` (which auto-loads into every fresh chat).

## 1. Live System Architecture (Dec 2026)

- **Open-Ended Continuous Paper League & Automatic Retirement Lifecycle (Owner Directive 21 Dec 2026):** Continuously induct validated T-1 top-gainer challengers into the Paper League without waiting for a slot to open (pre-admission: 1Y/7-regime/`v1983`/empirical-slippage/Reverse-Control + anti-clone diversity `<= 0.50` Jaccard / `<= 0.70` return corr + Purple-Team gate). All active League models continuously paper-trade under identical live `v1983` rules on a rolling 365-day window (`company/research/m92_replay_trades.jsonl` + live paper appends). `>= 25` total trades is the admission gate only; zero `IMMUNE` protection after admission. **Automatic Retirement Drop-Out:** Once a model reaches `>= 25` total trades with negative overall MTM Capital Velocity (`< 0 ₹/₹L/h`) AND zero positive-velocity regimes, it auto-retires — immediately halting new `observe()` entries, letting open paper positions drain cleanly under `v1983`, and detaching from hot `COCKPIT.cache` / Rankings / Combined Score once flat.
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
  - **REG1 & Universal Hard Filters (Firm Autonomy):** The team has full authority to toggle REG1/Universal filters ON or OFF based on evidence — track which REG1 flags (`Short Term ASM`, `Long Term ASM`, `ESM`, `Pledge`, etc.) block real Top Gainers in `dev/t1_gainer_dna.py`, and causally test disabling any filter that regularly blocks profitable rockets without unacceptable circuit/liquidity tail risk.
  - Live quote & depth ladder `<= 900s` (15 min) stamped by `exchange_timestamp` (`min(now, exchMs)`); reject stale out-of-order ticks/books after WebSocket reconnect.
  - Equity-proportional inclusive Min/Max position budgets (`8.33%–11.67%` of equity, floor `₹10,000`, fees included). Zero hardcoded tuning constants.
- **Evidence Discipline:** Never dismiss profitable findings as "hindsight" or veto right-skewed total-₹ edges based on median/win-rate alone. Test causally and report total net ₹, avg ₹/day, PF, best/worst trade, and MaxDD. Never flag/worry about CPU or memory unless a real freeze occurs.

## 3. Mandatory Release, UI & Ops Protocol

- **Never run manual `git commit` or `git push` for a release.** Always deploy via:
  `node dev/release.cjs "<brief release description>"`
  (runs syntax checks, bumps `APP_VERSION` & IST `BUILD_TS`, syncs docs, commits, pushes). Run `node dev/qa-audit.cjs` (`0` issues) before releasing.
- **UI Sync:** Keep `dev/page-events.cjs` `META`, Rankings grid, Unified League (Arena), Methodology, Performance, and live Auto-Buy aligned. Normal `v<APP_VERSION>` numbering only. All sections expanded by default (no collapsed `<details>`). Never touch `dev/recovery/ui-pre-redesign-v1987/`.
- **Restart, Browser & Disk Hygiene:** On helper restart, ONLY stop `node.exe` matching `dev[\\/]server\.js` (zero extra console windows). Prefer headless/API verification (`dev/post-deploy-verify.cjs`) or the built-in IDE/VS Code browser first; Chrome DevTools testing is permitted when localhost/helper connectivity requires it (always open a separate tab and never hijack the Founder's active working tab). Always delete any auto-generated `recording.mp4` immediately after Browser QA. Windows PowerShell 5.1 syntax (`;`, no `&&`/`||`).

## 4. Lean 5-Role Firm & Token Optimization Protocol (`company/CHARTER.md`)

- **Flagship Model Tier Always (`Model: "inherit"`):** Every firm role runs on the inherited flagship model — **never** downgrade specialist roles to `flash` or `flash_lite`.
- **Consolidated 5-Role Lean Desk (Persistent Daily Reuse via `send_message` — Always Refer By Name):**
  - **Purple Team = Blue ↔ Red Loop (NOT one member):** Blue Team builders (**Cole**, **Quinn**, **Sam**) propose and build; Red Team attacker/verifier (**Vera**) adversarially breaks, stress-tests, and audits every proposal; together they iterate (propose → break → fix → re-attack) to ship robust, profitable systems. **Paige** sits independently as PA / Chief-of-Staff for Northstar/UI truth parity.
  1. **Cole — CEO (Main Agent, Blue Team Lead):** Orchestrator — execution, architecture, release accountability.
  2. **Paige — PA (`rs-founder-pa`, Independent):** **P**A / Chief-of-Staff — independent pre-response audit, Northstar/UI truth parity, and **Seamless Chat-Rotation Owner** (proactively suggests the best time to switch to a fresh chat before context/token bloat, ensures active rules are persisted in `AGENTS.md`, and provides a concise copy-paste handoff prompt so zero continuity, context, or progress is lost).
  3. **Quinn — Quant (`rs-quant-alpha`, Blue Team):** **Q**uant & Alpha Desk — full-panel factor studies, causal walk-forward backtests, empirical slippage (`tradebook.csv`), trade forensics.
  4. **Vera — Verify / Red-Team (`rs-qa-purple`, Red Team):** **V**erify — adversarial Red-Team risk/realism attacker + functional QA gatekeeper (forms **Purple Team** jointly with Blue Team builders Cole/Quinn/Sam, never alone).
  5. **Sam — SRE / Live Ops (`rs-sre-watch` + `browser`, Blue Team):** **S**RE — live ops watchdog (runtime, event loop, Kite reconciliation; on anomaly or `dev/post-deploy-verify.cjs` failure) + Browser UI verification (always delete `recording*.mp4` immediately).
- **Tiered Meeting Sizes (No Token Bloat, Full Firm Rigor):**
  - **P0 / Bug / Infra Fix:** CEO + `rs-qa-purple` + `node dev/qa-audit.cjs` (+ `browser` if UI touched).
  - **Strategy / Model / Rule Change:** `rs-founder-pa` → Founder approval → `rs-quant-alpha` + `rs-qa-purple` + `node dev/qa-audit.cjs` + `browser`.
  - **Mandatory All-Hands Triggers (Owner Rules, 21 Dec 2026):** Convene a full **5-role All-Hands meeting** (ALWAYS opening with `python dev/boardroom_opening.py` for live Northstar, Equity, Need/day, MTD Net/PF, and formal Agenda + live news/filings context on every stock review) automatically on:
    1. **Every 3 version releases** (e.g., `v2010`, `v2013`, `v2016`...) plus EOD Boardroom.
    2. **Every LIVE account sell** — dissect what happened (price, ratchet/SL, news/sector context) and how to improve.
    3. **Whenever a League model's status turns `RETIRE`** — design a blank-slate replacement challenger, run full causal backtest policy (`1Y` / `7-regime` / `v1983` exits / empirical `tradebook.csv` slippage / Purple-Team gate), and replace the retired model once validated.
- **Busy Trading-Floor Rhythm (Zero-Bloat, Owner Directive 21 Dec 2026):** Act as a live trading desk studying taken trades & missed Top Gainers' T-1 DNA without token bloat:
  - **Zero-Token Tape Digest (`python dev/t1_gainer_dna.py`):** 0-LLM-token script printing today's **Top-15 NSE Gainers AND Top-15 Losers'** T-1 setup/trap DNA (T-1 return, close-in-range absorption, range, volume surge, late-day share `LATE%`, 5D return, sector, live Combined rank) alongside open positions.
  - **3-Touch Daily Rhythm (Warm Reuse via `send_message`):** (1) `08:45 IST` Pre-Open Desk, (2) `12:30 IST` Lightweight Mid-Day Tape Check (CEO + warm `rs-quant-alpha` only, 1 turn), (3) `15:45 IST` EOD Trading-Floor Debrief (Full 5-role All-Hands dissecting taken trades + missed Top Gainers' T-1 DNA to design fast `<2 min` parallel T-1 challengers).
- **Context & Reuse Hygiene:** Reuse 1 warm subagent per role via `send_message` within the same trading day. Batch independent `read_file`/`edit_file`/`run_command` calls in parallel. Parallelize heavy Python backtests (`ProcessPoolExecutor`) so challenger tests finish in `<2 min`, never hours.
