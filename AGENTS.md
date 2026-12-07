# Working instructions

- Work as a business and technical partner. Keep releases fast and scoped. Work directly unless the owner explicitly requests delegation.

## Combined model selection - owner, 13 November 2026

- Markov structural eligibility and common universe checks precede candidate inference; causal regime-specific mRMR weights feed the existing five-member Ensemble.
- Select at most the top five strictly positive Ensemble scores, with deterministic ties. The fifth selected score is an automatic relative cutoff, not an editable fixed 0.5 threshold. Fewer than five positive candidates means a smaller shortlist.
- Preserve the tested selection order: rank the reference candidate pool, select five, then require fresh live VWAP reclaim only (anti-chase band and pre-entry offer-vs-cap gate retired 17 Nov 2026 by owner; the IOC order's own +0.25% cap still bounds execution). Do not silently promote the sixth name because a higher-ranked name is waiting.
- Only live entry-qualified candidates publish numeric recommendation scores. Failed stages remain inspectable with reasons. Shared allocation, broker validation, fees, cash controls, and trailing exits remain authoritative.
- Combined-model GO requires a verified live price and depth ladder no older than 15 minutes (900 seconds, aligned with MRMR; updated 16 Nov 2026 while keeping 30s global stream freshness), an available sell offer (price cap enforced by the IOC order itself), and exchange session VWAP. Page readiness and broker authorization use the same freshness limit; candle-derived VWAP must not replace exchange VWAP on the entry path.
- Preserve full-universe market/sector context and the original cross-sectional score calibration. Removing reference stocks from those calculations changes the model; do not claim that pruning alone preserves the tested strategy.


## Shared mRMR learning - owner, 16 November 2026

- Both Original mRMR and Markov / mRMR / Ensemble use `mrmr-prior-close-return-v2`.
- Across the full filtered stock universe, correlate each indicator at the previous session close with the actual percentage return from that close to the current price. Include positive, flat and negative returns.
- Learn continuous Pearson relevance and redundancy on prior-close observations, refresh weights with current returns, and use signed weighted current-universe percentiles for standalone scores.
- The combined model projects the canonical live indicator weights into its existing Ensemble inputs. Historical training uses prior-close observations and actual subsequent returns known before each training observation. Reject legacy snapshot versions.

## Mandatory Release Protocol (Release Expert) - 8 November 2026

- **Never manually run `git commit` or `git push` for a release.**
- Whenever any user-facing code or strategy change is ready to deploy, hand off the release to the Release Expert by executing:
  `node dev/release.cjs "<brief release description>"`
- The Release Expert enforces that:
  1. `app.js`, `strategy.js`, and `finance.js` pass syntax validation.
  2. `APP_VERSION` in `app.js` is automatically incremented.
  3. `BUILD_TS` in `app.js` is stamped with the exact current IST timestamp (`YYYY-MM-DD HH:mm IST`).
  4. Documentation files (`brief.md`, `CLAUDE.md`, `AGENTS.md`) are synchronized with the new version and release description.
  5. Tracked web assets and documentation are staged and committed under `v<APP_VERSION>: <description>`.
  6. The release is pushed to `origin master` and clean git status is verified.
- Skipping `dev/release.cjs` is forbidden because it leaves the on-screen version and timestamp stale in the user's browser.

## Unified Profit-Underwritten Opportunity Swap (PUOS) Policy - owner, 11 November 2026

- Standalone trims to cash are retired. The system never sells underwater holdings merely to hold idle cash.
- Realized booked profits from today only (no prior-session carryover) (configured via `Loss trim budget %`) strictly underwrite Opportunity Swaps.
- An Opportunity Swap is only permitted if the sacrifice loss is fully covered by available booked net profit (`LOSS_BUDGET.available()`). Zero banked profit completely blocks loss-bearing swaps to preserve account principal.
- An asymmetric expectancy hurdle is enforced: the incoming buyer's potential target gain must be >= the sacrifice's realized loss. Sacrifices are resized to smaller partial trims if necessary so the trade is net positive upon reaching target.
- Profitable runners are strictly protected and never sacrificed.

## Shared trading and testing policy - owner, 5 November 2026

- Live, account replay and strategy backtests call the same score-proportional allocation and execution rules. Only strategy-specific entry conditions vary. Native CUM retains the original v1617 VWAP entry/crossing/rebuy chain (implicit zero boundary, original +0.5 entry band) and is not filtered through StratGen RVOL/universe/held-position vetoes. Owner-approved replacement on 5 November adds DX_market60 entry filters: native second rise >3x first, the tested March-selected 200-stock sample, >=50% fresh intraday above-open breadth (>=100 stocks), prior stock close > EMA20 > EMA50 and >=60% prior closes above EMA20. Common allocation/exits are unchanged.
- Allocate available cash in proportion to positive executable stock scores; binary pass/fail strategies give equal weights to passing stocks. Enforce whole shares, dynamic MLoT cost coverage, fees, liquidity caps and cash reservations. If minimum viable orders cannot all fit, fund higher scores first. The former Min % Capital setting and StratGen percentage controls are retired.
- Account replay starts with actual holdings and free cash. Invested holdings cannot be spent again.
- Strategy backtests start flat with the full real account equity as cash (holdings/positions at current market value plus available cash), then fund entries only from remaining cash and filled exits. This initial-state difference was explicitly confirmed by the owner; it is not a different execution policy.
- Obtain, timestamp and retain monetary inputs from actual account data. Never hardcode example balances or silently substitute default capital. Preserve original snapshots and results.
- Use common RS exits with no minimum holding time, no maximum holding deadline, and separate realized/unrealized marks. Model unavailable tick/depth observations explicitly; do not claim exact broker fills or live fidelity from shared-code checks alone.
- Display the generated/currently tested strategy and progress while research runs. Never show a completed test before it completes.
- Do not place orders or silently change saved account/surveillance settings as part of research. User-authorized allocation changes apply through the existing live execution path.

## Owner controls - 6 November 2026

- Superseded 16 Nov 2026: Stocks per allocation is retired. Owner position limits (16 Nov 2026): Min position Rs (default 25,000) and Max position Rs (default 50,000) replace Stocks per allocation for normal allocation buys. No normal buy order is smaller than Min; free cash below it waits. A stock's total position (holding + new buy) never exceeds Max; extra cash stays free. The number of names follows from cash and the limits, with score-proportional sizing between them and the existing top-5 combined-model selection unchanged. Live page plan, helper Auto-Buy/bridge authorisation, and account replay use the same limits; old snapshots without limits keep their recorded count. Opportunity-swap buys and all sell/trim rules (PUOS) are unchanged.
- Superseded 16 Nov 2026: Target + % sets only the arming hurdle (1.25% + Target + %; 0 preserves immediate breakeven arming) before placing a single-leg trailing stop, without clamping the stop up to a tight minimum-profit floor. Once armed at or above the hurdle, the stop starts at breakeven / MLoT trail (`trailStep`) and ratchets upward monotonically via MLoT and Markov adaptation. Keep raw dynamic state separately, preserve locked trigger prices and one confirmed single-leg GTT ID, and retain explicit research overrides.

## Inclusive allocation budgets - owner, 17 November 2026

- Min/Max allocation rupees include buy charges. Min is the minimum cash budget to allocate, with whole shares rounded down inside it. Max caps existing holding value plus new shares and buy charges. Normal allocation uses available cash without an extra fixed rupee reserve. The page, broker authorisation and replay apply the same budget semantics.

## Automatic target addition - owner, 17 November 2026 (editable override - 18 November 2026)

- Target + % defaults automatically to the MLoT history total weighted median, using the same covered-stock-weighted harmonic calculation and two-decimal rounding as the displayed total.
- The user may manually type any value from 0 to 100% into `Target + %` (`targetExtraManual: true`) to override the automatic MLoT value, or clear the field to revert back to automatic MLoT tracking. Retain the last available auto value while history loads.

## MRMR entry guards - owner, 17 November 2026

- Original mRMR entries (score at or above floor) additionally require: (1) VWAP basing - a stock below session VWAP must have crossed it at least twice today; (2) no heavy selling volume - last 15 one-minute bars net down, at least 60% of their volume on down bars and bar volume at least 1.5x the session norm blocks entry. Metrics come from the mRMR worker's 1-minute bars; both guards are skipped until 15 session bars exist. Shared by the page and broker authorisation via picks/crossings (S.mrmrEntryGuard).

## Corrected mRMR indicator contract - owner, 17 November 2026

- Preserve prior-close continuous-return learning (`mrmr-prior-close-return-v2`) and the 218-indicator schema. Use real completed session candles for technical inference, with no appended flat quote candle; await the first completed session candle. Live price/depth and exchange VWAP remain authoritative for entry readiness.
- Session VWAP participation, dispersion and slopes exclude prior sessions. ADX uses Wilder smoothing, MACD histogram slope compares historical histograms, and named EMA9 inputs use period 9.
- Validate all 52 Ensemble semantic weight mappings against canonical indicator names and reject missing mappings. Indicator contract `mrmr-completed-indicators-20261117-v1` is mandatory for fresh snapshots and model caches; reject legacy indicator snapshots. No chase/volume research cutoffs, hand-set weights, allocation or exit changes were approved in this correction.

## VWAP / T-2 AVWAP Cross model - owner, 17 November 2026

- Separate AVWAP_CROSS model: existing universal hard filters, then binary upward crossover of session VWAP over AVWAP anchored at T-2 trading-session open. No mRMR score or indicator guards.
- Both signal lines use completed 5-minute HLC/3-volume bars; previous session-candle VWAP <= AVWAP and latest VWAP > AVWAP. No overnight comparison, no forming candles, no first or last session candle. Signal expires at the next candle close.
- Require T-2/T-1 history and current-session data; exchange calendar determines anchor and candle boundaries. Exchange VWAP/live quotes/depth remain execution inputs. Shared allocation and trailing exits apply; passing stocks have equal binary score 1.
- CUM removed from the visible dropdown; saved strategy is not silently switched. Original mRMR and combined model are unchanged.

## AVWAP rolling data visibility - owner, 18 November 2026

- Candle loading and numeric display run independently of entry eligibility and first/last-candle restrictions. Show the first completed session candle immediately; compare adjacent completed values for crossing without an additional confirmation delay.
- Keep completed T-2/T-1 history as a rolling baseline, refresh today separately, and preserve timestamped display values while refreshing and across helper restarts. Pre-open prior-session VWAP is explicitly dated and never treated as today's entry evidence.
- Block trade authorization during the first and last session candle even when a preceding candle supplied a crossover. Cached display-only values cannot authorize trades.

## Chart-aligned AVWAP crossing attribution - owner, 18 November 2026

- Attribute upward crossings to the linear intersection between the previous/current indicator points plotted at their 5-minute candle start times. Exclude intersections inside the first/last session candle, independently of execution-time guards.
- Detection still uses completed candles only. Never backdate execution or use the later point before its candle completes. Broker authorization recomputes the intersection and retains both values, anchor, crossing time and detection time. Reject prior AVWAP policy snapshots.

## AVWAP 4-candle uptrend & jump band - owner, 18 November 2026

- AVWAP_CROSS upward crossovers additionally require 4 contiguous completed 5-minute current-session candles (`t - prev_t == 5 min`, `volume > 0`) with non-red closes (`close >= open`), strictly rising candle closes (`C[t-3] < C[t-2] < C[t-1] < C[t]`), strictly rising session VWAP (`V[t-3] < V[t-2] < V[t-1] < V[t]`), and a 1-bar Session VWAP jump `100 * (V[t] / V[t-1] - 1)` within the `0.30%–0.50%` sweet spot (`AVWAP_JUMP_BAND`).
- Crossings before 4 completed session candles, failing the contiguous rising candle/VWAP check, or outside the `0.30%–0.50%` jump band remain inspectable in the table but cannot trigger GO. Broker authorization recomputes both checks from `vwapWindow` and `previous`/`current` under policy `avwap-t2-5m-v5-jump-band` and rejects prior AVWAP policy snapshots.

## AVWAP close crossover, headroom & candle CLV - owner, 19 November 2026

- Upgrades `AVWAP_CROSS` from `VWAP > T-2 AVWAP` to the **first** completed 5-minute **close** crossing above T-2 HLC/3 AVWAP in the current session (`prev.close <= prev.avwap` and `close > avwap`), retaining the 4 contiguous non-red rising-candle/rising-VWAP check (`AVWAP_UPTREND_CANDLES = 4`) and widening the 1-bar VWAP jump band to `0.20%–0.60%` (`AVWAP_JUMP_BAND`), plus requiring `> 0.8%` headroom to the prior 2-session high (`T-2`/`T-1`, `AVWAP_ROOM_MIN_PCT`) and strong candle finish `CLV >= 0.75` (`(close - low) / (high - low)`, `AVWAP_CLV_MIN`).
- First/last session candle exclusions and single-candle expiry remain unchanged. Broker authorization (`avwapEntryState`) independently recomputes the price crossing, 4-candle uptrend, `0.20%–0.60%` VWAP jump, first-cross flag, headroom `> 0.8%`, and `CLV >= 0.75` under policy `avwap-t2-5m-v6-price-clv`, rejecting all prior AVWAP policy snapshots (`v5` and earlier).



## ATR initial protection and trailing replacement - owner, 19 November 2026

- Supersedes the profit-only arming, MLoT/Markov extension tightening and swing-bounce exit rules above. Shared NSE exit policy is `rs-atr5m-ratchet-v1`.
- Initial protection uses one Wilder ATR14 from completed 5-minute candles, respecting the existing broker distance/tick checks. No breakeven or Target + % arming delay. Existing unprotected inventory starts from its current quote; confirmed stops are never lowered.
- Healthy new highs lift the stop with its existing rupee distance. Ordinary dips/rebounds do not squeeze it. Three contiguous completed candles with two strictly lower highs and closes confirm weakness; each new weak candle reduces distance by the larger of its high decline or ATR contraction, bounded at the broker minimum. Never apply the same candle twice.
- At minimum distance, keep trailing new highs; reaching minimum does not itself sell. Price crossing triggers the existing single-leg GTT lifecycle. Partial profit-funded trims retain their separate reservations and quantities.
- Missing ATR blocks new automated buy authorization; preserve existing protection while history refreshes. Shared replay uses causal candle evidence and labels missing ATR coverage explicitly. Parameters describe implementation, not validated profitability.
- Target addition remains saved for opportunity-swap expectancy; it no longer delays initial ATR protection. UI must distinguish broker-confirmed stops from pending protection and expose allocation cap versus cash numerically.

- Initial protective GTTs take priority over routine ratchets. Queue-full/expired-before-send errors are explicitly `notSubmitted` and retry with fresh quotes; genuine ambiguous broker writes retain reconciliation. ATR history uses a dedicated loader so whole-universe scoring cannot starve protection.


## Universal profit funding correction - owner, 19 November 2026

- Every loss-bearing exit, without exception for new orders or carried holdings, requires the existing booked-profit funding and reservation controls. ATR is never authority to bypass them.
- Remove all unrestricted full-position below-breakeven ATR GTTs introduced by the migration, including new buys. Preserve legitimate budgeted partial trims and confirmed profitable protection.
- ATR may propose and track a stop locally; a full-position GTT can only be written when its trigger and execution limit cover charges/breakeven. Otherwise existing profit-funded trim authorization remains authoritative. Zero funding means no loss-bearing sell authorization.
- Do not reset booked losses or rebuy positions as part of this correction. This supersedes earlier unrestricted ATR initial-stop and old/new distinctions.

## Profit-funded ratcheting SL - owner, 25 November 2026

- Every position retains its existing upward-only SL ratchet, independent of whether booked-profit funding is currently available. Funding makes a loss-bearing stop eligible; it does not select the worst position or cause an immediate sale by itself.
- When funding arrives after an unfunded stop crossing, preserve the tracked SL and wait for price to recover above it and cross again. Never create an immediately triggered GTT or backdate a sale.
- Reserve today's available booked-profit allowance against the proposed sell limit and estimated charges before authorizing either a broker GTT or browser IOC. Cover only the number of shares the reservation supports, including the full position when affordable. Preserve reservations through uncertain writes and until terminal broker evidence and ledger reconciliation.
- This replaces the separate worst-position cash-refill trim and its loss cutoff; each position follows its own SL. Opportunity-swap rules remain separate. A local SL is not broker-confirmed protection, and a triggered limit order may remain unfilled.
- Today-only funding expires across sessions: retire funded loss GTTs after the session and reconcile any earlier-session stop before reuse. An offline helper or failed broker cancellation cannot guarantee overnight removal; expose the pending protection state.

## Shared rebound ratchet and comparison baseline - owner, 26 November 2026

- Supersedes the earlier high-only ATR ratchet and the MTF-specific 1% ratchet. All NSE models use `rs-atr5m-rebound-ratchet-v2`: the existing completed-5-minute ATR14 initial distance and weakness checks remain; new highs trail normally at `peak - distance`, while sideways/rebound upticks below peak nudge the tracked stop up by 1 exchange minimum tick only (kept strictly below the current price, never by the full bounce jump). A down tick never lowers it. Broker GTT distance, tick, funding, reservations, and reconciliation remain authoritative.
- Existing positions migrate without lowering their tracked or broker-confirmed stops. While an old position awaits ATR history, retain and rebound-ratchet its existing stop; do not invent an initial stop for a new position. After a crossed stop, preserve it and require recovery and a fresh crossing; funding alone never sells.
- Keep the model comparison's original baseline, cash, positions and past results. From activation, paper positions apply the shared rule to received live quotes, with simulated execution; label earlier results as having used their then-current exit rules. Do not present historical results as a counterfactual replay of the new rule without the required causal tick, funding and execution evidence.

## Native NSE entry readiness and Compare attribution - 27 November 2026

- Check the dated NSE complete price-band report before native entry qualification and before automated buy authorization. Block EQ bands below 20% (raised from 10% on 7 Dec 2026: requires 20% or explicit `No Band` only) and missing or stale verification. Continue the independent saved REG1 checks.
- With Auto-Buy on, show actionable GO for a funded IOC reservation. Claim locally and read broker orders and margins concurrently for final authorization, then read the current book again. Keep the existing IOC cap. 3-Wave uses the same completed signal minute across the rank, warms its five prior daily bars at startup, expires orders at the wave boundary, and permits one partial or full fill per wave. A confirmed unfilled order leaves the wave available.
- Compare starts each LIVE segment flat and attributes new buys using broker order IDs or bridge tags. Earlier positions and unattributed fills stay outside model P&L. Display broker tradable cash and use broker equity at switches. Do not infer unsettled proceeds from the comparison ledger's cash.
- Compare daily P&L uses a marked previous-session close or the flat comparison baseline when it was set later. An unverified historical close leaves daily P&L unavailable. Show LIVE gross open P&L and estimated buy charges alongside net open P&L.

## Mandatory UI Table & Streaming Sync Protocol - owner, 27 November 2026

- Whenever ANY model, filter, exit rule, or backend change affects data shown in any table or panel, update and verify ALL affected UI tables and live streams before releasing:
  1. `dev/page-events.cjs` `META` includes any new/updated payload keys so SSE never strips live state.
  2. **Rankings table** renders scores, `GO`/`WAIT` reasons, and column layout properly.
  3. **Open Positions table** (`buildOpenPositionsPanel` in `app.js`) displays the active model's live score, rank, target/SL state, and exclusion/wait tooltip for every held stock.
  4. **Latest Session / Performance**, **Compare tab**, and **Methodology tab** all reflect the current model, filters, score scale, and exit/funding rules.
  5. Verify live server-side Auto-Buy (`autoTrigger*Buy`), `readBtstMinScore`, and `bridge-entry.cjs` `quoteTtl` stay aligned with the UI.

## Strict Prohibition on Selective "Hindsight" Dismissal & Median-Bias - owner, 27 November 2026

- **Never selectively cry "hindsight" or "hindsight trap" to shoot down data or hypotheses that show higher profit.** Every backtest uses historical data; selectively labeling a profitable finding "hindsight" while accepting other historical backtests is prohibited.
- **Test causally instead of dismissing:** When an observed historical metric (e.g., MLoT Peak Delay, post-exit drift, entry timing) points to potential extra profit, immediately run a causal forward test on the recorded 1-minute paths (`Scanner Uploads/mlot-history/paths/` or `Historical_1min`) using only information available at decision time (e.g., fixed hold windows, protective stop/floor rules, realistic fills) and report the actual causal results objectively.
- **Never dismiss positive total-₹ / right-skewed results because of a negative or flat median (or `<50%` win rate).** Profitable trading strategies are routinely right-skewed (many small flat/capped outcomes offset by large winners). Always evaluate and report **total net ₹**, **avg ₹/day**, **profit factor**, **best/worst trade**, and **downside risk** — never use median alone to veto a net-profitable edge.

## Dynamic MLoT Pre-Reversal Profit Hold - owner, 27 November 2026

- MLoT history (`dev/mlot-history.cjs`, `post-sell-prerev-025-body-high-v1824`) measures **pre-reversal** post-sell upside using **candle-body highs `max(O, C)` only until a `-0.25%` wick-low breach** (`low <= sellPrice * 0.9975`), and downside avoided using full-session **wick lows `L`**.
- Live and Compare paper exits read the evolving **completed-prior-sessions pre-reversal `p75` peak delay** (`MLOT_HISTORY.getCompletedPeakDelayMin()`, never hardcoded; requires >= 3 completed sessions). Auto `Target + %` (`MLOT_HISTORY.getWeightedMedian()`) also uses completed prior sessions only.
- On profitable trailing stops only (`stop >= breakeven`), crossing the tracked local ATR stop starts a profit hold (no arbitrary minute timer, capped at `15:20` IST) with a frozen hard **`-0.25%` protective floor** (`max(breakeven, SL * 0.9975)`). The local ATR stop uses pure 5m ATR14 down to 1 exchange tick (decoupled from Zerodha's `0.26%` GTT gap, which applies only to broker GTT placement) and is strictly upward-only (never lowered on crossings, top-ups, or GTT cleanup). A new high clears the hold and resumes trailing; hitting the `-0.25%` floor or `15:20` triggers a `profitProtected` IOC sell floored at recomputed fee-inclusive `beUp` (zero `LOSS_BUDGET` use; a fill between the floor and `beUp` is allowed). New backup GTTs sit at `max(beUp, SL * 0.9975)` when the broker gap permits, while preserving any higher existing confirmed GTT (noted in the UI tooltip). Trigger price source (`LTP` vs `best bid`) stays open for causal testing on recorded quotes. Loss-bearing stops are unaffected.

## 3-Wave Tight Base Breakout (v2) - owner, 30 November 2026

- Upgrades both `WAVE3_1M` and `WAVE3_1SLOT` under policy `wave3-1m-tight-bo-v2` (rejecting legacy `wave3-1m-cash-v1` dip-catching snapshots) to a single unified controlled-strength breakout formula across all 3 waves (`09:20`, `10:30`, `13:00`): `+z(rvol_5d) + z(day_pos) - z(range_15m) + z(clv)` computed across stocks passing `close > session_vwap`, `day_ret` in `[+0.3%, +5.0%]`, and `day_pos >= 0.70` (top 30% of intraday range; requires `>= 10` qualifying stocks so weak-breadth days stay flat).
- Strict liquidity and signal freshness guards are mandatory: 5-day **median** daily turnover `>= ₹5 Cr` (replacing mean), signal bar rupee volume `>= ₹4L`, `>= 3` of the last 5 completed 1-minute bars `>= ₹1.5L`, and exact wave signal-minute scan freshness (`_lastDoneKey === key && feat.barKey === barKey`) during active wave windows (preempting stale pre-wave scans). Shared `rs-atr5m-rebound-ratchet-v2` + `-0.25%` frozen profit hold to `15:20` remains unchanged.

## Vol-Collapse Peak-Exhaustion Exit Overlay - owner, 1 December 2026

- Adds a strictly causal 1-minute microstructure peak-capture overlay (`volCollapseExitSignal` in `dev/atr-exit.cjs`) on top of `rs-atr5m-rebound-ratchet-v2` + `-0.25%` profit hold in both Live (`dev/server.js`) and Compare Paper (`dev/model-comparison.cjs`):
  - When a completed 1-minute bar immediately following an intraday peak bar fails to make a new high (`H[t] < H[t-1]`), closes red (`C[t] < O[t]`), sees volume collapse `< 30%` of the peak bar's volume (`V[t] < 0.30 * V[t-1]`), and still holds `>= +0.60%` cushion above fee-inclusive breakeven (`C[t] >= beUp * 1.006`), trigger a `profitProtected` IOC sell floored at `beUp` (zero `LOSS_BUDGET` use).
  - Healthy high-volume runners are untouched; each completed 1-minute bar is evaluated at most once.

## Continuous Tight Base Breakout Recycling (v3) - owner, 1 December 2026

- Replaces the fixed 3-Wave waiting windows (`09:20 / 10:30 / 13:00`) for `WAVE3_1M` and `WAVE3_1SLOT` under policy `wave3-1m-tight-bo-v3` (rejecting `v2` snapshots) with a single **Continuous Recycling window (`09:20–14:00` IST)** and a mandatory **`5m` cooldown** after any trade exit or buy fill (no new entries after `14:00` IST).
- Retains the exact `Tight Base BO` formula (`+z(rvol_5d) + z(day_pos) - z(range_15m) + z(clv)`), liquidity/freshness gates, same-session symbol exclusion (`AUTO_BOUGHT_TODAY` / `boughtToday`), `WAVE3_1SLOT` max-1-open-position cap, and `rs-atr5m-rebound-ratchet-v2` + `Vol-Collapse` exit overlay across Live (`dev/server.js`), Bridge (`dev/bridge-entry.cjs`), Compare Paper (`dev/model-comparison.cjs`), and UI (`app.js`, `index.html`).

## Peak-Lock 45% Profit-Retention Ratchet - owner, 1 December 2026

- Adds a monotonic proportional profit-retention floor (`peakLockFloor` in `dev/atr-exit.cjs`) on top of `rs-atr5m-rebound-ratchet-v2` across both Live (`dev/bracket-live.cjs`) and Compare Paper (`dev/model-comparison.cjs`):
  - Once a position's peak reaches `>= +0.4%` above fee-inclusive breakeven (`peak >= be * 1.004`), the local trailing SL is never allowed below `be + 0.45 * (peak - be)` (bounded strictly below `price - tick` and strictly upward-only).
  - Existing `-0.25%` frozen profit hold and `Vol-Collapse` peak-exhaustion exit remain unchanged; positions below `+0.4%` above breakeven and below-breakeven loss funding rules are unaffected.

## Green-Dominance Profit Hold Cushion - owner, 2 December 2026

- Upgrades the profitable-SL `profitHold` floor (`profitHoldFloorPct` in `dev/atr-exit.cjs`) across both Live (`dev/server.js`) and Compare Paper (`dev/model-comparison.cjs`):
  - When a profitable position crosses its local ATR stop and the last 5 completed 1-minute bars show green candle body sum `> 2×` red candle body sum (`greenSum > 2 * redSum`), widen the `profitHold` cushion from `-0.25%` to **`-0.40%`** (still strictly floored at `>= beUp`, zero loss risk) so strong green-candle trends are not shaken out on brief wicks. Otherwise retain `-0.25%`.

## Bayesian Intraday Auto-Regime Router - owner, 3 December 2026

- Adds an explicit toggleable **Bayesian Intraday Auto-Regime Router** (`dev/regime-router.cjs`, `/api/regime-router`, `/api/regime-router/toggle`, and header `🤖 Auto-Regime` pill) that classifies live market breadth (`Broad Up >60%`, `Mixed/Chop 40–60%`, `Broad Down <40%` > open with `±1.5%` hysteresis) every 30s (`09:16–14:30` IST) and routes new entries to the highest Bayesian-scoring model (`(W0 * prior + N * liveRupeeWeightedRoDC) / (W0 + N)`, `W0 = 5`) via `setBtstModel(winner)` with a 5-minute switch cooldown.
- Never force-sells or alters open positions on a regime switch; never switches while a buy order is `submitting`/`checking`. Compare's Regime Attribution Ledger computes rupee-weighted RoDC (`sum(dailyNet) / sum(deployedRs)`) across all 6 models neutrally.

## NSE Reg 30 Corporate Event-Risk Guard - owner, 3 December 2026

- Polls NSE's 48-hour corporate announcements feed (`dev/nse-events.cjs`, `GET /api/nse/events`) at startup and every 15 minutes to flag material negative Reg 30 filings (KMP/CFO/CEO resignation, auditor resignation, fraud/default/insolvency, regulatory orders, rating downgrade, pledge invocation, OFS/QIP).
- Blocks new automated buys on flagged symbols for 48 hours (`nativeEntryHardFilter` + bridge validation), sends one-shot high-priority `ntfy` alerts for held positions (including pre-open), and shows a red `⚠ EVENT RISK` badge in Open Positions.

## Hard SL -1.75% + Wide Runner Exit Policy - owner, 3 December 2026

- Supersedes the tight ATR14 trail, Peak-Lock 45%/60%, Vol-Collapse early exit, and Universal Profit-Funding gate for **all new NSE buys** from activation (`HARD_SL_EFFECTIVE_AT = 2026-12-03 15:25 IST`) and Compare Paper under policy `rs-hardsl175-runner-v1` (`dev/atr-exit.cjs`, `dev/bracket-live.cjs`, `dev/funded-sell.cjs`, `dev/server.js`, `dev/model-comparison.cjs`):
  1. **Unconditional Regime-Adaptive Hard SL** locked at entry (`UP: -1.50%`, `CHOP: -1.75%`, `DOWN: -2.50%` below entry `avgCost`, updated 4 Dec 2026 by owner after causal testing showed volatility-scaled DOWN SL doubles `Broad Down` net profit and lowers max DD to `2.63%`), placing a single-leg CNC SELL GTT immediately and authorizing full-position IOC exit with zero `LOSS_BUDGET` block (never lowered on later regime changes; no 5m ATR14 history buy-gate required).
  2. **Breakeven Lock at `+1.50%`** above fee-inclusive breakeven (`peak >= be * 1.015` locks stop at `beUp`).
  3. **Wide Runner Trail at `1.50%` below peak** once `peak >= be * 1.020` (`+2.00%` above breakeven), strictly upward-only.
- **Earlier pre-cutover carried holdings** (`buyAt < HARD_SL_EFFECTIVE_AT`, e.g., `COFORGE`, `CROMPTON`, `POONAWALLA`) retain legacy `rs-atr5m-rebound-ratchet-v2` + Profit-Funded protection untouched so migration never triggers an unplanned exit on existing inventory.

## Strategy Hardening & Regime Telemetry Fix - owner, 4 December 2026

- **Regime Telemetry (`dev/model-comparison.cjs`):** `recordRegimeCheckpoint` computes true single-session `dailyNet = totalNet - sessionCloseMarks[previousDay].net` and `deployedRs = openBasis + todayClosedTurnover` so LIVE and PAPER RoDC are strictly apples-to-apples.
- **`AVWAP_CROSS` (`dev/avwap-strategy.cjs`):** Raises min price to `₹25`, enforces 5d median turnover `>= ₹5 Cr`, adds a `09:45 IST` opening guard during `Broad Down (<40% > open)`, ranks simultaneous crosses by `RVOL × headroom`, and caps picks to **Top-2**.
- **`TV_SCREENER` (`dev/tv-screener-engine.cjs`, `dev/tv-screener-strategy.cjs`):** Raises `RelVol >= 1.6`, enforces `Day %` in `[+0.75%, +5.0%]` and `price > Daily EMA20`, ranks by **RelVol descending**, and caps picks to **Top-3**.
- **`WAVE3_1M` / `WAVE3_1SLOT` (`dev/wave3-1m-strategy.cjs`):** Shifts start to **`09:35 IST`** (requires full 15m base), raises `MIN_DAY_RET_PCT` to **`+1.0%`**, and pauses breakout entries during `Broad Down (<40% > open)`.
- **`MRMR` (`dev/mrmr-strategy.cjs`, `dev/server.js`):** Raises floor to **`>= 75`**, enforces strict `price > session VWAP`, `5d median turnover >= ₹5 Cr`, **`14:30 IST`** entry cutoff, and caps triggered picks to **Top-5**.





