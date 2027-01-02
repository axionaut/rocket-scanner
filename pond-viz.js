/* Rocket Scanner — Live Universe Swarm, Sector Gravity Map & Holdings Runway Visualization
 * Consumes /api/swarm-stream (350ms dirty-delta SSE) + /api/cockpit (for Sector Gravity & Holdings Runway).
 * requestAnimationFrame pauses automatically in Table mode, other tabs, or when document.hidden.
 */
(function () {
  'use strict';
  if (window.RSPond) return;

  const HELPER = (typeof KITE_HELPER !== 'undefined' && KITE_HELPER) ? KITE_HELPER : '';
  const $ = id => document.getElementById(id);
  const fin = v => typeof v === 'number' && Number.isFinite(v);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const jsAttr = s => esc(String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
  const normSec = s => String(s || 'Other').trim().toLowerCase() || 'other';
  const inr = v => (fin(v) ? Math.round(v).toLocaleString('en-IN') : '—');
  const pctStr = v => (fin(v) ? (v >= 0 ? '+' : '') + v.toFixed(2) + '%' : '—');
  // Exact shared Y-axis mapping & 1-Channel = 1-Variable 5m ₹Flow radius/opacity helpers
  const flowCrToY = cr => Math.max(0, Math.min(1, Math.log1p(Math.max(0, cr) * 10) / Math.log1p(100)));
  function flowRadiusFor(flow5mCr) {
    const f = Number.isFinite(flow5mCr) ? Math.max(0, flow5mCr) : 0;
    if (f < 0.10) return 2.4;
    if (f < 0.50) return 3.5 + ((f - 0.10) / 0.40) * 1.5;
    if (f < 2.00) return 6.0 + ((f - 0.50) / 1.50) * 2.5;
    return 9.0 + Math.min(3.0, Math.log1p(f - 2.00) * 1.4);
  }
  function flowAlphaFor(flow5mCr) {
    const f = Number.isFinite(flow5mCr) ? Math.max(0, flow5mCr) : 0;
    if (f < 0.10) return 0.24;
    if (f < 0.50) return 0.55;
    if (f < 2.00) return 0.95;
    return 1.0;
  }

  const st = {
    mode: 'pond',           // 'pond' (Universe Swarm DEFAULT ON LOAD) | 'table'
    subView: 'swarm',       // 'swarm' | 'sectors' | 'runway'
    sectorFilter: null,     // canonical sector name shared across ALL visual tabs
    swarmLegendFilter: null,// null | 'up' | 'down' | 'fast' | 'held' | 'b3top20' | 'sec:<idx>'
    iocCache: new Map(),    // sym -> { ts, plan }
    iocStatus: new Map(),   // sym -> { state: 'idle'|'placing'|'ok'|'err', msg }
    sellIocCache: new Map(),
    sellIocStatus: new Map(),
    miniChartCache: new Map(), // sym -> { ts, loading, bars, err } (15s TTL for 5m intraday mini-chart)
    miniChartTimer: null,      // 100ms hover debounce timer
    microMap: new Map(),       // sym -> { ts, loading, data } (10s TTL for pinned 1m Tape Read & 5s held-micro poll)
    _lastHeldMicroAt: 0,
    _heldMicroFetching: false,
    activeTab: 'grid',
    search: '',
    rows: [],               // Top-120 + all Held merged (for Sector Gravity & Holdings Runway)
    bySym: new Map(),
    heldRows: [],
    l5Map: new Map(),       // sym -> { l5State, spreadPct, tickAt, flashDir, flashAt }
    nodes: new Map(),
    hoveredSym: null,
    pinnedSym: null,
    rafId: null,
    pollTimer: null,
    lastFetchAt: 0,
    fetching: false,
    canvasW: 0,
    canvasH: 560,
    dpr: 1,
    mounted: false,
    expanded: false,
    fullscreen: false,
    resizeObs: null,
    lastFrameTs: 0,
    prevSwarmTs: 0,
    // Smooth zoom/pan camera + rubber-band selection state
    swarmCam: { z: 1, tz: 1, ox: 0, oy: 0, tox: 0, toy: 0 },
    drag: null,             // { view: 'swarm', x0, y0, x1, y1, moved: false }
    suppressClickUntil: 0,
    // Full-universe unified Swarm state (~2,500 stocks: Day% x Day Range CIR, Size/Glow = 5m ₹Flow, Solid/Hollow = VWAP side)
    swarmAxisMode: 'unified',
    swarmScaleMode: 'abs',   // 'abs' (Absolute Day%) | 'rel' (Day% - Median Tradeable Day%)
    swarmColorBy: 'sector',  // Always Sector-colored (canvas BG encodes Down Red / Up Green)
    watchlist: new Set(),    // user-starred tickers (persisted in localStorage + /api/watchlist)
    watchMeta: {},           // sym -> { date, t, min, px, dp, cir } timestamped when starred (today IST)
    watchBzChimeAt: new Map(), // sym -> ts (5-min per-symbol cooldown for auto BUY ZONE chime)
    _lastGlobalBzChimeAt: 0,   // global 10s chime throttle so simultaneous hits never audio-spam
    watchBzHitState: new Map(), // sym -> { hitXAt, hitYAt, xPoc, yPoc, lastDayPct, lastCir } (10s green ring hold on Buy Zone)
    sellZoneHitState: new Map(), // sym -> { hitAt, reason, lastDayPct, lastCir } (10s red ring hold on Holdings-only Sell Zone)
    watchlistSynced: false,
    _lastWatchTrailSyncAt: 0,
    swarmFilters: {
      tradeable: true,       // default ON: tradeable universe (toggling OFF shows ALL ~2,440 stocks)
      hideUc: true,          // default ON: excludes ucRoom > -900 && ucRoom <= 0.3 (when bandPct > 0)
      min2Cr: false,         // Dynamic Hot Flow: flow5mCr >= max(₹40L, live P85) & Market-Adj RelVol >= 2.5x
      aboveVwap: false,      // vwapPct >= +1.0% & rising/flat (Vel5m >= 0%)
      topRight: false,       // x > 0 && flow5mCr >= 0.50 && cir >= 0.75
      noGapDown: false,      // exclude opening gap-down stocks (gapPct < 0)
      pos5d: false,          // exclude negative 5-day return stocks (ret5d < 0)
      watchOnly: false,      // Watchlist + Held only (composable with every other filter!)
    },
    sectorSort: 'dayPct',    // 'dayPct' (default) | 'flow5m' | 'hodCnt'
    trailCache: new Map(),   // sym -> { ts, loading, pts: [[dayPct, cir, hhmm], ...] } (30s TTL)
    relTape: { medianDayPct: 0, medianCir: 0.5, medianVwapPct: 0, ready: false, lastAt: 0 },
    liveFlowP85: 0.40,       // live 85th percentile of tradeable flow5mCr (>0), refreshed <= every 5s
    liveMedRv: 1.0,          // live median of tradeable relVol (>0), refreshed <= every 5s
    liveRvActive: false,     // true only when cross-sectional relVol has real variance (P95 > 1.05; false on flat close snapshots)
    _lastDynFlowAt: 0,
    swarmDots: [],          // array of dot objects
    swarmBySym: new Map(),  // sym -> dot
    swarmByIdx: [],         // integer idx -> dot (for 350ms dirty-delta SSE)
    swarmSectors: [],
    swarmGrid: new Map(),   // spatial hash cellKey -> [dot, ...]
    swarmHoverSym: null,
    swarmPinSym: null,
    swarmTipDrag: null,     // { sym, left, top } manual drag position for pinned tooltip (canvas-relative)
    crosshairMode: false,   // interactive ⊕ Stamp crosshair mode
    crosshairCursor: null,  // { sx, sy, dp, cir } live cursor readout in crosshair mode
    manualStamps: [],       // [{ id, dp, cir, sym, ts }] user-stamped pins (persisted per IST day)
    swarmSpotlight: null,      // null | { type: 'sym'|'sector', value: string } (locked click spotlight, zero zoom)
    swarmHoverSpotlight: null, // null | { type: 'sym'|'sector', value: string } (instant hover spotlight on ribbon pills)
    _lastCometStripAt: 0,
    swarmEs: null,          // EventSource('/api/swarm-stream')
    swarmPollTimer: null,
    swarmFetching: false,
    swarmCount: 0,
    swarmCanvasW: 0,
    swarmCanvasH: 580,
    comets: [],             // recent Breakaway Comets from 0-token radar
    cometAtBySym: new Map(),// sym -> ts (for expanding sonar rings)
    cometFlashBySym: new Map(), // sym -> ts (6s high-contrast radar flash + bold callout on every comet trigger / chime)
    wavefronts: [],         // top surging sectors
    chimeOn: true,
    frozenClose: false,     // true when backend serves frozen market-close Swarm snapshot outside 09:00-15:30 IST
    liveTickCount: 0,       // count of live SSE delta batches received this session
    dynamicGtt: { armPct: 0.80, trailPct: 0.26 }, // live dynamic Green-Winner Trail GTT params (D-053/D-058)
    frozenDate: null,       // 'YYYY-MM-DD' of frozen close session
  };

  function hashAngle(str) {
    let h = 2166136261;
    const s = String(str || 'OTHER');
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return ((h >>> 0) % 3600) / 3600 * Math.PI * 2;
  }

  function parseAvgCost(row) {
    if (!row) return null;
    if (fin(row.avgCost) && row.avgCost > 0) return row.avgCost;
    if (fin(row.ticketRs) && fin(row.qty) && row.qty > 0 && row.held) return row.ticketRs / row.qty;
    if (typeof row.buyReason === 'string') {
      const m = row.buyReason.match(/@\s*₹?\s*([\d,]+(?:\.\d+)?)/);
      if (m) {
        const v = Number(m[1].replace(/,/g, ''));
        if (fin(v) && v > 0) return v;
      }
    }
    try {
      if (typeof HOLDINGS !== 'undefined' && Array.isArray(HOLDINGS)) {
        const h = HOLDINGS.find(x => x && String(x.symbol || x.tradingsymbol || '').toUpperCase() === row.symbol);
        if (h && fin(Number(h.average_price || h.avgPrice || h.avg))) return Number(h.average_price || h.avgPrice || h.avg);
      }
    } catch (_) {}
    return null;
  }

  function rankRadiusFrac(rank) {
    // 1..4: Buy Net (0.04..0.20), 5..15: Rim (0.24..0.41), 16..60: Nearby (0.45..0.71), 61..150+: Outer (0.74..0.94)
    if (rank <= 4) return 0.05 + ((rank - 1) / 3) * 0.14;
    if (rank <= 15) return 0.24 + ((rank - 5) / 10) * 0.16;
    if (rank <= 60) return 0.45 + ((rank - 16) / 44) * 0.25;
    const clamped = Math.min(rank, 150);
    return 0.74 + ((clamped - 61) / 89) * 0.19;
  }

  function nodeRadiusFor(row) {
    const t = fin(row.ticketRs) && row.ticketRs > 0 ? row.ticketRs : 35000;
    const base = 7 + Math.min(11, Math.max(0, (Math.sqrt(t) - 120) / 18));
    return row.held ? Math.max(base, 11.5) : base;
  }

  function ingestRows(topList, heldList) {
    const merged = new Map();
    let idx = 0;
    const add = (r, rankOverride) => {
      if (!r || !r.symbol) return;
      const sym = String(r.symbol).toUpperCase();
      const prev = merged.get(sym);
      const rank = rankOverride != null ? rankOverride : (prev ? prev.rank : ++idx);
      const l5 = st.l5Map.get(sym);
      const item = {
        ...prev,
        ...r,
        symbol: sym,
        rank,
        sector: r.sector || (prev && prev.sector) || 'Other',
        ltp: (l5 && fin(l5.ltp)) ? l5.ltp : (fin(r.ltp) ? r.ltp : (prev ? prev.ltp : null)),
        dayPct: (l5 && fin(l5.dayPct)) ? l5.dayPct : (fin(r.dayPct) ? r.dayPct : (prev ? prev.dayPct : null)),
        l5State: (l5 && l5.l5State) || r.l5State || (prev && prev.l5State) || '',
        held: !!(r.held || (prev && prev.held)),
      };
      item.avgCost = parseAvgCost(item);
      merged.set(sym, item);
    };
    if (Array.isArray(topList)) {
      topList.slice(0, 120).forEach((r, i) => add(r, i + 1));
    }
    if (Array.isArray(heldList)) {
      heldList.forEach(r => {
        if (!r || !r.symbol) return;
        const sym = String(r.symbol).toUpperCase();
        const existing = merged.get(sym);
        add({ ...r, held: true }, existing ? existing.rank : (121 + st.heldRows.length));
      });
    }
    const all = [...merged.values()].sort((a, b) => a.rank - b.rank);
    st.rows = all;
    st.bySym = merged;
    st.heldRows = all.filter(r => r.held);
    if (st.swarmDots.length) {
      const heldSetNow = new Set(st.heldRows.map(r => normSym(r && r.symbol)).filter(Boolean));
      for (let i = 0; i < st.swarmDots.length; i++) {
        st.swarmDots[i].held = heldSetNow.has(st.swarmDots[i].sym);
      }
    }
    if (st.mode === 'pond') {
      updateSwarmColorButtons();
      updateSwarmCountLabel();
      if (st.swarmFilters && st.swarmFilters.watchOnly) renderCometStrip();
      if (st.subView === 'sectors') renderSectorsView();
      else if (st.subView === 'runway') renderRunwayView();
      if (window.CK && typeof window.CK.syncWatch === 'function') {
        const watchSyms = [
          ...st.heldRows.map(r => r.symbol),
          ...st.rows.slice(0, 50).map(r => r.symbol),
        ];
        window.CK.syncWatch(watchSyms);
      }
    }
  }


  function syncDynamicGtt(dg) {
    if (!dg || typeof dg !== 'object') return;
    const a = Number(dg.armPct);
    const t = Number(dg.trailPct);
    if (fin(a) && a > 0 && a <= 5) st.dynamicGtt.armPct = a;
    if (fin(t) && Math.abs(t) > 0 && Math.abs(t) <= 5) st.dynamicGtt.trailPct = Math.abs(t);
  }

  function getLiveGttParams() {
    const w = (typeof window !== 'undefined' && window._rsDynamicGtt && typeof window._rsDynamicGtt === 'object') ? window._rsDynamicGtt : null;
    const s = st.dynamicGtt || null;
    const rawArm = (w && fin(Number(w.armPct))) ? Number(w.armPct) : (s && fin(s.armPct) ? s.armPct : 0.80);
    const rawTrail = (w && fin(Number(w.trailPct))) ? Math.abs(Number(w.trailPct)) : (s && fin(s.trailPct) ? Math.abs(s.trailPct) : 0.26);
    return {
      armPct: rawArm > 0 ? rawArm : 0.80,
      trailPct: rawTrail > 0 ? rawTrail : 0.26,
    };
  }

  async function fetchPondData(force) {
    if (st.mode !== 'pond') return;
    if (st.fetching) return;
    if (!force && Date.now() - st.lastFetchAt < 10000) return;
    st.fetching = true;
    try {
      const [rTop, rHeld] = await Promise.all([
        fetch(HELPER + '/api/cockpit?limit=120&offset=0', { cache: 'no-store' }),
        fetch(HELPER + '/api/cockpit?held=1&limit=50', { cache: 'no-store' }),
      ]);
      const jTop = rTop.ok ? await rTop.json() : null;
      const jHeld = rHeld.ok ? await rHeld.json() : null;
      if (jTop && jTop.dynamicGtt) syncDynamicGtt(jTop.dynamicGtt);
      if (jHeld && jHeld.dynamicGtt) syncDynamicGtt(jHeld.dynamicGtt);
      st.lastFetchAt = Date.now();
      ingestRows(jTop && Array.isArray(jTop.stocks) ? jTop.stocks : [], jHeld && Array.isArray(jHeld.stocks) ? jHeld.stocks : []);
    } catch (_) {
      // Fall back to existing CK stocks seamlessly
      if (!st.rows.length && window.CK && typeof window.CK.getStocks === 'function') {
        ingestRows(window.CK.getStocks(), []);
      }
    } finally {
      st.fetching = false;
    }
  }


  function isDotUcLocked(d) {
    return Boolean(d && d.bandPct > 0 && Number.isFinite(d.ucRoom) && d.ucRoom > -900 && d.ucRoom <= 0.3);
  }

  function isZeroAskOrUc(d) {
    if (!d) return false;
    if (d.uc || isDotUcLocked(d)) return true;
    if (fin(d.askQty) && d.askQty === 0) return true;
    const mRec = st.microMap.get(d.sym);
    const mAsk = mRec && mRec.data ? mRec.data.askQty : null;
    return fin(mAsk) && mAsk === 0;
  }

  function isLiquidVolSurge(d, nowMs) {
    if (!d) return false;
    if (!(fin(d.volSurge) && d.volSurge >= 5.0 && fin(d.turnCr) && d.turnCr >= 5.0)) return false;
    if (isZeroAskOrUc(d)) return false;
    if (!st.frozenClose) {
      const hhmm = istHHMM(nowMs || Date.now());
      if (hhmm < '09:20') return false;
      if ((d._liveTicks || 0) < 3 && (st.liveTickCount || 0) < 3) return false;
    }
    return true;
  }

  function activeHDrift(d) {
    if (!d) return 0;
    const v = st.swarmScaleMode === 'rel' ? d.hDriftDayRel : d.hDriftDayAbs;
    return Number.isFinite(v) ? v : 0;
  }

  function getTrapInfo(d) {
    if (!d) return null;
    const gap = Number.isFinite(d.gapPct) ? d.gapPct : 0;
    const cir = Number.isFinite(d.cir) ? d.cir : 0.5;
    const vp = Number.isFinite(d.vwapPct) ? d.vwapPct : 0;
    if (gap >= 3.0 && cir <= 0.35 && vp < 0) {
      return { type: 'FADE', label: `⚠ FADE (Gap ${pctStr(gap)})` };
    }
    const vel = Number.isFinite(d.velPct) ? d.velPct : 0;
    const f5 = Number.isFinite(d.flow5mCr) ? d.flow5mCr : 0;
    if (vel >= 2.0 && f5 < 1.0) {
      return { type: 'THIN', label: '⚠ THIN (Low Flow)' };
    }
    return null;
  }

  function isInTopRight(d) {
    if (!d) return false;
    const f5 = Number.isFinite(d.flow5mCr) ? d.flow5mCr : 0;
    const has50L = f5 >= 0.50 || d.cometHot === 1;
    const xVal = st.swarmScaleMode === 'rel'
      ? (Number.isFinite(d.relDayPct) ? d.relDayPct : ((d.dayPct || 0) - (st.relTape.medianDayPct || 0)))
      : (Number.isFinite(d.dayPct) ? d.dayPct : 0);
    return xVal > 0 && has50L && Number.isFinite(d.cir) && d.cir >= 0.75;
  }

  function istHHMM(ms) {
    const dt = new Date((ms || Date.now()) + 19800000);
    return String(dt.getUTCHours()).padStart(2, '0') + ':' + String(dt.getUTCMinutes()).padStart(2, '0');
  }

  function istMinutes(ms) {
    const dt = new Date((ms || Date.now()) + 19800000);
    return dt.getUTCHours() * 60 + dt.getUTCMinutes();
  }

  function updateTopRightDwell(d, nowMs) {
    if (!d) return;
    const t = nowMs || Date.now();
    const inTR = isInTopRight(d);
    if (d._trLastTickMs && d._trWasInTR) {
      const dt = Math.max(0, Math.min(120000, t - d._trLastTickMs));
      d._trCumMs = (d._trCumMs || 0) + dt;
    }
    if (inTR && !d._trFirstMs) d._trFirstMs = t;
    d._trWasInTR = inTR;
    d._trLastTickMs = t;
    if (Number.isFinite(d.cir)) {
      if (Number.isFinite(d.prevCir)) {
        const rawDelta = d.cir - d.prevCir;
        d._cirDelta = Number.isFinite(d._cirDelta) ? (d._cirDelta * 0.65 + rawDelta * 0.35) : rawDelta;
      }
      if (!Number.isFinite(d._recentPeakCir) || d.cir >= d._recentPeakCir) {
        d._recentPeakCir = d.cir;
        d._recentPeakCirMs = t;
      } else if (d._recentPeakCirMs && (t - d._recentPeakCirMs) > 600000) {
        d._recentPeakCir = Math.max(d.cir, d._recentPeakCir - 0.005);
      }
      d._peakCir = d._recentPeakCir;
    }
  }

  function isRocketOrComet(d) {
    if (!d) return false;
    return Boolean(d.cometHot === 1 || st.cometAtBySym.has(d.sym) || activeHDrift(d) >= 0.45);
  }

  function passesSwarmFilters(d) {
    if (!d) return false;
    const flt = st.swarmFilters;
    // ★ Watch ALWAYS bypasses all other filters so Sir sees 100% of his watched & held stocks unfiltered
    if (flt.watchOnly) return Boolean(st.watchlist.has(d.sym) || d.held);
    if (flt.tradeable && !d.tradeable && !d.held) return false;
    if (flt.hideUc && isDotUcLocked(d)) return false;
    const f5 = Number.isFinite(d.flow5mCr) ? d.flow5mCr : 0;
    if (flt.min2Cr) {
      const risingVolSurge = isLiquidVolSurge(d) && fin(d.dayPct) && d.dayPct > 0;
      if (!risingVolSurge) {
        const minFlow = Math.max(0.40, Number.isFinite(st.liveFlowP85) ? st.liveFlowP85 : 0.40);
        if (!(f5 >= minFlow)) return false;
        if (st.liveRvActive) {
          const rawRv = (Number.isFinite(d.liveRv) && d.liveRv > 0)
            ? d.liveRv
            : ((Number.isFinite(d.relVol) && d.relVol > 0) ? d.relVol : null);
          if (rawRv !== null) {
            const medRv = Math.max(0.25, Number.isFinite(st.liveMedRv) && st.liveMedRv > 0 ? st.liveMedRv : 1.0);
            if ((rawRv / medRv) < 2.5) return false;
          }
        }
      }
    }
    if (flt.aboveVwap && !(Number.isFinite(d.vwapPct) && d.vwapPct >= 1.0 && (!Number.isFinite(d.velPct) || d.velPct >= 0))) return false;
    if (flt.topRight && !isInTopRight(d)) return false;
    if (flt.noGapDown && Number.isFinite(d.gapPct) && d.gapPct < 0) return false;
    if (flt.pos5d && Number.isFinite(d.ret5d) && d.ret5d > -900 && d.ret5d < 0) return false;
    return true;
  }

  function matchesSwarmLegend(d) {
    if (st.sectorFilter) {
      const ds = st.swarmSectors[d.secIdx] || 'Other';
      if (normSec(ds) !== normSec(st.sectorFilter)) return false;
    }
    const f = st.swarmLegendFilter;
    if (!f) return true;
    if (f === 'up') return d.dayPct > 0.15;
    if (f === 'down') return d.dayPct < -0.15;
    if (f === 'fast') return d.cometHot === 1 || ((Number.isFinite(d.flow5mCr) && d.flow5mCr >= 0.50) && d.velPct >= 0.5);
    if (f === 'held') return !!d.held;
    if (f.startsWith('sec:')) return d.secIdx === Number(f.slice(4));
    return true;
  }

  const WATCHLIST_KEY = 'rs_swarm_watchlist_v1';
  const WATCH_META_KEY = 'rs_swarm_watch_meta_v1';
  const FILTERS_KEY = 'rs_swarm_filters_v1';
  const STAMPS_KEY = 'rs_swarm_manual_stamps_v1';
  const normSym = s => String(s || '').trim().toUpperCase();
  const istDateStr = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);

  function loadManualStampsLocal() {
    try {
      const raw = localStorage.getItem(STAMPS_KEY);
      if (!raw) return;
      const j = JSON.parse(raw);
      if (!j || j.date !== istDateStr() || !Array.isArray(j.stamps)) {
        localStorage.removeItem(STAMPS_KEY);
        st.manualStamps = [];
        return;
      }
      st.manualStamps = j.stamps.filter(s => s && Number.isFinite(s.dp) && Number.isFinite(s.cir));
    } catch (_) {}
  }

  function saveManualStampsLocal(skipPush) {
    const clean = st.manualStamps.map(s => ({ id: s.id, dp: s.dp, cir: s.cir, sym: s.sym || null, ts: s.ts || Date.now() }));
    try {
      localStorage.setItem(STAMPS_KEY, JSON.stringify({
        date: istDateStr(),
        stamps: clean,
      }));
    } catch (_) {}
    if (!skipPush) pushManualStampsToServer(clean);
  }

  function pushManualStampsToServer(clean) {
    try {
      const payload = Array.isArray(clean) ? clean : st.manualStamps.map(s => ({ id: s.id, dp: s.dp, cir: s.cir, sym: s.sym || null, ts: s.ts || Date.now() }));
      fetch(HELPER + '/api/swarm-stamps', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: istDateStr(), stamps: payload }),
      }).catch(() => {});
    } catch (_) {}
  }

  async function syncManualStampsFromServer() {
    if (st._stampsSynced) return;
    st._stampsSynced = true;
    try {
      const r = await fetch(HELPER + '/api/swarm-stamps', { cache: 'no-store' });
      if (!r.ok) return;
      const j = await r.json();
      const today = istDateStr();
      const srvArr = Array.isArray(j)
        ? j
        : (j && (!j.date || j.date === today) && Array.isArray(j.stamps) ? j.stamps : null);
      if (!Array.isArray(srvArr)) return;
      const valid = srvArr.filter(s => s && Number.isFinite(s.dp) && Number.isFinite(s.cir));
      if (valid.length > 0) {
        st.manualStamps = valid;
        saveManualStampsLocal(true);
      } else if (st.manualStamps.length > 0) {
        pushManualStampsToServer();
      }
    } catch (_) {}
  }

  function nearestVisibleDotWithin(mx, my, maxDist) {
    let best = null, bestD = maxDist || 120;
    for (let i = 0; i < st.swarmDots.length; i++) {
      const d = st.swarmDots[i];
      if (!d || !Number.isFinite(d.sx) || !Number.isFinite(d.sy)) continue;
      if (!matchesSwarmVisible(d)) continue;
      const dist = Math.hypot(mx - d.sx, my - d.sy);
      if (dist <= bestD) { bestD = dist; best = d; }
    }
    return best;
  }

  function trailPtSec(p) {
    if (!p) return null;
    if (Number.isFinite(Number(p[3]))) return Number(p[3]);
    const m = parseTrailMin(p[2]);
    return m !== null ? m * 60 : null;
  }

  // Strictly today's granular live trail (>= 09:15 IST, never prior-day dashed segments, never 5m-thinned).
  // Weights each segment crossing by actual dwell seconds (dt clamped 1-300s) so Buy Zone anchors on today's
  // real live consolidation cluster.
  function computeTrailBuyZone(pts, dot) {
    if (!dot || !Array.isArray(pts) || pts.length < 2) return null;
    const todayPts = [];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
      const sec = trailPtSec(p);
      if (sec !== null && (sec < 33300 || sec > 55800)) continue; // strictly 09:15-15:30 IST
      todayPts.push([p[0], p[1], sec]);
    }
    if (todayPts.length < 2) return null;
    const nP = todayPts.length;
    const lastSec = todayPts[nP - 1][2];
    const segs = [];
    let minDp = Infinity, maxDp = -Infinity, totalDwell = 0;
    for (let i = 0; i < nP - 1; i++) {
      const a = todayPts[i][0], ac = todayPts[i][1], t0 = todayPts[i][2];
      const b = todayPts[i + 1][0], bc = todayPts[i + 1][1], t1 = todayPts[i + 1][2];
      let w = 60;
      if (t0 !== null && t1 !== null) {
        const rawDt = t1 - t0;
        if (rawDt < 0) continue; // day boundary wrap
        const is5mBarStep = (t0 % 300 === 0 && t1 % 300 === 0 && rawDt === 300);
        if (rawDt > 120 && !is5mBarStep) continue; // skip restart/dropout jump bridge
        w = Math.max(1, Math.min(300, rawDt));
        if (lastSec !== null && lastSec >= t1) {
          // 45-min exponential half-life so active consolidation beats stale 4-hour-old bases
          const ageSec = Math.max(0, lastSec - ((t0 + t1) * 0.5));
          w *= Math.pow(0.5, ageSec / 2700);
        }
      }
      segs.push([a, ac, b, bc, w]);
      totalDwell += w;
      if (a < minDp) minDp = a;
      if (a > maxDp) maxDp = a;
      if (b < minDp) minDp = b;
      if (b > maxDp) maxDp = b;
    }
    const liveDp = Number.isFinite(dot.dayPct) ? dot.dayPct : null;
    const liveCir = Number.isFinite(dot.cir) ? dot.cir : null;
    const lastP = todayPts[nP - 1];
    if (liveDp !== null && liveCir !== null) {
      const wLive = 5;
      segs.push([lastP[0], lastP[1], liveDp, liveCir, wLive]);
      totalDwell += wLive;
      if (liveDp < minDp) minDp = liveDp;
      if (liveDp > maxDp) maxDp = liveDp;
    }
    if (segs.length < 2 || !(totalDwell > 0) || !Number.isFinite(minDp) || !Number.isFinite(maxDp)) return null;

    // A. Vertical cross-section scan: xPoc (0.1% Day% steps) conserving actual dwell seconds per bin
    const spanX = Math.max(0.5, maxDp - minDp);
    const stepX = spanX > 25 ? 0.2 : 0.1;
    const halfStepX = stepX * 0.5;
    const xStart = Math.ceil(minDp / stepX) * stepX;
    const xEnd = Math.floor(maxDp / stepX) * stepX;
    const ignoreMorningZero = maxDp > 1.0;
    let xPoc = null, xCross = 0, bestXScore = -1;
    if ((maxDp - minDp) >= 0.1) {
      for (let x = xStart; x <= xEnd + 0.0001; x += stepX) {
        const xc = Math.round(x * 10) / 10;
        if (ignoreMorningZero && Math.abs(xc) < 0.25) continue;
        let cross = 0, dwell = 0, recSum = 0;
        for (let s = 0; s < segs.length; s++) {
          const a = segs[s][0], b = segs[s][2], w = segs[s][4];
          const crosses = (a <= xc && b >= xc) || (b <= xc && a >= xc);
          const nearMid = !crosses && Math.abs(((a + b) * 0.5) - xc) <= halfStepX;
          if (crosses || nearMid) {
            if (crosses) cross++;
            const wBin = w / Math.max(1, Math.abs(b - a) / stepX);
            dwell += wBin;
            recSum += wBin * ((s + 1) / segs.length);
          }
        }
        if (cross >= 2 && dwell > 0) {
          const score = dwell + (recSum / totalDwell) * 15 + ((xc - minDp) / spanX) * 5;
          if (score > bestXScore) { bestXScore = score; xCross = cross; xPoc = xc; }
        }
      }
    }

    // B. Horizontal cross-section scan: yPoc (1% CIR steps from 0.40..0.99) conserving actual dwell seconds per bin
    let yPoc = null, yCross = 0, bestYScore = -1;
    for (let yi = 40; yi <= 99; yi++) {
      const yc = yi / 100;
      let cross = 0, dwell = 0, recSum = 0;
      for (let s = 0; s < segs.length; s++) {
        const ac = segs[s][1], bc = segs[s][3], w = segs[s][4];
        const crosses = (ac <= yc && bc >= yc) || (bc <= yc && ac >= yc);
        const nearMid = !crosses && Math.abs(((ac + bc) * 0.5) - yc) <= 0.005;
        if (crosses || nearMid) {
          if (crosses) cross++;
          const wBin = w / Math.max(1, Math.abs(bc - ac) / 0.01);
          dwell += wBin;
          recSum += wBin * ((s + 1) / segs.length);
        }
      }
      if (cross >= 3 && dwell > 0) {
        const score = dwell + (recSum / totalDwell) * 15 + (yc - 0.40) * 5;
        if (score > bestYScore) { bestYScore = score; yCross = cross; yPoc = yc; }
      }
    }

    const is2d = xPoc !== null && yPoc !== null && xCross >= 4 && yCross >= 4;
    const isHoriz = !is2d && yPoc !== null && yCross > xCross && yCross >= 3;
    const isVert = !is2d && !isHoriz && xPoc !== null && xCross >= yCross && xCross >= 2;
    if (!is2d && !isHoriz && !isVert) return null;

    let minCirC = Infinity, maxCirC = -Infinity, lastCirC = null;
    if (is2d || isVert) {
      for (let s = 0; s < segs.length; s++) {
        const a = segs[s][0], ac = segs[s][1], b = segs[s][2], bc = segs[s][3];
        if ((a <= xPoc && b >= xPoc) || (b <= xPoc && a >= xPoc)) {
          const f = Math.abs(b - a) < 1e-6 ? 0.5 : (xPoc - a) / (b - a);
          const cCross = Math.max(0, Math.min(1, ac + (bc - ac) * f));
          if (cCross < minCirC) minCirC = cCross;
          if (cCross > maxCirC) maxCirC = cCross;
          lastCirC = cCross;
        }
      }
      if (isVert && lastCirC === null) return null;
    }

    const mode = is2d ? 'xy' : (isHoriz ? 'y' : 'x');
    const anchorDp = is2d ? xPoc : (isHoriz ? (liveDp !== null ? liveDp : lastP[0]) : xPoc);
    const anchorCir = is2d ? yPoc : (isHoriz ? yPoc : lastCirC);
    if (!Number.isFinite(anchorDp) || !Number.isFinite(anchorCir)) return null;
    return { mode, xPoc, xCross, yPoc, yCross, minDp, maxDp, minCirC, maxCirC, lastCirC, anchorDp, anchorCir };
  }

  // Live-path trails are dense (tick-level). All derived numbers (Buy/Sell Zones, Quad Time, whip/geometry vetoes, TR dwell)
  // run on a time-bucketed subsample of the SAME path at the legacy cadence (1m < 09:30, 5m after) so crossing counts,
  // "1 pt = 5 min" dwell math and last-3-pts vetoes keep their calibrated meaning. First pt per bucket = bucket-open value.
  function bucketTrailPts(pts) {
    if (!Array.isArray(pts) || pts.length < 2) return Array.isArray(pts) ? pts : [];
    const out = [];
    let lastB = -1;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (!p) continue;
      const s = String(p[2] || '');
      const m = s.length >= 5 ? (Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5))) : NaN;
      if (!Number.isFinite(m)) { out.push(p); continue; }
      const b = m < 570 ? m : Math.floor(m / 5) * 5;
      if (b === lastB) continue;
      lastB = b;
      out.push(p);
    }
    return out;
  }
  function trailZonePts(tr) {
    if (!tr) return null;
    if (Array.isArray(tr.zPts)) return tr.zPts;
    return Array.isArray(tr.pts) ? tr.pts : null;
  }
  // Append the dot's current live position to its cached trail (client-side real-time recording between server refreshes).
  function appendLiveTrailTip(d, tr, nowMs) {
    if (!d || !tr || !Array.isArray(tr.pts) || !tr.pts.length || !fin(d.dayPct) || !fin(d.cir)) return;
    const last = tr.pts[tr.pts.length - 1];
    const sec = Math.floor(((nowMs + 19800000) % 86400000) / 1000);
    const mins = Math.floor(sec / 60);
    if (mins < 555 || mins >= 930) return; // 09:15-15:30 IST only (D-052 freeze)
    const lastSec = Number.isFinite(Number(last[3])) ? Number(last[3]) : -1;
    const dt = lastSec >= 0 ? sec - lastSec : 999;
    if (dt < 2) return;
    if (dt < 60 && Math.abs(d.dayPct - last[0]) < 0.03 && Math.abs(d.cir - last[1]) < 0.01) return;
    const hhmm = `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
    tr.pts.push([Math.round(d.dayPct * 100) / 100, Math.round(d.cir * 1000) / 1000, hhmm, sec]);
    if (tr.pts.length > 1500) tr.pts.splice(0, tr.pts.length - 1500);
  }

  function hasBuyZonePts(tr) {
    return Boolean(tr && Array.isArray(tr.pts) && tr.pts.length >= 2);
  }

  function getCachedTrailBuyZone(dot, tr, nowMs) {
    // Strictly today's granular live trail (never prior-day allPts, never 5m-thinned bucketTrailPts)
    const srcPts = (tr && Array.isArray(tr.pts) && tr.pts.length >= 2) ? tr.pts : null;
    if (!dot || !srcPts || srcPts.length < 2) return null;
    const now = nowMs || Date.now();
    if (tr._buyZoneAt && (now - tr._buyZoneAt) < 5000 && tr._buyZonePtsLen === srcPts.length) {
      return tr._buyZone;
    }
    tr._buyZone = computeTrailBuyZone(srcPts, dot);
    tr._buyZoneAt = now;
    tr._buyZonePtsLen = srcPts.length;
    return tr._buyZone;
  }

  function logBuyZoneHit(payload) {
    try {
      fetch(HELPER + '/api/buy-zone-hit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }).catch(() => {});
    } catch (_) {}
  }

  function checkStampHits(nowMs) {
    if (!st.manualStamps.length) return;
    const now = nowMs || Date.now();
    for (let i = 0; i < st.manualStamps.length; i++) {
      const ms = st.manualStamps[i];
      if (!ms || !ms.sym) continue;
      const d = st.swarmBySym.get(ms.sym);
      if (!d || !Number.isFinite(d.dayPct) || !Number.isFinite(d.cir)) continue;
      const dp = d.dayPct, cir = d.cir;
      const vel = Number.isFinite(d.velPct) ? d.velPct : 0;
      const hasPrevDp = Number.isFinite(ms._prevDp);
      const hasPrevCir = Number.isFinite(ms._prevCir);
      const notDownX = !hasPrevDp || dp >= ms._prevDp;
      const notDownY = !hasPrevCir || cir >= ms._prevCir;
      const upCrossX = hasPrevDp && ms._prevDp < ms.dp && dp >= ms.dp;
      const upNearX = Math.abs(dp - ms.dp) <= 0.12 && notDownX && ((hasPrevDp && dp > ms._prevDp) || vel > 0);
      const upCrossY = hasPrevCir && ms._prevCir < ms.cir && cir >= ms.cir;
      const upNearY = Math.abs(cir - ms.cir) <= 0.012 && notDownY && ((hasPrevCir && cir > ms._prevCir) || vel > 0);
      ms._prevDp = dp;
      ms._prevCir = cir;
      if (!passesSwarmFilters(d)) continue;
      const hitX = upCrossX || upNearX;
      const hitY = upCrossY || upNearY;
      if (hitX) ms._hitXAt = now;
      if (hitY) ms._hitYAt = now;
      if ((hitX || hitY) && (now - (ms._chimeAt || 0)) >= 300000) {
        ms._chimeAt = now;
        if (st.chimeOn) playCometChime();
        logBuyZoneHit({
          sym: ms.sym,
          source: 'manual_stamp',
          mode: (hitX && hitY) ? 'xy' : (hitX ? 'x' : 'y'),
          hitPx: Number.isFinite(d.ltp) ? d.ltp : 0,
          hitDp: dp,
          hitCir: cir,
          zoneDp: ms.dp,
          zoneCir: ms.cir,
        });
      }
    }
  }

  function loadSwarmPrefsLocal() {
    try {
      const raw = localStorage.getItem(FILTERS_KEY);
      if (!raw) return;
      const j = JSON.parse(raw);
      if (!j || typeof j !== 'object') return;
      if (j.filters && typeof j.filters === 'object') {
        for (const k of ['tradeable', 'hideUc', 'min2Cr', 'aboveVwap', 'topRight', 'noGapDown', 'pos5d', 'watchOnly']) {
          if (typeof j.filters[k] === 'boolean') st.swarmFilters[k] = j.filters[k];
        }
        // Migrate legacy swarmScope preference if saved before unified filter bar
        if (typeof j.filters.tradeable !== 'boolean' && typeof j.swarmScope === 'string') {
          if (j.swarmScope === 'all') st.swarmFilters.tradeable = false;
          else if (j.swarmScope === 'watch') st.swarmFilters.watchOnly = true;
        }
      }
      if (typeof j.chimeOn === 'boolean') st.chimeOn = j.chimeOn;
    } catch (_) {}
  }

  function saveSwarmPrefsLocal() {
    try {
      localStorage.setItem(FILTERS_KEY, JSON.stringify({
        filters: {
          tradeable: !!st.swarmFilters.tradeable,
          hideUc: !!st.swarmFilters.hideUc,
          min2Cr: !!st.swarmFilters.min2Cr,
          aboveVwap: !!st.swarmFilters.aboveVwap,
          topRight: !!st.swarmFilters.topRight,
          noGapDown: !!st.swarmFilters.noGapDown,
          pos5d: !!st.swarmFilters.pos5d,
          watchOnly: !!st.swarmFilters.watchOnly,
        },
        chimeOn: !!st.chimeOn,
      }));
    } catch (_) {}
  }

  function loadWatchlistLocal() {
    try {
      const raw = localStorage.getItem(WATCHLIST_KEY);
      if (!raw) return;
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) {
        st.watchlist = new Set(arr.map(normSym).filter(Boolean));
      }
    } catch (_) {}
  }

  function loadWatchMetaLocal() {
    try {
      const raw = localStorage.getItem(WATCH_META_KEY);
      if (!raw) return;
      const j = JSON.parse(raw);
      if (!j || typeof j !== 'object') return;
      const today = istDateStr();
      const clean = {};
      for (const [k, v] of Object.entries(j)) {
        const s = normSym(k);
        if (s && v && v.date === today) clean[s] = v;
      }
      st.watchMeta = clean;
    } catch (_) {}
  }

  function saveWatchMetaLocal() {
    try {
      localStorage.setItem(WATCH_META_KEY, JSON.stringify(st.watchMeta));
    } catch (_) {}
  }

  function getTodayWatchMeta(sym) {
    const s = normSym(sym);
    const m = s ? st.watchMeta[s] : null;
    return (m && m.date === istDateStr()) ? m : null;
  }

  function saveWatchlistLocal() {
    try {
      localStorage.setItem(WATCHLIST_KEY, JSON.stringify([...st.watchlist]));
    } catch (_) {}
  }

  function pushWatchlistToServer() {
    try {
      fetch(HELPER + '/api/watchlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbols: [...st.watchlist], meta: st.watchMeta }),
      }).catch(() => {});
    } catch (_) {}
  }

  async function syncWatchlistFromServer() {
    if (st.watchlistSynced) return;
    st.watchlistSynced = true;
    try {
      const r = await fetch(HELPER + '/api/watchlist', { cache: 'no-store' });
      if (!r.ok) return;
      const j = await r.json();
      const arr = Array.isArray(j) ? j : (Array.isArray(j && j.symbols) ? j.symbols : (Array.isArray(j && j.watchlist) ? j.watchlist : null));
      if (!Array.isArray(arr)) return;
      const cleaned = arr.map(normSym).filter(Boolean);
      const today = istDateStr();
      let metaChanged = false;
      if (j && j.meta && typeof j.meta === 'object' && !Array.isArray(j.meta)) {
        for (const [k, v] of Object.entries(j.meta)) {
          const s = normSym(k);
          if (s && v && v.date === today && !st.watchMeta[s]) {
            st.watchMeta[s] = v;
            metaChanged = true;
          }
        }
        if (metaChanged) saveWatchMetaLocal();
      }
      if (cleaned.length > 0) {
        st.watchlist = new Set(cleaned);
        saveWatchlistLocal();
        updateWatchlistUi();
        if (Object.keys(st.watchMeta).length > 0 && (!j || !j.meta || Object.keys(j.meta).length < Object.keys(st.watchMeta).length)) {
          pushWatchlistToServer();
        }
      } else if (st.watchlist.size > 0) {
        pushWatchlistToServer();
      }
    } catch (_) {}
  }

  function isWatched(sym) {
    return st.watchlist.has(normSym(sym));
  }

  function getHeldSymSet() {
    const s = new Set();
    for (let i = 0; i < st.heldRows.length; i++) {
      const sym = normSym(st.heldRows[i] && st.heldRows[i].symbol);
      if (sym) s.add(sym);
    }
    return s;
  }

  function updateWatchlistUi(touchedSym) {
    updateSwarmColorButtons();
    updateSwarmCountLabel();
    renderCometStrip();
    const activeTip = st.swarmPinSym || st.swarmHoverSym;
    if (activeTip && (!touchedSym || activeTip === touchedSym) && st.swarmBySym.has(activeTip)) {
      renderSwarmTooltip(activeTip);
    }
    const drop = $('swarmSearchDrop');
    if (drop && !drop.classList.contains('hidden')) {
      renderSearchDropdown(st.search);
    }
  }

  function toggleWatchlist(sym, ev) {
    if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
    if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
    const s = normSym(sym);
    if (!s) return;
    if (st.watchlist.has(s)) {
      st.watchlist.delete(s);
      if (st.watchMeta[s]) {
        delete st.watchMeta[s];
        saveWatchMetaLocal();
      }
    } else {
      st.watchlist.add(s);
      const d = st.swarmBySym.get(s);
      const nowMs = Date.now();
      st.watchMeta[s] = {
        date: istDateStr(),
        t: istHHMM(nowMs),
        min: istMinutes(nowMs),
        px: (d && Number.isFinite(d.ltp) && d.ltp > 0) ? d.ltp : 0,
        dp: (d && Number.isFinite(d.dayPct)) ? d.dayPct : null,
        cir: (d && Number.isFinite(d.cir)) ? d.cir : null,
      };
      saveWatchMetaLocal();
      ensureSwarmTrail(s);
    }
    saveWatchlistLocal();
    pushWatchlistToServer();
    updateWatchlistUi(s);
  }

  function ensureSearchDropdown() {
    let drop = $('swarmSearchDrop');
    if (drop) return drop;
    const inp = $('searchInput');
    if (!inp || !inp.parentElement) return null;
    drop = document.createElement('div');
    drop.id = 'swarmSearchDrop';
    drop.className = 'hidden absolute left-0 top-full mt-1 w-72 max-h-72 overflow-y-auto rounded-xl border border-obs-borderHi bg-[#0b111d]/95 backdrop-blur-md shadow-2xl z-50 py-1 font-mono text-[11px]';
    inp.parentElement.appendChild(drop);
    if (!inp.dataset.rsWatchBound) {
      inp.dataset.rsWatchBound = '1';
      inp.addEventListener('focus', () => {
        if (inp.value && inp.value.trim()) renderSearchDropdown(inp.value.trim().toLowerCase());
      });
      inp.addEventListener('keydown', e => {
        if (e.key === 'Escape') {
          hideSearchDropdown();
        } else if (e.key === 'Enter') {
          const topSym = st._lastSearchTopSym;
          if (topSym) {
            e.preventDefault();
            selectSearchStock(topSym);
          }
        }
      });
      document.addEventListener('mousedown', e => {
        const d = $('swarmSearchDrop');
        if (!d || d.classList.contains('hidden')) return;
        if (d.contains(e.target) || e.target === inp) return;
        hideSearchDropdown();
      });
    }
    return drop;
  }

  function hideSearchDropdown() {
    const drop = $('swarmSearchDrop');
    if (drop) drop.classList.add('hidden');
  }

  function renderSearchDropdown(qRaw) {
    const q = String(qRaw || '').trim().toLowerCase();
    const drop = ensureSearchDropdown();
    if (!drop) return;
    if (!q || !st.swarmDots.length) {
      st._lastSearchTopSym = null;
      drop.classList.add('hidden');
      drop.innerHTML = '';
      return;
    }
    const prefix = [], contains = [], secMatch = [];
    for (let i = 0; i < st.swarmDots.length; i++) {
      const d = st.swarmDots[i];
      if (!d || !d.sym) continue;
      const sl = d.sym.toLowerCase();
      if (sl.startsWith(q)) prefix.push(d);
      else if (sl.includes(q)) contains.push(d);
      else if ((st.swarmSectors[d.secIdx] || '').toLowerCase().includes(q)) secMatch.push(d);
    }
    const cmp = (a, b) => ((b.flow5mCr || 0) - (a.flow5mCr || 0)) || ((b.turnCr || 0) - (a.turnCr || 0));
    prefix.sort(cmp); contains.sort(cmp); secMatch.sort(cmp);
    const hits = prefix.concat(contains, secMatch).slice(0, 8);
    st._lastSearchTopSym = hits.length ? hits[0].sym : null;
    if (!hits.length) {
      drop.classList.add('hidden');
      drop.innerHTML = '';
      return;
    }
    drop.innerHTML = hits.map(d => {
      const w = st.watchlist.has(d.sym);
      const sec = (st.swarmSectors[d.secIdx] || 'Other').slice(0, 16);
      const dayCls = d.dayPct >= 0 ? 'text-emerald-400' : 'text-red-400';
      const starCls = w
        ? 'bg-sky-500/25 border-sky-400/60 text-sky-200'
        : 'bg-obs-bg border-obs-border text-obs-t3 hover:text-sky-200 hover:border-sky-400/50';
      return `<div class="flex items-center justify-between gap-2 px-2.5 py-1.5 hover:bg-obs-raised/80 transition-colors">
        <button type="button" onclick="window.RSPond.selectSearchStock('${jsAttr(d.sym)}')" class="flex-1 min-w-0 flex items-center justify-between gap-2 text-left cursor-pointer">
          <span class="truncate"><strong class="text-obs-t1">${esc(d.sym)}</strong> <span class="text-[9.5px] text-obs-t3">${esc(sec)}</span></span>
          <span class="${dayCls} font-semibold shrink-0">${pctStr(d.dayPct)}</span>
        </button>
        <button type="button" onclick="window.RSPond.toggleWatchlist('${jsAttr(d.sym)}',event)" title="${w ? 'Remove from Watchlist' : 'Add to Watchlist'}" class="w-6 h-6 shrink-0 rounded border flex items-center justify-center text-xs cursor-pointer transition-all ${starCls}">${w ? '★' : '☆'}</button>
      </div>`;
    }).join('');
    drop.classList.remove('hidden');
  }

  function selectSearchStock(sym) {
    hideSearchDropdown();
    focusStock(sym);
  }

  loadWatchlistLocal();
  loadWatchMetaLocal();
  loadSwarmPrefsLocal();

  function matchesSwarmVisible(d) {
    if (!d) return false;
    const q = st.search;
    if (q && !d.sym.toLowerCase().includes(q) && !(st.swarmSectors[d.secIdx] || '').toLowerCase().includes(q)) return false;
    // ★ Watch bypasses all other filters & sector/legend filters
    if (st.swarmFilters && st.swarmFilters.watchOnly) return Boolean(st.watchlist.has(d.sym) || d.held);
    if (!passesSwarmFilters(d)) return false;
    if (!matchesSwarmLegend(d)) return false;
    return true;
  }

  function updateSectorFilterPill() {
    const pill = $('pondActiveSectorPill');
    if (!pill) return;
    if (!st.sectorFilter) {
      pill.classList.add('hidden');
      pill.innerHTML = '';
      return;
    }
    pill.classList.remove('hidden');
    pill.innerHTML = `<span>🪐 Sector: <strong class="text-cyan-100">${esc(st.sectorFilter)}</strong></span><button type="button" onclick="window.RSPond.clearSectorFilter()" title="Clear sector filter across all tabs" class="ml-1 px-1 rounded hover:bg-cyan-400/25 text-cyan-200 cursor-pointer leading-none">&times;</button>`;
  }

  function updateSwarmCountLabel() {
    const lbl = $('swarmCountLbl');
    if (!lbl) return;
    const total = st.swarmDots.length || st.swarmCount || 0;
    if (!st.swarmDots.length) {
      lbl.textContent = total.toLocaleString('en-IN');
      return;
    }
    let vis = 0;
    for (let i = 0; i < st.swarmDots.length; i++) {
      if (matchesSwarmVisible(st.swarmDots[i])) vis++;
    }
    lbl.textContent = vis === total
      ? total.toLocaleString('en-IN')
      : `${vis.toLocaleString('en-IN')} / ${total.toLocaleString('en-IN')}`;
  }

  function setSectorFilter(sectorName, targetSubView) {
    const clean = sectorName ? String(sectorName).trim() : '';
    const same = clean && st.sectorFilter && normSec(st.sectorFilter) === normSec(clean);
    if (!clean || (same && !targetSubView)) {
      st.sectorFilter = null;
      if (st.swarmLegendFilter && st.swarmLegendFilter.startsWith('sec:')) st.swarmLegendFilter = null;
    } else {
      st.sectorFilter = clean;
      const tNorm = normSec(clean);
      const secIdx = st.swarmSectors.findIndex(s => normSec(s) === tNorm);
      if (secIdx >= 0) st.swarmLegendFilter = 'sec:' + secIdx;
      else if (st.swarmLegendFilter && st.swarmLegendFilter.startsWith('sec:')) st.swarmLegendFilter = null;
    }
    updateSectorFilterPill();
    updateSwarmCountLabel();
    updateSwarmColorButtons();
    renderCometStrip();
    if (targetSubView && ['swarm', 'sectors', 'runway'].includes(targetSubView)) {
      if (targetSubView === 'swarm') resetZoom('swarm');
      setSubView(targetSubView);
    } else {
      if (st.subView === 'sectors') renderSectorsView();
      else if (st.subView === 'runway') renderRunwayView();
    }
  }

  function clearSectorFilter() {
    setSectorFilter(null, null);
  }

  function focusStock(sym) {
    const cleanSym = String(sym || '').trim().toUpperCase();
    if (!cleanSym) return;
    const d = st.swarmBySym.get(cleanSym);
    if (d) {
      if (st.sectorFilter && normSec(st.swarmSectors[d.secIdx] || 'Other') !== normSec(st.sectorFilter)) {
        st.sectorFilter = null;
        updateSectorFilterPill();
      }
      if (st.swarmLegendFilter && !matchesSwarmLegend(d)) {
        st.swarmLegendFilter = null;
      }
      if (!passesSwarmFilters(d)) {
        if (st.swarmFilters.tradeable && !d.tradeable && !d.held) st.swarmFilters.tradeable = false;
        if (st.swarmFilters.watchOnly && !st.watchlist.has(d.sym) && !d.held) st.swarmFilters.watchOnly = false;
        if (st.swarmFilters.hideUc && isDotUcLocked(d)) st.swarmFilters.hideUc = false;
        st.swarmFilters.min2Cr = false;
        st.swarmFilters.aboveVwap = false;
        st.swarmFilters.topRight = false;
        st.swarmFilters.noGapDown = false;
        st.swarmFilters.pos5d = false;
      }
      recomputeSwarmTargets();
      updateSwarmColorButtons();
      updateSwarmCountLabel();
    }
    setSubView('swarm');
    const doZoom = () => {
      const dot = st.swarmBySym.get(cleanSym);
      if (!dot) return;
      focusComet(cleanSym);
    };
    if (st.swarmBySym.has(cleanSym)) requestAnimationFrame(doZoom);
    else setTimeout(doZoom, 140);
  }

  function ensureShell() {
    const host = $('pondVizHost');
    if (!host || st.mounted) return;
    st.mounted = true;
    host.innerHTML = `
      <div class="shrink-0 px-3 py-1.5 bg-[#090d14] border-b border-obs-border flex flex-wrap items-center justify-between gap-1.5">
        <div class="flex items-center gap-1 flex-wrap">
          <button type="button" data-pond-sub="swarm" onclick="window.RSPond.setSubView('swarm')" class="pond-sub-btn px-2 py-1 rounded-lg border font-mono text-[11px] font-semibold cursor-pointer transition-all">✨ Universe Swarm</button>
          <button type="button" data-pond-sub="sectors" onclick="window.RSPond.setSubView('sectors')" class="pond-sub-btn px-2 py-1 rounded-lg border font-mono text-[11px] font-semibold cursor-pointer transition-all">🪐 Sector Gravity</button>
          <button type="button" data-pond-sub="runway" onclick="window.RSPond.setSubView('runway')" class="pond-sub-btn px-2 py-1 rounded-lg border font-mono text-[11px] font-semibold cursor-pointer transition-all">🛫 Holdings Runway</button>
          <div id="pondActiveSectorPill" class="hidden inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-cyan-400/60 bg-cyan-500/20 text-cyan-200 font-mono text-[11px]"></div>
        </div>
        <div id="swarmControlBar" class="flex items-center gap-1 flex-wrap font-mono text-[11px]">
          <span class="text-obs-t3 mr-0.5"><strong id="swarmCountLbl" class="text-obs-t1">0</strong> stocks</span>
          <span class="text-obs-t3 ml-0.5">Filter:</span>
          <button type="button" data-swarm-flt="tradeable" onclick="window.RSPond.toggleSwarmFilter('tradeable')" title="Tradeable universe only (turn OFF to show ALL ~2,440 stocks)" class="swarm-flt-btn px-2 py-0.5 rounded-md border cursor-pointer">Tradeable</button>
          <button type="button" data-swarm-flt="hideUc" onclick="window.RSPond.toggleSwarmFilter('hideUc')" title="Exclude stocks pinned near Upper Circuit (ucRoom ≤ 0.3%)" class="swarm-flt-btn px-2 py-0.5 rounded-md border cursor-pointer">Hide UC</button>
          <button type="button" id="btnSwarmFiltHotFlow" data-swarm-flt="min2Cr" onclick="window.RSPond.toggleSwarmFilter('min2Cr')" title="Dynamic Flow: ≥₹40L/5m (Live P85, ₹40L floor) &amp; Market-Adj RelVol ≥ 2.5×" class="swarm-flt-btn px-2 py-0.5 rounded-md border cursor-pointer">⚡ Hot Flow</button>
          <button type="button" data-swarm-flt="aboveVwap" onclick="window.RSPond.toggleSwarmFilter('aboveVwap')" title="Keep only stocks ≥ +1.0% above intraday VWAP and rising/flat (Vel5m ≥ 0%)" class="swarm-flt-btn px-2 py-0.5 rounded-md border cursor-pointer">VWAP ≥ +1% ↗</button>
          <button type="button" data-swarm-flt="topRight" onclick="window.RSPond.toggleSwarmFilter('topRight')" title="Isolate Top-Right Breakout quadrant (x > 0 · ≥₹50L/5m · CIR ≥ 75%)" class="swarm-flt-btn px-2 py-0.5 rounded-md border cursor-pointer">Top-Right</button>
          <button type="button" data-swarm-flt="noGapDown" onclick="window.RSPond.toggleSwarmFilter('noGapDown')" title="Exclude stocks that opened gap-down (gapPct &lt; 0%)" class="swarm-flt-btn px-2 py-0.5 rounded-md border cursor-pointer">No Gap↓</button>
          <button type="button" data-swarm-flt="pos5d" onclick="window.RSPond.toggleSwarmFilter('pos5d')" title="Exclude stocks with negative 5-day return (5D &lt; 0%)" class="swarm-flt-btn px-2 py-0.5 rounded-md border cursor-pointer">5D ≥ 0%</button>
          <button type="button" id="btnSwarmScopeWatch" data-swarm-flt="watchOnly" onclick="window.RSPond.toggleSwarmFilter('watchOnly')" title="Show only Watchlisted &amp; Held stocks (composable with all other filters)" class="swarm-flt-btn px-2 py-0.5 rounded-md border cursor-pointer">★ Watch</button>
          <button type="button" id="btnSwarmFilterReset" onclick="window.RSPond.resetSwarmFilters()" title="Reset all Swarm filters to defaults" class="hidden px-2 py-0.5 rounded-md border border-amber-400/50 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25 cursor-pointer">↺ Reset</button>
        </div>
        <div class="flex items-center gap-1 font-mono text-[11px] shrink-0">
          <button id="btnPondResetZoom" type="button" onclick="window.RSPond.resetZoom()" title="Reset zoom (or double-click / Esc)" class="hidden px-2 py-1 rounded-lg border border-cyan-400/50 bg-cyan-500/20 text-cyan-200 hover:bg-cyan-500/30 cursor-pointer transition-all">🔍 Reset Zoom</button>
          <button id="btnPondExpand" type="button" onclick="window.RSPond.toggleExpand()" title="Fill browser viewport (Esc to exit)" class="px-2 py-1 rounded-lg border border-obs-border bg-obs-bg text-obs-t2 hover:text-obs-t1 hover:border-obs-borderHi cursor-pointer transition-all">⤢ Expand</button>
          <button id="btnPondFullscreen" type="button" onclick="window.RSPond.toggleFullscreen()" title="True monitor fullscreen" class="px-2 py-1 rounded-lg border border-obs-border bg-obs-bg text-obs-t2 hover:text-obs-t1 hover:border-obs-borderHi cursor-pointer transition-all">⛶ Fullscreen</button>
        </div>
      </div>

      <!-- Sub-view A: Full-Universe Model-Free Swarm (~2,500 NSE stocks) -->
      <div id="pondSubSwarm" class="relative w-full bg-[#050911]">
        <div id="swarmCometStrip" class="shrink-0 px-3.5 py-1.5 bg-[#070d18] border-b border-obs-border/80 flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-mono">
          <div id="swarmCometChips" class="flex flex-wrap items-center gap-1.5 text-obs-t3">
            <span class="text-cyan-300 font-semibold">🚀 Live Rockets:</span>
            <span>Listening on 350ms dirty-delta stream…</span>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <span id="swarmPhaseBadge" class="px-1.5 py-0.5 rounded border text-[9.5px] font-semibold"></span>
            <button id="btnSwarmChime" type="button" onclick="window.RSPond.toggleChime()" title="Subtle audio ping on new Live Rocket" class="px-2 py-0.5 rounded border cursor-pointer transition-all bg-cyan-500/20 border-cyan-400/50 text-cyan-200">🔔 Chime: ON</button>
          </div>
        </div>
        <canvas id="swarmVizCanvas" style="display:block;width:100%;height:clamp(420px, calc(100vh - 185px), 740px);cursor:crosshair"></canvas>
        <div id="swarmTooltip" class="hidden pond-glass absolute z-20 w-72 rounded-xl border border-obs-borderHi shadow-2xl p-3 text-xs font-mono text-obs-t1 pointer-events-auto"></div>
        <div class="shrink-0 px-3.5 py-1.5 bg-[#090d14]/90 border-t border-obs-border flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-obs-t3">
          <div id="swarmLegendBar" class="flex flex-wrap items-center gap-3">
            <span class="inline-flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded-full bg-emerald-400"></span>Up Today</span>
            <span class="inline-flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded-full bg-red-400"></span>Down Today</span>
            <span class="inline-flex items-center gap-1.5"><span class="text-cyan-300">━━●</span>Fast Velocity</span>
            <span class="inline-flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded-full border-2 border-amber-400"></span>Held</span>
          </div>
          <div id="swarmAxisCaption">X = Day % (or vs Tape) · Y = Day Range (CIR) · Size &amp; Glow = Live 5m ₹Flow · Solid = &gt;VWAP · Hollow = &lt;VWAP Pullback</div>
        </div>
      </div>

      <!-- Sub-view B: Sector Gravity Map -->
      <div id="pondSubSectors" class="hidden p-4 bg-[#060b14]"></div>

      <!-- Sub-view C: Holdings Runway -->
      <div id="pondSubRunway" class="hidden p-4 bg-[#060b14]"></div>
    `;

    const sCanvas = $('swarmVizCanvas');
    if (sCanvas) {
      sCanvas.addEventListener('mousedown', ev => { if (!st.crosshairMode) onDragStart('swarm', sCanvas, ev); });
      sCanvas.addEventListener('mousemove', ev => { if (!onDragMove('swarm', sCanvas, ev)) onSwarmMove(ev); });
      sCanvas.addEventListener('mouseup', ev => { if (!st.crosshairMode) onDragEnd('swarm', sCanvas, ev); });
      sCanvas.addEventListener('mouseleave', ev => { if (st.drag && st.drag.view === 'swarm') onDragEnd('swarm', sCanvas, ev); });
      sCanvas.addEventListener('dblclick', () => { if (!st.crosshairMode) resetZoom('swarm'); });
      sCanvas.addEventListener('wheel', ev => onCanvasWheel('swarm', sCanvas, ev), { passive: false });
      sCanvas.addEventListener('contextmenu', ev => {
        if (st.crosshairMode && st.manualStamps.length) {
          ev.preventDefault();
          st.manualStamps = [];
          saveManualStampsLocal();
        }
      });
      sCanvas.addEventListener('mouseleave', () => {
        st.crosshairCursor = null;
        if (st.drag && st.drag.view === 'swarm') st.drag = null;
        if (!st.swarmPinSym) {
          st.swarmHoverSym = null;
          hideSwarmTooltip();
        }
      });
      sCanvas.addEventListener('click', onSwarmClick);
    }
    const sTip = $('swarmTooltip');
    if (sTip) {
      sTip.addEventListener('pointerdown', ev => {
        if (!st.swarmPinSym) return;
        if (ev.button !== 0) return;
        const handle = ev.target && ev.target.closest ? ev.target.closest('#swarmTooltipDragHandle') : null;
        if (!handle) return;
        if (ev.target.closest('button, a, input, select')) return;
        ev.preventDefault();
        const canvas = $('swarmVizCanvas');
        const canvasTop = canvas ? canvas.offsetTop : 0;
        const cw = st.swarmCanvasW || (canvas ? canvas.clientWidth : 960) || 960;
        const ch = st.swarmCanvasH || (canvas ? canvas.clientHeight : 580) || 580;
        const pad = 12;
        const tw = sTip.offsetWidth || 288;
        const th = sTip.offsetHeight || 398;
        const maxLeft = Math.max(pad, cw - tw - pad);
        const maxTop = Math.max(pad, ch - th - pad);
        const startX = ev.clientX, startY = ev.clientY;
        const origLeft = parseFloat(sTip.style.left) || pad;
        const origTop = (parseFloat(sTip.style.top) || (canvasTop + pad)) - canvasTop;
        const pinSym = st.swarmPinSym;
        const onMove = me => {
          if (st.swarmPinSym !== pinSym) { onUp(); return; }
          const nextLeft = Math.max(pad, Math.min(maxLeft, origLeft + (me.clientX - startX)));
          const nextTop = Math.max(pad, Math.min(maxTop, origTop + (me.clientY - startY)));
          sTip.style.left = Math.round(nextLeft) + 'px';
          sTip.style.top = Math.round(canvasTop + nextTop) + 'px';
          st.swarmTipDrag = { sym: pinSym, left: nextLeft, top: nextTop };
        };
        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
      });
    }
    window.addEventListener('resize', () => { resizeSwarmCanvas(); });
    window.addEventListener('beforeunload', stopSwarmStream);
    document.addEventListener('visibilitychange', syncAnimationLoop);
    document.addEventListener('fullscreenchange', () => {
      st.fullscreen = document.fullscreenElement === $('pondVizHost');
      updateScreenButtons();
      setTimeout(() => { resizeSwarmCanvas(); }, 40);
      setTimeout(() => { resizeSwarmCanvas(); }, 180);
    });
    document.addEventListener('keydown', ev => {
      if (ev.key !== 'Escape') return;
      if (st.subView === 'swarm' && st.crosshairMode) {
        toggleCrosshair(false);
        return;
      }
      // Clear active Swarm spotlight first (zero-zoom highlight)
      if (st.subView === 'swarm' && st.swarmSpotlight) {
        clearSwarmSpotlight();
        return;
      }
      // Reset zoom next before exiting Expand mode
      const cam = activeCam();
      if (cam && cam.tz > 1.02) {
        resetZoom();
        return;
      }
      if (st.expanded && !st.fullscreen) setExpanded(false);
    });
    if (typeof ResizeObserver !== 'undefined') {
      let roRaf = null;
      st.resizeObs = new ResizeObserver(() => {
        if (roRaf) return;
        roRaf = requestAnimationFrame(() => {
          roRaf = null;
          if (st.mode === 'pond') { resizeSwarmCanvas(); }
        });
      });
      st.resizeObs.observe(host);
    }
    updateSubViewButtons();
    updateSwarmColorButtons();
    updateScreenButtons();
    updateSectorFilterPill();
  }

  function isImmersive() { return !!(st.expanded || st.fullscreen); }

  function activeCam() {
    if (st.subView === 'swarm') return st.swarmCam;
    return null;
  }

  function updateResetZoomBtn() {
    const btn = $('btnPondResetZoom');
    if (!btn) return;
    const cam = activeCam();
    const zoomed = !!(cam && cam.tz > 1.02);
    btn.classList.toggle('hidden', !zoomed);
    if (zoomed) btn.textContent = `🔍 Reset Zoom (${cam.tz.toFixed(1)}x)`;
  }

  function clampCam(cam, w, h) {
    cam.tz = Math.max(1, Math.min(14, cam.tz));
    if (cam.tz <= 1.01) {
      cam.tz = 1; cam.tox = 0; cam.toy = 0;
      return;
    }
    const maxOx = w - w / cam.tz;
    const maxOy = h - h / cam.tz;
    cam.tox = Math.max(0, Math.min(maxOx, cam.tox));
    cam.toy = Math.max(0, Math.min(maxOy, cam.toy));
  }

  function stepCam(cam, dt) {
    const kc = 1 - Math.exp(-9.0 * dt);
    const dz = cam.tz - cam.z;
    const dx = cam.tox - cam.ox;
    const dy = cam.toy - cam.oy;
    cam.z = Math.abs(dz) < 0.001 ? cam.tz : cam.z + dz * kc;
    cam.ox = Math.abs(dx) < 0.05 ? cam.tox : cam.ox + dx * kc;
    cam.oy = Math.abs(dy) < 0.05 ? cam.toy : cam.oy + dy * kc;
  }

  function resetZoom(view) {
    const target = view || st.subView;
    const cam = target === 'swarm' ? st.swarmCam : null;
    if (!cam) return;
    cam.tz = 1; cam.tox = 0; cam.toy = 0;
    updateResetZoomBtn();
  }

  function onDragStart(view, canvas, ev) {
    if (ev.button !== 0) return;
    const rect = canvas.getBoundingClientRect();
    const x = ev.clientX - rect.left;
    const y = ev.clientY - rect.top;
    const cam0 = st.swarmCam;
    st.drag = { view, x0: x, y0: y, x1: x, y1: y, moved: false, ox0: cam0 ? cam0.tox : 0, oy0: cam0 ? cam0.toy : 0 };
  }

  function onDragMove(view, canvas, ev) {
    if (!st.drag || st.drag.view !== view) return false;
    const rect = canvas.getBoundingClientRect();
    st.drag.x1 = Math.max(0, Math.min(rect.width, ev.clientX - rect.left));
    st.drag.y1 = Math.max(0, Math.min(rect.height, ev.clientY - rect.top));
    if (!st.drag.moved && Math.hypot(st.drag.x1 - st.drag.x0, st.drag.y1 - st.drag.y0) > 6) {
      st.drag.moved = true;
      hideSwarmTooltip();
    }
    if (st.drag.moved) {
      // Sir 1 Jan 2027: drag PANS the view (Ctrl+wheel zooms). Clamped to world bounds; no-op at 1x.
      const cam = st.swarmCam;
      if (cam) {
        const w = st.swarmCanvasW || rect.width;
        const h = st.swarmCanvasH || rect.height;
        cam.tox = st.drag.ox0 - (st.drag.x1 - st.drag.x0) / cam.z;
        cam.toy = st.drag.oy0 - (st.drag.y1 - st.drag.y0) / cam.z;
        clampCam(cam, w, h);
        cam.ox = cam.tox; cam.oy = cam.toy;
      }
      canvas.style.cursor = 'grabbing';
    }
    return st.drag.moved;
  }

  function onDragEnd(view, canvas, ev) {
    if (!st.drag || st.drag.view !== view) return;
    const d = st.drag;
    st.drag = null;
    // Drag = pan (applied live in onDragMove). Only suppress the click-to-pin when an actual pan happened.
    if (d.moved) st.suppressClickUntil = Date.now() + 220;
    const cam = st.swarmCam;
    canvas.style.cursor = (cam && cam.tz > 1.02) ? 'grab' : '';
    updateResetZoomBtn();
  }

  function onCanvasWheel(view, canvas, ev) {
    // Smart scroll-vs-zoom: normal wheel scrolls the page unless in Expand/Fullscreen, holding Ctrl (incl. trackpad pinch), or already zoomed in
    const cam = st.swarmCam;
    if (!isImmersive() && !ev.ctrlKey && !ev.metaKey && !(cam && cam.tz > 1.02)) {
      return;
    }
    ev.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const mx = ev.clientX - rect.left;
    const my = ev.clientY - rect.top;
    const w = st.swarmCanvasW || rect.width;
    const h = st.swarmCanvasH || rect.height;
    const factor = ev.deltaY < 0 ? 1.25 : 0.8;
    const nextZ = Math.max(1, Math.min(14, cam.tz * factor));
    const wx = cam.ox + mx / cam.z;
    const wy = cam.oy + my / cam.z;
    cam.tz = nextZ;
    cam.tox = wx - mx / nextZ;
    cam.toy = wy - my / nextZ;
    clampCam(cam, w, h);
    updateResetZoomBtn();
  }

  function drawRubberBand(ctx, view) {
    if (!st.drag || st.drag.view !== view || !st.drag.moved || !st.drag.legacyBand) return; // pan mode: no rubber band
    const x = Math.min(st.drag.x0, st.drag.x1);
    const y = Math.min(st.drag.y0, st.drag.y1);
    const rw = Math.abs(st.drag.x1 - st.drag.x0);
    const rh = Math.abs(st.drag.y1 - st.drag.y0);
    ctx.save();
    ctx.fillStyle = 'rgba(34, 211, 238, 0.12)';
    ctx.strokeStyle = 'rgba(34, 211, 238, 0.9)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 4]);
    ctx.fillRect(x, y, rw, rh);
    ctx.strokeRect(x, y, rw, rh);
    ctx.setLineDash([]);
    ctx.restore();
  }

  function updateScreenButtons() {
    const bExp = $('btnPondExpand'), bFs = $('btnPondFullscreen');
    if (bExp) {
      bExp.textContent = st.expanded ? '✕ Exit' : '⤢ Expand';
      bExp.className = 'px-2.5 py-1 rounded-lg border font-mono text-[11px] cursor-pointer transition-all ' +
        (st.expanded ? 'bg-amber-500/20 border-amber-400/50 text-amber-200' : 'border-obs-border bg-obs-bg text-obs-t2 hover:text-obs-t1 hover:border-obs-borderHi');
    }
    if (bFs) {
      bFs.textContent = st.fullscreen ? '✕ Exit FS' : '⛶ Fullscreen';
      bFs.className = 'px-2.5 py-1 rounded-lg border font-mono text-[11px] cursor-pointer transition-all ' +
        (st.fullscreen ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200' : 'border-obs-border bg-obs-bg text-obs-t2 hover:text-obs-t1 hover:border-obs-borderHi');
    }
  }

  function setExpanded(on) {
    const host = $('pondVizHost');
    st.expanded = !!on;
    if (host) host.classList.toggle('pond-expanded', st.expanded);
    document.body.style.overflow = st.expanded ? 'hidden' : '';
    updateScreenButtons();
    setTimeout(() => { resizeSwarmCanvas(); }, 20);
    setTimeout(() => { resizeSwarmCanvas(); }, 180);
  }

  function toggleExpand() {
    if (st.fullscreen && document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }
    setExpanded(!st.expanded);
  }

  function toggleFullscreen() {
    const host = $('pondVizHost');
    if (!host) return;
    if (document.fullscreenElement === host) {
      if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
      return;
    }
    if (typeof host.requestFullscreen === 'function') {
      host.requestFullscreen().catch(() => setExpanded(true));
    } else {
      // Graceful fallback to viewport Expand if native fullscreen is unsupported
      setExpanded(!st.expanded);
    }
  }


  function clearTerminalIocStatus(sym) {
    if (!sym) return;
    const b = st.iocStatus.get(sym);
    if (b && b.state !== 'placing') st.iocStatus.delete(sym);
    const s = st.sellIocStatus.get(sym);
    if (s && s.state !== 'placing') st.sellIocStatus.delete(sym);
  }

  function scheduleClearIocStatus(map, sym, expectedMsg, delayMs = 12000) {
    setTimeout(() => {
      const cur = map.get(sym);
      if (cur && cur.state !== 'placing' && cur.msg === expectedMsg) {
        map.delete(sym);
        if (st.swarmPinSym === sym || st.swarmHoverSym === sym) renderSwarmTooltip(sym);
      }
    }, delayMs);
  }

  function triggerPostFillRefresh(sym) {
    if (sym) {
      st.iocCache.delete(sym);
      st.sellIocCache.delete(sym);
    }
    try { if (window.CK && typeof window.CK.refresh === 'function') window.CK.refresh(); } catch (_) {}
    try { fetchPondData(true); } catch (_) {}
  }

  function fetchWithTimeout(url, opts, timeoutMs = 12000) {
    if (typeof AbortController === 'undefined') return fetch(url, opts);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    return fetch(url, Object.assign({}, opts, { signal: ctrl.signal }))
      .finally(() => clearTimeout(timer));
  }

  function fetchIocQuote(sym) {
    if (!sym) return;
    const cached = st.iocCache.get(sym);
    if (cached && (Date.now() - cached.ts) < 5000) return;
    st.iocCache.set(sym, { ts: Date.now(), plan: { loading: true } });
    if (typeof window.warmKiteBridge === 'function') window.warmKiteBridge();
    fetch(HELPER + '/api/manual-ioc-quote?sym=' + encodeURIComponent(sym), { cache: 'no-store' })
      .then(r => r.json())
      .then(plan => {
        st.iocCache.set(sym, { ts: Date.now(), plan });
        if (st.swarmPinSym === sym || st.swarmHoverSym === sym) renderSwarmTooltip(sym);
      })
      .catch(e => {
        st.iocCache.set(sym, { ts: Date.now(), plan: { ok: false, reason: (e && e.message) || 'Quote fetch failed' } });
        if (st.swarmPinSym === sym || st.swarmHoverSym === sym) renderSwarmTooltip(sym);
      });
  }

  function pollBridgeStatus(sym, bridgeId, isSell) {
    const map = isSell ? st.sellIocStatus : st.iocStatus;
    let attempts = 0;
    let lastNote = '';
    let lastStatus = '';
    const redraw = () => {
      if (st.swarmPinSym === sym || st.swarmHoverSym === sym) renderSwarmTooltip(sym);
    };
    const finish = (state, msg, filled) => {
      map.set(sym, { state, msg });
      if (filled) triggerPostFillRefresh(sym);
      scheduleClearIocStatus(map, sym, msg, 12000);
      redraw();
    };
    const tick = async () => {
      attempts++;
      try {
        const r = await fetch(HELPER + '/api/bridge-entry/status?id=' + encodeURIComponent(bridgeId), { cache: 'no-store' });
        const j = await r.json();
        if (!j || !j.ok) {
          const stLbl = String((j && j.status) || 'ERROR').toUpperCase();
          const detail = (j && (j.note || j.reason)) || 'Order status unavailable';
          finish('err', `${stLbl}: ${detail}`, false);
          return;
        }
        const stLow = String(j.status || '').toLowerCase();
        if (j.status) lastStatus = String(j.status).trim();
        if (j.note) lastNote = String(j.note).trim();
        if (stLow === 'done' || (j.filled > 0 && stLow === 'complete')) {
          const gtt = getLiveGttParams();
          finish('ok', `Filled (${j.filled}/${j.qty})${isSell ? '' : ` · Trail GTT +${gtt.armPct.toFixed(2)}% / -${gtt.trailPct.toFixed(2)}%`}`, true);
          return;
        }
        if (stLow === 'partial') {
          const gtt = getLiveGttParams();
          finish('ok', `Partial Fill (${j.filled}/${j.qty})${lastNote ? ' · ' + lastNote : ''}${isSell ? '' : ` · Trail GTT +${gtt.armPct.toFixed(2)}% / -${gtt.trailPct.toFixed(2)}%`}`, true);
          return;
        }
        if (['expired', 'failed', 'rejected', 'cancelled', 'skipped', 'blocked', 'error'].includes(stLow)) {
          finish('err', `${String(j.status).toUpperCase()}: ${lastNote || 'Order not filled'}`, false);
          return;
        }
        if (lastNote) {
          map.set(sym, { state: 'placing', msg: `${(lastStatus || 'QUEUED').toUpperCase()}: ${lastNote}` });
          redraw();
        }
      } catch (_) {}
      if (attempts < 15) {
        setTimeout(tick, 1500);
      } else {
        const msg = lastNote
          ? `${(lastStatus || 'UNFILLED').toUpperCase()}: ${lastNote}`
          : 'Still queued in Extension after 22s — check Kite tab';
        finish('err', msg, false);
      }
    };
    setTimeout(tick, 1500);
  }

  async function executeIocBuy(sym) {
    if (!sym) return;
    const cur = st.iocStatus.get(sym);
    if (cur && cur.state === 'placing') return;
    st.iocStatus.set(sym, { state: 'placing', msg: 'Placing CNC LIMIT IOC…' });
    if (st.swarmPinSym === sym || st.swarmHoverSym === sym) renderSwarmTooltip(sym);
    try {
      const r = await fetchWithTimeout(HELPER + '/api/manual-ioc-buy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sym }),
      }, 12000);
      const j = await r.json();
      if (j && j.ok) {
        st.iocCache.delete(sym);
        if (j.status === 'QUEUED_EXT') {
          st.iocStatus.set(sym, { state: 'placing', msg: `Queued via Extension (${j.qty} sh · ≤ ₹${j.limitPx} cap)…` });
          if (typeof window.syncNativeKiteEntries === 'function') window.syncNativeKiteEntries({ skipQueuePoll: true, orderId: j.orderId }).catch(() => {});
          pollBridgeStatus(sym, j.orderId, false);
        } else {
          const gtt = getLiveGttParams();
          const okMsg = `SUBMITTED #${j.orderId} · ${j.qty} sh (≤ ₹${j.limitPx} cap) · Trail GTT +${gtt.armPct.toFixed(2)}% / -${gtt.trailPct.toFixed(2)}%`;
          st.iocStatus.set(sym, { state: 'ok', msg: okMsg });
          triggerPostFillRefresh(sym);
          scheduleClearIocStatus(st.iocStatus, sym, okMsg, 12000);
        }
      } else {
        const errMsg = `REJECTED: ${(j && (j.reason || j.blocked)) || 'Order blocked'}`;
        st.iocStatus.set(sym, { state: 'err', msg: errMsg });
        scheduleClearIocStatus(st.iocStatus, sym, errMsg, 12000);
      }
    } catch (e) {
      const errMsg = (e && e.name === 'AbortError')
        ? 'ERROR: Request timed out (12s) — check helper'
        : `ERROR: ${(e && e.message) || 'Network error'}`;
      st.iocStatus.set(sym, { state: 'err', msg: errMsg });
      scheduleClearIocStatus(st.iocStatus, sym, errMsg, 12000);
    }
    if (st.swarmPinSym === sym || st.swarmHoverSym === sym) renderSwarmTooltip(sym);
  }

  function fetchSellIocQuote(sym) {
    if (!sym) return;
    const cached = st.sellIocCache.get(sym);
    if (cached && (Date.now() - cached.ts) < 5000) return;
    st.sellIocCache.set(sym, { ts: Date.now(), plan: { loading: true } });
    if (typeof window.warmKiteBridge === 'function') window.warmKiteBridge();
    fetch(HELPER + '/api/manual-ioc-sell-quote?sym=' + encodeURIComponent(sym), { cache: 'no-store' })
      .then(r => r.json())
      .then(plan => {
        st.sellIocCache.set(sym, { ts: Date.now(), plan });
        if (st.swarmPinSym === sym || st.swarmHoverSym === sym) renderSwarmTooltip(sym);
      })
      .catch(e => {
        st.sellIocCache.set(sym, { ts: Date.now(), plan: { ok: false, reason: (e && e.message) || 'Quote fetch failed' } });
        if (st.swarmPinSym === sym || st.swarmHoverSym === sym) renderSwarmTooltip(sym);
      });
  }

  async function executeSellIoc(sym) {
    if (!sym) return;
    const cur = st.sellIocStatus.get(sym);
    if (cur && cur.state === 'placing') return;
    st.sellIocStatus.set(sym, { state: 'placing', msg: 'Cancelling GTT & placing Sell IOC…' });
    if (st.swarmPinSym === sym || st.swarmHoverSym === sym) renderSwarmTooltip(sym);
    try {
      const r = await fetchWithTimeout(HELPER + '/api/manual-ioc-sell', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sym }),
      }, 12000);
      const j = await r.json();
      if (j && j.ok) {
        st.sellIocCache.delete(sym);
        if (j.status === 'QUEUED_EXT') {
          st.sellIocStatus.set(sym, { state: 'placing', msg: `Sell queued via Extension (${j.qty} sh · ≥ ₹${j.limitPx} floor)…` });
          if (typeof window.syncNativeKiteEntries === 'function') window.syncNativeKiteEntries({ skipQueuePoll: true, orderId: j.orderId }).catch(() => {});
          pollBridgeStatus(sym, j.orderId, true);
        } else {
          const okMsg = `SOLD IOC #${j.orderId} · ${j.qty} sh (≥ ₹${j.limitPx} floor)`;
          st.sellIocStatus.set(sym, { state: 'ok', msg: okMsg });
          triggerPostFillRefresh(sym);
          scheduleClearIocStatus(st.sellIocStatus, sym, okMsg, 12000);
        }
      } else {
        const errMsg = `REJECTED: ${(j && (j.reason || j.blocked)) || 'Sell blocked'}`;
        st.sellIocStatus.set(sym, { state: 'err', msg: errMsg });
        scheduleClearIocStatus(st.sellIocStatus, sym, errMsg, 12000);
      }
    } catch (e) {
      const errMsg = (e && e.name === 'AbortError')
        ? 'ERROR: Request timed out (12s) — check helper'
        : `ERROR: ${(e && e.message) || 'Network error'}`;
      st.sellIocStatus.set(sym, { state: 'err', msg: errMsg });
      scheduleClearIocStatus(st.sellIocStatus, sym, errMsg, 12000);
    }
    if (st.swarmPinSym === sym || st.swarmHoverSym === sym) renderSwarmTooltip(sym);
  }

  function renderIocBlock(sym, held, isPinned) {
    const symSafe = String(sym || '').replace(/[^A-Z0-9._&-]/gi, '');
    if (!isPinned) {
      return `<div class="mt-2 pt-2 border-t border-obs-border/60 text-[10px] text-obs-t3">Click dot to pin &amp; unlock ${held ? '⚡ Sell IOC' : '⚡ Buy IOC'}</div>`;
    }
    if (held) {
      const cached = st.sellIocCache.get(sym);
      if (!cached || (!cached.plan?.loading && (Date.now() - cached.ts) > 5000)) fetchSellIocQuote(sym);
      const plan = cached && cached.plan;
      const sSt = st.sellIocStatus.get(sym);
      if (sSt && sSt.state === 'placing') {
        return `<div class="mt-2 pt-2 border-t border-obs-border/60"><button type="button" disabled class="w-full py-1.5 px-2 rounded-lg bg-amber-500/20 border border-amber-400/50 text-amber-200 text-[10.5px] font-bold leading-snug whitespace-normal break-words">⏳ ${esc(sSt.msg)}</button></div>`;
      }
      if (sSt && sSt.state === 'ok') {
        return `<div class="mt-2 pt-2 border-t border-obs-border/60 px-2 py-1.5 rounded-lg bg-emerald-500/20 border border-emerald-400/50 text-emerald-200 text-[10.5px] font-semibold leading-snug break-words">✅ ${esc(sSt.msg)}</div>`;
      }
      const errHtml = (sSt && sSt.state === 'err') ? `<div class="mt-1 text-[10px] text-red-300 leading-snug break-words">${esc(sSt.msg)}</div>` : '';
      if (!plan || plan.loading) {
        return `<div class="mt-2 pt-2 border-t border-obs-border/60 text-[10.5px] text-obs-t3">Checking L5 bid depth &amp; GTT status…</div>`;
      }
      if (!plan.ok) {
        return `<div class="mt-2 pt-2 border-t border-obs-border/60"><div class="px-2 py-1 rounded bg-slate-800/80 border border-obs-border text-[10px] text-amber-300 leading-snug">Sell IOC Blocked: ${esc(plan.reason || plan.blocked)}</div>${errHtml}</div>`;
      }
      const mtmCls = plan.mtmRs >= 0 ? 'text-emerald-300' : 'text-red-300';
      const sellSp = fin(plan.spreadPct) ? plan.spreadPct : null;
      const sellDep = fin(plan.depthMult) ? plan.depthMult : null;
      const sellL5Bad = (sellSp !== null && sellSp > 0.35) || (sellDep !== null && sellDep < 1.5);
      const sellL5Warn = !sellL5Bad && ((sellSp !== null && sellSp > 0.15) || (sellDep !== null && sellDep < 3));
      const sellL5Cls = sellL5Bad ? 'text-red-300 font-semibold' : sellL5Warn ? 'text-amber-300 font-semibold' : 'text-emerald-300 font-semibold';
      return `
        <div class="mt-2 pt-2 border-t border-obs-border/60 space-y-1.5">
          <div class="grid grid-cols-2 gap-x-2 gap-y-0.5 text-[10px]">
            <div class="text-obs-t3">Live MTM</div><div class="text-right font-semibold ${mtmCls}">${plan.mtmRs >= 0 ? '+' : ''}₹${inr(plan.mtmRs)} (${pctStr(plan.retPct)})</div>
            <div class="text-obs-t3">L5 Bid / Depth</div><div class="text-right ${sellL5Cls}">${sellSp !== null ? sellSp.toFixed(2) + '%' : '—'} · ${sellDep !== null ? sellDep + 'x' : '—'}${sellL5Bad ? ' ⚠' : ''}</div>
          </div>
          <button type="button" onclick="window.RSPond.executeSellIoc('${symSafe}')"
            class="w-full py-1.5 px-2.5 rounded-lg bg-red-500/25 hover:bg-red-500/35 border border-red-400/60 text-red-200 text-[11px] font-bold cursor-pointer transition-all flex items-center justify-between gap-1">
            <span>⚡ Sell IOC</span>
            <span class="text-[10px] font-normal text-red-100">${plan.qty} sh (≥ ₹${plan.limitPx} floor)</span>
          </button>
          ${errHtml}
        </div>
      `;
    }
    const cached = st.iocCache.get(sym);
    if (!cached || (!cached.plan?.loading && (Date.now() - cached.ts) > 5000)) fetchIocQuote(sym);
    const plan = cached && cached.plan;
    const iocSt = st.iocStatus.get(sym);
    if (iocSt && iocSt.state === 'placing') {
      return `<div class="mt-2 pt-2 border-t border-obs-border/60"><button type="button" disabled class="w-full py-1.5 px-2 rounded-lg bg-amber-500/20 border border-amber-400/50 text-amber-200 text-[10.5px] font-bold leading-snug whitespace-normal break-words">⏳ ${esc(iocSt.msg)}</button></div>`;
    }
    if (iocSt && iocSt.state === 'ok') {
      return `<div class="mt-2 pt-2 border-t border-obs-border/60 px-2 py-1.5 rounded-lg bg-emerald-500/20 border border-emerald-400/50 text-emerald-200 text-[10.5px] font-semibold leading-snug break-words">✅ ${esc(iocSt.msg)}</div>`;
    }
    const errHtml = (iocSt && iocSt.state === 'err')
      ? `<div class="mt-1 text-[10px] text-red-300 leading-snug break-words">${esc(iocSt.msg)}</div>`
      : '';
    if (!plan || plan.loading) {
      return `<div class="mt-2 pt-2 border-t border-obs-border/60 text-[10.5px] text-obs-t3">Checking L5 spread, depth &amp; cash…</div>`;
    }
    if (!plan.ok) {
      return `<div class="mt-2 pt-2 border-t border-obs-border/60"><div class="px-2 py-1 rounded bg-slate-800/80 border border-obs-border text-[10px] text-amber-300 leading-snug">IOC Blocked: ${esc(plan.reason || plan.blocked || 'Guardrail')}</div>${errHtml}</div>`;
    }
    const bandStr = plan.bandPct === null ? 'No Band' : `${plan.bandPct}%${fin(plan.ucRoomPct) ? ` (+${plan.ucRoomPct}% UC)` : ''}`;
    const buySp = fin(plan.spreadPct) ? plan.spreadPct : null;
    const buyDep = fin(plan.depthMult) ? plan.depthMult : null;
    const buyL5Bad = (buySp !== null && buySp > 0.35) || (buyDep !== null && buyDep < 1.5);
    const buyL5Warn = !buyL5Bad && ((buySp !== null && buySp > 0.15) || (buyDep !== null && buyDep < 3));
    const buyL5Cls = buyL5Bad ? 'text-red-300 font-semibold' : buyL5Warn ? 'text-amber-300 font-semibold' : 'text-emerald-300 font-semibold';
    const gtt = getLiveGttParams();
    const refPx = fin(plan.ltp) ? plan.ltp : (fin(plan.limitPx) ? plan.limitPx : (st.swarmBySym.get(sym)?.ltp || 0));
    const armTargetPx = refPx > 0 ? (refPx * (1 + gtt.armPct / 100)) : null;
    return `
      <div class="mt-2 pt-2 border-t border-obs-border/60 space-y-1.5">
        <div class="grid grid-cols-2 gap-x-2 gap-y-0.5 text-[10px]">
          <div class="text-obs-t3">L5 Spread / Depth</div><div class="text-right ${buyL5Cls}">${buySp !== null ? buySp.toFixed(2) + '%' : '—'} · ${buyDep !== null ? buyDep + 'x' : '—'}${buyL5Bad ? ' ⚠ THIN' : ''}</div>
          ${armTargetPx ? `<div class="text-obs-t3">GTT Arm (+${gtt.armPct.toFixed(2)}% / -${gtt.trailPct.toFixed(2)}%)</div><div class="text-right text-cyan-300 font-semibold">₹${armTargetPx.toFixed(2)}</div>` : ''}
          <div class="text-obs-t3">Band / UC Room</div><div class="text-right text-obs-t1">${bandStr}</div>
          <div class="text-obs-t3">Post-Buy Free Cash</div><div class="text-right text-emerald-300">₹${inr(plan.postBuyFreeCashRs)}</div>
        </div>
        <button type="button" onclick="window.RSPond.executeIocBuy('${symSafe}')"
          class="w-full py-1.5 px-2.5 rounded-lg bg-emerald-500/25 hover:bg-emerald-500/35 border border-emerald-400/60 text-emerald-200 text-[11px] font-bold cursor-pointer transition-all flex items-center justify-between gap-1">
          <span>⚡ Buy IOC</span>
          <span class="text-[10px] font-normal text-emerald-100">${plan.qty} sh (≤ ₹${plan.limitPx} cap · ₹${inr(plan.ticketRs)})</span>
        </button>
        ${errHtml}
      </div>
    `;
  }


  function renderSectorsView() {
    const el = $('pondSubSectors');
    if (!el) return;
    if (!st.swarmDots.length) {
      el.innerHTML = '<div class="py-10 text-center text-xs font-mono text-obs-t3">Loading full live Tradeable universe sectors…</div>';
      startSwarmStream();
      fetchSwarmData();
      return;
    }

    // Feed Sector Gravity strictly from the full live Tradeable universe (st.swarmDots)
    const bySec = new Map();
    let tradeableTotal = 0;
    for (let i = 0; i < st.swarmDots.length; i++) {
      const d = st.swarmDots[i];
      if (!d || !d.tradeable) continue;
      tradeableTotal++;
      const sec = (st.swarmSectors[d.secIdx] || 'Other').trim() || 'Other';
      let list = bySec.get(sec);
      if (!list) { list = []; bySec.set(sec, list); }
      list.push(d);
    }

    const groups = [...bySec.entries()].map(([sector, list]) => {
      let sumDay = 0, validDay = 0, totalFlow5mCr = 0, greenCnt = 0, hodCnt = 0;
      for (let i = 0; i < list.length; i++) {
        const x = list[i];
        if (fin(x.dayPct)) { sumDay += x.dayPct; validDay++; if (x.dayPct > 0.15) greenCnt++; }
        const f5 = fin(x.flow5mCr) ? Math.max(0, x.flow5mCr) : 0;
        totalFlow5mCr += f5;
        if (x.dayPct > 0.5 && x.cir >= 0.75 && f5 >= 0.50) hodCnt++;
      }
      const avgDay = validDay ? sumDay / validDay : 0;
      // Top 3 strongest liquid leaders: ≥₹50L/5m first, sorted by Day % descending
      const sortedLeaders = [...list].sort((a, b) => {
        const aLiq = (fin(a.flow5mCr) && a.flow5mCr >= 0.50) ? 1 : 0;
        const bLiq = (fin(b.flow5mCr) && b.flow5mCr >= 0.50) ? 1 : 0;
        if (bLiq !== aLiq) return bLiq - aLiq;
        return (b.dayPct || 0) - (a.dayPct || 0);
      });
      return { sector, list, count: list.length, avgDay, totalFlow5mCr, greenCnt, hodCnt, top3: sortedLeaders.slice(0, 3) };
    });

    const sortMode = st.sectorSort || 'dayPct';
    if (sortMode === 'flow5m') {
      groups.sort((a, b) => (b.totalFlow5mCr - a.totalFlow5mCr) || (b.avgDay - a.avgDay));
    } else if (sortMode === 'hodCnt') {
      groups.sort((a, b) => (b.hodCnt - a.hodCnt) || (b.avgDay - a.avgDay));
    } else {
      groups.sort((a, b) => (b.avgDay - a.avgDay) || (b.totalFlow5mCr - a.totalFlow5mCr));
    }

    if (!groups.length) {
      el.innerHTML = '<div class="py-10 text-center text-xs font-mono text-obs-t3">No live Tradeable sectors available right now.</div>';
      return;
    }

    const maxFlow = Math.max(1, ...groups.map(g => g.totalFlow5mCr));
    const activeSecNorm = st.sectorFilter ? normSec(st.sectorFilter) : null;
    const sortBtnCls = on => 'px-2 py-0.5 rounded-md border cursor-pointer transition-all ' +
      (on ? 'bg-cyan-500/20 border-cyan-400/60 text-cyan-200 font-semibold' : 'bg-obs-bg border-obs-border text-obs-t3 hover:text-obs-t1');

    el.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2 mb-3 text-[11px] font-mono text-obs-t3">
        <div><strong class="text-obs-t1">Sector Gravity</strong> — Full Live Tradeable Universe (<strong class="text-obs-t1">${tradeableTotal.toLocaleString('en-IN')}</strong> stocks · ${groups.length} sectors)</div>
        <div class="flex items-center gap-1.5 flex-wrap">
          <span>Sort:</span>
          <button type="button" onclick="window.RSPond.setSectorSort('dayPct')" class="${sortBtnCls(sortMode === 'dayPct')}">Avg Day %</button>
          <button type="button" onclick="window.RSPond.setSectorSort('flow5m')" class="${sortBtnCls(sortMode === 'flow5m')}">5m ₹Flow</button>
          <button type="button" onclick="window.RSPond.setSectorSort('hodCnt')" class="${sortBtnCls(sortMode === 'hodCnt')}">HOD Count</button>
          ${activeSecNorm ? `<button type="button" onclick="window.RSPond.clearSectorFilter()" class="ml-1 px-2 py-0.5 rounded border border-cyan-400/50 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25 cursor-pointer">Clear: ${esc(st.sectorFilter)} &times;</button>` : ''}
        </div>
      </div>
      <div class="flex flex-wrap items-center justify-center gap-3.5 py-2">
        ${groups.map(g => {
          const flowNorm = Math.log1p(g.totalFlow5mCr) / Math.log1p(maxFlow);
          const size = Math.round(168 + flowNorm * 82);
          const pos = g.avgDay >= 0;
          const intensity = Math.min(0.34, 0.09 + Math.abs(g.avgDay) * 0.055);
          const isActive = activeSecNorm && normSec(g.sector) === activeSecNorm;
          const bg = pos ? `rgba(16,185,129,${intensity.toFixed(2)})` : `rgba(239,68,68,${intensity.toFixed(2)})`;
          const brd = isActive ? 'rgba(34,211,238,0.95)' : (pos ? 'rgba(52,211,153,0.48)' : 'rgba(248,113,113,0.45)');
          const secJs = jsAttr(g.sector);
          const flowLbl = g.totalFlow5mCr >= 1 ? `₹${g.totalFlow5mCr.toFixed(1)}Cr` : `₹${Math.round(g.totalFlow5mCr * 100)}L`;
          return `
            <div onclick="window.RSPond.spotlightSectorAndSwarm('${secJs}')" role="button" tabindex="0"
                 title="Click to spotlight ${esc(g.sector)} in Universe Swarm (${g.greenCnt}/${g.count} green · 5m Flow ${flowLbl} · ${g.hodCnt} HOD)"
                 class="rounded-full flex flex-col items-center justify-center text-center p-3 transition-all hover:scale-[1.04] cursor-pointer ${isActive ? 'ring-2 ring-cyan-400/80 shadow-lg shadow-cyan-500/30' : 'shadow-lg'}"
                 style="width:${size}px;height:${size}px;background:radial-gradient(circle at 35% 30%, ${bg}, rgba(9,13,20,0.94));border:1.5px solid ${brd};">
              <div class="text-[11px] font-bold text-obs-t1 leading-tight px-2 truncate max-w-[92%]" title="${esc(g.sector)}">${esc(g.sector)}</div>
              <div class="font-mono text-xs font-bold mt-0.5 ${pos ? 'text-emerald-300' : 'text-red-300'}">${pctStr(g.avgDay)}</div>
              <div class="font-mono text-[9.5px] text-obs-t2">${flowLbl}/5m · <span class="text-emerald-300">${g.greenCnt}</span>/${g.count} green${g.hodCnt ? ` · <span class="text-cyan-300">${g.hodCnt} HOD</span>` : ''}</div>
              <div class="mt-1.5 flex flex-wrap items-center justify-center gap-1 px-1">
                ${g.top3.map(s => `<button type="button" onclick="event.stopPropagation();window.RSPond.focusStock('${jsAttr(s.sym)}')"
                    class="px-1.5 py-0.5 rounded bg-obs-bg/85 border border-obs-border text-[9.5px] font-mono text-obs-t1 hover:border-cyan-400 hover:text-cyan-200 cursor-pointer"
                    title="Locate ${esc(s.sym)} (${pctStr(s.dayPct)} · ₹${(s.flow5mCr || 0).toFixed(2)}Cr/5m) in Universe Swarm">${esc(s.sym)}</button>`).join('')}
              </div>
              <div class="mt-1.5 flex items-center justify-center gap-1">
                <button type="button" onclick="event.stopPropagation();window.RSPond.spotlightSectorAndSwarm('${secJs}')"
                    class="px-1.5 py-0.5 rounded bg-cyan-500/15 hover:bg-cyan-500/30 border border-cyan-400/40 text-[9px] font-mono text-cyan-200 cursor-pointer"
                    title="Spotlight ${esc(g.sector)} in Universe Swarm">✨ Swarm</button>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  function renderRunwayView() {
    const el = $('pondSubRunway');
    if (!el) return;
    const allHeld = st.heldRows;
    if (!allHeld.length) {
      el.innerHTML = '<div class="py-10 text-center text-xs font-mono text-obs-t3">No open holdings right now.</div>';
      return;
    }
    const list = st.sectorFilter ? allHeld.filter(r => normSec(r.sector) === normSec(st.sectorFilter)) : allHeld;
    if (!list.length) {
      el.innerHTML = `<div class="py-10 text-center text-xs font-mono text-obs-t3 space-y-2">
        <div>No open holdings in sector <strong class="text-cyan-200">${esc(st.sectorFilter)}</strong> (${allHeld.length} total holdings).</div>
        <button type="button" onclick="window.RSPond.clearSectorFilter()" class="px-2.5 py-1 rounded border border-cyan-400/50 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25 cursor-pointer">Clear Sector Filter</button>
      </div>`;
      return;
    }
    let totalMtm = 0;
    const cards = list.map(r => {
      const avg = r.avgCost || parseAvgCost(r);
      const ltp = fin(r.ltp) ? r.ltp : avg;
      const qty = fin(r.qty) ? r.qty : 0;
      const retPct = (avg && fin(ltp)) ? ((ltp / avg) - 1) * 100 : 0;
      const mtmRs = (avg && fin(ltp) && qty) ? (ltp - avg) * qty : 0;
      totalMtm += mtmRs;
      const gtt = getLiveGttParams();
      const armPct = gtt.armPct;
      const trailPct = gtt.trailPct;
      const slPct = (avg && fin(r.slPx)) ? ((r.slPx / avg) - 1) * 100 : (fin(r.slPct) ? r.slPct : null);
      const greenArmed = slPct !== null && slPct >= 0;

      const minScale = Math.min(-6, Math.floor(Math.min(retPct, slPct !== null ? slPct : 0) - 1.5));
      const maxScale = Math.max(6, Math.ceil(Math.max(retPct, slPct !== null ? slPct : 0, armPct) + 2));
      const span = Math.max(1, maxScale - minScale);
      const pos = v => Math.max(1, Math.min(99, ((v - minScale) / span) * 100));

      const symSafe = r.symbol.replace(/[^A-Z0-9._&-]/gi, '');
      const tvUrl = `https://in.tradingview.com/chart/?symbol=NSE%3A${encodeURIComponent(r.symbol)}`;
      const distArm = (armPct - retPct).toFixed(2);
      const armTargetPx = avg ? avg * (1 + armPct / 100) : null;

      return `
        <div class="rounded-xl bg-[#0b1220] border border-obs-border p-3.5 space-y-2.5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="text-sm font-bold text-obs-t1 font-mono">${esc(r.symbol)}</span>
              <span class="text-[11px] font-mono text-obs-t3">${qty} sh @ ₹${fin(avg) ? avg.toFixed(2) : '—'}</span>
              <button type="button" onclick="window.RSPond.setSectorFilter('${jsAttr(r.sector || 'Other')}','swarm')" class="px-1.5 py-0.5 rounded text-[10px] font-mono bg-obs-bg hover:bg-cyan-500/15 text-obs-t2 hover:text-cyan-200 border border-obs-border hover:border-cyan-400/40 cursor-pointer" title="Filter ${esc(r.sector || 'Other')} in Universe Swarm">${esc(r.sector || 'Other')}</button>
              <span class="px-1.5 py-0.5 rounded text-[10px] font-mono ${greenArmed ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-400/40' : retPct >= armPct ? 'bg-cyan-500/15 text-cyan-200 border border-cyan-400/40' : 'bg-obs-bg text-obs-t2 border border-obs-border'}">${greenArmed ? 'GREEN GTT ARMED' : retPct >= armPct ? `ARM READY (+${armPct.toFixed(2)}%)` : 'IN FLIGHT'}</span>
            </div>
            <div class="flex items-center gap-3 font-mono text-xs">
              <span>LTP <strong class="text-obs-t1">₹${fin(ltp) ? ltp.toFixed(2) : '—'}</strong></span>
              <span class="${retPct >= 0 ? 'text-emerald-400' : 'text-red-400'} font-bold">${pctStr(retPct)} (${mtmRs >= 0 ? '+' : ''}₹${inr(mtmRs)})</span>
              <span class="inline-flex items-center gap-1">
                <button type="button" onclick="window.RSPond.focusStock('${symSafe}')" title="Locate in Universe Swarm" class="px-1.5 h-5 rounded text-[9.5px] font-bold bg-cyan-500/15 text-cyan-200 border border-cyan-400/40 hover:bg-cyan-500/25 cursor-pointer">✨ Swarm</button>
                <button type="button" onclick="if(typeof kiteOpen==='function')kiteOpen('${symSafe}')" class="w-5 h-5 rounded text-[10px] font-bold bg-orange-500/20 text-orange-300 border border-orange-500/40 cursor-pointer">Z</button>
                <a href="${tvUrl}" target="_blank" rel="noopener noreferrer" class="w-5 h-5 rounded text-[10px] font-bold bg-blue-500/20 text-blue-300 border border-blue-500/40 inline-flex items-center justify-center">T</a>
              </span>
            </div>
          </div>

          <!-- Horizontal Runway Gauge -->
          <div class="relative h-9 select-none">
            <div class="absolute left-0 right-0 top-4 h-2 rounded-full bg-slate-800/90 overflow-hidden">
              <div class="absolute top-0 bottom-0 left-0 bg-red-500/15" style="width:${pos(0)}%"></div>
              <div class="absolute top-0 bottom-0 bg-emerald-500/20" style="left:${pos(armPct)}%;right:0"></div>
            </div>
            <!-- Avg Cost (0%) marker -->
            <div class="absolute top-2.5 w-0.5 h-5 bg-slate-300" style="left:${pos(0)}%" title="Avg Cost">
              <span class="absolute top-5 -translate-x-1/2 text-[9px] font-mono text-slate-300 whitespace-nowrap">Cost</span>
            </div>
            <!-- Dynamic Trail GTT Arm marker -->
            <div class="absolute top-2.5 w-0.5 h-5 bg-cyan-400" style="left:${pos(armPct)}%" title="+${armPct.toFixed(2)}% Trail GTT Arm (-${trailPct.toFixed(2)}% trail) ₹${fin(armTargetPx) ? armTargetPx.toFixed(2) : '—'}">
              <span class="absolute -top-3.5 -translate-x-1/2 text-[9px] font-mono text-cyan-300 whitespace-nowrap">+${armPct.toFixed(2)}% Arm</span>
            </div>
            <!-- Active GTT marker -->
            ${slPct !== null ? `<div class="absolute top-2 w-1 h-6 rounded ${greenArmed ? 'bg-emerald-400' : 'bg-amber-400'}" style="left:${pos(slPct)}%" title="${greenArmed ? 'Green Trail GTT' : 'GTT'} ₹${fin(r.slPx) ? r.slPx.toFixed(2) : '—'}">
              <span class="absolute top-5 -translate-x-1/2 text-[9px] font-mono ${greenArmed ? 'text-emerald-300' : 'text-amber-300'} whitespace-nowrap">GTT</span>
            </div>` : ''}
            <!-- Live LTP Pin -->
            <div class="absolute top-2 -translate-x-1/2 transition-all duration-300" style="left:${pos(retPct)}%">
              <div class="w-4 h-4 rounded-full border-2 border-white shadow-lg ${retPct >= 0 ? 'bg-emerald-400' : 'bg-red-400'}"></div>
            </div>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-mono text-obs-t3 pt-1">
            <span>GTT Arm (+${armPct.toFixed(2)}% / -${trailPct.toFixed(2)}%): <strong class="text-obs-t1">${fin(armTargetPx) ? '₹' + armTargetPx.toFixed(2) : '—'}</strong></span>
            <span>${retPct >= armPct ? `<strong class="text-emerald-300">Above +${armPct.toFixed(2)}% Arm</strong>` : `To +${armPct.toFixed(2)}% Arm: <strong class="text-cyan-300">+${distArm}%</strong>`}</span>
            <span>Trail GTT (-${trailPct.toFixed(2)}%): <strong class="text-obs-t1">${fin(r.slPx) ? '₹' + r.slPx.toFixed(2) + (slPct !== null ? ` (${pctStr(slPct)})` : '') : 'Not Armed'}</strong></span>
          </div>
        </div>
      `;
    }).join('');

    el.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2 mb-3 text-xs font-mono">
        <div class="text-obs-t3"><strong class="text-obs-t1">Holdings Runway</strong> — Live SSE risk/profit gauge across ${list.length} open holdings</div>
        <div class="${totalMtm >= 0 ? 'text-emerald-400' : 'text-red-400'} font-bold">Total Live MTM: ${totalMtm >= 0 ? '+' : ''}₹${inr(totalMtm)}</div>
      </div>
      <div class="space-y-3">${cards}</div>
    `;
  }


  // =========================================================================
  // SUB-VIEW 4: FULL-UNIVERSE MODEL-FREE SWARM (~2,500 NSE STOCKS, 60FPS)
  // =========================================================================
  const SWARM_CELL = 24;
  const SWARM_SECTOR_PALETTE = [
    '#34d399', '#38bdf8', '#f59e0b', '#a78bfa', '#fb7185', '#22d3ee', '#f97316', '#e879f9',
    '#4ade80', '#60a5fa', '#facc15', '#c084fc', '#f43f5e', '#2dd4bf', '#fb923c', '#818cf8',
    '#a3e635', '#94a3b8'
  ];

  const SWARM_SECTOR_RGB = SWARM_SECTOR_PALETTE.map(hex => {
    const h = hex.replace('#', '');
    return `${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)}`;
  });

  function sectorColorFor(secIdx) {
    return SWARM_SECTOR_PALETTE[(secIdx || 0) % SWARM_SECTOR_PALETTE.length];
  }

  function dotTrailRgb(d) {
    if (!d) return '56,189,248';
    const idx = Math.abs(d.secIdx || 0) % SWARM_SECTOR_RGB.length;
    return SWARM_SECTOR_RGB[idx] || '56,189,248';
  }

  function resizeSwarmCanvas() {
    const canvas = $('swarmVizCanvas');
    if (!canvas || st.mode !== 'pond' || st.subView !== 'swarm') return;
    const parent = canvas.parentElement;
    const rect = parent.getBoundingClientRect();
    const w = Math.max(320, Math.floor(rect.width));
    let h;
    if (isImmersive()) {
      const strip = $('swarmCometStrip');
      const stripH = strip ? strip.getBoundingClientRect().height : 0;
      const footerH = parent.lastElementChild ? parent.lastElementChild.getBoundingClientRect().height : 36;
      h = Math.max(240, Math.floor(rect.height - stripH - footerH));
    } else {
      const topOff = Math.max(0, Math.floor(canvas.getBoundingClientRect().top));
      const footerH = parent.lastElementChild ? Math.ceil(parent.lastElementChild.getBoundingClientRect().height) : 36;
      h = Math.max(320, Math.min(860, Math.floor(window.innerHeight - topOff - footerH - 12)));
    }
    st.dpr = Math.min(window.devicePixelRatio || 1, 2);
    st.swarmCanvasW = w;
    st.swarmCanvasH = h;
    canvas.style.height = h + 'px';
    canvas.width = Math.floor(w * st.dpr);
    canvas.height = Math.floor(h * st.dpr);
    recomputeSwarmTargets();
    // Snap dots cleanly into resized coordinates so Expand / Fullscreen never re-animates the swarm from scratch
    for (let i = 0; i < st.swarmDots.length; i++) {
      const d = st.swarmDots[i];
      if (!d) continue;
      d.x = d.tx; d.y = d.ty;
      d.px = d.tx; d.py = d.ty;
      d.vx = 0; d.vy = 0;
    }
  }

  function updateSwarmColorButtons() {
    document.querySelectorAll('.swarm-clr-btn').forEach(btn => {
      const on = btn.getAttribute('data-swarm-clr') === st.swarmColorBy;
      btn.className = 'swarm-clr-btn px-2 py-0.5 rounded-md border cursor-pointer transition-all ' +
        (on ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200' : 'bg-obs-bg border-obs-border text-obs-t3 hover:text-obs-t1');
    });
    document.querySelectorAll('.swarm-scl-btn').forEach(btn => {
      const on = btn.getAttribute('data-swarm-scl') === st.swarmScaleMode;
      btn.className = 'swarm-scl-btn px-2 py-0.5 rounded-md border cursor-pointer transition-all ' +
        (on ? 'bg-sky-500/25 border-sky-400/60 text-sky-100 font-semibold' : 'bg-obs-bg border-obs-border text-obs-t3 hover:text-obs-t1');
    });
    const cap = $('swarmAxisCaption');
    if (cap) {
      cap.textContent = st.swarmScaleMode === 'rel'
        ? 'X = Day % vs Tape Median · Y = Day Range (CIR) · Size & Glow = Live 5m ₹Flow · Solid = >VWAP · Hollow = <VWAP Pullback'
        : 'X = Day % · Y = Day Range (CIR) · Size & Glow = Live 5m ₹Flow · Solid = >VWAP · Hollow = <VWAP Pullback';
    }
    const watchBtn = $('btnSwarmScopeWatch');
    if (watchBtn) {
      const heldSet = getHeldSymSet();
      const union = new Set(st.watchlist);
      heldSet.forEach(s => union.add(s));
      const total = union.size;
      watchBtn.textContent = total > 0 ? `★ Watch (${total})` : '★ Watch';
      watchBtn.title = `Watchlist (${st.watchlist.size} starred + ${heldSet.size} held)`;
    }
    const watchBypass = Boolean(st.swarmFilters && st.swarmFilters.watchOnly);
    document.querySelectorAll('.swarm-flt-btn').forEach(btn => {
      const key = btn.getAttribute('data-swarm-flt');
      const on = Boolean(st.swarmFilters && st.swarmFilters[key]);
      const onCls = key === 'watchOnly'
        ? 'bg-sky-500/20 border-sky-400/60 text-sky-200 font-semibold'
        : 'bg-emerald-500/20 border-emerald-400/60 text-emerald-200 font-semibold';
      const dimCls = (watchBypass && key !== 'watchOnly') ? ' opacity-40' : '';
      btn.className = 'swarm-flt-btn px-2 py-0.5 rounded-md border cursor-pointer transition-all ' +
        (on ? onCls : 'bg-obs-bg border-obs-border text-obs-t3 hover:text-obs-t1') + dimCls;
    });
    const rstBtn = $('btnSwarmFilterReset');
    if (rstBtn) {
      const flt = st.swarmFilters;
      const nonDefault = !flt.tradeable || !flt.hideUc || flt.min2Cr || flt.aboveVwap || flt.topRight || flt.noGapDown || flt.pos5d || flt.watchOnly || !!st.sectorFilter || !!st.swarmLegendFilter;
      rstBtn.classList.toggle('hidden', !nonDefault);
    }
    updateHotFlowTitle();
    syncChimeButton();
    renderSwarmLegend();
  }

  function updateHotFlowTitle() {
    const btn = $('btnSwarmFiltHotFlow');
    if (!btn) return;
    const effFlow = Math.max(0.40, Number.isFinite(st.liveFlowP85) ? st.liveFlowP85 : 0.40);
    const flowTxt = effFlow >= 1.0 ? ('₹' + effFlow.toFixed(2) + 'Cr') : ('₹' + Math.round(effFlow * 100) + 'L');
    const medRv = Number.isFinite(st.liveMedRv) && st.liveMedRv > 0 ? st.liveMedRv : 1.0;
    btn.title = st.liveRvActive
      ? `Dynamic Flow: ≥${flowTxt}/5m (Live P85, ₹40L floor) & Market-Adj RelVol ≥ 2.5× (live med ${medRv.toFixed(1)}×)`
      : `Dynamic Flow: ≥${flowTxt}/5m (close P85 flow, ₹40L floor)`;
  }

  function toggleSwarmLegend(key) {
    if (key && key.startsWith('sec:')) {
      const si = Number(key.slice(4));
      const secName = st.swarmSectors[si] || 'Other';
      const nextSame = st.sectorFilter && normSec(st.sectorFilter) === normSec(secName);
      st.sectorFilter = nextSame ? null : secName;
      st.swarmLegendFilter = nextSame ? null : key;
      updateSectorFilterPill();
      updateSwarmCountLabel();
      updateSwarmColorButtons();
      return;
    }
    st.swarmLegendFilter = (st.swarmLegendFilter === key) ? null : key;
    updateSwarmCountLabel();
    updateSwarmColorButtons();
  }

  function renderSwarmLegend() {
    const leg = $('swarmLegendBar');
    if (!leg) return;
    const btnCls = on => 'px-1.5 py-0.5 rounded border inline-flex items-center gap-1.5 cursor-pointer transition-all ' +
      (on ? 'bg-cyan-500/20 border-cyan-400/60 text-cyan-200 font-semibold' : 'border-transparent hover:border-obs-borderHi text-obs-t3');
    if (st.swarmColorBy === 'day') {
      const f = st.swarmLegendFilter;
      leg.innerHTML = `
        <button type="button" onclick="window.RSPond.toggleSwarmLegend('up')" class="${btnCls(f === 'up')}"><span class="w-2.5 h-2.5 rounded-full bg-emerald-400"></span>Up (&gt;VWAP Solid)</button>
        <button type="button" onclick="window.RSPond.toggleSwarmLegend('down')" class="${btnCls(f === 'down')}"><span class="w-2.5 h-2.5 rounded-full bg-red-400"></span>Down</button>
        <span class="inline-flex items-center gap-1.5 text-obs-t3" title="Hollow bright ring = trading below intraday VWAP"><span class="w-2.5 h-2.5 rounded-full border-2 border-emerald-400 bg-[#050911]"></span>&lt;VWAP Ring</span>
        <button type="button" onclick="window.RSPond.toggleSwarmLegend('fast')" class="${btnCls(f === 'fast')}" title="Liquid institutional movers (≥₹50L/5m & vel ≥ +0.5%)"><span class="text-cyan-300">━━●</span>Fast Velocity</button>
        <button type="button" onclick="window.RSPond.toggleSwarmLegend('held')" class="${btnCls(f === 'held')}"><span class="w-2.5 h-2.5 rounded-full border-2 border-amber-400"></span>Held</button>
      `;
      if (isImmersive()) requestAnimationFrame(resizeSwarmCanvas);
      return;
    }
    // Clickable top-10 sectors legend sorted by Avg Day % descending (matches active composable filters 1:1!)
    const secAgg = new Map();
    for (let i = 0; i < st.swarmDots.length; i++) {
      const d = st.swarmDots[i];
      if (!d || !passesSwarmFilters(d)) continue;
      const si = d.secIdx;
      let g = secAgg.get(si);
      if (!g) { g = { si, cnt: 0, sumDay: 0 }; secAgg.set(si, g); }
      g.cnt++;
      g.sumDay += Number.isFinite(d.dayPct) ? d.dayPct : 0;
    }
    const topSecs = [...secAgg.values()]
      .filter(g => g.cnt > 0)
      .map(g => ({ si: g.si, cnt: g.cnt, avgDay: g.sumDay / g.cnt }))
      .sort((a, b) => (b.avgDay - a.avgDay) || (b.cnt - a.cnt))
      .slice(0, 10);
    const f = st.swarmLegendFilter;
    const sfNorm = st.sectorFilter ? normSec(st.sectorFilter) : null;
    leg.onmouseleave = clearHoverSpotlight;
    leg.innerHTML = topSecs.map(({ si, cnt, avgDay }) => {
      const rawName = st.swarmSectors[si] || 'Other';
      const name = rawName.slice(0, 14);
      const key = 'sec:' + si;
      const isOn = f === key || (sfNorm && normSec(rawName) === sfNorm);
      const pctCls = avgDay >= 0 ? 'text-emerald-300' : 'text-red-300';
      return `<button type="button" onclick="window.RSPond.toggleSwarmLegend('${key}')" onmouseenter="window.RSPond.hoverSpotlight('sector','${jsAttr(rawName)}')" onmouseleave="window.RSPond.clearHoverSpotlight()" title="Hover to spotlight · Click to filter ${esc(rawName)} (${cnt} stocks · Avg ${pctStr(avgDay)})" class="${btnCls(isOn)}"><span class="w-2.5 h-2.5 rounded-full" style="background:${sectorColorFor(si)}"></span><span>${esc(name)}</span> <span class="${pctCls}">${pctStr(avgDay)}</span></button>`;
    }).join('');
    if (isImmersive()) requestAnimationFrame(resizeSwarmCanvas);
  }

  // Compute Relative mode baselines strictly across the UNFILTERED Tradeable tape (invariant to user filters!)
  function computeRelativeTapeBaselines() {
    const dots = st.swarmDots;
    if (!dots.length) return;
    let pool = [];
    for (let i = 0; i < dots.length; i++) {
      const d = dots[i];
      if (d && d.tradeable) pool.push(d);
    }
    if (pool.length < 10) pool = dots; // safe fallback after-hours

    const dayArr = [];
    const cirArr = [];
    const vwArr = [];
    for (let i = 0; i < pool.length; i++) {
      const d = pool[i];
      dayArr.push(Number.isFinite(d.dayPct) ? d.dayPct : 0);
      cirArr.push(Number.isFinite(d.cir) ? Math.max(0, Math.min(1, d.cir)) : 0.5);
      vwArr.push(Number.isFinite(d.vwapPct) ? d.vwapPct : (Number.isFinite(d.dayPct) ? d.dayPct : 0));
    }
    dayArr.sort((a, b) => a - b);
    cirArr.sort((a, b) => a - b);
    vwArr.sort((a, b) => a - b);

    const med = arr => {
      if (!arr.length) return 0;
      const m = arr.length >> 1;
      return (arr.length & 1) ? arr[m] : (arr[m - 1] + arr[m]) * 0.5;
    };
    const medDay = med(dayArr);
    const medCir = med(cirArr);
    const medVwap = med(vwArr);
    const nowTs = Date.now();
    st.relTape = { medianDayPct: medDay, medianCir: medCir, medianVwapPct: medVwap, ready: true, lastAt: nowTs };

    // Refresh live cross-sectional Dynamic Flow baselines (P85 flow5mCr + median RelVol) at most once every 5s
    if (!st._lastDynFlowAt || (nowTs - st._lastDynFlowAt) >= 5000) {
      st._lastDynFlowAt = nowTs;
      const flowArr = [];
      const rvArr = [];
      for (let i = 0; i < pool.length; i++) {
        const d = pool[i];
        if (Number.isFinite(d.flow5mCr) && d.flow5mCr > 0) flowArr.push(d.flow5mCr);
        const rv = (Number.isFinite(d.liveRv) && d.liveRv > 0)
          ? d.liveRv
          : ((Number.isFinite(d.relVol) && d.relVol > 0) ? d.relVol : 0);
        if (rv > 0) rvArr.push(rv);
      }
      if (flowArr.length) {
        flowArr.sort((a, b) => a - b);
        st.liveFlowP85 = flowArr[Math.min(flowArr.length - 1, Math.floor(flowArr.length * 0.85))];
      } else {
        st.liveFlowP85 = 0.40;
      }
      if (rvArr.length) {
        rvArr.sort((a, b) => a - b);
        st.liveMedRv = med(rvArr);
        st.liveRvActive = rvArr[Math.min(rvArr.length - 1, Math.floor(rvArr.length * 0.95))] > 1.05;
      } else {
        st.liveMedRv = 1.0;
        st.liveRvActive = false;
      }
      updateHotFlowTitle();
    }

    for (let i = 0; i < dots.length; i++) {
      const d = dots[i];
      const dp = Number.isFinite(d.dayPct) ? d.dayPct : 0;
      const vp = Number.isFinite(d.vwapPct) ? d.vwapPct : dp;
      d.relDayPct = dp - medDay;
      d.relVwapPct = vp - medVwap;
    }
  }

  function isTopRightZoomActive() {
    return Boolean(st.swarmFilters && st.swarmFilters.topRight && !st.swarmFilters.watchOnly);
  }

  function getSwarmBounds() {
    if (isTopRightZoomActive()) {
      return { xMin: 0, xMax: 10, yMin: 0.75, yMax: 1.0, topRightZoom: true };
    }
    return { xMin: -10, xMax: 10, yMin: 0, yMax: 1.0, topRightZoom: false };
  }

  function toSwarmTrailScreen(dp, cir) {
    const w = st.swarmCanvasW || 960;
    const h = st.swarmCanvasH || 580;
    const padX = 44, padY = 38;
    const innerW = w - padX * 2, innerH = h - padY * 2;
    const bT = getSwarmBounds();
    const xSpanT = Math.max(0.01, bT.xMax - bT.xMin);
    const ySpanT = Math.max(0.01, bT.yMax - bT.yMin);
    const medDayT = st.swarmScaleMode === 'rel' ? (st.relTape.medianDayPct || 0) : 0;
    const cam = st.swarmCam;
    const xDay = Math.max(bT.xMin, Math.min(bT.xMax, dp - medDayT));
    const yCir = Math.max(bT.yMin, Math.min(bT.yMax, Number.isFinite(cir) ? cir : 0.5));
    const wx = padX + ((xDay - bT.xMin) / xSpanT) * innerW;
    const wy = padY + (1 - ((yCir - bT.yMin) / ySpanT)) * innerH;
    return [(wx - cam.ox) * cam.z, (wy - cam.oy) * cam.z];
  }

  function fromSwarmScreen(sx, sy) {
    const w = st.swarmCanvasW || 960;
    const h = st.swarmCanvasH || 580;
    const padX = 44, padY = 38;
    const innerW = Math.max(1, w - padX * 2), innerH = Math.max(1, h - padY * 2);
    const bT = getSwarmBounds();
    const xSpanT = Math.max(0.01, bT.xMax - bT.xMin);
    const ySpanT = Math.max(0.01, bT.yMax - bT.yMin);
    const medDayT = st.swarmScaleMode === 'rel' ? (st.relTape.medianDayPct || 0) : 0;
    const cam = st.swarmCam;
    const wx = cam.ox + sx / Math.max(0.01, cam.z);
    const wy = cam.oy + sy / Math.max(0.01, cam.z);
    const nx = Math.max(0, Math.min(1, (wx - padX) / innerW));
    const ny = Math.max(0, Math.min(1, (wy - padY) / innerH));
    const dp = bT.xMin + nx * xSpanT + medDayT;
    const cir = Math.max(0, Math.min(1, bT.yMin + (1 - ny) * ySpanT));
    return { dp, cir };
  }

  function toggleCrosshair() {
    st.crosshairMode = false;
    st.crosshairCursor = null;
  }

  function computeSwarmDotTarget(d, padX, padY, innerW, innerH) {
    // Unified Canvas: X = Day % (or vs Tape Median), Y = Raw Day Range (CIR); expands 100% to Top-Right (0..+10% x 75..100%) when Top-Right filter is ON outside Watch scope
    const b = getSwarmBounds();
    const xSpan = Math.max(0.01, b.xMax - b.xMin);
    const ySpan = Math.max(0.01, b.yMax - b.yMin);
    const isRel = st.swarmScaleMode === 'rel';
    const rawDay = Number.isFinite(d.dayPct) ? d.dayPct : 0;
    const xDay = isRel ? (rawDay - (st.relTape.medianDayPct || 0)) : rawDay;
    const clampedDay = Math.max(b.xMin, Math.min(b.xMax, xDay));
    const rawCir = Number.isFinite(d.cir) ? d.cir : 0.5;
    const clampedCir = Math.max(b.yMin, Math.min(b.yMax, rawCir));
    const nx = (clampedDay - b.xMin) / xSpan;
    const ny = 1 - ((clampedCir - b.yMin) / ySpan);
    d.tx = padX + nx * innerW + d.jx * 4;
    d.ty = padY + ny * innerH + d.jy * 4;
  }

  function recomputeSwarmTargets() {
    const w = st.swarmCanvasW || 960;
    const h = st.swarmCanvasH || 580;
    const padX = 44, padY = 38;
    const innerW = w - padX * 2;
    const innerH = h - padY * 2;

    for (let i = 0; i < st.swarmDots.length; i++) {
      computeSwarmDotTarget(st.swarmDots[i], padX, padY, innerW, innerH);
    }
  }

  function formatFrozenDate(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
    if (!m) return '';
    const mo = parseInt(m[2], 10);
    const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
    if (mo < 1 || mo > 12) return '';
    return `${m[3]} ${months[mo - 1]}`;
  }

  function updatePhaseBadge() {
    const el = $('swarmPhaseBadge');
    if (!el) return;
    if (st.frozenClose) {
      const dStr = formatFrozenDate(st.frozenDate);
      el.textContent = dStr ? `CLOSE · ${dStr}` : 'CLOSE';
      el.className = 'px-1.5 py-0.5 rounded border text-[9.5px] font-semibold bg-amber-500/10 border-amber-400/35 text-amber-200';
      el.title = dStr ? `Swarm frozen at ${dStr} market close` : 'Swarm frozen at market close';
      return;
    }
    el.title = '';
    const ist = new Date(Date.now() + 19800000);
    const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
    if (mins >= 540 && mins < 555) {
      el.textContent = 'PRE-OPEN';
      el.className = 'px-1.5 py-0.5 rounded border text-[9.5px] font-semibold bg-sky-500/15 border-sky-400/40 text-sky-300';
    } else if (mins >= 555 && mins < 585) {
      el.textContent = 'OPEN NOISE (09:15–09:45)';
      el.className = 'px-1.5 py-0.5 rounded border text-[9.5px] font-semibold bg-amber-500/15 border-amber-400/40 text-amber-300';
    } else if (mins >= 915 && mins <= 926) {
      el.textContent = 'T-1 PRIME (15:15–15:25)';
      el.className = 'px-1.5 py-0.5 rounded border text-[9.5px] font-semibold bg-emerald-500/20 border-emerald-400/50 text-emerald-300';
    } else if (mins >= 585 && mins < 915) {
      el.textContent = 'POST-NOISE LIVE';
      el.className = 'px-1.5 py-0.5 rounded border text-[9.5px] font-semibold bg-cyan-500/15 border-cyan-400/40 text-cyan-300';
    } else {
      el.textContent = 'AFTER HOURS';
      el.className = 'px-1.5 py-0.5 rounded border text-[9.5px] font-semibold bg-obs-bg border-obs-border text-obs-t3';
    }
  }

  function playCometChime() {
    if (!st.chimeOn) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(1320, ctx.currentTime + 0.12);
      gain.gain.setValueAtTime(0.05, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.22);
      osc.connect(gain); gain.connect(ctx.destination);
      osc.start(); osc.stop(ctx.currentTime + 0.24);
      setTimeout(() => { try { ctx.close(); } catch (_) {} }, 320);
    } catch (_) {}
  }

  function syncChimeButton() {
    const b = $('btnSwarmChime');
    if (!b) return;
    b.textContent = st.chimeOn ? '🔔 Chime: ON' : '🔕 Chime: OFF';
    b.className = 'px-2 py-0.5 rounded border cursor-pointer transition-all ' +
      (st.chimeOn ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200' : 'border-obs-border bg-obs-bg text-obs-t3 hover:text-obs-t1');
  }

  function toggleChime() {
    st.chimeOn = !st.chimeOn;
    saveSwarmPrefsLocal();
    syncChimeButton();
    if (st.chimeOn) playCometChime();
  }

  const COMET_LIVE_TTL_MS = 30000; // 30s strict freshness; ZERO sticky latch for already-fired comets
  const COMET_FIRING_VEL_PCT = 0.25; // Must be actively accelerating right now
  const WATCH_BZ_GLOW_MS = 10000; // 10s green flashing sonar ring & Live Rockets hold on Buy Zone
  const SELL_ZONE_GLOW_MS = 10000; // 10s red flashing sonar ring hold on Holdings-only Sell Zone

  function isBuyZoneTracked(sym) {
    if (!sym) return false;
    return st.watchlist.has(sym) || sym === st.swarmPinSym || sym === st.swarmHoverSym;
  }

  function trailPtSec(p) {
    if (!Array.isArray(p)) return null;
    if (p.length >= 4 && fin(p[3])) return p[3];
    if (typeof p[2] === 'string' && p[2].length >= 5 && p[2][2] === ':') {
      const hh = Number(p[2].slice(0, 2));
      const mm = Number(p[2].slice(3, 5));
      if (fin(hh) && fin(mm)) return (hh * 60 + mm) * 60;
    }
    return null;
  }

  function evalWatchBuyZoneHit(d, bz, nowMs) {
    if (!d || !bz) return { activeX: false, activeY: false, freshHit: false, turboVol: false };
    const now = nowMs || Date.now();
    let rec = st.watchBzHitState.get(d.sym);
    if (!rec) {
      rec = { hitXAt: 0, hitYAt: 0, xPoc: bz.xPoc, yPoc: bz.yPoc, lastDayPct: null, lastCir: null };
      st.watchBzHitState.set(d.sym, rec);
    }
    const velW = fin(d.velPct) ? d.velPct : 0;
    const isRisingVel = velW >= 0.05;
    const prevRecDp = rec.lastDayPct;
    const liveTickDown = fin(prevRecDp) && fin(d.dayPct) && d.dayPct < prevRecDp;

    const hasX = (bz.mode === 'x' || bz.mode === 'xy') && fin(bz.xPoc);
    const hasY = (bz.mode === 'y' || bz.mode === 'xy') && fin(bz.yPoc);
    const crossX = hasX && fin(d.dayPct) && isRisingVel && (
      (fin(prevRecDp) && prevRecDp < bz.xPoc && d.dayPct >= bz.xPoc) ||
      (fin(d.prevDayPct) && d.prevDayPct < bz.xPoc && d.dayPct >= bz.xPoc)
    );
    const crossY = hasY && fin(d.cir) && isRisingVel && (
      (fin(rec.lastCir) && rec.lastCir < bz.yPoc && d.cir >= bz.yPoc) ||
      (fin(d.prevCir) && d.prevCir < bz.yPoc && d.cir >= bz.yPoc)
    );
    const nearX = hasX && fin(d.dayPct) && Math.abs(d.dayPct - bz.xPoc) <= 0.35 && isRisingVel;
    const nearY = hasY && fin(d.cir) && Math.abs(d.cir - bz.yPoc) <= 0.04 && isRisingVel;
    if (fin(d.dayPct)) rec.lastDayPct = d.dayPct;
    if (fin(d.cir)) rec.lastCir = d.cir;

    // Unified Rising-Only Buy-Flash Vetoes: UC/0-ask, vsVWAP >= 0%, anti-climax, raw granular tr.pts 30-90s rising slope, no LOWER_HIGHS
    const isUcOrNoAsk = isZeroAskOrUc(d);
    const aboveVwap = fin(d.vwapPct) && d.vwapPct >= 0;
    const isClimax = fin(d.cir) && d.cir >= 0.96 && (
      (fin(d.velPct) && d.velPct >= 1.40) ||
      (fin(d.vwapPct) && d.vwapPct >= 2.00)
    );

    let isWhipOrDown = false;
    let granularRising = false;
    let granularDown = false;
    const tr = st.trailCache.get(d.sym);
    const rawPts = (tr && Array.isArray(tr.pts)) ? tr.pts : null;
    if (rawPts && rawPts.length >= 2) {
      const validPts = [];
      let post0917Count = 0;
      for (let i = 0; i < rawPts.length; i++) {
        const p = rawPts[i];
        if (!Array.isArray(p) || !fin(p[0]) || !fin(p[1])) continue;
        validPts.push(p);
        if (typeof p[2] === 'string' && p[2] >= '09:17') post0917Count++;
      }
      if (validPts.length >= 2) {
        const recent = validPts.slice(-3);
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (let i = 0; i < recent.length; i++) {
          const px = recent[i][0], py = recent[i][1];
          if (px < minX) minX = px;
          if (px > maxX) maxX = px;
          if (py < minY) minY = py;
          if (py > maxY) maxY = py;
        }
        const pLast = validPts[validPts.length - 1];
        const curDp = fin(d.dayPct) ? d.dayPct : pLast[0];
        const curCir = fin(d.cir) ? d.cir : pLast[1];
        const lastSec = trailPtSec(pLast);
        let pRef = validPts[validPts.length - 2];
        let localLowDp = Math.min(curDp, pLast[0]);
        if (fin(lastSec)) {
          let bestDiff = Infinity;
          for (let i = validPts.length - 2; i >= 0; i--) {
            const s = trailPtSec(validPts[i]);
            if (!fin(s)) continue;
            const dt = lastSec - s;
            if (dt < 0) continue;
            if (dt <= 120 && validPts[i][0] < localLowDp) localLowDp = validPts[i][0];
            if (dt >= 30 && dt <= 90) {
              const dTarget = Math.abs(dt - 60);
              if (dTarget < bestDiff) { bestDiff = dTarget; pRef = validPts[i]; }
            }
            if (dt > 120) break;
          }
        } else {
          const backIdx = Math.max(0, validPts.length - 4);
          for (let i = backIdx; i < validPts.length; i++) {
            if (validPts[i][0] < localLowDp) localLowDp = validPts[i][0];
          }
        }
        const dx = curDp - pRef[0];
        const dy = curCir - pRef[1];
        const bounceFromLow = fin(localLowDp) ? (curDp - localLowDp) : 0;
        const whip = (maxY - minY) >= 0.70 || (maxX - minX) >= 3.0;
        granularDown = dx < 0 || dy < -0.02;
        if (!st.frozenClose) {
          granularRising = post0917Count >= 2 && (dx >= 0.15 || (bounceFromLow >= 0.05 && dx >= 0)) && dy >= 0;
        } else {
          granularRising = dx >= 0 && dy >= 0;
        }
        if (whip || granularDown || !granularRising) {
          isWhipOrDown = true;
        }
      } else {
        isWhipOrDown = true;
      }
    } else {
      isWhipOrDown = true;
    }

    // Immediate reversal cancel: drop active green ring the instant a dot stalls or turns down
    if ((rec.hitXAt > 0 || rec.hitYAt > 0) && (velW <= 0 || liveTickDown || granularDown || isUcOrNoAsk)) {
      rec.hitXAt = 0;
      rec.hitYAt = 0;
    }

    const microRec = st.microMap.get(d.sym);
    const isLowerHighs = Boolean(microRec && microRec.data && String(microRec.data.structure || '').toUpperCase() === 'LOWER_HIGHS');
    const buyAllowed = isRisingVel && !isUcOrNoAsk && aboveVwap && !isClimax && !isWhipOrDown && !isLowerHighs;

    let freshX = false;
    let freshY = false;
    if (buyAllowed) {
      if (bz.mode === 'xy') {
        // Strict BOTH-axis gate for xy mode (kills single-axis false flashes)
        const hitBoth = (crossX || nearX) && (crossY || nearY);
        freshX = hitBoth;
        freshY = hitBoth;
      } else if (bz.mode === 'x') {
        freshX = crossX || nearX;
      } else if (bz.mode === 'y') {
        freshY = crossY || nearY;
      }
    }
    if (freshX) { rec.hitXAt = now; rec.xPoc = bz.xPoc; }
    if (freshY) { rec.hitYAt = now; rec.yPoc = bz.yPoc; }
    const activeX = buyAllowed && hasX && rec.hitXAt > 0 && (now - rec.hitXAt) < WATCH_BZ_GLOW_MS;
    const activeY = buyAllowed && hasY && rec.hitYAt > 0 && (now - rec.hitYAt) < WATCH_BZ_GLOW_MS;
    const turboVol = Boolean((activeX || activeY) && isLiquidVolSurge(d, now) && fin(d.dayPct) && d.dayPct > 0);
    return { activeX, activeY, freshHit: freshX || freshY, turboVol };
  }

  // Unified Holdings-only Sell Zone (purely visual — zero auto-sell): powered by /api/swarm/held-micro sellSignal with P&L-aware fallback
  function evalHeldSellZoneHit(d, bz, nowMs) {
    if (!d || !d.held) return { active: false, reason: '' };
    const now = nowMs || Date.now();
    let rec = st.sellZoneHitState.get(d.sym);
    if (!rec) {
      rec = { hitAt: 0, reason: '', lastDayPct: null, lastCir: null, _flashChimeAt: 0 };
      st.sellZoneHitState.set(d.sym, rec);
    }
    // D-060 Server Peak-Sell Flash: always pulses red Sell Zone ring + chime on held dot (even when Auto-Sell is OFF)
    const plPos = (typeof PROFIT_LOCK_STATUS !== 'undefined' && PROFIT_LOCK_STATUS && PROFIT_LOCK_STATUS.bySym)
      ? PROFIT_LOCK_STATUS.bySym.get(d.sym)
      : null;
    const pf = plPos && plPos.peakSellFlash;
    if (pf && Number(pf.at) > 0 && (now - Number(pf.at)) < 30000) {
      rec.hitAt = now;
      const pTxt = Number.isFinite(Number(pf.pnlPct)) ? `+${Number(pf.pnlPct).toFixed(2)}%` : '';
      rec.reason = `Peak-Sell Flash ${pTxt} (peak ₹${Number(pf.peakPx || 0).toFixed(2)})`.trim();
      if (rec._flashChimeAt !== Number(pf.at)) {
        rec._flashChimeAt = Number(pf.at);
        if (st.chimeOn) playCometChime();
      }
      return { active: true, reason: rec.reason };
    }
    const microEntry = st.microMap.get(d.sym);
    const micro = microEntry && microEntry.data;
    if (micro && micro.sellSignal && typeof micro.sellSignal === 'object') {
      if (Number.isFinite(d.dayPct)) rec.lastDayPct = d.dayPct;
      if (Number.isFinite(d.cir)) rec.lastCir = d.cir;
      if (micro.sellSignal.active === true) {
        rec.hitAt = now;
        rec.reason = String(micro.sellSignal.reason || 'Sell Zone').trim();
      }
      const active = rec.hitAt > 0 && (now - rec.hitAt) < SELL_ZONE_GLOW_MS;
      return { active, reason: active ? rec.reason : '' };
    }

    // Fallback (only before /api/swarm/held-micro has loaded): strictly P&L-aware copy
    const heldRow = st.bySym.get(d.sym);
    const avg = heldRow ? (heldRow.avgCost || parseAvgCost(heldRow)) : 0;
    const velPct = Number.isFinite(d.velPct) ? d.velPct : 0;
    const vwapPct = Number.isFinite(d.vwapPct) ? d.vwapPct : 0;
    const cir = Number.isFinite(d.cir) ? d.cir : 0.5;
    const hDriftShort = Number.isFinite(d.hDrift10) ? d.hDrift10 : (Number.isFinite(d.hDrift30) ? d.hDrift30 : 0);
    const climax = ((Number.isFinite(d.peakFlags) ? (d.peakFlags | 0) : 0) & 4) ? 1 : 0;

    const isGreenPos = (Number.isFinite(d.dayPct) && d.dayPct > 0) || (avg > 0 && Number.isFinite(d.ltp) && d.ltp > avg);
    const trigA = isGreenPos && (cir >= 0.82 || vwapPct >= 1.5) && (velPct <= -0.20 || hDriftShort <= -0.25 || climax === 1);

    const hasX = bz && (bz.mode === 'x' || bz.mode === 'xy') && Number.isFinite(bz.xPoc);
    const hasY = bz && (bz.mode === 'y' || bz.mode === 'xy') && Number.isFinite(bz.yPoc);
    const breakX = hasX && Number.isFinite(d.dayPct) && (
      (Number.isFinite(rec.lastDayPct) && rec.lastDayPct > bz.xPoc && d.dayPct <= bz.xPoc) ||
      (Number.isFinite(d.prevDayPct) && d.prevDayPct > bz.xPoc && d.dayPct <= bz.xPoc)
    );
    const breakY = hasY && Number.isFinite(d.cir) && (
      (Number.isFinite(rec.lastCir) && rec.lastCir > bz.yPoc && d.cir <= bz.yPoc) ||
      (Number.isFinite(d.prevCir) && d.prevCir > bz.yPoc && d.cir <= bz.yPoc)
    );
    const trigB = ((breakX || breakY) && vwapPct < 0 && velPct <= -0.15) || (vwapPct <= -0.50 && velPct <= -0.25 && hDriftShort <= -0.20);

    if (Number.isFinite(d.dayPct)) rec.lastDayPct = d.dayPct;
    if (Number.isFinite(d.cir)) rec.lastCir = d.cir;

    if (trigA) {
      const pnlTag = (avg > 0 && Number.isFinite(d.ltp) && d.ltp > avg) ? 'Lock Profit' : 'Cut / Watch';
      rec.hitAt = now;
      rec.reason = `Rally Stall (${pnlTag})`;
    } else if (trigB) {
      rec.hitAt = now;
      rec.reason = 'VWAP / Support Break';
    }
    const active = rec.hitAt > 0 && (now - rec.hitAt) < SELL_ZONE_GLOW_MS;
    return { active, reason: active ? rec.reason : '' };
  }

  function isActiveBuyZoneHit(d, nowMs) {
    if (!d || !matchesSwarmVisible(d)) return false;
    const now = nowMs || Date.now();
    for (let i = 0; i < st.manualStamps.length; i++) {
      const ms = st.manualStamps[i];
      if (!ms || ms.sym !== d.sym) continue;
      if ((ms._hitXAt && (now - ms._hitXAt) < 15000) || (ms._hitYAt && (now - ms._hitYAt) < 15000)) return true;
    }
    const tr = st.trailCache.get(d.sym);
    if (hasBuyZonePts(tr)) {
      const bz = getCachedTrailBuyZone(d, tr, now);
      if (bz) {
        const hit = evalWatchBuyZoneHit(d, bz, now);
        if (hit.activeX || hit.activeY) return true;
      }
    }
    return false;
  }

  // Unified Live Rocket classifier: 1:1 with `🚀 Rockets` filter pill (`isRocketOrComet`) ∩ `matchesSwarmVisible(d)`, floating active upward `⚡ BUY ZONE` hits to the front!
  function classifyLiveComet(d) {
    if (!d || !matchesSwarmVisible(d)) return null;
    if (isActiveBuyZoneHit(d, Date.now())) return 'bz';
    if (!isRocketOrComet(d)) return null;
    const vp = Number.isFinite(d.vwapPct) ? d.vwapPct : 0;
    const cir = Number.isFinite(d.cir) ? d.cir : 0;
    return (vp >= 0 && cir >= 0.70) ? 'hod' : 'rocket';
  }

  function liveCometScore(d) {
    const kind = classifyLiveComet(d);
    if (!kind) return -Infinity;
    const f5 = Math.max(0, Number.isFinite(d.flow5mCr) ? d.flow5mCr : 0);
    const vel = Math.max(0, Number.isFinite(d.velPct) ? d.velPct : 0);
    const cir = Math.max(0, Math.min(1, Number.isFinite(d.cir) ? d.cir : 0.5));
    const risingSurge = isLiquidVolSurge(d) && fin(d.dayPct) && d.dayPct > 0;
    // Float active upward ⚡ BUY ZONE hits first (+500; +150 turbo boost if liquid volSurge), then ▲ HOD rockets (+100), then ↗ Rockets (+50), plus +40 liquid volSurge boost
    const tier = kind === 'bz' ? (500 + (risingSurge ? 150 : 0)) : (kind === 'hod' ? 100 : 50);
    const surgeBoost = (kind !== 'bz' && risingSurge) ? 40 : 0;
    return tier + surgeBoost + Math.log1p(f5 * 10) * 6.0 + Math.min(2.5, vel) * 3.0 + cir * 1.5;
  }

  function isActivelyFiringComet(d) {
    return classifyLiveComet(d) !== null;
  }

  function computeLiveWavefronts() {
    if (!st.swarmDots.length) return st.wavefronts || [];
    const bySec = new Map();
    for (let i = 0; i < st.swarmDots.length; i++) {
      const d = st.swarmDots[i];
      if (!d || !matchesSwarmVisible(d)) continue;
      const hasFlow = (Number.isFinite(d.flow5mCr) && d.flow5mCr >= 0.50) || d.cometHot === 1;
      if (d.vwapPct > 0 && hasFlow && d.dayPct >= 1.5 && d.cir >= 0.70) {
        const sec = st.swarmSectors[d.secIdx] || 'Other';
        if (sec === 'Other') continue;
        let g = bySec.get(sec);
        if (!g) { g = { sector: sec, cnt: 0, sumDay: 0 }; bySec.set(sec, g); }
        g.cnt++;
        g.sumDay += d.dayPct;
      }
    }
    return [...bySec.values()]
      .filter(g => g.cnt >= 3)
      .map(g => ({ sector: g.sector, cnt: g.cnt, avgDay: g.sumDay / g.cnt }))
      .sort((a, b) => (b.cnt - a.cnt) || (b.avgDay - a.avgDay))
      .slice(0, 3);
  }

  function renderCometStrip() {
    st._lastCometStripAt = Date.now();
    updatePhaseBadge();
    const box = $('swarmCometChips');
    if (!box) return;
    const now = Date.now();
    const spot = st.swarmSpotlight;

    // Prune stale or cooled-off comets immediately so ZERO already-fired stocks linger on the ribbon
    if (Array.isArray(st.comets) && st.comets.length) {
      st.comets = st.comets.filter(c => {
        if (!c || !c.sym) return false;
        const ts = st.cometAtBySym.get(c.sym) || c.ts || 0;
        if (ts && (now - ts) > COMET_LIVE_TTL_MS) {
          st.cometAtBySym.delete(c.sym);
          return false;
        }
        const liveDot = st.swarmBySym.get(c.sym);
        if (!liveDot || !isActivelyFiringComet(liveDot)) {
          st.cometAtBySym.delete(c.sym);
          return false;
        }
        return true;
      });
    }
    for (const [sym, ts] of st.cometAtBySym.entries()) {
      const liveDot = st.swarmBySym.get(sym);
      if ((now - ts > COMET_LIVE_TTL_MS) || !liveDot || !isActivelyFiringComet(liveDot)) {
        st.cometAtBySym.delete(sym);
      }
    }

    const liveWavefronts = computeLiveWavefronts();
    const wfHtml = liveWavefronts.map(w => {
      const isSpot = spot && spot.type === 'sector' && normSec(spot.value) === normSec(w.sector);
      const cls = isSpot
        ? 'px-1.5 py-0.5 rounded bg-emerald-500/35 border border-emerald-300 ring-1 ring-emerald-300/80 text-emerald-100 font-bold cursor-pointer transition-all'
        : 'px-1.5 py-0.5 rounded bg-emerald-500/15 hover:bg-emerald-500/30 border border-emerald-400/35 text-emerald-300 cursor-pointer transition-all';
      return `<button type="button" onclick="window.RSPond.spotlightSector('${jsAttr(w.sector)}')" onmouseenter="window.RSPond.hoverSpotlight('sector','${jsAttr(w.sector)}')" onmouseleave="window.RSPond.clearHoverSpotlight()" class="${cls}" title="Hover to spotlight · Click to lock ${esc(w.sector)} without zooming (${w.cnt} surging stocks, avg ${pctStr(w.avgDay)}) · Click again or Esc to clear">🌊 ${esc(w.sector.slice(0, 14))} (${w.cnt})</button>`;
    }).join('');

    // Unified Live Rockets + Active Upward ⚡ BUY ZONE hits (1:1 with 🚀 Rockets pill & active filters)
    const picked = [];
    const seen = new Set();
    const candidates = [];
    for (let i = 0; i < st.swarmDots.length; i++) {
      const d = st.swarmDots[i];
      if (!d || seen.has(d.sym)) continue;
      const kind = classifyLiveComet(d);
      if (!kind) continue;
      seen.add(d.sym);
      candidates.push({
        sym: d.sym, dayPct: d.dayPct, vel: d.velPct, cir: d.cir,
        vwapPct: d.vwapPct, relDayPct: d.relDayPct, flow5mCr: d.flow5mCr || 0,
        kind, score: liveCometScore(d), isBreakaway: Boolean(d.cometHot === 1 || st.cometAtBySym.has(d.sym)),
      });
    }
    candidates.sort((a, b) => b.score - a.score);
    for (let i = 0; i < candidates.length && picked.length < 5; i++) {
      picked.push(candidates[i]);
    }

    const isRel = st.swarmScaleMode === 'rel';
    const cHtml = picked.map(c => {
      const symSafe = String(c.sym || '').replace(/[^A-Z0-9._&-]/gi, '');
      const isSpot = spot && spot.type === 'sym' && spot.value === c.sym;
      const isBz = c.kind === 'bz';
      const isHod = c.kind === 'hod';
      const cls = isSpot
        ? 'px-2 py-0.5 rounded bg-cyan-500/40 border border-cyan-200 ring-1 ring-cyan-200/90 text-white font-bold shadow-sm shadow-cyan-400/50 cursor-pointer transition-all'
        : isBz
          ? 'px-2 py-0.5 rounded bg-emerald-500/25 hover:bg-emerald-500/40 border border-emerald-400/80 text-emerald-100 font-bold shadow-sm shadow-emerald-500/30 cursor-pointer transition-all'
          : isHod
            ? 'px-2 py-0.5 rounded bg-cyan-500/25 hover:bg-cyan-500/40 border border-cyan-300 text-cyan-100 font-bold shadow-sm shadow-cyan-500/30 cursor-pointer transition-all'
            : 'px-2 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/30 border border-amber-400/50 text-amber-100 cursor-pointer transition-all';
      const flowTier = c.flow5mCr >= 5.0 ? '₹5Cr+' : c.flow5mCr >= 2.0 ? '₹2Cr+' : c.flow5mCr >= 0.50 ? '₹50L+' : (c.flow5mCr > 0 ? `₹${Math.round(c.flow5mCr * 100)}L` : '');
      const tagHtml = isBz
        ? '<span class="text-[9px] text-emerald-200 font-bold">⚡BZ</span>'
        : isHod
          ? '<span class="text-[9px] text-emerald-300 font-bold">▲HOD</span>'
          : '<span class="text-[9px] text-amber-300 font-bold">↗RKT</span>';
      const metricHtml = isRel
        ? `<span class="text-sky-300">${pctStr(c.relDayPct)}</span> <span class="text-[9px] text-obs-t3">vs tape</span>`
        : `<span class="text-emerald-300">${pctStr(c.dayPct)}</span>`;
      const tipFlow = c.flow5mCr > 0 ? `₹${c.flow5mCr.toFixed(2)}Cr/5m` : '—';
      const flowHtml = flowTier ? ` <span class="text-[9px] text-cyan-300/90">${flowTier}</span>` : '';
      const modeLbl = isBz ? 'Active Upward Buy Zone Hit' : (isHod ? 'HOD Rocket (>VWAP)' : 'Rocket / Breakaway Comet');
      return `<button type="button" onclick="window.RSPond.focusComet('${symSafe}')" onmouseenter="window.RSPond.hoverSpotlight('sym','${symSafe}')" onmouseleave="window.RSPond.clearHoverSpotlight()" class="${cls}" title="Hover to spotlight · Click to lock ${esc(c.sym)} (zero zoom) · ${modeLbl} · 5m Flow ${tipFlow} · VWAP ${pctStr(c.vwapPct)} · CIR ${Math.round((c.cir || 0) * 100)}% · Vel ${pctStr(c.vel)} · Click again or Esc to clear">${isBz ? '⚡' : '🚀'} ${esc(c.sym)} ${metricHtml} ${tagHtml}${flowHtml}</button>`;
    }).join('');
    const clearSpotHtml = spot
      ? `<button type="button" onclick="window.RSPond.clearSwarmSpotlight()" class="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 border border-cyan-400/40 text-cyan-200 text-[10px] cursor-pointer transition-all" title="Clear spotlight (Esc)">✕ Clear</button>`
      : '';
    box.onmouseleave = clearHoverSpotlight;
    box.innerHTML = `<span class="text-cyan-300 font-semibold">🚀 Live Rockets:</span> ${cHtml || '<span class="text-obs-t3">No matching rockets right now</span>'} ${wfHtml} ${clearSpotHtml}`;
  }

  function hoverSpotlight(type, value) {
    if (!type || !value) { st.swarmHoverSpotlight = null; return; }
    st.swarmHoverSpotlight = { type: type === 'sector' ? 'sector' : 'sym', value: String(value).trim() };
  }

  function clearHoverSpotlight() {
    st.swarmHoverSpotlight = null;
  }

  function clearSwarmSpotlight() {
    st.swarmSpotlight = null;
    st.swarmHoverSpotlight = null;
    st.swarmPinSym = null;
    st.swarmHoverSym = null;
    hideSwarmTooltip();
    renderCometStrip();
  }

  function spotlightSector(sectorName) {
    const clean = sectorName ? String(sectorName).trim() : '';
    if (!clean) { clearSwarmSpotlight(); return; }
    if (st.swarmSpotlight && st.swarmSpotlight.type === 'sector' && normSec(st.swarmSpotlight.value) === normSec(clean)) {
      clearSwarmSpotlight();
      return;
    }
    // Keep full universe intact (dim others) instead of hiding them via sectorFilter
    if (st.sectorFilter && normSec(st.sectorFilter) !== normSec(clean)) {
      st.sectorFilter = null;
      if (st.swarmLegendFilter && st.swarmLegendFilter.startsWith('sec:')) st.swarmLegendFilter = null;
      updateSectorFilterPill();
      updateSwarmCountLabel();
      updateSwarmColorButtons();
    }
    st.swarmSpotlight = { type: 'sector', value: clean };
    st.swarmPinSym = null;
    st.swarmHoverSym = null;
    hideSwarmTooltip();
    renderCometStrip();
  }

  function focusComet(sym) {
    const cleanSym = String(sym || '').trim().toUpperCase();
    if (!cleanSym) return;
    if (st.swarmSpotlight && st.swarmSpotlight.type === 'sym' && st.swarmSpotlight.value === cleanSym) {
      clearSwarmSpotlight();
      return;
    }
    const d = st.swarmBySym.get(cleanSym);
    if (!d) return;
    // Clear any filter that would hide the spotlighted stock, without zooming/panning camera
    if (st.sectorFilter && normSec(st.swarmSectors[d.secIdx] || 'Other') !== normSec(st.sectorFilter)) {
      st.sectorFilter = null;
      if (st.swarmLegendFilter && st.swarmLegendFilter.startsWith('sec:')) st.swarmLegendFilter = null;
      updateSectorFilterPill();
    }
    if (st.swarmLegendFilter && !matchesSwarmLegend(d)) {
      st.swarmLegendFilter = null;
    }
    if (!passesSwarmFilters(d)) {
      if (st.swarmFilters.tradeable && !d.tradeable && !d.held) st.swarmFilters.tradeable = false;
      if (st.swarmFilters.watchOnly && !st.watchlist.has(d.sym) && !d.held) st.swarmFilters.watchOnly = false;
      if (st.swarmFilters.hideUc && isDotUcLocked(d)) st.swarmFilters.hideUc = false;
      st.swarmFilters.min2Cr = false;
      st.swarmFilters.aboveVwap = false;
      st.swarmFilters.topRight = false;
      st.swarmFilters.noGapDown = false;
      st.swarmFilters.pos5d = false;
    }
    recomputeSwarmTargets();
    updateSwarmCountLabel();
    updateSwarmColorButtons();
    st.swarmSpotlight = { type: 'sym', value: cleanSym };
    st.swarmPinSym = cleanSym;
    st.swarmHoverSym = cleanSym;
    renderSwarmTooltip(cleanSym);
    renderCometStrip();
  }

  function applySwarmInit(j) {
    if (!j || !Array.isArray(j.rows) || !Array.isArray(j.syms)) return;
    st.frozenClose = !!j.frozenClose;
    st.frozenDate = j.frozenDate || null;
    st.swarmSectors = Array.isArray(j.sectors) ? j.sectors : [];
    st.swarmCount = j.rows.length;

    const heldSet = new Set(st.heldRows.map(x => x.symbol));
    const w = st.swarmCanvasW || 960;
    const h = st.swarmCanvasH || 580;
    const nextDots = [];
    st.swarmByIdx = new Array(j.syms.length);
    for (let i = 0; i < j.rows.length; i++) {
      const row = j.rows[i];
      // Locked SSE init schema [0..22]: [idx, secIdx, ltp, dayPct, cir, turnCr, emaVel, tradeable, bandPct, ucRoom, vwapPct, flowImp, cometHot, flow5mCr, relVol, hDriftDayAbs, hDriftDayRel, hDrift30, gapPct, sectorPeers, ret5d, prevCIR, peakFlags]
      const idx = row[0], secIdx = row[1], ltp = row[2], dayPct = row[3], cir = row[4], turnCr = row[5], vel = row[6], trd = row[7] ? 1 : 0;
      const bandPct = Number.isFinite(row[8]) ? row[8] : 0;
      const ucRoom = Number.isFinite(row[9]) ? row[9] : -999;
      const vwapPct = Number.isFinite(row[10]) ? row[10] : dayPct;
      const flowImpY = Number.isFinite(row[11]) ? row[11] : 0;
      const cometHot = row[12] ? 1 : 0;
      const flow5mCr = Number.isFinite(row[13]) ? row[13] : 0;
      const relVol = Number.isFinite(row[14]) ? row[14] : 1;
      const hDriftDayAbs = Number.isFinite(row[15]) ? row[15] : 0;
      const hDriftDayRel = Number.isFinite(row[16]) ? row[16] : 0;
      const hDrift30 = Number.isFinite(row[17]) ? row[17] : 0;
      const gapPct = Number.isFinite(row[18]) ? row[18] : 0;
      const sectorPeers = Number.isFinite(row[19]) ? row[19] : 0;
      const ret5d = Number.isFinite(row[20]) ? row[20] : -999;
      const prevCIR = Number.isFinite(row[21]) ? row[21] : -1;
      const peakFlags = Number.isFinite(row[22]) ? row[22] : 0;
      const trDwellMin = Number.isFinite(row[23]) ? row[23] : null;
      const volSurge = Number.isFinite(row[24]) ? row[24] : 0;
      const sym = j.syms[idx];
      if (!sym) continue;
      let d = st.swarmBySym.get(sym);
      const rad = flowRadiusFor(flow5mCr);
      if (!d) {
        const ha = hashAngle(sym);
        const hb = hashAngle(sym + '_j');
        d = {
          idx, sym, secIdx, ltp, prevLtp: ltp, dayPct, prevDayPct: dayPct, cir, prevCir: cir, turnCr, velPct: vel, burstPct: 0, tradeable: !!trd,
          bandPct, ucRoom, vwapPct, flowImpY, cometHot, flow5mCr, relVol,
          hDriftDayAbs, hDriftDayRel, hDrift30,
          gapPct, sectorPeers, ret5d, prevCIR, peakFlags, trDwellMin, volSurge,
          relDayPct: dayPct, relVwapPct: vwapPct,
          r: rad, held: heldSet.has(sym),
          x: w * 0.5 + Math.cos(ha) * 140,
          y: h * 0.5 + Math.sin(ha) * 140,
          vx: 0, vy: 0,
          px: w * 0.5 + Math.cos(ha) * 140,
          py: h * 0.5 + Math.sin(ha) * 140,
          tx: w * 0.5, ty: h * 0.5,
          ang: ha, phase: hb,
          jx: ((ha / (Math.PI * 2)) - 0.5) * 2,
          jy: ((hb / (Math.PI * 2)) - 0.5) * 2,
          jr: (hb / (Math.PI * 2)),
        };
        st.swarmBySym.set(sym, d);
      } else {
        d.idx = idx; d.secIdx = secIdx; d.ltp = ltp; d.prevDayPct = d.dayPct; d.dayPct = dayPct; d.prevCir = d.cir; d.cir = cir;
        d.turnCr = turnCr; d.velPct = vel; d.tradeable = !!trd; d.r = rad; d.held = heldSet.has(sym);
        d.bandPct = bandPct; d.ucRoom = ucRoom; d.vwapPct = vwapPct; d.flowImpY = flowImpY;
        d.cometHot = cometHot; d.flow5mCr = flow5mCr; d.relVol = relVol;
        d.hDriftDayAbs = hDriftDayAbs; d.hDriftDayRel = hDriftDayRel; d.hDrift30 = hDrift30;
        d.gapPct = gapPct; d.sectorPeers = sectorPeers; d.ret5d = ret5d; d.prevCIR = prevCIR; d.peakFlags = peakFlags;
        if (trDwellMin !== null) d.trDwellMin = trDwellMin;
        d.volSurge = volSurge;
      }
      updateTopRightDwell(d, Date.now());
      st.swarmByIdx[idx] = d;
      nextDots.push(d);
    }
    st.swarmDots = nextDots;
    if (Array.isArray(j.comets)) {
      st.comets = j.comets;
      const nowInit = Date.now();
      for (const c of j.comets) {
        if (!c || !c.sym) continue;
        const cts = c.ts || nowInit;
        st.cometAtBySym.set(c.sym, cts);
        if ((nowInit - cts) < 6000) st.cometFlashBySym.set(c.sym, cts);
      }
    }
    if (Array.isArray(j.wavefronts)) st.wavefronts = j.wavefronts;
    computeRelativeTapeBaselines();
    recomputeSwarmTargets();
    updateSwarmCountLabel();
    renderCometStrip();
    renderSwarmLegend();
    if (st.subView === 'sectors') renderSectorsView();
    if (st.swarmPinSym || st.swarmHoverSym) renderSwarmTooltip(st.swarmPinSym || st.swarmHoverSym);
  }

  function applySwarmDelta(j) {
    if (!j || typeof j !== 'object') return;
    if ('frozenClose' in j) {
      const prevFrozen = st.frozenClose;
      const prevDate = st.frozenDate;
      st.frozenClose = !!j.frozenClose;
      if ('frozenDate' in j) st.frozenDate = j.frozenDate || null;
      else if (!st.frozenClose) st.frozenDate = null;
      if (prevFrozen !== st.frozenClose || prevDate !== st.frozenDate) updatePhaseBadge();
    }
    const w = st.swarmCanvasW || 960, h = st.swarmCanvasH || 580;
    const padX = 44, padY = 38;
    const innerW = w - padX * 2, innerH = h - padY * 2;
    if (Array.isArray(j.d)) {
      if (j.d.length > 0 && !st.frozenClose) st.liveTickCount = (st.liveTickCount || 0) + 1;
      for (let i = 0; i < j.d.length; i++) {
        // Locked SSE delta schema [0..14]: [idx, ltp, dayPct, cir, turnCr, emaVel, vwapPct, flowImp, cometHot, flow5mCr, relVol, ucRoom, hDriftDayAbs, hDriftDayRel, hDrift30]
        const row = j.d[i];
        const d = st.swarmByIdx[row[0]];
        if (!d) continue;
        if (!st.frozenClose) d._liveTicks = (d._liveTicks || 0) + 1;
        d.prevLtp = d.ltp;
        if (Math.abs(row[2] - d.dayPct) > 0.02 || Math.abs(row[3] - d.cir) > 0.005) {
          d.prevDayPct = d.dayPct;
          d.prevCir = d.cir;
        }
        d.ltp = row[1];
        d.dayPct = row[2];
        d.cir = row[3];
        d.turnCr = row[4];
        d.velPct = row[5];
        if (Number.isFinite(row[6])) d.vwapPct = row[6];
        if (Number.isFinite(row[7])) d.flowImpY = row[7];
        if (row.length > 8) d.cometHot = row[8] ? 1 : 0;
        if (Number.isFinite(row[9])) d.flow5mCr = row[9];
        if (Number.isFinite(row[10])) d.relVol = row[10];
        if (Number.isFinite(row[11])) d.ucRoom = row[11];
        if (Number.isFinite(row[12])) d.hDriftDayAbs = row[12];
        if (Number.isFinite(row[13])) d.hDriftDayRel = row[13];
        if (Number.isFinite(row[14])) d.hDrift30 = row[14];
        if (row.length >= 20) {
          if (Number.isFinite(row[15])) d.gapPct = row[15];
          if (Number.isFinite(row[16])) d.sectorPeers = row[16];
          if (Number.isFinite(row[17])) d.ret5d = row[17];
          if (Number.isFinite(row[18])) d.prevCIR = row[18];
          if (Number.isFinite(row[19])) d.peakFlags = row[19];
          if (row.length >= 21 && Number.isFinite(row[20])) d.trDwellMin = row[20];
          if (row.length >= 22 && Number.isFinite(row[21])) d.volSurge = row[21];
        } else if (row.length >= 17) {
          if (Number.isFinite(row[15])) d.sectorPeers = row[15];
          if (Number.isFinite(row[16])) d.peakFlags = row[16];
        }
        d.r = flowRadiusFor(d.flow5mCr);
        const nowTick = Date.now();
        const trNow = st.trailCache.get(d.sym);
        const bzNow = hasBuyZonePts(trNow) ? getCachedTrailBuyZone(d, trNow, nowTick) : null;
        if (bzNow && matchesSwarmVisible(d)) {
          evalWatchBuyZoneHit(d, bzNow, nowTick);
        }
        if (d.held) {
          evalHeldSellZoneHit(d, bzNow, nowTick);
        }
        if (st.relTape.ready) {
          d.relDayPct = (Number.isFinite(d.dayPct) ? d.dayPct : 0) - (st.relTape.medianDayPct || 0);
          d.relVwapPct = (Number.isFinite(d.vwapPct) ? d.vwapPct : d.dayPct) - (st.relTape.medianVwapPct || 0);
        }
        updateTopRightDwell(d, Date.now());
        computeSwarmDotTarget(d, padX, padY, innerW, innerH);
      }
      checkStampHits(Date.now());
      if (Date.now() - (st.relTape.lastAt || 0) > 1200) {
        computeRelativeTapeBaselines();
        if (st.swarmScaleMode === 'rel') recomputeSwarmTargets();
        updateSwarmCountLabel();
        if (st.subView === 'sectors') renderSectorsView();
      }
    }
    let cometStripDirty = false;
    if (Array.isArray(j.comets) && j.comets.length) {
      const flashTs = Date.now();
      for (const c of j.comets) {
        if (!c || !c.sym) continue;
        st.cometAtBySym.set(c.sym, c.ts || flashTs);
        st.cometFlashBySym.set(c.sym, flashTs);
        st.comets = st.comets.filter(x => x && x.sym !== c.sym);
        st.comets.unshift(c);
      }
      if (st.comets.length > 16) st.comets.length = 16;
      cometStripDirty = true;
      playCometChime();
    }
    if (Array.isArray(j.wavefronts)) {
      st.wavefronts = j.wavefronts;
      cometStripDirty = true;
    }
    if (cometStripDirty || (Date.now() - (st._lastCometStripAt || 0) > 750)) {
      renderCometStrip();
    }
    if (st.swarmPinSym || st.swarmHoverSym) {
      const active = st.swarmPinSym || st.swarmHoverSym;
      if (st.swarmBySym.has(active)) renderSwarmTooltip(active);
    }
  }

  function startSwarmStream() {
    if (st.swarmEs || typeof EventSource === 'undefined') return;
    const base = HELPER || 'http://127.0.0.1:8787';
    try {
      const es = new EventSource(`${base}/api/swarm-stream`);
      st.swarmEs = es;
      es.addEventListener('init', ev => { try { applySwarmInit(JSON.parse(ev.data)); } catch (_) {} });
      es.addEventListener('delta', ev => { try { applySwarmDelta(JSON.parse(ev.data)); } catch (_) {} });
      es.onerror = () => {
        if (!st.swarmDots.length) fetchSwarmData();
      };
    } catch (_) {
      fetchSwarmData();
    }
  }

  function stopSwarmStream() {
    if (st.swarmEs) {
      try { st.swarmEs.close(); } catch (_) {}
      st.swarmEs = null;
    }
  }

  async function fetchSwarmData() {
    if (st.mode !== 'pond' || (st.subView !== 'swarm' && st.subView !== 'sectors') || st.swarmFetching) return;
    st.swarmFetching = true;
    try {
      const r = await fetch(HELPER + '/api/universe-swarm', { cache: 'no-store' });
      if (!r.ok) return;
      const j = await r.json();
      if (!j || !Array.isArray(j.rows)) return;
      st.frozenClose = !!j.frozenClose;
      st.frozenDate = j.frozenDate || null;
      st.swarmSectors = Array.isArray(j.sectors) ? j.sectors : [];
      st.swarmCount = j.rows.length;

      const heldSet = new Set(st.heldRows.map(x => x.symbol));
      const w = st.swarmCanvasW || 960;
      const h = st.swarmCanvasH || 580;
      const nextDots = [];
      for (let i = 0; i < j.rows.length; i++) {
        const row = j.rows[i];
        const sym = row[0], secIdx = row[1], ltp = row[2], dayPct = row[3], cir = row[4], turnCr = row[5], vel5 = row[6], trd = row[7] ? 1 : 0;
        const vwapPct = Number.isFinite(row[8]) ? row[8] : dayPct;
        const flowImpY = Number.isFinite(row[9]) ? row[9] : 0;
        const cometHot = row[10] ? 1 : 0;
        const flow5mCr = Number.isFinite(row[11]) ? row[11] : 0;
        const relVol = Number.isFinite(row[12]) ? row[12] : 1;
        const bandPct = Number.isFinite(row[13]) ? row[13] : 0;
        const ucRoom = Number.isFinite(row[14]) ? row[14] : -999;
        const hDriftDayAbs = Number.isFinite(row[15]) ? row[15] : 0;
        const hDriftDayRel = Number.isFinite(row[16]) ? row[16] : 0;
        const hDrift30 = Number.isFinite(row[17]) ? row[17] : 0;
        const gapPct = Number.isFinite(row[18]) ? row[18] : 0;
        const sectorPeers = Number.isFinite(row[19]) ? row[19] : 0;
        const ret5d = Number.isFinite(row[20]) ? row[20] : -999;
        const prevCIR = Number.isFinite(row[21]) ? row[21] : -1;
        const peakFlags = Number.isFinite(row[22]) ? row[22] : 0;
        const trDwellMin = Number.isFinite(row[23]) ? row[23] : null;
        const volSurge = Number.isFinite(row[24]) ? row[24] : 0;
        let d = st.swarmBySym.get(sym);
        const rad = flowRadiusFor(flow5mCr);
        if (!d) {
          const ha = hashAngle(sym);
          const hb = hashAngle(sym + '_j');
          d = {
            sym, secIdx, ltp, prevLtp: ltp, dayPct, prevDayPct: dayPct, cir, prevCir: cir, turnCr, velPct: vel5, burstPct: 0, tradeable: !!trd,
            bandPct, ucRoom, vwapPct, flowImpY, cometHot, flow5mCr, relVol,
            hDriftDayAbs, hDriftDayRel, hDrift30,
            gapPct, sectorPeers, ret5d, prevCIR, peakFlags, trDwellMin, volSurge,
            relDayPct: dayPct, relVwapPct: vwapPct,
            r: rad, held: heldSet.has(sym),
            x: w * 0.5 + Math.cos(ha) * 140,
            y: h * 0.5 + Math.sin(ha) * 140,
            vx: 0, vy: 0,
            px: w * 0.5 + Math.cos(ha) * 140,
            py: h * 0.5 + Math.sin(ha) * 140,
            tx: w * 0.5, ty: h * 0.5,
            ang: ha, phase: hb,
            jx: ((ha / (Math.PI * 2)) - 0.5) * 2,
            jy: ((hb / (Math.PI * 2)) - 0.5) * 2,
            jr: (hb / (Math.PI * 2)),
          };
          st.swarmBySym.set(sym, d);
        } else {
          const burst = (d.ltp > 0 && ltp > 0) ? ((ltp - d.ltp) / d.ltp) * 100 : 0;
          d.prevLtp = d.ltp;
          if (Math.abs(dayPct - d.dayPct) > 0.02 || Math.abs(cir - d.cir) > 0.005) {
            d.prevDayPct = d.dayPct;
            d.prevCir = d.cir;
          }
          d.ltp = ltp;
          d.secIdx = secIdx;
          d.dayPct = dayPct;
          d.cir = cir;
          d.turnCr = turnCr;
          d.burstPct = burst;
          d.velPct = Math.abs(burst) >= 0.15 ? (vel5 + burst * 2) : vel5;
          d.tradeable = !!trd;
          d.bandPct = bandPct;
          d.ucRoom = ucRoom;
          d.vwapPct = vwapPct;
          d.flowImpY = flowImpY;
          d.cometHot = cometHot;
          d.flow5mCr = flow5mCr;
          d.relVol = relVol;
          d.hDriftDayAbs = hDriftDayAbs;
          d.hDriftDayRel = hDriftDayRel;
          d.hDrift30 = hDrift30;
          d.gapPct = gapPct;
          d.sectorPeers = sectorPeers;
          d.ret5d = ret5d;
          d.prevCIR = prevCIR;
          d.peakFlags = peakFlags;
          if (trDwellMin !== null) d.trDwellMin = trDwellMin;
          d.volSurge = volSurge;
          d.r = rad;
          d.held = heldSet.has(sym);
        }
        updateTopRightDwell(d, Date.now());
        nextDots.push(d);
      }
      st.swarmDots = nextDots;
      computeRelativeTapeBaselines();
      recomputeSwarmTargets();
      updateSwarmCountLabel();
      renderCometStrip();
      if (st.swarmColorBy === 'sector') renderSwarmLegend();
      if (st.subView === 'sectors') renderSectorsView();
      if (st.swarmPinSym || st.swarmHoverSym) renderSwarmTooltip(st.swarmPinSym || st.swarmHoverSym);
    } catch (_) { /* ignore transient poll errors */ }
    finally { st.swarmFetching = false; }
  }

  // Unified trail hydration across BOTH Full View & Top-Right so Rockets, Buy Zones, Sell Zones & Chimes match 100%:
  // - ALWAYS hydrate Held ∪ Watchlist ∪ Top-Right ∪ Rockets/Comets (plus ALL visible dots when <= 80 visible), capped at 80 by 5m Flow!
  function hydrateWatchTrails(nowMs, visibleDots) {
    if (st.mode !== 'pond' || st.subView !== 'swarm' || st.activeTab !== 'grid' || document.hidden) return;
    const now = nowMs || Date.now();
    if (!st.swarmDots.length) return;
    const smallSet = Array.isArray(visibleDots) && visibleDots.length > 0 && visibleDots.length <= 80;
    const priority = [];
    const seen = new Set();
    const pushIf = d => {
      if (!d || seen.has(d.sym)) return;
      seen.add(d.sym);
      priority.push(d);
    };
    // 1. Always hydrate Held & Watchlist first (zero hover needed)
    for (let i = 0; i < st.swarmDots.length; i++) {
      const d = st.swarmDots[i];
      if (d && (d.held || st.watchlist.has(d.sym))) pushIf(d);
    }
    // 2. If <= 80 visible dots (e.g. Top-Right / Hot Flow / Watch), hydrate all of them;
    //    otherwise (Full View), hydrate Top-Right & Rocket/Comet visible dots (top 80 by 5m Flow) so Full View == Top-Right 1:1!
    if (smallSet) {
      for (let i = 0; i < visibleDots.length; i++) pushIf(visibleDots[i]);
    } else {
      const candidates = [];
      for (let i = 0; i < st.swarmDots.length; i++) {
        const d = st.swarmDots[i];
        if (!d || seen.has(d.sym)) continue;
        if (!matchesSwarmVisible(d)) continue;
        if (isInTopRight(d) || isRocketOrComet(d)) candidates.push(d);
      }
      candidates.sort((a, b) => (b.flow5mCr || 0) - (a.flow5mCr || 0));
      for (let i = 0; i < candidates.length && priority.length < 80; i++) pushIf(candidates[i]);
    }
    for (let i = 0; i < priority.length; i++) {
      const d = priority[i];
      const trE = d && st.trailCache.get(d.sym);
      if (trE && !trE.loading) appendLiveTrailTip(d, trE, now);
    }
    const hasMissing = priority.some(d => d && !st.trailCache.has(d.sym));
    const cadence = hasMissing ? 1200 : 2000;
    if (now - (st._lastWatchTrailSyncAt || 0) < cadence) return;
    st._lastWatchTrailSyncAt = now;
    let fetched = 0;
    const batchMax = hasMissing ? 10 : 12;
    for (let i = 0; i < priority.length; i++) {
      const d = priority[i];
      const cur = st.trailCache.get(d.sym);
      if (!cur || (!cur.loading && (now - cur.ts) >= 10000)) {
        ensureSwarmTrail(d.sym);
        fetched++;
        if (fetched >= batchMax) break;
      }
    }
  }

  // On-demand full-day harmonic breadcrumb trail fetcher (09:20 -> now, 30s client cache, zero ambient spiderweb!)
  function ensureSwarmTrail(sym) {
    if (!sym) return null;
    const now = Date.now();
    const cur = st.trailCache.get(sym);
    if (cur && (cur.loading || (now - cur.ts) < 10000)) return cur;
    const entry = {
      ts: now, loading: true,
      pts: cur && Array.isArray(cur.pts) ? cur.pts : [],
      prevPts: cur && Array.isArray(cur.prevPts) ? cur.prevPts : [],
      prevDate: cur ? (cur.prevDate || null) : null,
      prevDays: cur && Array.isArray(cur.prevDays) ? cur.prevDays : [],
      buyDate: cur ? (cur.buyDate || null) : null,
      allPts: cur && Array.isArray(cur.allPts) ? cur.allPts : [],
      zPts: cur && Array.isArray(cur.zPts) ? cur.zPts : undefined,
      buys: cur && Array.isArray(cur.buys) ? cur.buys : [],
      sells: cur && Array.isArray(cur.sells) ? cur.sells : [],
      signals: cur && Array.isArray(cur.signals) ? cur.signals : [],
      count: cur && Number.isFinite(cur.count) ? cur.count : null,
      trDwellMin: cur && Number.isFinite(cur.trDwellMin) ? cur.trDwellMin : null,
      trSince: cur ? cur.trSince : null,
      hDriftDayAbs: cur && Number.isFinite(cur.hDriftDayAbs) ? cur.hDriftDayAbs : null,
      hDriftDayRel: cur && Number.isFinite(cur.hDriftDayRel) ? cur.hDriftDayRel : null,
      hDrift30: cur && Number.isFinite(cur.hDrift30) ? cur.hDrift30 : null,
    };
    st.trailCache.set(sym, entry);
    const normPts = arr => Array.isArray(arr)
      ? arr.map(p => (Array.isArray(p)
          ? [Number(p[0]), Number(p[1]), p[2] || '']
          : (p && typeof p === 'object' ? [Number(p.dp != null ? p.dp : p.dayPct), Number(p.cir), p.t || ''] : null)
        )).filter(p => p && Number.isFinite(p[0]) && Number.isFinite(p[1]))
      : [];
    fetch(HELPER + '/api/swarm/trail?sym=' + encodeURIComponent(sym), { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(j => {
        entry.loading = false;
        entry.ts = Date.now();
        if (j && j.ok) {
          if (Array.isArray(j.pts)) entry.pts = j.pts;
          else if (Array.isArray(j.bars)) entry.pts = j.bars.map(b => [b.dayPct, b.cir, b.t || '']);
          entry.prevPts = normPts(j.prevPts);
          entry.prevDate = j.prevDate || null;
          entry.buyDate = j.buyDate || null;
          entry.prevDays = Array.isArray(j.prevDays)
            ? j.prevDays.map(day => ({ date: (day && day.date) || null, pts: normPts(day && day.pts) })).filter(day => day.pts.length >= 2)
            : (entry.prevPts.length >= 2 ? [{ date: entry.prevDate, pts: entry.prevPts }] : []);
          const flat = [];
          for (let di = 0; di < entry.prevDays.length; di++) {
            const dpts = entry.prevDays[di].pts;
            for (let pi = 0; pi < dpts.length; pi++) flat.push(dpts[pi]);
          }
          entry.zPts = bucketTrailPts(entry.pts);
          for (let pi = 0; pi < entry.zPts.length; pi++) flat.push(entry.zPts[pi]);
          entry.allPts = flat;
          if (Array.isArray(j.buys)) entry.buys = j.buys;
          if (Array.isArray(j.sells)) entry.sells = j.sells;
          if (Array.isArray(j.signals)) entry.signals = j.signals;
          if (Number.isFinite(j.count)) entry.count = j.count;
          else if (Array.isArray(j.bars)) entry.count = j.bars.length;
          else if (Array.isArray(j.pts)) entry.count = j.pts.length;
          if (Number.isFinite(j.trDwellMin)) entry.trDwellMin = j.trDwellMin;
          if (j.trSince) entry.trSince = String(j.trSince);
          if (Number.isFinite(j.hDriftDayAbs)) entry.hDriftDayAbs = j.hDriftDayAbs;
          if (Number.isFinite(j.hDriftDayRel)) entry.hDriftDayRel = j.hDriftDayRel;
          if (Number.isFinite(j.hDrift30)) entry.hDrift30 = j.hDrift30;
          if (st.swarmPinSym === sym || st.swarmHoverSym === sym) renderSwarmTooltip(sym);
        }
      })
      .catch(() => { entry.loading = false; });
    return entry;
  }

  function hitTestSwarm(clientX, clientY) {
    const canvas = $('swarmVizCanvas');
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const mx = clientX - rect.left;
    const my = clientY - rect.top;
    const gx = Math.floor(mx / SWARM_CELL);
    const gy = Math.floor(my / SWARM_CELL);
    let best = null, bestD = Infinity;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const bucket = st.swarmGrid.get(((gx + dx) << 16) ^ (gy + dy));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const d = bucket[i];
          const dist = Math.hypot(mx - d.sx, my - d.sy);
          if (dist <= d.sr + 7 && dist < bestD) { best = d.sym; bestD = dist; }
        }
      }
    }
    return best;
  }

  function onSwarmMove(ev) {
    const canvas = $('swarmVizCanvas');
    if (st.crosshairMode && canvas) {
      const rect = canvas.getBoundingClientRect();
      const mx = ev.clientX - rect.left;
      const my = ev.clientY - rect.top;
      const { dp, cir } = fromSwarmScreen(mx, my);
      st.crosshairCursor = { sx: mx, sy: my, dp, cir };
      canvas.style.cursor = 'crosshair';
      return;
    }
    const hit = hitTestSwarm(ev.clientX, ev.clientY);
    if (canvas) canvas.style.cursor = hit ? 'pointer' : 'crosshair';
    if (st.swarmPinSym) return;
    if (hit !== st.swarmHoverSym) {
      st.swarmHoverSym = hit;
      if (hit) renderSwarmTooltip(hit);
      else hideSwarmTooltip();
    }
  }

  function onSwarmClick(ev) {
    if (Date.now() < st.suppressClickUntil) return;
    if (st.crosshairMode) {
      const canvas = $('swarmVizCanvas');
      if (!canvas) return;
      if (ev.shiftKey) {
        st.manualStamps = [];
        saveManualStampsLocal();
        return;
      }
      const rect = canvas.getBoundingClientRect();
      const mx = ev.clientX - rect.left;
      const my = ev.clientY - rect.top;
      // Clicking an existing manual stamp (within 12px) deletes it
      for (let i = st.manualStamps.length - 1; i >= 0; i--) {
        const s = st.manualStamps[i];
        const [sx, sy] = toSwarmTrailScreen(s.dp, s.cir);
        if (Math.hypot(mx - sx, my - sy) <= 12) {
          st.manualStamps.splice(i, 1);
          saveManualStampsLocal();
          return;
        }
      }
      const { dp, cir } = fromSwarmScreen(mx, my);
      const nearDot = (!st.swarmPinSym && !st.swarmHoverSym) ? nearestVisibleDotWithin(mx, my, 120) : null;
      const boundSym = st.swarmPinSym || st.swarmHoverSym || (nearDot ? nearDot.sym : null);
      const boundDot = boundSym ? st.swarmBySym.get(boundSym) : null;
      st.manualStamps.push({
        id: Date.now() + Math.random(),
        dp: Math.round(dp * 100) / 100,
        cir: Math.round(cir * 1000) / 1000,
        sym: boundSym,
        ts: Date.now(),
        _prevDp: boundDot && Number.isFinite(boundDot.dayPct) ? boundDot.dayPct : null,
        _prevCir: boundDot && Number.isFinite(boundDot.cir) ? boundDot.cir : null,
        _hitXAt: 0,
        _hitYAt: 0,
        _chimeAt: 0,
      });
      saveManualStampsLocal();
      return;
    }
    const hit = hitTestSwarm(ev.clientX, ev.clientY);
    if (hit) {
      if (st.swarmSpotlight && st.swarmSpotlight.type === 'sym' && st.swarmSpotlight.value !== hit) {
        st.swarmSpotlight = null;
        renderCometStrip();
      }
      const nextPin = (st.swarmPinSym === hit) ? null : hit;
      if (st.swarmTipDrag && st.swarmTipDrag.sym !== nextPin) st.swarmTipDrag = null;
      st.swarmPinSym = nextPin;
      st.swarmHoverSym = hit;
      if (st.swarmPinSym) renderSwarmTooltip(st.swarmPinSym);
      else hideSwarmTooltip();
    } else {
      if (st.swarmSpotlight) {
        clearSwarmSpotlight();
      } else {
        st.swarmPinSym = null;
        st.swarmHoverSym = null;
        st.swarmTipDrag = null;
        hideSwarmTooltip();
      }
    }
  }

  function hideSwarmTooltip() {
    if (st.miniChartTimer) { clearTimeout(st.miniChartTimer); st.miniChartTimer = null; }
    if (!st.swarmPinSym) st.swarmTipDrag = null;
    const tip = $('swarmTooltip');
    if (tip) tip.classList.add('hidden');
  }

  function fmtFlowRs(rs) {
    if (!fin(rs) || rs <= 0) return '—';
    if (rs >= 1e7) return '₹' + (rs / 1e7).toFixed(2) + ' Cr';
    if (rs >= 1e5) return '₹' + (rs / 1e5).toFixed(1) + 'L';
    return '₹' + Math.round(rs / 1000) + 'K';
  }

  function normalizeBarsTo5m(rawBars, serverTf) {
    const clean = (Array.isArray(rawBars) ? rawBars : []).map(b => [
      String(b[0] || ''),
      Number(b[1]), Number(b[2]), Number(b[3]), Number(b[4]),
      Math.max(0, Number(b[5]) || 0),
      b.length > 6 && Number.isFinite(Number(b[6])) && Number(b[6]) > 0 ? Number(b[6]) : null
    ]).filter(b => Number.isFinite(b[1]) && Number.isFinite(b[2]) && Number.isFinite(b[3]) && Number.isFinite(b[4]) && b[2] >= b[3] && b[4] > 0);
    if (!clean.length) return [];
    // If server already returned 5m bars (tf=5m or >=5m spacing), return directly
    let isAlready5m = serverTf === '5m';
    if (!isAlready5m && clean.length >= 2) {
      const m0 = Number((clean[0][0].split(' ')[1] || '').split(':')[1]);
      const m1 = Number((clean[1][0].split(' ')[1] || '').split(':')[1]);
      if (Number.isFinite(m0) && Number.isFinite(m1) && ((m1 - m0 + 60) % 60) >= 5) isAlready5m = true;
    }
    if (isAlready5m) return clean;
    // Client-side fallback: aggregate finer bars into true 5-minute buckets
    const buckets = new Map();
    for (let i = 0; i < clean.length; i++) {
      const [ts, o, h, l, c, v, vw] = clean[i];
      const parts = ts.split(' ');
      const hm = (parts[1] || '').split(':');
      const hh = hm[0] || '09', mm = Number(hm[1] || 0);
      const bMin = String(Math.floor((Number.isFinite(mm) ? mm : 0) / 5) * 5).padStart(2, '0');
      const key = `${parts[0] || ''} ${hh}:${bMin}`;
      const prev = buckets.get(key);
      if (!prev) {
        buckets.set(key, [key, o, h, l, c, v, vw]);
      } else {
        if (h > prev[2]) prev[2] = h;
        if (l < prev[3]) prev[3] = l;
        prev[4] = c;
        prev[5] += v;
        if (vw != null) prev[6] = vw;
      }
    }
    return [...buckets.values()];
  }

  function ensureMiniChart(sym, immediate) {
    if (!sym) return;
    const cached = st.miniChartCache.get(sym);
    if (cached && (cached.loading || (Date.now() - cached.ts) < 15000)) return;
    const doFetch = () => {
      st.miniChartTimer = null;
      const cur = st.miniChartCache.get(sym);
      if (cur && (cur.loading || (Date.now() - cur.ts) < 15000)) return;
      st.miniChartCache.set(sym, { ts: Date.now(), loading: true, bars: cur ? cur.bars : null, err: false });
      fetch(HELPER + '/api/kite/minute?syms=' + encodeURIComponent(sym) + '&tf=5m', { cache: 'no-store' })
        .then(r => r.json())
        .then(j => {
          const raw = (j && j.ok && j.data && Array.isArray(j.data[sym])) ? j.data[sym] : [];
          const bars = normalizeBarsTo5m(raw, j && j.tf);
          st.miniChartCache.set(sym, { ts: Date.now(), loading: false, bars, err: false });
          if (st.swarmPinSym === sym || st.swarmHoverSym === sym) renderSwarmTooltip(sym);
        })
        .catch(() => {
          st.miniChartCache.set(sym, { ts: Date.now(), loading: false, bars: [], err: true });
          if (st.swarmPinSym === sym || st.swarmHoverSym === sym) renderSwarmTooltip(sym);
        });
    };
    if (st.miniChartTimer) { clearTimeout(st.miniChartTimer); st.miniChartTimer = null; }
    if (immediate) doFetch();
    else st.miniChartTimer = setTimeout(doFetch, 100);
  }

  function renderMiniChartHtml(d, isPinned) {
    if (!d || !d.sym) return { html: '', flow5mRs: null };
    ensureMiniChart(d.sym, isPinned);
    const cached = st.miniChartCache.get(d.sym);
    if (!cached || (cached.loading && !cached.bars)) {
      return {
        html: `<div class="my-1.5 rounded-lg bg-[#060b14] border border-obs-border/70 px-2 py-3 text-center text-[10px] font-mono text-obs-t3">Loading 5m chart…</div>`,
        flow5mRs: null,
      };
    }
    const rawBars = Array.isArray(cached.bars) ? cached.bars : [];
    if (!rawBars.length) {
      return {
        html: `<div class="my-1.5 rounded-lg bg-[#060b14] border border-obs-border/70 px-2 py-2.5 text-center text-[10px] font-mono text-obs-t3">No 5m bars yet for ${esc(d.sym)}</div>`,
        flow5mRs: null,
      };
    }
    // Full NSE session = 75 five-minute bars (09:15–15:30)
    const slice = rawBars.slice(-78).map(b => [b[0], b[1], b[2], b[3], b[4], b[5], b[6]]);
    if (!slice.length) {
      return {
        html: `<div class="my-1.5 rounded-lg bg-[#060b14] border border-obs-border/70 px-2 py-2.5 text-center text-[10px] font-mono text-obs-t3">Awaiting 5m bars…</div>`,
        flow5mRs: null,
      };
    }
    // Anchor rightmost bar to live LTP so chart right-edge matches tick truth
    if (fin(d.ltp) && d.ltp > 0) {
      const last = slice[slice.length - 1];
      last[4] = d.ltp;
      if (d.ltp > last[2]) last[2] = d.ltp;
      if (d.ltp < last[3]) last[3] = d.ltp;
    }

    const W = 250, H = 84, padL = 3, padR = 4, priceTop = 4, priceBot = 63, volTop = 66, volBot = 82;
    const n = slice.length;
    const barOpen = slice[0][1];
    let barHigh = -Infinity, barLow = Infinity, maxVol = 0;
    let cumPV = 0, cumV = 0;
    const vwapSeries = new Array(n);
    for (let i = 0; i < n; i++) {
      const [, o, h, l, c, v, srvVwap] = slice[i];
      if (h > barHigh) barHigh = h;
      if (l < barLow) barLow = l;
      if (v > maxVol) maxVol = v;
      const tp = (h + l + c) / 3;
      const wv = v > 0 ? v : 1;
      cumPV += tp * wv;
      cumV += wv;
      vwapSeries[i] = (fin(srvVwap) && srvVwap > 0) ? srvVwap : (cumPV / cumV);
    }

    // Latest active 5m bar traded value (fallback to prior completed 5m bar if current bar has 0 vol at minute open)
    const lastB = slice[n - 1];
    const prevB = n >= 2 ? slice[n - 2] : null;
    const flow5mRs = (lastB[5] > 0) ? (lastB[4] * lastB[5]) : ((prevB && prevB[5] > 0) ? (prevB[4] * prevB[5]) : null);

    const prevClose = (fin(d.ltp) && fin(d.dayPct) && Math.abs(1 + d.dayPct / 100) > 0.01)
      ? d.ltp / (1 + d.dayPct / 100)
      : null;

    let minP = barLow, maxP = barHigh;
    for (let i = 0; i < n; i++) {
      if (vwapSeries[i] < minP) minP = vwapSeries[i];
      if (vwapSeries[i] > maxP) maxP = vwapSeries[i];
    }
    const barSpan = Math.max(barHigh - barLow, barHigh * 0.002, 0.05);
    const showPrevClose = prevClose != null && prevClose >= (barLow - barSpan * 0.45) && prevClose <= (barHigh + barSpan * 0.45);
    if (showPrevClose) {
      if (prevClose < minP) minP = prevClose;
      if (prevClose > maxP) maxP = prevClose;
    }
    const padP = Math.max((maxP - minP) * 0.08, maxP * 0.0005, 0.02);
    minP -= padP;
    maxP += padP;
    const spanP = Math.max(1e-6, maxP - minP);

    const xStep = (W - padL - padR) / Math.max(1, n);
    const bodyW = Math.max(1.5, Math.min(5.2, xStep * 0.66));
    const xAt = i => padL + (i + 0.5) * xStep;
    const yAt = p => priceTop + ((maxP - p) / spanP) * (priceBot - priceTop);

    let prevCloseLine = '';
    if (showPrevClose) {
      const yp = yAt(prevClose).toFixed(1);
      prevCloseLine = `<line x1="${padL}" y1="${yp}" x2="${W - padR}" y2="${yp}" stroke="#94a3b8" stroke-opacity="0.48" stroke-width="1" stroke-dasharray="2,2" />`;
    }

    let volSvg = '';
    let candlesSvg = '';
    const vwapPts = [];
    for (let i = 0; i < n; i++) {
      const [, o, h, l, c, v] = slice[i];
      const cx = xAt(i);
      const up = c >= o;
      const clr = up ? '#34d399' : '#f87171';
      // 5m volume bar
      if (maxVol > 0 && v > 0) {
        const vh = Math.max(1, (v / maxVol) * (volBot - volTop));
        volSvg += `<rect x="${(cx - bodyW * 0.5).toFixed(1)}" y="${(volBot - vh).toFixed(1)}" width="${bodyW.toFixed(1)}" height="${vh.toFixed(1)}" fill="${up ? 'rgba(52,211,153,0.34)' : 'rgba(248,113,113,0.34)'}" />`;
      }
      // 5m candlestick wick + body
      const yh = yAt(h), yl = yAt(l), yo = yAt(o), yc = yAt(c);
      const bt = Math.min(yo, yc), bh = Math.max(1.2, Math.abs(yc - yo));
      candlesSvg += `<line x1="${cx.toFixed(1)}" y1="${yh.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${yl.toFixed(1)}" stroke="${clr}" stroke-width="1" stroke-opacity="0.85" />`;
      candlesSvg += `<rect x="${(cx - bodyW * 0.5).toFixed(1)}" y="${bt.toFixed(1)}" width="${bodyW.toFixed(1)}" height="${bh.toFixed(1)}" fill="${clr}" rx="0.4" />`;
      vwapPts.push(`${cx.toFixed(1)},${yAt(vwapSeries[i]).toFixed(1)}`);
    }

    const lastCx = xAt(n - 1).toFixed(1);
    const lastCy = yAt(slice[n - 1][4]).toFixed(1);
    const t0 = (slice[0][0].split(' ')[1] || '').slice(0, 5);
    const t1 = (slice[n - 1][0].split(' ')[1] || '').slice(0, 5);
    const fmtP = p => p >= 1000 ? p.toFixed(0) : p.toFixed(1);

    return {
      flow5mRs,
      html: `
        <div class="my-1.5 rounded-lg bg-[#060b14] border border-obs-border/70 p-1.5">
          <div class="flex items-center justify-between text-[9px] font-mono text-obs-t3 mb-1 leading-none">
            <span>5m (${n}b${t0 && t1 ? ` · ${t0}–${t1}` : ''})</span>
            <span class="text-obs-t2">O ${fmtP(barOpen)} · H <span class="text-emerald-300">${fmtP(barHigh)}</span> · L <span class="text-red-300">${fmtP(barLow)}</span></span>
          </div>
          <svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" class="block w-full h-[84px] overflow-visible">
            ${prevCloseLine}
            <line x1="${padL}" y1="${volTop - 1}" x2="${W - padR}" y2="${volTop - 1}" stroke="#1e293b" stroke-width="0.8" />
            ${volSvg}
            ${candlesSvg}
            <polyline points="${vwapPts.join(' ')}" fill="none" stroke="#fbbf24" stroke-width="1.2" stroke-dasharray="3,2" stroke-opacity="0.92" />
            <circle cx="${lastCx}" cy="${lastCy}" r="2.2" fill="#ffffff" />
          </svg>
          <div class="flex items-center justify-between text-[8.5px] font-mono text-obs-t3 mt-0.5 leading-none">
            <span><span class="text-amber-300">---</span> VWAP</span>
            <span>${showPrevClose ? '<span class="text-slate-400">···</span> Prev Close' : (prevClose != null ? `Prev ₹${fmtP(prevClose)}` : '')}</span>
          </div>
        </div>
      `,
    };
  }

  function fmtCompactQty(n) {
    if (!fin(n)) return '—';
    const abs = Math.abs(n);
    if (abs >= 1e5) return (n / 1e5).toFixed(2).replace(/\.?0+$/, '') + 'L';
    if (abs >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'k';
    return String(Math.round(n));
  }

  function fetchMicroRead(sym) {
    if (!sym) return null;
    const now = Date.now();
    const cached = st.microMap.get(sym);
    if (cached && (cached.loading || (now - cached.ts) < 10000)) return cached;
    const entry = { ts: now, loading: true, data: cached ? cached.data : null };
    st.microMap.set(sym, entry);
    fetch(HELPER + '/api/swarm/micro?sym=' + encodeURIComponent(sym), { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(j => {
        entry.loading = false;
        entry.ts = Date.now();
        if (j && j.ok) entry.data = j;
        if (st.swarmPinSym === sym) renderSwarmTooltip(sym);
      })
      .catch(() => { entry.loading = false; });
    return entry;
  }

  function pollHeldMicro(nowMs) {
    if (st.mode !== 'pond' || st.subView !== 'swarm' || st.activeTab !== 'grid' || document.hidden) return;
    if (st._heldMicroFetching) return;
    const now = nowMs || Date.now();
    if (now - (st._lastHeldMicroAt || 0) < 5000) return;
    if (getHeldSymSet().size === 0) return;
    st._lastHeldMicroAt = now;
    st._heldMicroFetching = true;
    fetch(HELPER + '/api/swarm/held-micro', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(j => {
        if (!j || !j.ok) return;
        const tsNow = Date.now();
        let touchedPin = false;
        const ingestItem = (symKey, item) => {
          const sym = String((item && item.sym) || symKey || '').trim().toUpperCase();
          if (!sym || !item || typeof item !== 'object') return;
          st.microMap.set(sym, { ts: tsNow, loading: false, data: item });
          if (st.swarmPinSym === sym) touchedPin = true;
        };
        if (Array.isArray(j.items)) {
          for (let i = 0; i < j.items.length; i++) ingestItem(null, j.items[i]);
        } else if (j.bySym && typeof j.bySym === 'object') {
          for (const k of Object.keys(j.bySym)) ingestItem(k, j.bySym[k]);
        } else if (j.data && typeof j.data === 'object') {
          if (Array.isArray(j.data)) {
            for (let i = 0; i < j.data.length; i++) ingestItem(null, j.data[i]);
          } else {
            for (const k of Object.keys(j.data)) ingestItem(k, j.data[k]);
          }
        }
        if (touchedPin && st.swarmPinSym) renderSwarmTooltip(st.swarmPinSym);
      })
      .catch(() => {})
      .finally(() => { st._heldMicroFetching = false; });
  }

  function renderMicroRows(d, isPinned) {
    if (!isPinned || !d) return '';
    const entry = fetchMicroRead(d.sym);
    const m = entry && entry.data;
    if (!m) return '';
    const barCnt = fin(m.barsCount) ? m.barsCount : (fin(m.bars) ? m.bars : (fin(m.barCount) ? m.barCount : null));
    if (m.insufficientBars === true || (barCnt !== null && barCnt < 5)) return '';

    // Row 1: 1m Tape (<STRUCTURE> · Book <ratio>x)
    const structRaw = String(m.structure || m.pattern || 'CHOP').trim().toUpperCase();
    const structDisp = structRaw.replace(/_/g, ' ');
    const structCls = /HIGHER|BREAK|UPTREND|BULL/.test(structRaw)
      ? 'text-emerald-300'
      : /LOWER|FADE|FADING|PULLBACK|BEAR/.test(structRaw)
        ? 'text-amber-300'
        : /FLAG|COIL|TIGHT/.test(structRaw)
          ? 'text-cyan-200'
          : 'text-slate-300';
    const bk = (m.book && typeof m.book === 'object') ? m.book : null;
    const bidQ = (bk && fin(bk.totalBuyQty)) ? bk.totalBuyQty : (fin(m.bidQty) ? m.bidQty : null);
    const askQ = (bk && fin(bk.totalSellQty)) ? bk.totalSellQty : (fin(m.askQty) ? m.askQty : null);
    const ratio = (bk && fin(bk.ratio)) ? bk.ratio : (fin(m.bookRatio) ? m.bookRatio : (bidQ !== null && askQ > 0 ? bidQ / askQ : null));
    const bookCls = ratio !== null ? (ratio >= 1.2 ? 'text-emerald-300' : ratio <= 0.8 ? 'text-rose-300' : 'text-obs-t1') : 'text-obs-t2';
    const bookTxt = ratio !== null ? ` · <span class="${bookCls}">Book ${ratio.toFixed(1)}x</span>` : '';

    // Row 2: Cut < ₹<inval> (-₹<loss>) · Lid ₹<lid>
    const zn = (m.zones && typeof m.zones === 'object') ? m.zones : null;
    const cutPx = (zn && fin(zn.invalPx)) ? zn.invalPx : (fin(m.cutPx) ? m.cutPx : null);
    const lidPx = (zn && fin(zn.lidPx)) ? zn.lidPx : (fin(m.lidPx) ? m.lidPx : null);
    let scratchHtml = '';
    if (d.held && cutPx !== null) {
      let scratchRs = (zn && fin(zn.invalLossRs)) ? zn.invalLossRs : null;
      if (scratchRs === null) {
        const hr = st.bySym.get(d.sym);
        const avg = hr ? (hr.avgCost || parseAvgCost(hr)) : 0;
        const qty = hr && fin(hr.qty) ? hr.qty : 0;
        if (avg > 0 && qty > 0) scratchRs = (cutPx - avg) * qty;
      }
      if (scratchRs !== null) {
        const scCls = scratchRs >= 0 ? 'text-emerald-300' : 'text-rose-300';
        scratchHtml = ` <span class="${scCls}">(${scratchRs >= 0 ? '+' : '-'}₹${inr(Math.abs(scratchRs))})</span>`;
      }
    }
    const cutPart = cutPx !== null ? `<span class="text-rose-300">&lt;₹${cutPx.toFixed(1)}</span>${scratchHtml}` : '';
    const lidPart = lidPx !== null ? `Lid <span class="text-emerald-300">₹${lidPx.toFixed(1)}</span>` : '';
    const row2Val = [cutPart, lidPart].filter(Boolean).join(' · ');

    return `<div class="text-obs-t3">1m Tape</div><div class="text-right font-semibold text-[10px] leading-tight"><span class="${structCls}">${esc(structDisp)}</span>${bookTxt}</div>` +
      (row2Val ? `<div class="text-obs-t3">Cut / Lid</div><div class="text-right font-semibold text-[10px] leading-tight">${row2Val}</div>` : '');
  }

  function computeQuadBudget(tr, micro) {
    const qb = micro && micro.quadBudget && typeof micro.quadBudget === 'object' ? micro.quadBudget : null;
    if (qb) {
      const ur = fin(qb.urPct) ? qb.urPct : (fin(qb.ur) ? qb.ur : null);
      const br = fin(qb.brPct) ? qb.brPct : (fin(qb.br) ? qb.br : null);
      const ul = fin(qb.ulPct) ? qb.ulPct : (fin(qb.ul) ? qb.ul : null);
      const bl = fin(qb.blPct) ? qb.blPct : (fin(qb.bl) ? qb.bl : null);
      if (ur !== null && br !== null && ul !== null && bl !== null) {
        const urPct = Math.max(0, Math.min(100, Math.round(ur)));
        const brPct = Math.max(0, Math.min(100, Math.round(br)));
        const ulPct = Math.max(0, Math.min(100, Math.round(ul)));
        const blPct = Math.max(0, Math.min(100, Math.round(bl)));
        const neverBl = typeof qb.neverBl === 'boolean' ? qb.neverBl : (blPct === 0);
        return { urPct, brPct, ulPct, blPct, neverBl };
      }
    }
    const pts = trailZonePts(tr);
    if (!pts || !pts.length) return null;
    let urC = 0, brC = 0, ulC = 0, blC = 0, tot = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (!p || !fin(p[0]) || !fin(p[1])) continue;
      tot++;
      if (p[0] > 0 && p[1] >= 0.5) urC++;
      else if (p[0] > 0) brC++;
      else if (p[1] >= 0.5) ulC++;
      else blC++;
    }
    if (!tot) return null;
    return {
      urPct: Math.round((urC / tot) * 100),
      brPct: Math.round((brC / tot) * 100),
      ulPct: Math.round((ulC / tot) * 100),
      blPct: Math.round((blC / tot) * 100),
      neverBl: blC === 0,
    };
  }

  function renderQuadBudgetRow(tr, micro) {
    const qb = computeQuadBudget(tr, micro);
    if (!qb) return '';
    const badgeHtml = (qb.urPct >= 60 && qb.neverBl)
      ? '<span class="ml-1 px-1 py-0.2 rounded text-[8.5px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-400/50">UR RESIDENT</span>'
      : qb.neverBl
        ? '<span class="ml-1 px-1 py-0.2 rounded text-[8.5px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-400/50">BL 0%</span>'
        : '';
    return `<div class="text-obs-t3">Quad Time</div><div class="text-right space-y-0.5">
      <div class="h-1.5 w-full rounded-full overflow-hidden flex bg-slate-800/80" title="UR ${qb.urPct}% · BR ${qb.brPct}% · UL ${qb.ulPct}% · BL ${qb.blPct}%">
        ${qb.urPct > 0 ? `<div class="bg-emerald-400 h-full" style="width:${qb.urPct}%"></div>` : ''}
        ${qb.brPct > 0 ? `<div class="bg-amber-400 h-full" style="width:${qb.brPct}%"></div>` : ''}
        ${qb.ulPct > 0 ? `<div class="bg-sky-400 h-full" style="width:${qb.ulPct}%"></div>` : ''}
        ${qb.blPct > 0 ? `<div class="bg-rose-400 h-full" style="width:${qb.blPct}%"></div>` : ''}
      </div>
      <div class="text-[9.5px] leading-none text-obs-t2">UR <span class="text-emerald-300 font-semibold">${qb.urPct}%</span> · BL <span class="${qb.blPct === 0 ? 'text-emerald-300 font-semibold' : 'text-rose-300'}">${qb.blPct}%</span>${badgeHtml}</div>
    </div>`;
  }

  function renderSwarmTooltip(sym) {
    const tip = $('swarmTooltip');
    const d = st.swarmBySym.get(sym);
    if (!tip || !d) { hideSwarmTooltip(); return; }
    const sec = st.swarmSectors[d.secIdx] || 'Other';
    const symSafe = d.sym.replace(/[^A-Z0-9._&-]/gi, '');
    const tvUrl = `https://in.tradingview.com/chart/?symbol=NSE%3A${encodeURIComponent(d.sym)}`;
    const dayCls = d.dayPct >= 0 ? 'text-emerald-400' : 'text-red-400';
    const velCls = d.velPct >= 0.3 ? 'text-cyan-300' : d.velPct <= -0.3 ? 'text-red-300' : 'text-obs-t2';
    const isPinned = st.swarmPinSym === d.sym;
    const watched = st.watchlist.has(d.sym);
    const watchBtnCls = watched
      ? 'px-1.5 py-0.5 rounded text-[9.5px] font-semibold bg-sky-500/25 text-sky-200 border border-sky-400/60 cursor-pointer transition-all'
      : 'px-1.5 py-0.5 rounded text-[9.5px] font-semibold bg-obs-bg text-obs-t3 border border-obs-border hover:text-sky-200 hover:border-sky-400/50 cursor-pointer transition-all';
    const trailEntry = ensureSwarmTrail(d.sym);
    const chartRes = renderMiniChartHtml(d, isPinned);
    const flow5mStr = (fin(d.flow5mCr) && d.flow5mCr > 0) ? fmtFlowRs(d.flow5mCr * 1e7) : fmtFlowRs(chartRes.flow5mRs);
    const isRel = st.swarmScaleMode === 'rel';
    const vwapSide = (d.vwapPct >= 0) ? 'Above' : 'Below';
    let hDrift = activeHDrift(d);
    if (Math.abs(hDrift) < 0.005 && trailEntry) {
      const srvDrift = isRel ? trailEntry.hDriftDayRel : trailEntry.hDriftDayAbs;
      if (Number.isFinite(srvDrift) && Math.abs(srvDrift) >= 0.005) hDrift = srvDrift;
    }
    const h30 = Number.isFinite(d.hDrift30) && Math.abs(d.hDrift30) >= 0.005
      ? d.hDrift30
      : (trailEntry && Number.isFinite(trailEntry.hDrift30) ? trailEntry.hDrift30 : 0);
    const istNow = new Date(Date.now() + 19800000);
    const istMins = istNow.getUTCHours() * 60 + istNow.getUTCMinutes();
    const trailBars = trailEntry && Number.isFinite(trailEntry.count)
      ? trailEntry.count
      : (trailEntry && Array.isArray(trailEntry.pts) ? trailEntry.pts.length : null);
    const driftWarming = Math.abs(hDrift) < 0.005 && (
      (trailBars !== null && trailBars < 3) ||
      (!st.frozenClose && istMins >= 540 && istMins < 575)
    );
    const driftSigned = (hDrift >= 0 ? '+' : '') + hDrift.toFixed(2);
    const driftLbl = driftWarming
      ? '<span class="text-obs-t3">Warming…</span>'
      : hDrift >= 0.45
        ? `<span class="text-emerald-300">↗ Rocket (${driftSigned})</span>`
        : hDrift <= -0.45
          ? `<span class="text-red-300">↙ Bleed (${driftSigned})</span>`
          : `<span class="text-obs-t2">↔ Chop (${driftSigned})</span>`;
    const inflectHtml = driftWarming ? '' : ((hDrift >= 0.45 && h30 <= -0.35)
      ? ' <span class="px-1 py-0.5 rounded text-[9px] bg-amber-500/20 text-amber-300 border border-amber-400/40">⚠ Fading</span>'
      : (hDrift <= -0.45 && h30 >= 0.35)
        ? ' <span class="px-1 py-0.5 rounded text-[9px] bg-cyan-500/20 text-cyan-200 border border-cyan-400/40">↺ Turning</span>'
        : '');
    // Top-Right Dwell (cumulative minutes spent in Top-Right through the day): prefer server trDwellMin/trSince, fallback to cumulative trail/live tracker
    const inTR = isInTopRight(d);
    let trDwellHtml = '<span class="text-obs-t3">—</span>';
    const srvDwell = (Number.isFinite(d.trDwellMin) ? d.trDwellMin : (trailEntry && Number.isFinite(trailEntry.trDwellMin) ? trailEntry.trDwellMin : null));
    const rawSince = d.trSince || (trailEntry && trailEntry.trSince) || '';
    const srvFirst = (typeof rawSince === 'number' || /^\d{10,}$/.test(String(rawSince).trim()))
      ? (Number(rawSince) > 0 ? istHHMM(Number(rawSince)) : '')
      : String(rawSince);
    const dwellCls = inTR ? 'text-emerald-300 font-semibold' : 'text-sky-300/80 font-semibold';
    if (srvDwell !== null) {
      if (srvDwell > 0) {
        const mTxt = Math.round(srvDwell) + 'm';
        trDwellHtml = `<span class="${dwellCls}">${mTxt}${srvFirst ? ` <span class="text-obs-t3 font-normal">(1st ${esc(srvFirst)})</span>` : ''}</span>`;
      } else if (inTR) {
        const firstFb = srvFirst || (d._trFirstMs ? istHHMM(d._trFirstMs) : istHHMM(Date.now()));
        trDwellHtml = `<span class="text-emerald-300 font-semibold">&lt;1m <span class="text-obs-t3 font-normal">(1st ${esc(firstFb)})</span></span>`;
      }
    } else {
      let firstTxt = '';
      let barDwellMin = 0;
      const pts = trailZonePts(trailEntry);
      if (pts && pts.length) {
        let trBars = 0;
        for (let i = 0; i < pts.length; i++) {
          const p = pts[i];
          if (p && Number(p[0]) > 0 && Number(p[1]) >= 0.75) {
            trBars++;
            if (!firstTxt && p[2]) firstTxt = String(p[2]).slice(0, 5);
          }
        }
        barDwellMin = trBars * 5;
      }
      const liveDwellMin = d._trCumMs ? Math.floor(d._trCumMs / 60000) : 0;
      if (!firstTxt && d._trFirstMs) firstTxt = istHHMM(d._trFirstMs);
      const cumMin = Math.max(barDwellMin, liveDwellMin);
      if (cumMin > 0) {
        trDwellHtml = `<span class="${dwellCls}">${cumMin}m${firstTxt ? ` <span class="text-obs-t3 font-normal">(1st ${esc(firstTxt)})</span>` : ''}</span>`;
      } else if (inTR) {
        const firstFb = firstTxt || istHHMM(Date.now());
        trDwellHtml = `<span class="text-emerald-300 font-semibold">&lt;1m <span class="text-obs-t3 font-normal">(1st ${esc(firstFb)})</span></span>`;
      }
    }
    const relRowHtml = isRel
      ? `<div class="text-obs-t3">vs Tape Median</div><div class="text-right font-semibold text-sky-300">${pctStr(d.relDayPct)}</div>
         <div class="text-obs-t3">vs VWAP</div><div class="text-right font-semibold ${d.vwapPct >= 0 ? 'text-emerald-300' : 'text-amber-300'}">${pctStr(d.vwapPct)} (${vwapSide})</div>
         <div class="text-obs-t3">Day Drift</div><div class="text-right font-semibold">${driftLbl}${inflectHtml}</div>`
      : `<div class="text-obs-t3">vs VWAP</div><div class="text-right font-semibold ${d.vwapPct >= 0 ? 'text-emerald-300' : 'text-amber-300'}">${pctStr(d.vwapPct)} (${vwapSide})</div>
         <div class="text-obs-t3">Day Drift</div><div class="text-right font-semibold">${driftLbl}${inflectHtml}</div>`;
    const trapInfo = getTrapInfo(d);
    const szBz = (d.held && trailEntry && Array.isArray(trailEntry.pts) && trailEntry.pts.length >= 2)
      ? getCachedTrailBuyZone(d, trailEntry, Date.now())
      : null;
    const sellZoneInfo = d.held ? evalHeldSellZoneHit(d, szBz, Date.now()) : { active: false, reason: '' };
    // Sir 1 Jan 2027: UC/LC circuit band in hover/pinned card (client-only, derived from SSE bandPct + ltp/dayPct; never NaN, hidden if unknown)
    let circuitRowHtml = '';
    if (d.bandPct === 0) {
      circuitRowHtml = `<div class="text-obs-t3">Circuit</div><div class="text-right text-obs-t2">No Band</div>`;
    } else if (fin(d.bandPct) && d.bandPct > 0 && d.bandPct < 100 && fin(d.ltp) && d.ltp > 0 && fin(d.dayPct) && (1 + d.dayPct / 100) > 0.01) {
      const pc = d.ltp / (1 + d.dayPct / 100);
      const ucPx = Math.round(pc * (1 + d.bandPct / 100) * 20) / 20;
      const lcPx = Math.round(pc * (1 - d.bandPct / 100) * 20) / 20;
      if (fin(ucPx) && fin(lcPx) && ucPx > 0 && lcPx > 0) {
        const ucDist = ((ucPx - d.ltp) / d.ltp) * 100;
        const lcDist = ((lcPx - d.ltp) / d.ltp) * 100;
        const ucLocked = ucDist <= 0.05;
        const lcLocked = lcDist >= -0.05;
        const lockTag = ucLocked
          ? ' <span class="px-1 rounded bg-rose-500/25 border border-rose-400/60 text-rose-200 font-bold">UC-LOCKED</span>'
          : (lcLocked ? ' <span class="px-1 rounded bg-sky-500/25 border border-sky-400/60 text-sky-200 font-bold">LC-LOCKED</span>' : '');
        circuitRowHtml = `<div class="text-obs-t3">Circuit ${d.bandPct}%</div><div class="text-right text-obs-t1">UC ₹${ucPx.toFixed(2)} <span class="text-emerald-300">(+${Math.max(0, ucDist).toFixed(2)}%)</span> · LC ₹${lcPx.toFixed(2)} <span class="text-rose-300">(−${Math.abs(Math.min(0, lcDist)).toFixed(2)}%)</span>${lockTag}</div>`;
      }
    }
    const peersCnt = Number.isFinite(d.sectorPeers) ? Math.max(0, Math.round(d.sectorPeers)) : 0;
    const peersHtml = peersCnt >= 2
      ? `<span class="text-emerald-300 font-semibold">${peersCnt}▲ surging</span>`
      : `<span class="text-obs-t3">${peersCnt === 1 ? '1 Solo' : '0 Solo'}</span>`;
    const hasRet5d = Number.isFinite(d.ret5d) && d.ret5d > -900;
    const hasPrevCir = Number.isFinite(d.prevCIR) && d.prevCIR >= 0;
    const is5dScar = hasRet5d && hasPrevCir && d.ret5d <= -10 && d.prevCIR <= 20;
    const ctxParts = [];
    if (hasRet5d) ctxParts.push(`<span class="${is5dScar ? 'text-rose-400 font-bold' : (d.ret5d >= 0 ? 'text-emerald-300' : 'text-red-300')}">${pctStr(d.ret5d)}</span>`);
    if (hasPrevCir) ctxParts.push(`<span class="${is5dScar ? 'text-rose-300 font-bold' : 'text-obs-t1'}">${Math.round(d.prevCIR)}%</span>`);
    const scarBadge = is5dScar
      ? ' <span class="inline-block whitespace-nowrap px-1 py-0.5 rounded text-[9px] font-bold bg-rose-500/25 text-rose-300 border border-rose-400/60">⚠ 5D SCAR</span>'
      : '';
    const wMetaTip = watched ? getTodayWatchMeta(d.sym) : null;
    let watchSinceRowHtml = '';
    if (wMetaTip && wMetaTip.t) {
      const hasMove = Number.isFinite(wMetaTip.px) && wMetaTip.px > 0 && Number.isFinite(d.ltp) && d.ltp > 0;
      const movePct = hasMove ? ((d.ltp - wMetaTip.px) / wMetaTip.px) * 100 : null;
      const moveHtml = movePct !== null
        ? ` <span class="${movePct >= 0 ? 'text-emerald-300' : 'text-rose-400'} font-bold">(${pctStr(movePct)})</span>`
        : '';
      watchSinceRowHtml = `<div class="text-sky-300">Watched Since</div><div class="text-right font-semibold text-obs-t1">★ ${esc(wMetaTip.t)}${moveHtml}</div>`;
    }
    const ctx5dRowHtml = ctxParts.length
      ? `<div class="${is5dScar ? 'text-rose-300 font-semibold' : 'text-obs-t3'}">5D / PrevCIR</div><div class="text-right font-semibold">${ctxParts.join(' <span class="text-obs-t3">·</span> ')}${scarBadge}</div>`
      : '';
    const l5Info = st.l5Map.get(d.sym);
    let l5HoverRowHtml = '';
    if (!isPinned && l5Info && (fin(l5Info.spreadPct) || l5Info.l5State)) {
      const sp = fin(l5Info.spreadPct) ? l5Info.spreadPct : null;
      const stTxt = String(l5Info.l5State || '').trim().toUpperCase();
      const isBad = (sp !== null && sp > 0.35) || stTxt === 'THIN' || stTxt === 'WIDE';
      const isWarn = !isBad && ((sp !== null && sp > 0.15) || stTxt === 'SOFT');
      const l5Cls = isBad ? 'text-red-300 font-semibold' : isWarn ? 'text-amber-300 font-semibold' : 'text-emerald-300 font-semibold';
      const l5Parts = [];
      if (sp !== null) l5Parts.push(sp.toFixed(2) + '%');
      if (stTxt) l5Parts.push(esc(stTxt));
      l5HoverRowHtml = `<div class="text-obs-t3">Spread / L5</div><div class="text-right ${l5Cls}">${l5Parts.join(' · ')}${isBad ? ' ⚠' : ''}</div>`;
    }
    let trailGttRowHtml = '';
    if (d.held) {
      const heldRow = st.bySym.get(d.sym);
      const avg = heldRow ? (heldRow.avgCost || parseAvgCost(heldRow)) : 0;
      if (avg > 0 && fin(d.ltp)) {
        const gtt = getLiveGttParams();
        const retPct = ((d.ltp / avg) - 1) * 100;
        const armPct = gtt.armPct;
        const trailPct = gtt.trailPct;
        const slPct = fin(heldRow.slPx) ? ((heldRow.slPx / avg) - 1) * 100 : (fin(heldRow.slPct) ? heldRow.slPct : null);
        if (slPct !== null && slPct >= 0) {
          trailGttRowHtml = `<div class="text-obs-t3">Trail GTT (-${trailPct.toFixed(2)}%)</div><div class="text-right font-semibold text-emerald-300">ARMED${fin(heldRow.slPx) ? ' ₹' + heldRow.slPx.toFixed(2) : ''}</div>`;
        } else if (retPct >= armPct) {
          trailGttRowHtml = `<div class="text-obs-t3">Trail GTT (-${trailPct.toFixed(2)}%)</div><div class="text-right font-semibold text-emerald-300">ARM READY (${pctStr(retPct)})</div>`;
        } else {
          const armPx = avg * (1 + armPct / 100);
          trailGttRowHtml = `<div class="text-obs-t3">GTT Arm (+${armPct.toFixed(2)}% / -${trailPct.toFixed(2)}%)</div><div class="text-right font-semibold text-cyan-300">+${(armPct - retPct).toFixed(2)}% (₹${armPx.toFixed(2)})</div>`;
        }
      }
    }
    tip.innerHTML = `
      <div id="swarmTooltipDragHandle" class="flex items-start justify-between gap-2 mb-1 ${isPinned ? 'cursor-move select-none' : ''}"${isPinned ? ' title="Drag to move card"' : ''}>
        <div>
          <div class="flex items-center gap-1.5 flex-wrap">
            <span class="text-sm font-bold text-obs-t1">${esc(d.sym)}</span>
            <button type="button" onclick="window.RSPond.toggleWatchlist('${jsAttr(d.sym)}',event)" title="${watched ? 'Remove from Swarm Watchlist' : 'Add to Swarm Watchlist'}" class="${watchBtnCls}">${watched ? '★ Watching' : '★ Watch'}</button>
            ${d.held ? '<span class="px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-500/20 text-amber-300 border border-amber-400/50">HELD</span>' : ''}
            ${st.cometAtBySym.has(d.sym) ? '<span class="px-1.5 py-0.5 rounded text-[9px] font-bold bg-cyan-500/20 text-cyan-200 border border-cyan-400/50">🚀 ROCKET</span>' : ''}
            ${trapInfo ? `<span class="px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-500/20 text-amber-300 border border-amber-400/50">${esc(trapInfo.label)}</span>` : ''}
          </div>
          ${sellZoneInfo.active ? `<div class="mt-0.5"><span class="px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-red-500/25 text-red-200 border border-red-400/60">🔴 SELL ZONE: ${esc(sellZoneInfo.reason)}</span></div>` : ''}
          <button type="button" onclick="window.RSPond.setSectorFilter('${jsAttr(sec)}',null)" title="Filter ${esc(sec)} in Universe Swarm" class="text-[10px] text-obs-t3 hover:text-cyan-300 hover:underline truncate max-w-[175px] block text-left cursor-pointer">${esc(sec)} ↗</button>
        </div>
        <div class="flex items-center gap-1">
          <button type="button" onclick="if(typeof kiteOpen==='function')kiteOpen('${symSafe}')" title="Open in Zerodha Kite" class="w-6 h-6 rounded text-[10px] font-bold bg-orange-500/20 text-orange-300 border border-orange-500/40 cursor-pointer">Z</button>
          <a href="${tvUrl}" target="_blank" rel="noopener noreferrer" title="Open in TradingView" class="w-6 h-6 rounded text-[10px] font-bold bg-blue-500/20 text-blue-300 border border-blue-500/40 inline-flex items-center justify-center">T</a>
          ${st.swarmPinSym ? `<button type="button" onclick="window.RSPond.unpinSwarm()" class="w-6 h-6 rounded text-xs text-obs-t3 hover:text-obs-t1 cursor-pointer">&times;</button>` : ''}
        </div>
      </div>
      ${d.held ? `<div class="mb-1 flex items-center gap-1.5 flex-wrap">
        <button type="button" onclick="window.RSPond.setSubView('runway')" class="px-1.5 py-0.5 rounded border border-amber-400/40 bg-amber-500/10 hover:bg-amber-500/20 text-[9.5px] text-amber-200 cursor-pointer" title="Open in Holdings Runway">🛫 Runway</button>
      </div>` : ''}
      ${chartRes.html}
      <div class="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
        <div class="text-obs-t3">LTP</div><div class="text-right font-semibold text-obs-t1">₹${d.ltp.toFixed(2)}</div>
        <div class="text-obs-t3">Day %</div><div class="text-right font-semibold ${dayCls}">${pctStr(d.dayPct)}</div>
        ${relRowHtml}
        <div class="text-obs-t3">Velocity (5m)</div><div class="text-right font-semibold ${velCls}">${pctStr(d.velPct)}</div>
        <div class="text-obs-t3">Flow (5m)</div><div class="text-right font-semibold text-cyan-200">${flow5mStr}</div>
        ${l5HoverRowHtml}
        ${trailGttRowHtml}
        ${renderMicroRows(d, isPinned)}
        <div class="text-obs-t3">Day Range (CIR)</div><div class="text-right text-obs-t1">${Math.round(d.cir * 100)}%</div>
        <div class="text-obs-t3">Top-Right Dwell</div><div class="text-right">${trDwellHtml}</div>
        ${renderQuadBudgetRow(trailEntry, st.microMap.get(d.sym)?.data)}
        ${watchSinceRowHtml}
        <div class="text-obs-t3">Sector Peers</div><div class="text-right">${peersHtml}</div>
        ${circuitRowHtml}
        ${ctx5dRowHtml}
        <div class="text-obs-t3">Turnover</div><div class="text-right text-obs-t1">₹${d.turnCr.toFixed(2)} Cr</div>
      </div>
      ${renderIocBlock(d.sym, d.held, isPinned)}
    `;
    tip.classList.remove('hidden');
    positionSwarmTooltip(d, isPinned);
  }

  function positionSwarmTooltip(d, isPinned) {
    const tip = $('swarmTooltip');
    if (!tip || !d) return;
    const canvas = $('swarmVizCanvas');
    const canvasTop = canvas ? canvas.offsetTop : 0;
    const cw = st.swarmCanvasW || (canvas ? canvas.clientWidth : 960) || 960;
    const ch = st.swarmCanvasH || (canvas ? canvas.clientHeight : 580) || 580;
    const pad = 12;
    const tw = tip.offsetWidth || 288;
    const th = tip.offsetHeight || (isPinned ? 398 : 302);
    const maxLeft = Math.max(pad, cw - tw - pad);
    const maxTop = Math.max(pad, ch - th - pad);
    const clampX = v => Math.max(pad, Math.min(maxLeft, v));
    const clampY = v => Math.max(pad, Math.min(maxTop, v));

    if (isPinned && st.swarmTipDrag && st.swarmTipDrag.sym === d.sym) {
      const dl = clampX(st.swarmTipDrag.left);
      const dt = clampY(st.swarmTipDrag.top);
      tip.style.left = Math.round(dl) + 'px';
      tip.style.top = Math.round(canvasTop + dt) + 'px';
      return;
    }

    const sx = fin(d.sx) ? d.sx : d.x;
    const sy = fin(d.sy) ? d.sy : d.y;
    const sr = fin(d.sr) ? d.sr : d.r;

    // Collect rendered trail points + segment midpoints in canvas screen-space so card avoids covering trails
    const trailPts = [];
    const tr = st.trailCache.get(d.sym);
    if (tr && Array.isArray(tr.pts) && tr.pts.length >= 1) {
      let prev = null;
      for (let i = 0; i < tr.pts.length; i++) {
        const pt = toSwarmTrailScreen(tr.pts[i][0], tr.pts[i][1]);
        trailPts.push(pt);
        if (prev) {
          trailPts.push([prev[0] * 0.75 + pt[0] * 0.25, prev[1] * 0.75 + pt[1] * 0.25]);
          trailPts.push([(prev[0] + pt[0]) * 0.5, (prev[1] + pt[1]) * 0.5]);
          trailPts.push([prev[0] * 0.25 + pt[0] * 0.75, prev[1] * 0.25 + pt[1] * 0.75]);
        }
        prev = pt;
      }
      if (prev) {
        trailPts.push([(prev[0] + sx) * 0.5, (prev[1] + sy) * 0.5]);
      }
    }

    // 6 candidate rectangles strictly inside canvas bounds: Right, Left, TL, TR, BL, BR
    const candidates = [
      { x: clampX(sx + sr + 16), y: clampY(sy - 32) },
      { x: clampX(sx - sr - tw - 16), y: clampY(sy - 32) },
      { x: pad, y: pad },
      { x: maxLeft, y: pad },
      { x: pad, y: maxTop },
      { x: maxLeft, y: maxTop },
    ];

    const m = 10;
    let best = candidates[0], bestScore = Infinity;
    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      const x0 = c.x - m, y0 = c.y - m, x1 = c.x + tw + m, y1 = c.y + th + m;
      let score = 0;
      if (sx >= x0 - sr && sx <= x1 + sr && sy >= y0 - sr && sy <= y1 + sr) score += 10000;
      for (let j = 0; j < trailPts.length; j++) {
        const px = trailPts[j][0], py = trailPts[j][1];
        if (px >= x0 && px <= x1 && py >= y0 && py <= y1) score += 100;
      }
      const dist = Math.hypot((c.x + tw * 0.5) - sx, (c.y + th * 0.5) - sy);
      score += dist / 10000;
      if (score < bestScore) { bestScore = score; best = c; }
    }
    tip.style.left = Math.round(best.x) + 'px';
    tip.style.top = Math.round(canvasTop + best.y) + 'px';
  }

  function drawSwarmFrame(ts) {
    st.rafId = null;
    if (st.mode !== 'pond' || st.subView !== 'swarm' || st.activeTab !== 'grid' || document.hidden) return;
    const canvas = $('swarmVizCanvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = st.swarmCanvasW || 960;
    const h = st.swarmCanvasH || 580;
    const dt = st.prevSwarmTs ? Math.min(0.05, Math.max(0.001, (ts - st.prevSwarmTs) * 0.001)) : 0.016;
    st.prevSwarmTs = ts;
    const kPos = 1 - Math.exp(-3.5 * dt);
    stepCam(st.swarmCam, dt);
    const cam = st.swarmCam;

    ctx.save();
    ctx.scale(st.dpr, st.dpr);
    ctx.fillStyle = '#050911';
    ctx.fillRect(0, 0, w, h);

    // Unified Day % × Day Range (CIR) axes, Tape Reference Crosshairs & Faint 4-Quadrant Watermarks
    {
      const padX = 44, padY = 38;
      const innerW = w - padX * 2, innerH = h - padY * 2;
      const b = getSwarmBounds();
      const xSpan = Math.max(0.01, b.xMax - b.xMin);
      const ySpan = Math.max(0.01, b.yMax - b.yMin);
      const worldXToScreen = wx => (wx - cam.ox) * cam.z;
      const worldYToScreen = wy => (wy - cam.oy) * cam.z;
      const pctToScreenX = pct => worldXToScreen(padX + ((pct - b.xMin) / xSpan) * innerW);
      const yNormToScreenY = yn => worldYToScreen(padY + (1 - ((yn - b.yMin) / ySpan)) * innerH);

      // Red-left (Down < 0%) / Green-right (Up > 0%) subtle canvas background split anchored to 0% (pure green gradient in Top-Right zoom)
      if (b.topRightZoom) {
        const gGrn = ctx.createLinearGradient(0, 0, w, 0);
        gGrn.addColorStop(0, 'rgba(16, 185, 129, 0.03)');
        gGrn.addColorStop(1, 'rgba(16, 185, 129, 0.16)');
        ctx.fillStyle = gGrn;
        ctx.fillRect(0, 0, w, h);
      } else {
        const zeroX = Math.max(0, Math.min(w, pctToScreenX(0)));
        if (zeroX > 0) {
          const gRed = ctx.createLinearGradient(0, 0, zeroX, 0);
          gRed.addColorStop(0, 'rgba(239, 68, 68, 0.14)');
          gRed.addColorStop(1, 'rgba(239, 68, 68, 0.03)');
          ctx.fillStyle = gRed;
          ctx.fillRect(0, 0, zeroX, h);
        }
        if (zeroX < w) {
          const gGrn = ctx.createLinearGradient(zeroX, 0, w, 0);
          gGrn.addColorStop(0, 'rgba(16, 185, 129, 0.03)');
          gGrn.addColorStop(1, 'rgba(16, 185, 129, 0.15)');
          ctx.fillStyle = gGrn;
          ctx.fillRect(zeroX, 0, w - zeroX, h);
        }
      }

      // Compute visible X range for dynamic ticks
      const visMin = b.xMin + (((cam.ox - padX) / innerW) * xSpan);
      const visMax = b.xMin + ((((cam.ox + w / cam.z) - padX) / innerW) * xSpan);
      const spanX = Math.max(0.5, visMax - visMin);
      const tickStep = b.topRightZoom && cam.z <= 1.05
        ? 2.5
        : (spanX <= 2 ? 0.5 : spanX <= 6 ? 1 : spanX <= 12 ? 2 : 5);
      const firstTick = Math.max(b.xMin, Math.ceil(visMin / tickStep) * tickStep);
      const lastTick = Math.min(b.xMax, visMax) + 0.001;

      ctx.strokeStyle = 'rgba(100,116,139,0.16)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 5]);
      ctx.font = '600 10px "DM Mono", ui-monospace, monospace';
      ctx.textAlign = 'center';
      const isRel = st.swarmScaleMode === 'rel';
      for (let pct = firstTick; pct <= lastTick; pct += tickStep) {
        const sx = pctToScreenX(pct);
        if (sx < 18 || sx > w - 18) continue;
        ctx.strokeStyle = Math.abs(pct) < 0.01 ? (isRel ? 'rgba(56,189,248,0.42)' : 'rgba(148,163,184,0.32)') : 'rgba(100,116,139,0.15)';
        ctx.beginPath(); ctx.moveTo(sx, 22); ctx.lineTo(sx, h - 22); ctx.stroke();
        ctx.fillStyle = Math.abs(pct) < 0.01 ? (isRel ? 'rgba(125,211,252,0.85)' : 'rgba(203,213,225,0.68)') : 'rgba(148,163,184,0.48)';
        const isFrac = Math.abs(pct - Math.round(pct)) > 0.01;
        const lbl = Math.abs(pct) < 0.01
          ? (isRel ? 'TAPE MEDIAN' : '0%')
          : (pct > 0 ? '+' : '') + (isFrac ? pct.toFixed(1) : Math.round(pct)) + '%';
        ctx.fillText(lbl, sx, h - 7);
      }
      // Horizontal Y lines: full CIR (25/50/75%) or expanded Top-Right CIR (75/80/85/90/95/100%)
      ctx.textAlign = 'left';
      const yGuides = b.topRightZoom
        ? [[0.75, '75%'], [0.80, '80%'], [0.85, '85%'], [0.90, '90%'], [0.95, '95%'], [1.00, '100%']]
        : [[0.25, '25%'], [0.50, '50%'], [0.75, '75%']];
      for (const [yn, ylbl] of yGuides) {
        const sy = yNormToScreenY(yn);
        if (sy < 18 || sy > h - 18) continue;
        ctx.strokeStyle = Math.abs(yn - 0.50) < 0.01 ? 'rgba(148,163,184,0.24)' : 'rgba(100,116,139,0.12)';
        ctx.beginPath(); ctx.moveTo(28, sy); ctx.lineTo(w - 12, sy); ctx.stroke();
        ctx.fillStyle = 'rgba(148,163,184,0.44)';
        ctx.fillText(ylbl, 6, sy + 3);
      }
      ctx.setLineDash([]);

      // Tape Reference Crosshairs: vertical TAPE MEDIAN + horizontal MEDIAN CIR (drawn only when inside active bounds)
      if (st.relTape && st.relTape.ready) {
        const rawMedX = isRel ? 0 : (st.relTape.medianDayPct || 0);
        const rawMedCir = Number.isFinite(st.relTape.medianCir) ? st.relTape.medianCir : 0.5;
        const showMedX = !isRel && rawMedX >= b.xMin && rawMedX <= b.xMax;
        const showMedY = rawMedCir >= b.yMin && rawMedCir <= b.yMax;
        const mx = pctToScreenX(rawMedX);
        const my = yNormToScreenY(rawMedCir);
        ctx.save();
        ctx.strokeStyle = 'rgba(56,189,248,0.26)';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 4]);
        if (showMedX && mx >= 28 && mx <= w - 16) {
          ctx.beginPath(); ctx.moveTo(mx, 22); ctx.lineTo(mx, h - 22); ctx.stroke();
        }
        if (showMedY && my >= 22 && my <= h - 22) {
          ctx.beginPath(); ctx.moveTo(28, my); ctx.lineTo(w - 12, my); ctx.stroke();
        }
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(125,211,252,0.58)';
        ctx.font = '600 9px "DM Mono", ui-monospace, monospace';
        if (showMedX && mx >= 28 && mx <= w - 88) {
          ctx.textAlign = 'left';
          ctx.fillText(`TAPE MEDIAN (${pctStr(st.relTape.medianDayPct)})`, mx + 5, 32);
        }
        if (showMedY && my >= 28 && my <= h - 26) {
          ctx.textAlign = 'right';
          ctx.fillText(`MEDIAN CIR ${Math.round(rawMedCir * 100)}%`, w - 14, my - 4);
        }
        ctx.restore();
      }

      // Faint Quadrant Watermarks (Top-Right zoom shows ONLY HOD BREAKOUT ↗)
      if (cam.z < 1.35) {
        ctx.save();
        ctx.font = '700 13px "DM Mono", ui-monospace, monospace';
        ctx.textAlign = 'right';
        ctx.fillStyle = 'rgba(52,211,153,0.16)';
        ctx.fillText('HOD BREAKOUT ↗', w - padX, 30);
        if (!b.topRightZoom) {
          ctx.fillStyle = 'rgba(251,191,36,0.14)';
          ctx.fillText('PULLBACK / DIP ↘', w - padX, h - 30);
          ctx.textAlign = 'left';
          ctx.fillStyle = 'rgba(56,189,248,0.14)';
          ctx.fillText('↖ REBOUND', padX, 30);
          ctx.fillStyle = 'rgba(248,113,113,0.15)';
          ctx.fillText('↙ WASHOUT', padX, h - 30);
        }
        ctx.restore();
      }
    }

    // Rebuild O(1) spatial hash grid in screen-space & draw all dots in 4 clean z-layers
    st.swarmGrid.clear();
    const q = st.search;
    const hotSym = st.swarmPinSym || st.swarmHoverSym;
    const radScale = Math.min(2.0, Math.sqrt(cam.z));
    const damp = Math.exp(-2.6 * dt);
    const spot = st.swarmHoverSpotlight || st.swarmSpotlight;
    const spotSecNorm = (spot && spot.type === 'sector') ? normSec(spot.value) : null;
    const spotlitList = spot ? [] : null;
    const nowMs = Date.now();
    const COMET_FLASH_MS = 6000;
    const flashingList = [];
    if (st.cometFlashBySym.size) {
      for (const [fsym, fts] of st.cometFlashBySym.entries()) {
        if ((nowMs - fts) >= COMET_FLASH_MS) st.cometFlashBySym.delete(fsym);
      }
    }

    const drawDot = (d, dimmed, isSpotlit) => {
      const sx = d.sx, sy = d.sy, sr = d.sr;
      const isHot = d.sym === hotSym;
      const speed = Math.abs(d.velPct || 0);
      const dx = (d.x - d.px) * cam.z, dy = (d.y - d.py) * cam.z;
      const stepDist = Math.hypot(dx, dy);
      const cometAt = st.cometAtBySym.get(d.sym);
      const isFreshComet = Boolean(cometAt && (nowMs - cometAt) < 120000);
      const flashAt = st.cometFlashBySym.get(d.sym);
      const isFlashing = Boolean(flashAt && (nowMs - flashAt) < COMET_FLASH_MS);
      const f5 = Number.isFinite(d.flow5mCr) ? d.flow5mCr : 0;

      // 1-Channel = 1-Variable (Nolan): Opacity + Radius encode Live 5m ₹Flow + folded Rising Liquid VolSurge (zero extra rings)
      // Auto-Mute Trap Dots (⚠ FADE / ⚠ THIN) to 0.28 opacity unless hovered/held/spotlit
      const trap = getTrapInfo(d);
      const isRisingSurge = !dimmed && isLiquidVolSurge(d, nowMs) && fin(d.dayPct) && d.dayPct > 0;
      let alpha;
      if (dimmed) {
        alpha = 0.10;
      } else if (isSpotlit || isHot || d.held || st.watchlist.has(d.sym) || isFreshComet || isFlashing || q || (isRisingSurge && !trap)) {
        alpha = 1.0;
      } else {
        alpha = flowAlphaFor(f5);
        if (trap) alpha = Math.min(alpha, 0.28);
      }

      // Expanding cyan sonar ring for live Breakaway Comets (< 120s)
      if (!dimmed && isFreshComet) {
        const phase = ((ts * 0.0014) % 1);
        ctx.beginPath();
        ctx.arc(sx, sy, sr + 3 + phase * 22, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(34,211,238,${(1 - phase) * 0.85})`;
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }

      // True 2D Motion Tail for liquid institutional movers (flow5mCr >= ₹50L/5m) showing ↗ reversal vs ↙ falling knife
      const dDay = (Number.isFinite(d.prevDayPct) ? (d.dayPct - d.prevDayPct) : 0);
      const dCir = (Number.isFinite(d.prevCir) ? (d.cir - d.prevCir) : 0);
      const has2dVec = Math.hypot(dDay, dCir * 10) > 0.08;
      const showTail = !dimmed && f5 >= 0.50 && (speed >= 0.25 || stepDist >= 0.45 || has2dVec);
      if (showTail) {
        let vx = 0, vy = 0;
        if (stepDist > 0.2) {
          vx = dx / stepDist;
          vy = dy / stepDist;
        } else if (has2dVec) {
          const m = Math.hypot(dDay, -dCir * 12) || 1;
          vx = dDay / m;
          vy = (-dCir * 12) / m;
        } else {
          vx = d.velPct >= 0 ? 0.85 : -0.85;
          vy = d.velPct >= 0 ? -0.52 : 0.52;
        }
        const tailScale = Math.min(28, 7 + speed * 5.5 + stepDist * 4.0);
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx - vx * tailScale, sy - vy * tailScale);
        ctx.strokeStyle = (d.velPct >= 0) ? `rgba(34,211,238,${0.68 * alpha})` : `rgba(248,113,113,${0.68 * alpha})`;
        ctx.lineWidth = Math.max(1.4, Math.min(3.2, sr * 0.34));
        ctx.stroke();
      }

      // Spotlight soft glow aura behind highlighted dot(s)
      if (isSpotlit) {
        const glowR = sr + (spot.type === 'sym' ? 11 : 6.5);
        ctx.beginPath();
        ctx.arc(sx, sy, glowR, 0, Math.PI * 2);
        ctx.fillStyle = spot.type === 'sym' ? 'rgba(34,211,238,0.28)' : 'rgba(52,211,153,0.22)';
        ctx.fill();
        if (spot.type === 'sym') {
          const ph = ((ts * 0.0016) % 1);
          ctx.beginPath();
          ctx.arc(sx, sy, sr + 5 + ph * 20, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(103,232,249,${(1 - ph) * 0.92})`;
          ctx.lineWidth = 2.0;
          ctx.stroke();
        }
      }

      // Color by Day % OR Sector (scaled strictly by flow-based alpha)
      let col;
      if (st.swarmColorBy === 'sector') {
        ctx.globalAlpha = dimmed ? 0.10 : (0.90 * alpha);
        col = sectorColorFor(d.secIdx);
      } else {
        ctx.globalAlpha = 1;
        if (d.dayPct >= 5) col = `rgba(16,185,129,${0.98 * alpha})`;
        else if (d.dayPct >= 1.5) col = `rgba(52,211,153,${0.90 * alpha})`;
        else if (d.dayPct > 0.15) col = `rgba(52,211,153,${0.68 * alpha})`;
        else if (d.dayPct <= -5) col = `rgba(220,38,38,${0.98 * alpha})`;
        else if (d.dayPct <= -1.5) col = `rgba(248,113,113,${0.90 * alpha})`;
        else if (d.dayPct < -0.15) col = `rgba(248,113,113,${0.68 * alpha})`;
        else col = `rgba(148,163,184,${0.55 * alpha})`;
      }

      const surgeRadBoost = isRisingSurge ? Math.min(2.0, 1.5 + Math.min(0.5, Math.log(d.volSurge / 5.0) * 0.3)) : 0;
      const drawR = (isSpotlit ? (spot.type === 'sym' ? sr + 3.2 : sr + 1.5) : (isHot ? sr + 2.8 : sr)) + surgeRadBoost;
      const isAboveVwap = (Number.isFinite(d.vwapPct) ? d.vwapPct : 0) >= 0;

      // Fill Style = VWAP Side: Solid filled orb (>VWAP) vs Thick hollow ring (<VWAP pullback!)
      if (isAboveVwap) {
        ctx.beginPath();
        ctx.arc(sx, sy, drawR, 0, Math.PI * 2);
        ctx.fillStyle = col;
        ctx.fill();
      } else {
        const ringW = Math.max(1.6, Math.min(3.5, drawR * 0.42));
        const ringR = Math.max(1.4, drawR - ringW * 0.5);
        ctx.beginPath();
        ctx.arc(sx, sy, ringR, 0, Math.PI * 2);
        ctx.fillStyle = '#050911';
        ctx.fill();
        ctx.strokeStyle = col;
        ctx.lineWidth = ringW;
        ctx.stroke();
      }
      ctx.globalAlpha = 1;

      if (dimmed) return;

      // Outer Gold Ring = Held Positions, Cyan/Sky Halo Ring = Watchlisted
      const isWatched = st.watchlist.has(d.sym);
      if (isSpotlit) {
        ctx.beginPath();
        ctx.arc(sx, sy, drawR + 1.8, 0, Math.PI * 2);
        ctx.strokeStyle = spot.type === 'sym' ? '#ffffff' : '#67e8f9';
        ctx.lineWidth = spot.type === 'sym' ? 2.4 : 1.8;
        ctx.stroke();
      } else if (d.held) {
        ctx.beginPath();
        ctx.arc(sx, sy, drawR + 2.4, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(251,191,36,0.96)';
        ctx.lineWidth = 2.0;
        ctx.stroke();
        if (isWatched) {
          ctx.beginPath();
          ctx.arc(sx, sy, drawR + 4.8, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(56,189,248,0.88)';
          ctx.lineWidth = 1.6;
          ctx.stroke();
        }
      } else if (isWatched) {
        ctx.beginPath();
        ctx.arc(sx, sy, drawR + 4.6, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(56,189,248,0.16)';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(sx, sy, drawR + 2.4, 0, Math.PI * 2);
        ctx.strokeStyle = isHot ? '#ffffff' : 'rgba(56,189,248,0.96)';
        ctx.lineWidth = 2.0;
        ctx.stroke();
      } else if (isHot) {
        ctx.beginPath();
        ctx.arc(sx, sy, drawR + 1.6, 0, Math.PI * 2);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2.0;
        ctx.stroke();
      }

      // Labels (normal mode: Held, Watched, Hover, Search, deep zoom)
      if (!spot && !isFlashing && (isHot || q || d.held || isWatched || (cam.z >= 3.0 && sr >= 5.0))) {
        ctx.font = (isHot || d.held || isWatched) ? '700 10px "DM Mono", ui-monospace, monospace' : '600 9.5px "DM Mono", ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillStyle = isHot ? '#ffffff' : (d.held ? '#fde68a' : (isWatched ? '#7dd3fc' : 'rgba(226,232,240,0.85)'));
        const lblTxt = (isWatched && !d.held) ? `★ ${d.sym}` : d.sym;
        ctx.fillText(lblTxt, sx, sy - drawR - (d.held || isWatched ? 7 : 4));
      }
    };

    const instMidList = [];  // ₹50L - ₹2Cr/5m
    const instTopList = [];  // >= ₹2Cr/5m
    const heldTopList = [];  // Held + hovered/pinned (very top z-layer)
    const visibleDots = [];  // All visible dots on canvas (used to auto-draw resting trails when <= 40)
    for (let i = 0; i < st.swarmDots.length; i++) {
      const d = st.swarmDots[i];
      d.px = d.x;
      d.py = d.y;
      // Continuous Newtonian inertia (vx, vy) with soft spring + viscous damping (silky underwater glide, zero jitter)
      const dxT = d.tx - d.x, dyT = d.ty - d.y;
      d.vx = ((d.vx || 0) + dxT * 2.2 * dt) * damp;
      d.vy = ((d.vy || 0) + dyT * 2.2 * dt) * damp;
      const sp = Math.hypot(d.vx, d.vy);
      if (sp > 420) { d.vx = (d.vx / sp) * 420; d.vy = (d.vy / sp) * 420; }
      if (Math.abs(dxT) < 0.08 && Math.abs(d.vx) < 0.25) { d.x = d.tx; d.vx = 0; } else { d.x += d.vx * dt; }
      if (Math.abs(dyT) < 0.08 && Math.abs(d.vy) < 0.25) { d.y = d.ty; d.vy = 0; } else { d.y += d.vy * dt; }

      // Project to screen coordinates
      const sx = (d.x - cam.ox) * cam.z;
      const sy = (d.y - cam.oy) * cam.z;
      const sr = d.r * radScale;
      d.sx = sx; d.sy = sy; d.sr = sr;
      if (sx < -24 || sx > w + 24 || sy < -24 || sy > h + 24) continue;

      if (!matchesSwarmVisible(d)) continue;
      visibleDots.push(d);

      // Insert into O(1) spatial hash at exact screen coordinates (ONLY visible dots!)
      const gx = Math.floor(sx / SWARM_CELL);
      const gy = Math.floor(sy / SWARM_CELL);
      const key = (gx << 16) ^ gy;
      let bucket = st.swarmGrid.get(key);
      if (!bucket) { bucket = []; st.swarmGrid.set(key, bucket); }
      bucket.push(d);

      const fTs = st.cometFlashBySym.get(d.sym);
      if (fTs && (nowMs - fTs) < COMET_FLASH_MS) {
        flashingList.push({ d, elapsed: nowMs - fTs });
      }
      if (spot) {
        const isSpotlit = spot.type === 'sym'
          ? d.sym === spot.value
          : normSec(st.swarmSectors[d.secIdx] || 'Other') === spotSecNorm;
        if (isSpotlit) {
          spotlitList.push(d);
        } else {
          drawDot(d, true, false);
        }
      } else {
        const f5 = Number.isFinite(d.flow5mCr) ? d.flow5mCr : 0;
        if (d.held || st.watchlist.has(d.sym) || d.sym === hotSym) {
          heldTopList.push(d);
        } else if (f5 >= 2.0) {
          instTopList.push(d);
        } else if (f5 >= 0.50) {
          instMidList.push(d);
        } else {
          drawDot(d, false, false);
        }
      }
    }

    // Elevated institutional z-layers: ₹50L–₹2Cr -> ≥₹2Cr -> Resting Trails -> Held/Watch/Hot dots on very top!
    hydrateWatchTrails(nowMs, visibleDots);
    pollHeldMicro(nowMs);
    const toTrailScreen = toSwarmTrailScreen;
    const parseTrailMin = t => {
      if (typeof t !== 'string') return null;
      const m = t.match(/^(\d{1,2}):(\d{2})/);
      return m ? (Number(m[1]) * 60 + Number(m[2])) : null;
    };
    const drawTrailDiamond = (x, y, sz, fillCol, alpha) => {
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.moveTo(x, y - sz);
      ctx.lineTo(x + sz, y);
      ctx.lineTo(x, y + sz);
      ctx.lineTo(x - sz, y);
      ctx.closePath();
      ctx.fillStyle = fillCol;
      ctx.fill();
      ctx.strokeStyle = '#050911';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.restore();
    };
    const drawTrailTag = (text, x, y, textCol, borderCol) => {
      ctx.save();
      ctx.font = '700 8.5px "DM Mono", ui-monospace, monospace';
      const tw = ctx.measureText(text).width;
      const pw = tw + 8, ph = 13;
      const rx = x - pw * 0.5, ry = y - ph * 0.5;
      ctx.fillStyle = 'rgba(5,9,17,0.86)';
      ctx.strokeStyle = borderCol;
      ctx.lineWidth = 1;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(rx, ry, pw, ph, 3);
      else ctx.rect(rx, ry, pw, ph);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = textCol;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, x, y + 0.5);
      ctx.restore();
    };
    const shortTrailDate = dStr => {
      if (!dStr || typeof dStr !== 'string') return '';
      const m = dStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
      if (!m) return dStr.slice(0, 6);
      const mons = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      return `${Number(m[3])} ${mons[Math.max(0, Math.min(11, Number(m[2]) - 1))]}`;
    };
    const drawBreadcrumbTrail = (dot, pts, rgb, alphaScale, isPrimary, buys, signals, prevDays, sells, buyDate) => {
      if (!dot || !Array.isArray(pts) || pts.length < 1) return;
      const nP = pts.length;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Multi-day prior session trails (from buyDate for held, or yesterday for un-held): older days dimmer, dashed slate + dotted overnight connectors
      const pDays = Array.isArray(prevDays) ? prevDays.filter(day => day && Array.isArray(day.pts) && day.pts.length >= 2) : [];
      if (pDays.length > 0) {
        const nDays = pDays.length;
        ctx.save();
        for (let dIdx = 0; dIdx < nDays; dIdx++) {
          const dPts = pDays[dIdx].pts;
          const nPrev = dPts.length;
          const dayRecency = nDays === 1 ? 1.0 : (dIdx / (nDays - 1)); // 0 (oldest) -> 1 (most recent prior day)
          const baseAlpha = isPrimary ? (0.18 + 0.14 * dayRecency) : Math.min(0.14, (0.08 + 0.08 * dayRecency) * alphaScale);
          ctx.setLineDash([4, 3]);
          for (let i = 1; i < nPrev; i++) {
            const [px0, py0] = toTrailScreen(dPts[i - 1][0], dPts[i - 1][1]);
            const [px1, py1] = toTrailScreen(dPts[i][0], dPts[i][1]);
            const pFrac = i / nPrev;
            const pAlpha = isPrimary ? Math.min(0.42, baseAlpha + 0.10 * pFrac) : Math.min(0.16, baseAlpha + 0.03 * pFrac);
            ctx.beginPath();
            ctx.moveTo(px0, py0);
            ctx.lineTo(px1, py1);
            ctx.strokeStyle = `rgba(148,163,184,${pAlpha.toFixed(2)})`;
            ctx.lineWidth = isPrimary ? (0.9 + 0.7 * ((dayRecency + pFrac) * 0.5)) : 0.75;
            ctx.stroke();
          }
          // Faint dotted overnight connector: this day's 15:30 close -> next day's 09:15 open (or today's pts[0])
          const [ycx, ycy] = toTrailScreen(dPts[nPrev - 1][0], dPts[nPrev - 1][1]);
          const nextFirst = (dIdx + 1 < nDays) ? pDays[dIdx + 1].pts[0] : pts[0];
          const [nx, ny] = toTrailScreen(nextFirst[0], nextFirst[1]);
          ctx.setLineDash([2, 4]);
          ctx.beginPath();
          ctx.moveTo(ycx, ycy);
          ctx.lineTo(nx, ny);
          ctx.strokeStyle = isPrimary ? `rgba(148,163,184,${(0.16 + 0.10 * dayRecency).toFixed(2)})` : 'rgba(148,163,184,0.10)';
          ctx.lineWidth = isPrimary ? 1.0 : 0.65;
          ctx.stroke();
          ctx.setLineDash([]);
          if (isPrimary) {
            if (dIdx === 0) {
              const [yox, yoy] = toTrailScreen(dPts[0][0], dPts[0][1]);
              ctx.beginPath();
              ctx.arc(yox, yoy, 2.4, 0, Math.PI * 2);
              ctx.fillStyle = buyDate ? 'rgba(251,191,36,0.82)' : 'rgba(148,163,184,0.68)';
              ctx.fill();
              ctx.font = '600 8.5px "DM Mono", ui-monospace, monospace';
              ctx.textAlign = 'center';
              ctx.fillStyle = buyDate ? 'rgba(253,230,138,0.85)' : 'rgba(148,163,184,0.78)';
              const startT = dPts[0][2] || '09:15';
              const startLbl = (nDays === 1 && !buyDate)
                ? `Yest ${startT}`
                : `${buyDate ? 'Buy ' : ''}${shortTrailDate(pDays[0].date) || 'Prev'} ${startT}`;
              ctx.fillText(startLbl, yox, yoy - 6);
            }
            // Small hollow circle at each prior day's 15:30 close
            ctx.beginPath();
            ctx.arc(ycx, ycy, 2.6, 0, Math.PI * 2);
            ctx.fillStyle = '#050911';
            ctx.fill();
            ctx.strokeStyle = `rgba(148,163,184,${(0.45 + 0.30 * dayRecency).toFixed(2)})`;
            ctx.lineWidth = 1.2;
            ctx.stroke();
          }
        }
        ctx.restore();
      }

      // Today's session trail (09:15 -> Live): bright solid glowing trail.
      // Dense live path: segments batched into <=24 alpha/width bands (one stroke per band) to keep 80-trail frames cheap.
      const nBands = Math.max(1, Math.min(24, nP - 1));
      const perBand = (nP - 1) / nBands;
      for (let bI = 0; bI < nBands; bI++) {
        const iFrom = 1 + Math.floor(bI * perBand);
        const iTo = bI === nBands - 1 ? nP - 1 : Math.floor((bI + 1) * perBand);
        if (iTo < iFrom) continue;
        const frac = iTo / nP;
        const [x0, y0] = toTrailScreen(pts[iFrom - 1][0], pts[iFrom - 1][1]);
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        for (let i = iFrom; i <= iTo; i++) {
          const [x1, y1] = toTrailScreen(pts[i][0], pts[i][1]);
          const tPrev = trailPtSec(pts[i - 1]);
          const tCur = trailPtSec(pts[i]);
          let breakSeg = false;
          if (tPrev !== null && tCur !== null) {
            const dtSeg = tCur - tPrev;
            const is5mBarStep = (tPrev % 300 === 0 && tCur % 300 === 0 && dtSeg === 300);
            if (dtSeg < 0 || (dtSeg > 120 && !is5mBarStep)) breakSeg = true;
          }
          if (breakSeg) ctx.moveTo(x1, y1);
          else ctx.lineTo(x1, y1);
        }
        ctx.strokeStyle = `rgba(${rgb},${((0.14 + 0.78 * frac) * alphaScale).toFixed(2)})`;
        ctx.lineWidth = (isPrimary ? 1.1 : 0.7) + (isPrimary ? 1.9 : 0.9) * frac;
        ctx.stroke();
      }
      // Connect final breadcrumb smoothly to live dot position
      const [lx, ly] = toTrailScreen(pts[nP - 1][0], pts[nP - 1][1]);
      ctx.beginPath();
      ctx.moveTo(lx, ly);
      ctx.lineTo(dot.sx, dot.sy);
      ctx.strokeStyle = `rgba(${rgb},${(0.92 * alphaScale).toFixed(2)})`;
      ctx.lineWidth = isPrimary ? 2.8 : 1.4;
      ctx.stroke();
      // Crisp start anchor dot + timestamp micro-label (highlighted only when hovered/selected)
      const [sx0, sy0] = toTrailScreen(pts[0][0], pts[0][1]);
      ctx.beginPath();
      ctx.arc(sx0, sy0, isPrimary ? 3.0 : 1.8, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${rgb},${(0.65 * alphaScale).toFixed(2)})`;
      ctx.fill();
      if (isPrimary) {
        ctx.font = '600 9px "DM Mono", ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillStyle = `rgba(${rgb},${(0.80 * alphaScale).toFixed(2)})`;
        ctx.fillText(pts[0][2] || '09:20', sx0, sy0 - 6);
      }

      // Shared helper: resolve exact interpolated trail screen position for a timestamped event
      const wMetaTrail = st.watchlist.has(dot.sym) ? getTodayWatchMeta(dot.sym) : null;
      const ptMins = ((Array.isArray(buys) && buys.length) || (Array.isArray(sells) && sells.length) || wMetaTrail || (isPrimary && Array.isArray(signals) && signals.length))
        ? pts.map(p => parseTrailMin(p[2]))
        : null;
      const resolveEventPos = ev => {
        if (!ev) return null;
        const eMin = Number.isFinite(ev.min) ? ev.min : parseTrailMin(ev.t);
        if (eMin != null && ptMins) {
          for (let i = 0; i < nP - 1; i++) {
            const m0 = ptMins[i], m1 = ptMins[i + 1];
            if (m0 != null && m1 != null && m0 <= eMin && eMin <= m1 && m1 > m0) {
              const f = (eMin - m0) / (m1 - m0);
              const dpI = pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f;
              const cirI = pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f;
              return toTrailScreen(dpI, cirI);
            }
          }
          if (Number.isFinite(ev.dp) && Number.isFinite(ev.cir)) {
            return toTrailScreen(ev.dp, ev.cir);
          }
          let bestI = 0, bestDiff = Infinity;
          for (let i = 0; i < nP; i++) {
            if (ptMins[i] == null) continue;
            const diff = Math.abs(ptMins[i] - eMin);
            if (diff < bestDiff) { bestDiff = diff; bestI = i; }
          }
          return toTrailScreen(pts[bestI][0], pts[bestI][1]);
        }
        if (Number.isFinite(ev.dp) && Number.isFinite(ev.cir)) return toTrailScreen(ev.dp, ev.cir);
        return toTrailScreen(pts[nP - 1][0], pts[nP - 1][1]);
      };

      // 1. Unified 2D Trail Cross-Section (X_poc / Y_poc + ◎ BUY ZONE): ONLY on hovered/pinned trail!
      let zonePos = null;
      if (isPrimary && nP >= 2) {
        const bz = getCachedTrailBuyZone(dot, st.trailCache.get(dot.sym), nowMs);
        if (bz) {
          const drawTargetRing = (gx, gy, label) => {
            zonePos = { x: gx, y: gy };
            ctx.save();
            ctx.beginPath();
            ctx.arc(gx, gy, 7.0, 0, Math.PI * 2);
            ctx.strokeStyle = '#050911';
            ctx.lineWidth = 3.4;
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(gx, gy, 7.0, 0, Math.PI * 2);
            ctx.strokeStyle = '#22d3ee';
            ctx.lineWidth = 1.8;
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(gx, gy, 2.7, 0, Math.PI * 2);
            ctx.fillStyle = '#050911';
            ctx.fill();
            ctx.strokeStyle = '#34d399';
            ctx.lineWidth = 1.6;
            ctx.stroke();
            ctx.restore();
            drawTrailTag(label, gx, gy + 15, '#67e8f9', 'rgba(34,211,238,0.75)');
          };
          const drawVertGuide = () => {
            if (!Number.isFinite(bz.minCirC) || !Number.isFinite(bz.maxCirC)) return;
            const [lx, lyTop] = toTrailScreen(bz.xPoc, bz.maxCirC);
            const [, lyBot] = toTrailScreen(bz.xPoc, bz.minCirC);
            ctx.save();
            ctx.strokeStyle = 'rgba(34,211,238,0.28)';
            ctx.lineWidth = 1;
            ctx.setLineDash([3, 4]);
            ctx.beginPath();
            ctx.moveTo(lx, Math.min(lyTop, lyBot) - 10);
            ctx.lineTo(lx, Math.max(lyTop, lyBot) + 10);
            ctx.stroke();
            ctx.restore();
          };
          const drawHorizGuide = () => {
            const [lxL, ly] = toTrailScreen(bz.minDp, bz.yPoc);
            const [lxR] = toTrailScreen(bz.maxDp, bz.yPoc);
            ctx.save();
            ctx.strokeStyle = 'rgba(34,211,238,0.28)';
            ctx.lineWidth = 1;
            ctx.setLineDash([3, 4]);
            ctx.beginPath();
            ctx.moveTo(Math.min(lxL, lxR) - 10, ly);
            ctx.lineTo(Math.max(lxL, lxR) + 10, ly);
            ctx.stroke();
            ctx.restore();
          };

          const [gx, gy] = toTrailScreen(bz.anchorDp, bz.anchorCir);
          if (bz.mode === 'xy') {
            drawVertGuide();
            drawHorizGuide();
            const dpTxt = (bz.xPoc >= 0 ? '+' : '') + bz.xPoc.toFixed(1) + '%';
            drawTargetRing(gx, gy, `BUY ZONE ${dpTxt} · ${Math.round(bz.yPoc * 100)}%`);
          } else if (bz.mode === 'y') {
            drawHorizGuide();
            const anchorDpLive = Number.isFinite(dot.dayPct) ? dot.dayPct : bz.anchorDp;
            const [gxL, gyL] = toTrailScreen(anchorDpLive, bz.yPoc);
            drawTargetRing(gxL, gyL, `BUY ZONE ${Math.round(bz.yPoc * 100)}% CIR (${bz.yCross}×)`);
          } else if (bz.mode === 'x') {
            drawVertGuide();
            const dpTxt = (bz.xPoc >= 0 ? '+' : '') + bz.xPoc.toFixed(1) + '%';
            drawTargetRing(gx, gy, `BUY ZONE ${dpTxt} (${bz.xCross}×)`);
          }
        }
      }

      // 2. Sir's Actual Buy Marker(s) (Gold Diamond Pin ◆): exact/interpolated trail node for today's BUY fills
      let lastBuyPos = null;
      if (Array.isArray(buys) && buys.length > 0) {
        for (let bIdx = 0; bIdx < buys.length; bIdx++) {
          const b = buys[bIdx];
          const pos = resolveEventPos(b);
          if (pos) {
            const [bx, by] = pos;
            lastBuyPos = { x: bx, y: by };
            drawTrailDiamond(bx, by, isPrimary ? 6.0 : 4.2, '#fbbf24', isPrimary ? 1.0 : Math.max(0.80, alphaScale * 2.4));
            if (isPrimary) {
              const bLbl = b.t ? `BUY ${b.t}` : 'BUY';
              const tagY = (zonePos && Math.abs(bx - zonePos.x) < 62 && Math.abs((by - 14) - (zonePos.y + 15)) < 16)
                ? (by - 18)
                : (by - 14);
              drawTrailTag(bLbl, bx, tagY, '#fde68a', 'rgba(251,191,36,0.75)');
            }
          }
        }
      }

      // 2b. Sir's Actual Sell Marker(s) (Emerald/Coral Diamond Pin ◆): exact/interpolated trail node for today's SELL fills
      if (Array.isArray(sells) && sells.length > 0) {
        for (let sIdx = 0; sIdx < sells.length; sIdx++) {
          const s = sells[sIdx];
          const pos = resolveEventPos(s);
          if (pos) {
            let [sxS, syS] = pos;
            const nearBuy = lastBuyPos && Math.hypot(sxS - lastBuyPos.x, syS - lastBuyPos.y) < 14;
            if (nearBuy) {
              sxS += 10;
              syS += 2;
            }
            const isWin = (Number.isFinite(s.pnl) && s.pnl > 0) || (Number.isFinite(s.pnlRs) && s.pnlRs > 0) || (Number.isFinite(s.retPct) && s.retPct > 0);
            const fillCol = isWin ? '#34d399' : '#fb7185';
            const textCol = isWin ? '#6ee7b7' : '#fda4af';
            const borderCol = isWin ? 'rgba(52,211,153,0.80)' : 'rgba(251,113,133,0.80)';
            drawTrailDiamond(sxS, syS, isPrimary ? 6.0 : 4.2, fillCol, isPrimary ? 1.0 : Math.max(0.80, alphaScale * 2.4));
            if (isPrimary) {
              const sLbl = s.t ? `SELL ${s.t}` : 'SELL';
              let tagY = nearBuy ? (syS + 15) : (syS - 14);
              if (!nearBuy && lastBuyPos && Math.abs(sxS - lastBuyPos.x) < 62 && Math.abs(tagY - (lastBuyPos.y - 14)) < 16) {
                tagY = syS + 15;
              } else if (zonePos && Math.abs(sxS - zonePos.x) < 62 && Math.abs(tagY - (zonePos.y + 15)) < 16) {
                tagY = syS - 18;
              }
              drawTrailTag(sLbl, sxS, tagY, textCol, borderCol);
            }
          }
        }
      }

      // 3. Watchlist Starred Timestamp Pin (Sky-Blue ★ HH:MM): exact point where Sir added this stock to Watchlist today
      if (wMetaTrail) {
        const wPos = resolveEventPos(wMetaTrail);
        if (wPos) {
          const [wx, wy] = wPos;
          ctx.save();
          ctx.globalAlpha = isPrimary ? 1.0 : Math.max(0.72, alphaScale * 2.2);
          ctx.beginPath();
          ctx.arc(wx, wy, isPrimary ? 6.4 : 4.2, 0, Math.PI * 2);
          ctx.fillStyle = '#050911';
          ctx.fill();
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = isPrimary ? 1.7 : 1.3;
          ctx.stroke();
          ctx.font = (isPrimary ? '700 8.5px' : '700 6.5px') + ' "DM Mono", ui-monospace, monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = '#7dd3fc';
          ctx.fillText('★', wx, wy + 0.5);
          ctx.restore();
          if (isPrimary && wMetaTrail.t) {
            let tagY = wy - 14;
            const clashBuy = lastBuyPos && Math.abs(wx - lastBuyPos.x) < 58 && Math.abs(tagY - (lastBuyPos.y - 14)) < 16;
            const clashZone = zonePos && Math.abs(wx - zonePos.x) < 68 && Math.abs(tagY - (zonePos.y + 15)) < 16;
            if (clashBuy) tagY = wy + 15;
            else if (clashZone) tagY = wy - 19;
            drawTrailTag(`★ ${wMetaTrail.t}`, wx, tagY, '#7dd3fc', 'rgba(56,189,248,0.75)');
          }
        }
      }
      ctx.restore();
    };

    if (!spot) {
      // Subtle resting intraday trails: ALL visible dots when <= 80 visible (e.g. Top-Right / Hot Flow / Rockets / Watchlist), else Watchlist ∪ Held only
      const showAllVisibleTrails = visibleDots.length > 0 && visibleDots.length <= 80;
      const ambientScale = hotSym ? 0.14 : (showAllVisibleTrails ? (visibleDots.length > 40 ? 0.22 : 0.25) : 0.28);
      if (showAllVisibleTrails) {
        for (let i = 0; i < visibleDots.length; i++) {
          const vd = visibleDots[i];
          if (!vd || vd.sym === hotSym) continue;
          const vtr = st.trailCache.get(vd.sym);
          if (vtr && Array.isArray(vtr.pts) && vtr.pts.length >= 1) {
            drawBreadcrumbTrail(vd, vtr.pts, dotTrailRgb(vd), ambientScale, false, vtr.buys, null, vtr.prevDays, vtr.sells, vtr.buyDate);
          }
        }
      }
      for (let i = 0; i < instMidList.length; i++) drawDot(instMidList[i], false, false);
      for (let i = 0; i < instTopList.length; i++) drawDot(instTopList[i], false, false);
      if (!showAllVisibleTrails) {
        let drawnWatchTrails = 0;
        for (let i = 0; i < heldTopList.length && drawnWatchTrails < 25; i++) {
          const wd = heldTopList[i];
          if (!wd || wd.sym === hotSym) continue;
          if (!wd.held && !st.watchlist.has(wd.sym)) continue;
          const wtr = st.trailCache.get(wd.sym);
          if (wtr && Array.isArray(wtr.pts) && wtr.pts.length >= 1) {
            drawBreadcrumbTrail(wd, wtr.pts, dotTrailRgb(wd), ambientScale, false, wtr.buys, null, wtr.prevDays, wtr.sells, wtr.buyDate);
            drawnWatchTrails++;
          }
        }
      }
      for (let i = 0; i < heldTopList.length; i++) drawDot(heldTopList[i], false, false);
    }

    // Active Hovered / Pinned Full-Day Harmonic Breadcrumb Trail (always pops cleanly on top!)
    if (hotSym) {
      const tr = st.trailCache.get(hotSym);
      const hotDot = st.swarmBySym.get(hotSym);
      if (tr && Array.isArray(tr.pts) && tr.pts.length >= 1 && hotDot) {
        const hd = activeHDrift(hotDot);
        const rgb = (hotDot.held || st.watchlist.has(hotDot.sym))
          ? dotTrailRgb(hotDot)
          : (hd >= 0.45 ? '52,211,153' : hd <= -0.45 ? '248,113,113' : '56,189,248');
        drawBreadcrumbTrail(hotDot, tr.pts, rgb, 1.0, true, tr.buys, tr.signals, tr.prevDays, tr.sells, tr.buyDate);
      }
    }

    // Foreground pass for 6-second Live Comet / Chime Visual Radar Flash (double pulse + bold callout label)
    if (flashingList.length) {
      for (let i = 0; i < flashingList.length; i++) {
        const { d, elapsed } = flashingList[i];
        const fade = Math.max(0, 1 - (elapsed / COMET_FLASH_MS));
        const sx = d.sx, sy = d.sy, sr = d.sr;
        const p1 = (elapsed / 950) % 1;
        const p2 = ((elapsed + 475) / 950) % 1;
        // Soft bright halo behind triggering comet
        ctx.beginPath();
        ctx.arc(sx, sy, sr + 12, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(34,211,238,${0.32 * fade})`;
        ctx.fill();
        // Outer electric cyan radar pulse
        ctx.beginPath();
        ctx.arc(sx, sy, sr + 5 + p1 * 34, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(34,211,238,${(1 - p1) * fade * 0.95})`;
        ctx.lineWidth = 2.4;
        ctx.stroke();
        // Inner white/gold secondary shockwave
        ctx.beginPath();
        ctx.arc(sx, sy, sr + 4 + p2 * 26, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(253,224,71,${(1 - p2) * fade * 0.85})`;
        ctx.lineWidth = 1.8;
        ctx.stroke();
        // Crisp white ring + bold callout label
        ctx.beginPath();
        ctx.arc(sx, sy, sr + 2.5, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(255,255,255,${0.95 * fade})`;
        ctx.lineWidth = 2.2;
        ctx.stroke();
        ctx.font = '700 11px "DM Mono", ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillStyle = `rgba(255,255,255,${Math.min(1, fade * 1.4)})`;
        ctx.fillText(`🚀 ${d.sym} ${pctStr(d.dayPct)}`, sx, sy - sr - 12);
      }
    }

    // Foreground pass for Spotlighted stock(s) so they pop crisply over dimmed universe
    if (spot && spotlitList && spotlitList.length) {
      for (let i = 0; i < spotlitList.length; i++) {
        drawDot(spotlitList[i], false, true);
      }
      // Label spotlit stocks cleanly (all if <= 18, otherwise top 15 by live move + flow so zero text pileups)
      const labelPool = spotlitList.length <= 18
        ? spotlitList
        : [...spotlitList].sort((a, b) => (Math.abs(b.dayPct) + (b.flowImpY || 0) * 5) - (Math.abs(a.dayPct) + (a.flowImpY || 0) * 5)).slice(0, 15);
      ctx.textAlign = 'center';
      for (let i = 0; i < labelPool.length; i++) {
        const d = labelPool[i];
        const isSingle = spot.type === 'sym';
        ctx.font = isSingle ? '700 11px "DM Mono", ui-monospace, monospace' : '700 9.5px "DM Mono", ui-monospace, monospace';
        ctx.fillStyle = isSingle ? '#ffffff' : '#a5f3fc';
        const lbl = isSingle ? `${d.sym} ${pctStr(d.dayPct)}` : d.sym;
        ctx.fillText(lbl, d.sx, d.sy - d.sr - (isSingle ? 10 : 7));
      }
    }

    // Buy Zone = Pulsing GREEN Flashing Sonar Rings Around ANY Visible Dot with Hydrated Trail (ZERO hover needed, 10s hold) + 10s Global / 5-min Per-Symbol Chime
    if (visibleDots.length > 0) {
      for (let i = 0; i < visibleDots.length; i++) {
        const wd = visibleDots[i];
        if (!wd || !matchesSwarmVisible(wd)) continue;
        const wtr = st.trailCache.get(wd.sym);
        if (!hasBuyZonePts(wtr)) continue;
        const bz = getCachedTrailBuyZone(wd, wtr, nowMs);
        if (!bz) continue;
        const bzHit = evalWatchBuyZoneHit(wd, bz, nowMs);
        if (!bzHit.activeX && !bzHit.activeY) continue;

        const gx = wd.sx, gy = wd.sy;
        const baseR = (Number.isFinite(wd.sr) ? wd.sr : 6) + 3;
        if (gx >= -24 && gx <= w + 24 && gy >= -24 && gy <= h + 24) {
          const isTurbo = !!bzHit.turboVol;
          const pulse = 0.5 + 0.5 * Math.sin(ts * (isTurbo ? 0.018 : 0.012));
          const waveRate = isTurbo ? 0.0026 : 0.0018;
          const ph1 = ((ts * waveRate) % 1);
          const ph2 = ((ts * waveRate + 0.5) % 1);
          const maxSpread = isTurbo ? 27 : 22;
          ctx.save();
          ctx.shadowColor = isTurbo ? 'rgba(52,211,153,1)' : 'rgba(16,185,129,0.95)';
          ctx.shadowBlur = (isTurbo ? 14 : 8) + pulse * (isTurbo ? 14 : 10);
          // Two staggered expanding GREEN sonar rings around live dot (brighter/faster double-wave when turboVol)
          ctx.beginPath();
          ctx.arc(gx, gy, baseR + ph1 * maxSpread, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(52,211,153,${((1 - ph1) * (isTurbo ? 1.0 : 0.95)).toFixed(2)})`;
          ctx.lineWidth = (isTurbo ? 3.2 : 2.4) + pulse * 0.8;
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(gx, gy, baseR + ph2 * maxSpread, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(${isTurbo ? '110,231,183' : '16,185,129'},${((1 - ph2) * (isTurbo ? 0.96 : 0.88)).toFixed(2)})`;
          ctx.lineWidth = (isTurbo ? 2.6 : 2.0) + pulse * 0.6;
          ctx.stroke();
          // Tight pulsing emerald halo on dot rim
          ctx.beginPath();
          ctx.arc(gx, gy, baseR + 1.5, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(110,231,183,${((isTurbo ? 0.80 : 0.65) + pulse * (isTurbo ? 0.20 : 0.35)).toFixed(2)})`;
          ctx.lineWidth = isTurbo ? 2.8 : 2.2;
          ctx.stroke();
          ctx.restore();
          drawTrailTag(`⚡ ${wd.sym} BUY ZONE`, gx, gy - baseR - 14, '#6ee7b7', 'rgba(16,185,129,0.95)');
        }

        const lastC = st.watchBzChimeAt.get(wd.sym) || 0;
        const globalThrottleMs = bzHit.turboVol ? 3000 : 10000;
        if ((nowMs - lastC) >= 300000) {
          st.watchBzChimeAt.set(wd.sym, nowMs);
          if (st.chimeOn && (nowMs - (st._lastGlobalBzChimeAt || 0)) >= globalThrottleMs) {
            st._lastGlobalBzChimeAt = nowMs;
            playCometChime();
          }
          logBuyZoneHit({
            sym: wd.sym,
            source: st.watchlist.has(wd.sym) ? 'watch_auto' : 'visible_auto',
            mode: bz.mode,
            hitPx: Number.isFinite(wd.ltp) ? wd.ltp : 0,
            hitDp: wd.dayPct,
            hitCir: wd.cir,
            zoneDp: Number.isFinite(bz.xPoc) ? bz.xPoc : bz.anchorDp,
            zoneCir: Number.isFinite(bz.yPoc) ? bz.yPoc : bz.anchorCir,
          });
        }
      }
    }

    // Sell Zone (HOLDINGS ONLY — purely visual, zero auto-sell) = Pulsing RED Flashing Sonar Rings Around Held Dot (10s hold)
    if (visibleDots.length > 0) {
      for (let i = 0; i < visibleDots.length; i++) {
        const hd = visibleDots[i];
        if (!hd || !hd.held) continue;
        const htr = st.trailCache.get(hd.sym);
        const hbz = hasBuyZonePts(htr) ? getCachedTrailBuyZone(hd, htr, nowMs) : null;
        const sz = evalHeldSellZoneHit(hd, hbz, nowMs);
        if (!sz.active) continue;

        const rx = hd.sx, ry = hd.sy;
        const baseR = (Number.isFinite(hd.sr) ? hd.sr : 6) + 3;
        if (rx >= -24 && rx <= w + 24 && ry >= -24 && ry <= h + 24) {
          const pulse = 0.5 + 0.5 * Math.sin(ts * 0.014);
          const ph1 = ((ts * 0.0020) % 1);
          const ph2 = ((ts * 0.0020 + 0.5) % 1);
          ctx.save();
          ctx.shadowColor = 'rgba(239,68,68,0.95)';
          ctx.shadowBlur = 8 + pulse * 10;
          // Two staggered expanding RED sonar rings around held dot
          ctx.beginPath();
          ctx.arc(rx, ry, baseR + ph1 * 22, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(248,113,113,${((1 - ph1) * 0.95).toFixed(2)})`;
          ctx.lineWidth = 2.4 + pulse * 0.8;
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(rx, ry, baseR + ph2 * 22, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(239,68,68,${((1 - ph2) * 0.90).toFixed(2)})`;
          ctx.lineWidth = 2.0 + pulse * 0.6;
          ctx.stroke();
          // Tight pulsing red halo on held dot rim
          ctx.beginPath();
          ctx.arc(rx, ry, baseR + 1.5, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(252,165,165,${(0.65 + pulse * 0.35).toFixed(2)})`;
          ctx.lineWidth = 2.2;
          ctx.stroke();
          ctx.restore();
          drawTrailTag(`🔴 ${hd.sym} SELL ZONE`, rx, ry - baseR - 14, '#fca5a5', 'rgba(239,68,68,0.95)');
        }
      }
    }

    // Render Sir's Manual Stamp Cross-Section Tripwires (vertical Day% + horizontal CIR% + live axis-hit emerald alerts!)
    if (st.manualStamps.length) {
      if (!st._lastStampCheckAt || (nowMs - st._lastStampCheckAt) >= 400) {
        st._lastStampCheckAt = nowMs;
        checkStampHits(nowMs);
      }
      for (let i = 0; i < st.manualStamps.length; i++) {
        const ms = st.manualStamps[i];
        const [mx, my] = toTrailScreen(ms.dp, ms.cir);
        const isFocused = Boolean(ms.sym && ms.sym === hotSym);
        const xHit = Boolean(ms._hitXAt && (nowMs - ms._hitXAt) < 15000);
        const yHit = Boolean(ms._hitYAt && (nowMs - ms._hitYAt) < 15000);
        const anyHit = xHit || yHit;

        ctx.save();
        // Persistent vertical dashed tripwire line at stamp.dp
        if (mx >= 24 && mx <= w - 8) {
          ctx.strokeStyle = xHit ? 'rgba(52,211,153,0.85)' : (isFocused ? 'rgba(192,132,252,0.55)' : 'rgba(192,132,252,0.28)');
          ctx.lineWidth = xHit ? 1.8 : 1.0;
          ctx.setLineDash(xHit ? [6, 3] : [4, 4]);
          ctx.beginPath();
          ctx.moveTo(mx, 18);
          ctx.lineTo(mx, h - 20);
          ctx.stroke();
        }
        // Persistent horizontal dashed tripwire line at stamp.cir
        if (my >= 18 && my <= h - 20) {
          ctx.strokeStyle = yHit ? 'rgba(52,211,153,0.85)' : (isFocused ? 'rgba(192,132,252,0.55)' : 'rgba(192,132,252,0.28)');
          ctx.lineWidth = yHit ? 1.8 : 1.0;
          ctx.setLineDash(yHit ? [6, 3] : [4, 4]);
          ctx.beginPath();
          ctx.moveTo(26, my);
          ctx.lineTo(w - 10, my);
          ctx.stroke();
        }
        ctx.setLineDash([]);
        ctx.restore();

        if (mx < -12 || mx > w + 12 || my < -12 || my > h + 12) continue;
        ctx.save();
        if (anyHit) {
          const ph = ((ts * 0.0018) % 1);
          ctx.beginPath();
          ctx.arc(mx, my, 7 + ph * 18, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(52,211,153,${(1 - ph) * 0.90})`;
          ctx.lineWidth = 2.0;
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(mx, my, 6.5, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(5,9,17,0.88)';
        ctx.fill();
        ctx.strokeStyle = anyHit ? '#34d399' : '#c4b5fd';
        ctx.lineWidth = anyHit ? 2.2 : 1.8;
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(mx - 4.2, my); ctx.lineTo(mx + 4.2, my);
        ctx.moveTo(mx, my - 4.2); ctx.lineTo(mx, my + 4.2);
        ctx.strokeStyle = anyHit ? '#a7f3d0' : '#f8fafc';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.restore();
        const dpS = (ms.dp >= 0 ? '+' : '') + ms.dp.toFixed(1) + '%';
        const cirPct = Math.round(ms.cir * 100);
        let mLbl, tagCol, tagBorder;
        if (anyHit && ms.sym) {
          mLbl = (xHit && yHit)
            ? `⚡ ${ms.sym} HIT ${dpS} · ${cirPct}%`
            : (xHit ? `⚡ ${ms.sym} HIT ${dpS}` : `⚡ ${ms.sym} HIT ${cirPct}% CIR`);
          tagCol = '#6ee7b7';
          tagBorder = 'rgba(52,211,153,0.90)';
        } else {
          mLbl = `${ms.sym ? ms.sym + ' ' : ''}${dpS} · ${cirPct}%`;
          tagCol = '#f5f3ff';
          tagBorder = 'rgba(167,139,250,0.80)';
        }
        drawTrailTag(mLbl, mx, my - 14, tagCol, tagBorder);
      }
    }

    // Render Interactive Full-Canvas Crosshair + Live Axis Readouts when ⊕ Stamp mode is ON
    if (st.crosshairMode && st.crosshairCursor) {
      const cc = st.crosshairCursor;
      ctx.save();
      ctx.strokeStyle = 'rgba(248,250,252,0.35)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(cc.sx, 16); ctx.lineTo(cc.sx, h - 18);
      ctx.moveTo(26, cc.sy); ctx.lineTo(w - 10, cc.sy);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
      const xRead = (cc.dp >= 0 ? '+' : '') + cc.dp.toFixed(2) + '%';
      const yRead = Math.round(cc.cir * 100) + '% CIR';
      drawTrailTag(xRead, Math.max(36, Math.min(w - 36, cc.sx)), h - 10, '#f8fafc', 'rgba(167,139,250,0.85)');
      drawTrailTag(yRead, 36, Math.max(18, Math.min(h - 24, cc.sy)), '#f8fafc', 'rgba(167,139,250,0.85)');
    }

    drawRubberBand(ctx, 'swarm');
    ctx.restore();
    st.rafId = requestAnimationFrame(drawSwarmFrame);
  }

  function updateSubViewButtons() {
    document.querySelectorAll('.pond-sub-btn').forEach(btn => {
      const on = btn.getAttribute('data-pond-sub') === st.subView;
      btn.className = 'pond-sub-btn px-2.5 py-1 rounded-lg border font-mono text-[11px] font-semibold cursor-pointer transition-all ' +
        (on ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200' : 'bg-obs-bg border-obs-border text-obs-t2 hover:text-obs-t1');
    });
    const sbar = $('swarmControlBar');
    if (sbar) sbar.classList.toggle('hidden', st.subView !== 'swarm');
    const pSwarm = $('pondSubSwarm'), pSec = $('pondSubSectors'), pRun = $('pondSubRunway');
    if (pSwarm) pSwarm.classList.toggle('hidden', st.subView !== 'swarm');
    if (pSec) pSec.classList.toggle('hidden', st.subView !== 'sectors');
    if (pRun) pRun.classList.toggle('hidden', st.subView !== 'runway');
    updateResetZoomBtn();
  }

  function syncAnimationLoop() {
    const isCanvas = st.subView === 'swarm';
    const shouldRun = st.mode === 'pond' && isCanvas && st.activeTab === 'grid' && !document.hidden;
    if (st.rafId) {
      cancelAnimationFrame(st.rafId);
      st.rafId = null;
    }
    if (shouldRun) {
      resizeSwarmCanvas();
      st.rafId = requestAnimationFrame(drawSwarmFrame);
    }
    // Manage sub-second 350ms Swarm SSE stream when Swarm or Sector Gravity is active & visible (zero leaks!)
    const shouldStreamSwarm = st.mode === 'pond' && (st.subView === 'swarm' || st.subView === 'sectors') && st.activeTab === 'grid' && !document.hidden;
    if (shouldStreamSwarm) {
      updatePhaseBadge();
      startSwarmStream();
    } else {
      stopSwarmStream();
      if (st.swarmPollTimer) { clearInterval(st.swarmPollTimer); st.swarmPollTimer = null; }
    }
  }

  function setMode(mode) {
    const next = mode === 'pond' ? 'pond' : 'table';
    st.mode = next;
    const isPond = next === 'pond';
    const bTbl = $('btnViewTable'), bPnd = $('btnViewPond');
    const activeCls = 'px-2.5 py-1 rounded-md font-semibold transition-all cursor-pointer bg-emerald-500/20 text-emerald-300 border border-emerald-500/40';
    const idleCls = 'px-2.5 py-1 rounded-md font-semibold transition-all cursor-pointer text-obs-t2 hover:text-obs-t1 border border-transparent';
    if (bTbl) bTbl.className = isPond ? idleCls : activeCls;
    if (bPnd) bPnd.className = (isPond ? activeCls : idleCls) + ' flex items-center gap-1';

    const tblWrap = $('rankTableWrap'), pager = $('gridPager'), host = $('pondVizHost');
    if (tblWrap) tblWrap.classList.toggle('hidden', isPond);
    if (pager) pager.classList.toggle('hidden', isPond);
    if (host) host.classList.toggle('hidden', !isPond);

    if (isPond) {
      ensureShell();
      if (!st.rows.length && window.CK && typeof window.CK.getStocks === 'function') {
        ingestRows(window.CK.getStocks(), []);
      }
      fetchPondData(true);
      if (!st.pollTimer) {
        st.pollTimer = setInterval(() => {
          if (st.mode === 'pond' && st.activeTab === 'grid' && !document.hidden) fetchPondData(false);
        }, 15000);
      }
      updateSubViewButtons();
      if (st.subView === 'sectors') renderSectorsView();
      else if (st.subView === 'runway') renderRunwayView();
      syncAnimationLoop();
    } else {
      if (st.expanded) setExpanded(false);
      if (st.fullscreen && document.exitFullscreen) document.exitFullscreen().catch(() => {});
      stopSwarmStream();
      if (st.pollTimer) { clearInterval(st.pollTimer); st.pollTimer = null; }
      if (st.swarmPollTimer) { clearInterval(st.swarmPollTimer); st.swarmPollTimer = null; }
      st.swarmPinSym = null;
      st.swarmHoverSym = null;
      st.swarmSpotlight = null;
      st.swarmHoverSpotlight = null;
      syncAnimationLoop();
    }
  }

  function setSubView(sub) {
    const clean = sub === 'pond' ? 'swarm' : sub;
    if (!['swarm', 'sectors', 'runway'].includes(clean)) return;
    st.subView = clean;
    updateSubViewButtons();
    if (clean === 'sectors') renderSectorsView();
    else if (clean === 'runway') renderRunwayView();
    syncAnimationLoop();
  }

  function setSwarmAxis(ax) {
    if (!['flow', 'daycir'].includes(ax)) return;
    st.swarmAxisMode = ax;
    st.swarmCam = { z: 1, tz: 1, ox: 0, oy: 0, tox: 0, toy: 0 };
    recomputeSwarmTargets();
    updateSwarmColorButtons();
    updateSwarmCountLabel();
  }

  function setSwarmScale(mode) {
    if (!['abs', 'rel'].includes(mode)) return;
    st.swarmScaleMode = mode;
    st.swarmCam = { z: 1, tz: 1, ox: 0, oy: 0, tox: 0, toy: 0 };
    if (!st.relTape.ready && st.swarmDots.length) computeRelativeTapeBaselines();
    recomputeSwarmTargets();
    updateSwarmColorButtons();
    updateSwarmCountLabel();
    renderCometStrip();
    if (st.swarmPinSym || st.swarmHoverSym) renderSwarmTooltip(st.swarmPinSym || st.swarmHoverSym);
  }

  // Backwards-compatible shim mapping legacy scope calls onto unified composable filters
  function setSwarmScope(scp) {
    if (!['all', 'tradeable', 'watch'].includes(scp)) return;
    if (scp === 'all') {
      st.swarmFilters.tradeable = false;
      st.swarmFilters.watchOnly = false;
    } else if (scp === 'tradeable') {
      st.swarmFilters.tradeable = true;
      st.swarmFilters.watchOnly = false;
    } else if (scp === 'watch') {
      st.swarmFilters.watchOnly = true;
      if (st.search) {
        st.search = '';
        st._lastSearchTopSym = null;
        const si = $('searchInput'), clr = $('searchClear');
        if (si && si.value) si.value = '';
        if (clr) { clr.classList.add('hidden'); clr.classList.remove('inline-flex'); }
        hideSearchDropdown();
      }
    }
    saveSwarmPrefsLocal();
    recomputeSwarmTargets();
    updateSwarmColorButtons();
    updateSwarmCountLabel();
    renderCometStrip();
  }

  function setSwarmColor(mode) {
    if (!['day', 'sector'].includes(mode)) return;
    st.swarmColorBy = mode;
    if (mode === 'day') {
      if (st.swarmLegendFilter && st.swarmLegendFilter.startsWith('sec:')) st.swarmLegendFilter = null;
    } else if (st.sectorFilter) {
      const si = st.swarmSectors.findIndex(s => normSec(s) === normSec(st.sectorFilter));
      st.swarmLegendFilter = si >= 0 ? 'sec:' + si : null;
    } else {
      st.swarmLegendFilter = null;
    }
    updateSwarmColorButtons();
    updateSwarmCountLabel();
  }

  function toggleSwarmFilter(key) {
    if (!st.swarmFilters || !(key in st.swarmFilters)) return;
    st.swarmFilters[key] = !st.swarmFilters[key];
    saveSwarmPrefsLocal();
    if (key === 'topRight' || key === 'watchOnly') recomputeSwarmTargets();
    updateSwarmColorButtons();
    updateSwarmCountLabel();
    renderCometStrip();
    if (st.swarmPinSym || st.swarmHoverSym) renderSwarmTooltip(st.swarmPinSym || st.swarmHoverSym);
  }

  function setSectorSort(mode) {
    if (!['dayPct', 'flow5m', 'hodCnt'].includes(mode)) return;
    st.sectorSort = mode;
    if (st.subView === 'sectors') renderSectorsView();
  }

  function spotlightSectorAndSwarm(sectorName) {
    const clean = sectorName ? String(sectorName).trim() : '';
    if (!clean) return;
    st.sectorFilter = null;
    if (st.swarmLegendFilter && st.swarmLegendFilter.startsWith('sec:')) st.swarmLegendFilter = null;
    updateSectorFilterPill();
    setSubView('swarm');
    spotlightSector(clean);
  }

  function resetSwarmFilters() {
    st.swarmFilters = { tradeable: true, hideUc: true, min2Cr: false, aboveVwap: false, topRight: false, noGapDown: false, pos5d: false, watchOnly: false };
    st.sectorFilter = null;
    st.swarmLegendFilter = null;
    saveSwarmPrefsLocal();
    recomputeSwarmTargets();
    updateSectorFilterPill();
    updateSwarmColorButtons();
    updateSwarmCountLabel();
    renderCometStrip();
  }

  function onSseDelta(q) {
    if (!q || typeof q !== 'object') return;
    const now = Date.now();
    let touchedHeld = false;
    let touchedSector = false;
    for (const sym of Object.keys(q)) {
      const u = q[sym];
      if (!u) continue;
      const prev = st.l5Map.get(sym) || {};
      const flashDir = (fin(u.ltp) && fin(prev.ltp) && u.ltp !== prev.ltp) ? (u.ltp > prev.ltp ? 1 : -1) : 0;
      st.l5Map.set(sym, {
        ltp: fin(u.ltp) ? u.ltp : prev.ltp,
        dayPct: fin(u.dayPct) ? u.dayPct : prev.dayPct,
        l5State: u.l5State || prev.l5State || '',
        spreadPct: fin(u.spreadPct) ? u.spreadPct : prev.spreadPct,
        flashDir: flashDir || prev.flashDir || 0,
        flashAt: flashDir ? now : (prev.flashAt || 0),
      });
      const r = st.bySym.get(sym);
      if (r) {
        if (fin(u.ltp)) r.ltp = u.ltp;
        if (fin(u.dayPct)) r.dayPct = u.dayPct;
        if (u.l5State) r.l5State = u.l5State;
        if (r.held) touchedHeld = true;
        touchedSector = true;
      }
      const d = st.swarmBySym.get(sym);
      if (d) {
        if (fin(u.ltp)) d.ltp = u.ltp;
        if (fin(u.dayPct)) d.dayPct = u.dayPct;
      }
    }
    if (st.mode !== 'pond') return;
    if (st.subView === 'runway' && touchedHeld) renderRunwayView();
    else if (st.subView === 'sectors' && touchedSector && (now - st.lastFrameTs > 1200)) {
      st.lastFrameTs = now;
      renderSectorsView();
    } else if (st.subView === 'swarm') {
      const tipSym = st.swarmPinSym || st.swarmHoverSym;
      if (tipSym && q[tipSym]) renderSwarmTooltip(tipSym);
      if (now - (st._lastCometStripAt || 0) > 750) renderCometStrip();
    }
  }

  function onCockpitPayload(p) {
    if (p && p.dynamicGtt) syncDynamicGtt(p.dynamicGtt);
    if (st.mode !== 'pond') return;
    if (p && Array.isArray(p.stocks) && !st.rows.length) {
      ingestRows(p.stocks, []);
    }
  }

  function onTabChange(tab) {
    st.activeTab = tab || 'grid';
    syncAnimationLoop();
  }

  function onSearch(val) {
    st.search = String(val || '').trim().toLowerCase();
    updateSwarmCountLabel();
    renderSearchDropdown(st.search);
  }

  window.RSPond = {
    setMode,
    setSubView,
    setSwarmAxis,
    setSwarmScale,
    setSwarmScope,
    setSwarmColor,
    toggleSwarmFilter,
    resetSwarmFilters,
    toggleWatchlist,
    isWatched,
    selectSearchStock,
    setSectorSort,
    spotlightSectorAndSwarm,
    setSectorFilter,
    clearSectorFilter,
    focusStock,
    toggleSwarmLegend,
    executeIocBuy,
    executeSellIoc,
    focusComet,
    spotlightSector,
    hoverSpotlight,
    clearHoverSpotlight,
    clearSwarmSpotlight,
    toggleChime,
    toggleCrosshair,
    toggleExpand,
    toggleFullscreen,
    resetZoom,
    unpinSwarm: () => {
      clearTerminalIocStatus(st.swarmPinSym);
      st.swarmPinSym = null;
      st.swarmHoverSym = null;
      st.swarmTipDrag = null;
      if (st.swarmSpotlight && st.swarmSpotlight.type === 'sym') {
        st.swarmSpotlight = null;
        renderCometStrip();
      }
      hideSwarmTooltip();
    },
    onSseDelta,
    onCockpitPayload,
    onTabChange,
    onSearch,
    _state: st,
  };

  // Auto-open Universe Swarm as the DEFAULT view on page load (Tradeable + Hide UC ON, zero extra click!)
  const bootDefaultSwarm = () => {
    syncWatchlistFromServer();
    if ($('pondVizHost') && st.mode === 'pond') setMode('pond');
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootDefaultSwarm, { once: true });
  } else {
    requestAnimationFrame(bootDefaultSwarm);
  }
})();
