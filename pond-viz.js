/* Rocket Scanner — Live Pond & Net, Sector Gravity Map & Holdings Runway Visualization
 * Zero extra backend endpoints; consumes /api/cockpit (on-demand when active) + existing SSE stream.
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

  const st = {
    mode: 'table',          // 'table' | 'pond'
    subView: 'pond',        // 'pond' | 'swarm' | 'sectors' | 'runway'
    filter: 'all',          // 'all' | 'net' | 'jumpers' | 'held' | 'absorbing'
    sectorFilter: null,     // canonical sector name shared across ALL 4 visual tabs
    pondLegendFilter: null, // null | 'green' | 'red' | 'held' | 'absorbing' | 'thin' | 'jumpers'
    swarmLegendFilter: null,// null | 'up' | 'down' | 'fast' | 'held' | 'sec:<idx>'
    iocCache: new Map(),    // sym -> { ts, plan }
    iocStatus: new Map(),   // sym -> { state: 'idle'|'placing'|'ok'|'err', msg }
    sellIocCache: new Map(),
    sellIocStatus: new Map(),
    miniChartCache: new Map(), // sym -> { ts, loading, bars, err } (15s TTL for 5m intraday mini-chart)
    miniChartTimer: null,      // 100ms hover debounce timer
    activeTab: 'grid',
    search: '',
    rows: [],               // Top-120 + all Held merged
    bySym: new Map(),
    heldRows: [],
    l5Map: new Map(),       // sym -> { l5State, spreadPct, tickAt, flashDir, flashAt }
    nodes: new Map(),       // sym -> { x, y, tx, ty, r, tr, phase, angle, seed }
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
    prevPondTs: 0,
    prevSwarmTs: 0,
    // Smooth zoom/pan cameras + rubber-band selection state
    pondCam: { z: 1, tz: 1, ox: 0, oy: 0, tox: 0, toy: 0 },
    swarmCam: { z: 1, tz: 1, ox: 0, oy: 0, tox: 0, toy: 0 },
    drag: null,             // { view: 'pond'|'swarm', x0, y0, x1, y1, moved: false }
    suppressClickUntil: 0,
    // Full-universe model-free Swarm state (~2,500 stocks, zero artificial gravity)
    swarmAxisMode: 'flow',  // 'flow' (Institutional Flow: vs VWAP% x 5m ₹Flow Impulse) | 'daycir' (Day% x CIR)
    swarmColorBy: 'day',    // 'day' | 'sector'
    swarmScope: 'all',      // 'all' | 'tradeable'
    swarmDots: [],          // array of dot objects
    swarmBySym: new Map(),  // sym -> dot
    swarmByIdx: [],         // integer idx -> dot (for 350ms dirty-delta SSE)
    swarmSectors: [],
    swarmGrid: new Map(),   // spatial hash cellKey -> [dot, ...]
    swarmHoverSym: null,
    swarmPinSym: null,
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
    b3Top20: new Map(),     // sym -> rank (1..20) for always-visible Blend3 diamond halo + PH-063 double-pulse
    wavefronts: [],         // top surging sectors
    chimeOn: false,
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
    recomputeNodeTargets();
    if (st.mode === 'pond') {
      updateFilterCounts();
      if (st.subView === 'sectors') renderSectorsView();
      else if (st.subView === 'runway') renderRunwayView();
      if (st.pinnedSym || st.hoveredSym) renderTooltip(st.pinnedSym || st.hoveredSym);
      if (window.CK && typeof window.CK.syncWatch === 'function') {
        const watchSyms = [
          ...st.heldRows.map(r => r.symbol),
          ...st.rows.slice(0, 50).map(r => r.symbol),
        ];
        window.CK.syncWatch(watchSyms);
      }
    }
  }

  function recomputeNodeTargets() {
    const cx = (st.canvasW || 900) * 0.5;
    const cy = (st.canvasH || 560) * 0.5;
    const maxR = Math.max(120, Math.min(cx, cy) - 34);
    const activeSet = new Set();

    // Group angles by sector so same-sector stocks swim in visual schools
    const sectorCounts = new Map();
    for (const r of st.rows) {
      const sec = r.sector || 'Other';
      sectorCounts.set(sec, (sectorCounts.get(sec) || 0) + 1);
    }
    const sectorSeen = new Map();

    for (const r of st.rows) {
      activeSet.add(r.symbol);
      const sec = r.sector || 'Other';
      const secBase = hashAngle(sec);
      const idxInSec = sectorSeen.get(sec) || 0;
      sectorSeen.set(sec, idxInSec + 1);
      const spread = Math.min(0.65, 0.14 * (sectorCounts.get(sec) || 1));
      const symJitter = ((hashAngle(r.symbol) / (Math.PI * 2)) - 0.5) * 0.22;
      const angle = secBase + (idxInSec - (sectorCounts.get(sec) - 1) * 0.5) * (spread / Math.max(1, sectorCounts.get(sec))) + symJitter;
      const rad = rankRadiusFrac(r.rank) * maxR;
      const tx = cx + Math.cos(angle) * rad;
      const ty = cy + Math.sin(angle) * rad;
      const tr = nodeRadiusFor(r);
      let node = st.nodes.get(r.symbol);
      if (!node) {
        // Spawn gently near outer rim for smooth glide-in
        const spawnR = Math.min(maxR * 0.96, rad + 36);
        node = {
          x: cx + Math.cos(angle) * spawnR,
          y: cy + Math.sin(angle) * spawnR,
          vx: 0, vy: 0,
          tx, ty, r: tr, tr,
          angle,
          phase: (hashAngle(r.symbol + '_p')),
          speed: 0.55 + ((hashAngle(r.symbol + '_s') / (Math.PI * 2)) * 0.65),
        };
        st.nodes.set(r.symbol, node);
      } else {
        node.tx = tx;
        node.ty = ty;
        node.tr = tr;
        node.angle = angle;
      }
    }
    // Prune dropped symbols
    for (const sym of st.nodes.keys()) {
      if (!activeSet.has(sym)) st.nodes.delete(sym);
    }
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

  function matchesFilter(r) {
    if (st.sectorFilter && normSec(r.sector) !== normSec(st.sectorFilter)) return false;
    if (st.search) {
      const q = st.search;
      if (!r.symbol.toLowerCase().includes(q) && !String(r.sector || '').toLowerCase().includes(q)) return false;
    }
    if (st.pondLegendFilter) {
      const f = st.pondLegendFilter;
      if (f === 'green' && !(fin(r.dayPct) && r.dayPct > 0.15)) return false;
      if (f === 'red' && !(fin(r.dayPct) && r.dayPct < -0.15)) return false;
      if (f === 'held' && !r.held) return false;
      if (f === 'absorbing' && r.l5State !== 'ABSORBING') return false;
      if (f === 'thin' && r.l5State !== 'THIN BOOK') return false;
      if (f === 'jumpers' && !(fin(r.rankDelta) && r.rankDelta >= 100)) return false;
    }
    if (st.filter === 'net') return r.rank <= 15;
    if (st.filter === 'jumpers') return fin(r.rankDelta) && r.rankDelta >= 100;
    if (st.filter === 'held') return !!r.held;
    if (st.filter === 'absorbing') return r.l5State === 'ABSORBING';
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
    if (f === 'fast') return Math.abs(d.velPct) >= 0.7;
    if (f === 'held') return !!d.held;
    if (f === 'b3top20') return st.b3Top20.has(d.sym);
    if (f.startsWith('sec:')) return d.secIdx === Number(f.slice(4));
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
    if (!st.sectorFilter) {
      lbl.textContent = total.toLocaleString('en-IN');
      return;
    }
    const target = normSec(st.sectorFilter);
    let cnt = 0;
    for (let i = 0; i < st.swarmDots.length; i++) {
      const ds = st.swarmSectors[st.swarmDots[i].secIdx] || 'Other';
      if (normSec(ds) === target) cnt++;
    }
    lbl.textContent = `${cnt.toLocaleString('en-IN')} / ${total.toLocaleString('en-IN')}`;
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
    updateFilterCounts();
    updateSwarmCountLabel();
    renderSwarmLegend();
    if (targetSubView && ['pond', 'swarm', 'sectors', 'runway'].includes(targetSubView)) {
      if (targetSubView === 'pond') resetZoom('pond');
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

  function focusStock(sym, targetSubView) {
    const cleanSym = String(sym || '').trim().toUpperCase();
    if (!cleanSym) return;
    const view = targetSubView === 'pond' ? 'pond' : 'swarm';
    // Clear conflicting filters only if the target stock would be hidden
    if (view === 'swarm') {
      const d = st.swarmBySym.get(cleanSym);
      if (d) {
        if (st.sectorFilter && normSec(st.swarmSectors[d.secIdx] || 'Other') !== normSec(st.sectorFilter)) {
          st.sectorFilter = null;
          updateSectorFilterPill();
        }
        if (st.swarmLegendFilter && !matchesSwarmLegend(d)) {
          st.swarmLegendFilter = null;
          renderSwarmLegend();
        }
        if (st.swarmScope === 'tradeable' && !d.tradeable && !d.held) {
          st.swarmScope = 'all';
          updateSwarmColorButtons();
        }
      }
      setSubView('swarm');
      const doZoom = () => {
        const dot = st.swarmBySym.get(cleanSym);
        if (!dot) return;
        focusComet(cleanSym);
      };
      if (st.swarmBySym.has(cleanSym)) requestAnimationFrame(doZoom);
      else setTimeout(doZoom, 140);
      return;
    }
    const r = st.bySym.get(cleanSym);
    if (r) {
      if (st.sectorFilter && normSec(r.sector) !== normSec(st.sectorFilter)) {
        st.sectorFilter = null;
        updateSectorFilterPill();
        updateFilterCounts();
      }
      if (st.pondLegendFilter && !matchesFilter(r)) {
        st.pondLegendFilter = null;
        document.querySelectorAll('.pond-leg-btn').forEach(btn => {
          btn.className = 'pond-leg-btn px-1.5 py-0.5 rounded border inline-flex items-center gap-1.5 cursor-pointer transition-all border-transparent hover:border-obs-borderHi text-obs-t3';
        });
      }
      if (st.filter !== 'all' && !matchesFilter(r)) {
        st.filter = 'all';
        updateFilterButtons();
      }
    }
    setSubView('pond');
    const doPondZoom = () => {
      const n = st.nodes.get(cleanSym);
      if (!n) return;
      const w = st.canvasW || 900, h = st.canvasH || 560;
      const cam = st.pondCam;
      cam.tz = 3.2;
      cam.tox = n.x - (w / cam.tz) * 0.5;
      cam.toy = n.y - (h / cam.tz) * 0.5;
      clampCam(cam, w, h);
      updateResetZoomBtn();
      st.pinnedSym = cleanSym;
      st.hoveredSym = cleanSym;
      renderTooltip(cleanSym);
    };
    if (st.nodes.has(cleanSym)) requestAnimationFrame(doPondZoom);
    else setTimeout(doPondZoom, 140);
  }

  function ensureShell() {
    const host = $('pondVizHost');
    if (!host || st.mounted) return;
    st.mounted = true;
    host.innerHTML = `
      <div class="shrink-0 px-3.5 py-2.5 bg-[#090d14] border-b border-obs-border flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-1.5 flex-wrap">
          <button type="button" data-pond-sub="pond" onclick="window.RSPond.setSubView('pond')" class="pond-sub-btn px-2.5 py-1 rounded-lg border font-mono text-[11px] font-semibold cursor-pointer transition-all">🕸️ Pond &amp; Net</button>
          <button type="button" data-pond-sub="swarm" onclick="window.RSPond.setSubView('swarm')" class="pond-sub-btn px-2.5 py-1 rounded-lg border font-mono text-[11px] font-semibold cursor-pointer transition-all">✨ Universe Swarm</button>
          <button type="button" data-pond-sub="sectors" onclick="window.RSPond.setSubView('sectors')" class="pond-sub-btn px-2.5 py-1 rounded-lg border font-mono text-[11px] font-semibold cursor-pointer transition-all">🪐 Sector Gravity</button>
          <button type="button" data-pond-sub="runway" onclick="window.RSPond.setSubView('runway')" class="pond-sub-btn px-2.5 py-1 rounded-lg border font-mono text-[11px] font-semibold cursor-pointer transition-all">🛫 Holdings Runway</button>
          <div id="pondActiveSectorPill" class="hidden inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-cyan-400/60 bg-cyan-500/20 text-cyan-200 font-mono text-[11px]"></div>
        </div>
        <div id="swarmControlBar" class="hidden flex items-center gap-1.5 flex-wrap font-mono text-[11px]">
          <span class="text-obs-t3 mr-1"><strong id="swarmCountLbl" class="text-obs-t1">0</strong> live NSE stocks · 100% Model-Free</span>
          <span class="text-obs-t3">Axes:</span>
          <button type="button" data-swarm-ax="flow" onclick="window.RSPond.setSwarmAxis('flow')" class="swarm-ax-btn px-2 py-0.5 rounded-md border cursor-pointer">Institutional Flow</button>
          <button type="button" data-swarm-ax="daycir" onclick="window.RSPond.setSwarmAxis('daycir')" class="swarm-ax-btn px-2 py-0.5 rounded-md border cursor-pointer">Day% × Range</button>
          <span class="text-obs-t3 ml-1">Scope:</span>
          <button type="button" data-swarm-scp="tradeable" onclick="window.RSPond.setSwarmScope('tradeable')" class="swarm-scp-btn px-2 py-0.5 rounded-md border cursor-pointer">Tradeable</button>
          <button type="button" data-swarm-scp="all" onclick="window.RSPond.setSwarmScope('all')" class="swarm-scp-btn px-2 py-0.5 rounded-md border cursor-pointer">All</button>
          <span class="text-obs-t3 ml-1">Color:</span>
          <button type="button" data-swarm-clr="day" onclick="window.RSPond.setSwarmColor('day')" class="swarm-clr-btn px-2.5 py-0.5 rounded-md border cursor-pointer">Day %</button>
          <button type="button" data-swarm-clr="sector" onclick="window.RSPond.setSwarmColor('sector')" class="swarm-clr-btn px-2.5 py-0.5 rounded-md border cursor-pointer">Sector</button>
        </div>
        <div id="pondFilterBar" class="flex items-center gap-1.5 flex-wrap font-mono text-[11px]">
          <button type="button" data-pond-flt="all" onclick="window.RSPond.setFilter('all')" class="pond-flt-btn px-2 py-0.5 rounded-md border cursor-pointer">All (<span id="pfCntAll">0</span>)</button>
          <button type="button" data-pond-flt="net" onclick="window.RSPond.setFilter('net')" class="pond-flt-btn px-2 py-0.5 rounded-md border cursor-pointer">In Net Top-15 (<span id="pfCntNet">0</span>)</button>
          <button type="button" data-pond-flt="jumpers" onclick="window.RSPond.setFilter('jumpers')" class="pond-flt-btn px-2 py-0.5 rounded-md border cursor-pointer">Jumpers ▲+100 (<span id="pfCntJump">0</span>)</button>
          <button type="button" data-pond-flt="held" onclick="window.RSPond.setFilter('held')" class="pond-flt-btn px-2 py-0.5 rounded-md border cursor-pointer">Held (<span id="pfCntHeld">0</span>)</button>
          <button type="button" data-pond-flt="absorbing" onclick="window.RSPond.setFilter('absorbing')" class="pond-flt-btn px-2 py-0.5 rounded-md border cursor-pointer">Absorbing (<span id="pfCntAbs">0</span>)</button>
        </div>
        <div class="flex items-center gap-1.5 font-mono text-[11px] shrink-0">
          <button id="btnPondResetZoom" type="button" onclick="window.RSPond.resetZoom()" title="Reset zoom (or double-click / Esc)" class="hidden px-2.5 py-1 rounded-lg border border-cyan-400/50 bg-cyan-500/20 text-cyan-200 hover:bg-cyan-500/30 cursor-pointer transition-all">🔍 Reset Zoom</button>
          <button id="btnPondExpand" type="button" onclick="window.RSPond.toggleExpand()" title="Fill browser viewport (Esc to exit)" class="px-2.5 py-1 rounded-lg border border-obs-border bg-obs-bg text-obs-t2 hover:text-obs-t1 hover:border-obs-borderHi cursor-pointer transition-all">⤢ Expand</button>
          <button id="btnPondFullscreen" type="button" onclick="window.RSPond.toggleFullscreen()" title="True monitor fullscreen" class="px-2.5 py-1 rounded-lg border border-obs-border bg-obs-bg text-obs-t2 hover:text-obs-t1 hover:border-obs-borderHi cursor-pointer transition-all">⛶ Fullscreen</button>
        </div>
      </div>

      <!-- Sub-view A: Live Pond & Net Canvas -->
      <div id="pondSubPond" class="relative w-full bg-[#060b14]">
        <canvas id="pondVizCanvas"></canvas>
        <div id="pondTooltip" class="hidden pond-glass absolute z-20 w-72 rounded-xl border border-obs-borderHi shadow-2xl p-3 text-xs font-mono text-obs-t1 pointer-events-auto"></div>
        <div class="shrink-0 px-3.5 py-2 bg-[#090d14]/90 border-t border-obs-border flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-obs-t3">
          <div id="pondLegendBar" class="flex flex-wrap items-center gap-1.5">
            <button type="button" data-pleg="green" onclick="window.RSPond.togglePondLegend('green')" class="pond-leg-btn px-1.5 py-0.5 rounded border border-transparent hover:border-obs-borderHi inline-flex items-center gap-1.5 cursor-pointer transition-all"><span class="w-2.5 h-2.5 rounded-full bg-emerald-400"></span>Green Day %</button>
            <button type="button" data-pleg="red" onclick="window.RSPond.togglePondLegend('red')" class="pond-leg-btn px-1.5 py-0.5 rounded border border-transparent hover:border-obs-borderHi inline-flex items-center gap-1.5 cursor-pointer transition-all"><span class="w-2.5 h-2.5 rounded-full bg-red-400"></span>Red Day %</button>
            <button type="button" data-pleg="held" onclick="window.RSPond.togglePondLegend('held')" class="pond-leg-btn px-1.5 py-0.5 rounded border border-transparent hover:border-obs-borderHi inline-flex items-center gap-1.5 cursor-pointer transition-all"><span class="w-2.5 h-2.5 rounded-full border-2 border-amber-400"></span>Held</button>
            <button type="button" data-pleg="absorbing" onclick="window.RSPond.togglePondLegend('absorbing')" class="pond-leg-btn px-1.5 py-0.5 rounded border border-transparent hover:border-obs-borderHi inline-flex items-center gap-1.5 cursor-pointer transition-all"><span class="w-2.5 h-2.5 rounded-full border-2 border-cyan-400"></span>Absorbing L5</button>
            <button type="button" data-pleg="thin" onclick="window.RSPond.togglePondLegend('thin')" class="pond-leg-btn px-1.5 py-0.5 rounded border border-transparent hover:border-obs-borderHi inline-flex items-center gap-1.5 cursor-pointer transition-all"><span class="w-2.5 h-2.5 rounded-full border border-dashed border-amber-400"></span>Thin Book</button>
            <button type="button" data-pleg="jumpers" onclick="window.RSPond.togglePondLegend('jumpers')" class="pond-leg-btn px-1.5 py-0.5 rounded border border-transparent hover:border-obs-borderHi inline-flex items-center gap-1.5 cursor-pointer transition-all"><span class="text-emerald-300">━━▶</span>ΔRank ▲+100</button>
          </div>
          <div>Drag to Zoom · Double-click to Reset · Click legend to filter · Click stock to pin</div>
        </div>
      </div>

      <!-- Sub-view A2: Full-Universe Model-Free Swarm (~2,500 NSE stocks) -->
      <div id="pondSubSwarm" class="hidden relative w-full bg-[#050911]">
        <div id="swarmCometStrip" class="shrink-0 px-3.5 py-1.5 bg-[#070d18] border-b border-obs-border/80 flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-mono">
          <div id="swarmCometChips" class="flex flex-wrap items-center gap-1.5 text-obs-t3">
            <span class="text-cyan-300 font-semibold">☄️ Live Comets:</span>
            <span>Listening on 350ms dirty-delta stream…</span>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <span id="swarmPhaseBadge" class="px-1.5 py-0.5 rounded border text-[9.5px] font-semibold"></span>
            <button id="btnSwarmChime" type="button" onclick="window.RSPond.toggleChime()" title="Subtle audio ping on new Breakaway Comet" class="px-2 py-0.5 rounded border border-obs-border bg-obs-bg text-obs-t3 hover:text-obs-t1 cursor-pointer">🔕 Chime: OFF</button>
          </div>
        </div>
        <canvas id="swarmVizCanvas" style="display:block;width:100%;height:580px;cursor:crosshair"></canvas>
        <div id="swarmTooltip" class="hidden pond-glass absolute z-20 w-72 rounded-xl border border-obs-borderHi shadow-2xl p-3 text-xs font-mono text-obs-t1 pointer-events-auto"></div>
        <div class="shrink-0 px-3.5 py-2 bg-[#090d14]/90 border-t border-obs-border flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-obs-t3">
          <div id="swarmLegendBar" class="flex flex-wrap items-center gap-3">
            <span class="inline-flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded-full bg-emerald-400"></span>Up Today</span>
            <span class="inline-flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded-full bg-red-400"></span>Down Today</span>
            <span class="inline-flex items-center gap-1.5"><span class="text-cyan-300">━━●</span>Fast Velocity Comet Tail</span>
            <span class="inline-flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded-full border-2 border-amber-400"></span>Held</span>
          </div>
          <div id="swarmAxisCaption">X = Price vs VWAP % · Y = Live 5m ₹Flow Impulse · Bright ring = CIR ≥ 80% · Tails = Liquid ≥₹50L/5m Surge</div>
        </div>
      </div>

      <!-- Sub-view B: Sector Gravity Map -->
      <div id="pondSubSectors" class="hidden p-4 bg-[#060b14]"></div>

      <!-- Sub-view C: Holdings Runway -->
      <div id="pondSubRunway" class="hidden p-4 bg-[#060b14]"></div>
    `;

    const canvas = $('pondVizCanvas');
    if (canvas) {
      canvas.addEventListener('mousedown', ev => onDragStart('pond', canvas, ev));
      canvas.addEventListener('mousemove', ev => { if (!onDragMove('pond', canvas, ev)) onCanvasMove(ev); });
      canvas.addEventListener('mouseup', ev => onDragEnd('pond', canvas, ev));
      canvas.addEventListener('dblclick', () => resetZoom('pond'));
      canvas.addEventListener('wheel', ev => onCanvasWheel('pond', canvas, ev), { passive: false });
      canvas.addEventListener('mouseleave', () => {
        if (st.drag && st.drag.view === 'pond') st.drag = null;
        if (!st.pinnedSym) {
          st.hoveredSym = null;
          hideTooltip();
        }
      });
      canvas.addEventListener('click', onCanvasClick);
    }
    const sCanvas = $('swarmVizCanvas');
    if (sCanvas) {
      sCanvas.addEventListener('mousedown', ev => onDragStart('swarm', sCanvas, ev));
      sCanvas.addEventListener('mousemove', ev => { if (!onDragMove('swarm', sCanvas, ev)) onSwarmMove(ev); });
      sCanvas.addEventListener('mouseup', ev => onDragEnd('swarm', sCanvas, ev));
      sCanvas.addEventListener('dblclick', () => resetZoom('swarm'));
      sCanvas.addEventListener('wheel', ev => onCanvasWheel('swarm', sCanvas, ev), { passive: false });
      sCanvas.addEventListener('mouseleave', () => {
        if (st.drag && st.drag.view === 'swarm') st.drag = null;
        if (!st.swarmPinSym) {
          st.swarmHoverSym = null;
          hideSwarmTooltip();
        }
      });
      sCanvas.addEventListener('click', onSwarmClick);
    }
    window.addEventListener('resize', () => { resizeCanvas(); resizeSwarmCanvas(); });
    window.addEventListener('beforeunload', stopSwarmStream);
    document.addEventListener('visibilitychange', syncAnimationLoop);
    document.addEventListener('fullscreenchange', () => {
      st.fullscreen = document.fullscreenElement === $('pondVizHost');
      updateScreenButtons();
      setTimeout(() => { resizeCanvas(); resizeSwarmCanvas(); }, 40);
      setTimeout(() => { resizeCanvas(); resizeSwarmCanvas(); }, 180);
    });
    document.addEventListener('keydown', ev => {
      if (ev.key !== 'Escape') return;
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
          if (st.mode === 'pond') { resizeCanvas(); resizeSwarmCanvas(); }
        });
      });
      st.resizeObs.observe(host);
    }
    updateSubViewButtons();
    updateFilterButtons();
    updateSwarmColorButtons();
    updateScreenButtons();
    updateSectorFilterPill();
  }

  function isImmersive() { return !!(st.expanded || st.fullscreen); }

  function activeCam() {
    if (st.subView === 'swarm') return st.swarmCam;
    if (st.subView === 'pond') return st.pondCam;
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
    const cam = target === 'swarm' ? st.swarmCam : target === 'pond' ? st.pondCam : null;
    if (!cam) return;
    cam.tz = 1; cam.tox = 0; cam.toy = 0;
    updateResetZoomBtn();
  }

  function onDragStart(view, canvas, ev) {
    if (ev.button !== 0) return;
    const rect = canvas.getBoundingClientRect();
    const x = ev.clientX - rect.left;
    const y = ev.clientY - rect.top;
    st.drag = { view, x0: x, y0: y, x1: x, y1: y, moved: false };
  }

  function onDragMove(view, canvas, ev) {
    if (!st.drag || st.drag.view !== view) return false;
    const rect = canvas.getBoundingClientRect();
    st.drag.x1 = Math.max(0, Math.min(rect.width, ev.clientX - rect.left));
    st.drag.y1 = Math.max(0, Math.min(rect.height, ev.clientY - rect.top));
    if (Math.hypot(st.drag.x1 - st.drag.x0, st.drag.y1 - st.drag.y0) > 6) {
      st.drag.moved = true;
      hideTooltip();
      hideSwarmTooltip();
    }
    return st.drag.moved;
  }

  function onDragEnd(view, canvas, ev) {
    if (!st.drag || st.drag.view !== view) return;
    const d = st.drag;
    st.drag = null;
    const rect = canvas.getBoundingClientRect();
    const x1 = Math.max(0, Math.min(rect.width, ev.clientX - rect.left));
    const y1 = Math.max(0, Math.min(rect.height, ev.clientY - rect.top));
    const bw = Math.abs(x1 - d.x0);
    const bh = Math.abs(y1 - d.y0);
    if (Math.max(bw, bh) > 12) {
      st.suppressClickUntil = Date.now() + 220;
      const w = view === 'swarm' ? (st.swarmCanvasW || rect.width) : (st.canvasW || rect.width);
      const h = view === 'swarm' ? (st.swarmCanvasH || rect.height) : (st.canvasH || rect.height);
      const cam = view === 'swarm' ? st.swarmCam : st.pondCam;
      const sxMin = Math.min(d.x0, x1);
      const syMin = Math.min(d.y0, y1);
      const wxMin = cam.ox + sxMin / cam.z;
      const wyMin = cam.oy + syMin / cam.z;
      const worldW = Math.max(12, bw / cam.z);
      const worldH = Math.max(12, bh / cam.z);
      const nextZ = Math.min(14, Math.min(w / worldW, h / worldH));
      const worldCx = wxMin + worldW * 0.5;
      const worldCy = wyMin + worldH * 0.5;
      cam.tz = nextZ;
      cam.tox = worldCx - (w / nextZ) * 0.5;
      cam.toy = worldCy - (h / nextZ) * 0.5;
      clampCam(cam, w, h);
      updateResetZoomBtn();
    }
  }

  function onCanvasWheel(view, canvas, ev) {
    ev.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const mx = ev.clientX - rect.left;
    const my = ev.clientY - rect.top;
    const w = view === 'swarm' ? (st.swarmCanvasW || rect.width) : (st.canvasW || rect.width);
    const h = view === 'swarm' ? (st.swarmCanvasH || rect.height) : (st.canvasH || rect.height);
    const cam = view === 'swarm' ? st.swarmCam : st.pondCam;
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
    if (!st.drag || st.drag.view !== view || !st.drag.moved) return;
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
    setTimeout(() => { resizeCanvas(); resizeSwarmCanvas(); }, 20);
    setTimeout(() => { resizeCanvas(); resizeSwarmCanvas(); }, 180);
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

  function resizeCanvas() {
    const canvas = $('pondVizCanvas');
    if (!canvas || st.mode !== 'pond' || st.subView !== 'pond') return;
    const parent = canvas.parentElement;
    const rect = parent.getBoundingClientRect();
    const w = Math.max(320, Math.floor(rect.width));
    let h;
    if (isImmersive()) {
      const footerH = parent.lastElementChild ? parent.lastElementChild.getBoundingClientRect().height : 36;
      h = Math.max(240, Math.floor(rect.height - footerH));
    } else {
      h = Math.max(460, Math.min(620, Math.floor(window.innerHeight * 0.62)));
    }
    st.dpr = Math.min(window.devicePixelRatio || 1, 2);
    st.canvasW = w;
    st.canvasH = h;
    canvas.style.height = h + 'px';
    canvas.width = Math.floor(w * st.dpr);
    canvas.height = Math.floor(h * st.dpr);
    recomputeNodeTargets();
  }

  function hitTest(clientX, clientY) {
    const canvas = $('pondVizCanvas');
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const mx = clientX - rect.left;
    const my = clientY - rect.top;
    const cam = st.pondCam;
    const wx = cam.ox + mx / cam.z;
    const wy = cam.oy + my / cam.z;
    let best = null, bestD = Infinity;
    for (const r of st.rows) {
      if (!matchesFilter(r)) continue;
      const n = st.nodes.get(r.symbol);
      if (!n) continue;
      const dx = wx - n.x, dy = wy - n.y;
      const d = Math.hypot(dx, dy);
      if (d <= n.r + (7 / cam.z) && d < bestD) {
        best = r.symbol;
        bestD = d;
      }
    }
    return best;
  }

  function onCanvasMove(ev) {
    const hit = hitTest(ev.clientX, ev.clientY);
    const canvas = $('pondVizCanvas');
    if (canvas) canvas.style.cursor = hit ? 'pointer' : 'crosshair';
    if (st.pinnedSym) return;
    if (hit !== st.hoveredSym) {
      st.hoveredSym = hit;
      if (hit) renderTooltip(hit);
      else hideTooltip();
    }
  }

  function onCanvasClick(ev) {
    if (Date.now() < st.suppressClickUntil) return;
    const hit = hitTest(ev.clientX, ev.clientY);
    if (hit) {
      st.pinnedSym = (st.pinnedSym === hit) ? null : hit;
      st.hoveredSym = hit;
      if (st.pinnedSym) renderTooltip(st.pinnedSym);
      else hideTooltip();
    } else {
      st.pinnedSym = null;
      st.hoveredSym = null;
      hideTooltip();
    }
  }

  function hideTooltip() {
    const tip = $('pondTooltip');
    if (tip) tip.classList.add('hidden');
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
        if (st.pinnedSym === sym || st.hoveredSym === sym) renderTooltip(sym);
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
    fetch(HELPER + '/api/manual-ioc-quote?sym=' + encodeURIComponent(sym), { cache: 'no-store' })
      .then(r => r.json())
      .then(plan => {
        st.iocCache.set(sym, { ts: Date.now(), plan });
        if (st.pinnedSym === sym || st.hoveredSym === sym) renderTooltip(sym);
        if (st.swarmPinSym === sym || st.swarmHoverSym === sym) renderSwarmTooltip(sym);
      })
      .catch(e => {
        st.iocCache.set(sym, { ts: Date.now(), plan: { ok: false, reason: (e && e.message) || 'Quote fetch failed' } });
        if (st.pinnedSym === sym || st.hoveredSym === sym) renderTooltip(sym);
        if (st.swarmPinSym === sym || st.swarmHoverSym === sym) renderSwarmTooltip(sym);
      });
  }

  function pollBridgeStatus(sym, bridgeId, isSell) {
    const map = isSell ? st.sellIocStatus : st.iocStatus;
    let attempts = 0;
    let lastNote = '';
    let lastStatus = '';
    const redraw = () => {
      if (st.pinnedSym === sym || st.hoveredSym === sym) renderTooltip(sym);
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
          finish('ok', `Filled (${j.filled}/${j.qty})${isSell ? '' : ' · T18 Auto-Armed'}`, true);
          return;
        }
        if (stLow === 'partial') {
          finish('ok', `Partial Fill (${j.filled}/${j.qty})${lastNote ? ' · ' + lastNote : ''}${isSell ? '' : ' · T18 Auto-Armed'}`, true);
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
    if (st.pinnedSym === sym || st.hoveredSym === sym) renderTooltip(sym);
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
          if (typeof window.syncNativeKiteEntries === 'function') window.syncNativeKiteEntries().catch(() => {});
          pollBridgeStatus(sym, j.orderId, false);
        } else {
          const okMsg = `SUBMITTED #${j.orderId} · ${j.qty} sh (≤ ₹${j.limitPx} cap) · T18 Auto-Armed`;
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
    if (st.pinnedSym === sym || st.hoveredSym === sym) renderTooltip(sym);
    if (st.swarmPinSym === sym || st.swarmHoverSym === sym) renderSwarmTooltip(sym);
  }

  function fetchSellIocQuote(sym) {
    if (!sym) return;
    const cached = st.sellIocCache.get(sym);
    if (cached && (Date.now() - cached.ts) < 5000) return;
    st.sellIocCache.set(sym, { ts: Date.now(), plan: { loading: true } });
    fetch(HELPER + '/api/manual-ioc-sell-quote?sym=' + encodeURIComponent(sym), { cache: 'no-store' })
      .then(r => r.json())
      .then(plan => {
        st.sellIocCache.set(sym, { ts: Date.now(), plan });
        if (st.pinnedSym === sym || st.hoveredSym === sym) renderTooltip(sym);
        if (st.swarmPinSym === sym || st.swarmHoverSym === sym) renderSwarmTooltip(sym);
      })
      .catch(e => {
        st.sellIocCache.set(sym, { ts: Date.now(), plan: { ok: false, reason: (e && e.message) || 'Quote fetch failed' } });
        if (st.pinnedSym === sym || st.hoveredSym === sym) renderTooltip(sym);
        if (st.swarmPinSym === sym || st.swarmHoverSym === sym) renderSwarmTooltip(sym);
      });
  }

  async function executeSellIoc(sym) {
    if (!sym) return;
    const cur = st.sellIocStatus.get(sym);
    if (cur && cur.state === 'placing') return;
    st.sellIocStatus.set(sym, { state: 'placing', msg: 'Cancelling GTT & placing Sell IOC…' });
    if (st.pinnedSym === sym || st.hoveredSym === sym) renderTooltip(sym);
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
          if (typeof window.syncNativeKiteEntries === 'function') window.syncNativeKiteEntries().catch(() => {});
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
    if (st.pinnedSym === sym || st.hoveredSym === sym) renderTooltip(sym);
    if (st.swarmPinSym === sym || st.swarmHoverSym === sym) renderSwarmTooltip(sym);
  }

  function renderIocBlock(sym, held, isPinned) {
    const symSafe = String(sym || '').replace(/[^A-Z0-9._&-]/gi, '');
    if (!isPinned) {
      return `<div class="mt-2 pt-2 border-t border-obs-border/60 text-[10px] text-obs-t3">Click dot to pin &amp; unlock ${held ? '⚡ Sell IOC' : '⚡ Buy IOC + 5-Number HUD'}</div>`;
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
      return `
        <div class="mt-2 pt-2 border-t border-obs-border/60 space-y-1.5">
          <div class="grid grid-cols-2 gap-x-2 gap-y-0.5 text-[10px]">
            <div class="text-obs-t3">Live MTM</div><div class="text-right font-semibold ${mtmCls}">${plan.mtmRs >= 0 ? '+' : ''}₹${inr(plan.mtmRs)} (${pctStr(plan.retPct)})</div>
            <div class="text-obs-t3">L5 Bid / Depth</div><div class="text-right text-obs-t1">${plan.spreadPct.toFixed(2)}% · ${plan.depthMult}x</div>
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
      return `<div class="mt-2 pt-2 border-t border-obs-border/60 text-[10.5px] text-obs-t3">Computing 5-Number Execution HUD &amp; L5 depth…</div>`;
    }
    if (!plan.ok) {
      return `<div class="mt-2 pt-2 border-t border-obs-border/60"><div class="px-2 py-1 rounded bg-slate-800/80 border border-obs-border text-[10px] text-amber-300 leading-snug">IOC Blocked: ${esc(plan.reason || plan.blocked || 'Guardrail')}</div>${errHtml}</div>`;
    }
    const execMode = (window.COCKPIT_DATA && window.COCKPIT_DATA.executionMode) || 'blend4_m4_m6_m7_m9';
    const rankModeLbl = execMode === 'blend4_m4_m6_m7_m9' ? 'Blend4 Rank' : (execMode === 'blend3_m4_m6_m7' ? 'Blend3 Rank' : (execMode === 'blend50_m4_m6' ? 'Blend50 Rank' : 'Model Rank'));
    const rankStr = plan.b3Rank ? `#${plan.b3Rank}${fin(plan.b3Delta) ? (plan.b3Delta > 0 ? ` ▲+${plan.b3Delta}` : ` ▼${plan.b3Delta}`) : ''}` : 'Outside Top';
    const bandStr = plan.bandPct === null ? 'No Band' : `${plan.bandPct}%${fin(plan.ucRoomPct) ? ` (+${plan.ucRoomPct}% UC)` : ''}`;
    const shieldWarn = plan.panicShieldWarning
      ? `<div class="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-400/45 text-[9.5px] text-amber-300 font-semibold">🛡 ${esc(plan.physicsMode || 'PANIC_SHIELD')} (${Math.round((plan.expMult || 0.55) * 100)}%) — Manual Override Active</div>`
      : '';
    return `
      <div class="mt-2 pt-2 border-t border-obs-border/60 space-y-1.5">
        ${shieldWarn}
        <div class="grid grid-cols-2 gap-x-2 gap-y-0.5 text-[10px]">
          <div class="text-obs-t3">1. ${rankModeLbl}</div><div class="text-right text-cyan-200 font-semibold">${rankStr}</div>
          <div class="text-obs-t3">2. L5 Spread/Depth</div><div class="text-right text-obs-t1">${plan.spreadPct.toFixed(2)}% · ${plan.depthMult}x</div>
          <div class="text-obs-t3">3. Band / UC Room</div><div class="text-right text-obs-t1">${bandStr}</div>
          <div class="text-obs-t3">4. Free for 15:20</div><div class="text-right text-emerald-300">₹${inr(plan.postBuyFreeCashRs)}</div>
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

  function renderTooltip(sym) {
    const tip = $('pondTooltip');
    const r = st.bySym.get(sym);
    const n = st.nodes.get(sym);
    if (!tip || !r || !n) { hideTooltip(); return; }
    const symSafe = r.symbol.replace(/[^A-Z0-9._&-]/gi, '');
    const tvUrl = `https://in.tradingview.com/chart/?symbol=NSE%3A${encodeURIComponent(r.symbol)}`;
    const zone = r.rank <= 4 ? 'BUY NET (Top-4)' : r.rank <= 15 ? 'AT THE RIM (#5–15)' : r.rank <= 60 ? 'NEARBY POND' : 'OUTER POND';
    const zoneCls = r.rank <= 4 ? 'text-emerald-300 bg-emerald-500/15 border-emerald-400/40' : r.rank <= 15 ? 'text-cyan-300 bg-cyan-500/15 border-cyan-400/40' : 'text-obs-t2 bg-obs-bg border-obs-border';
    const dayCls = !fin(r.dayPct) ? 'text-obs-t2' : r.dayPct >= 0 ? 'text-emerald-400' : 'text-red-400';
    const deltaHtml = fin(r.rankDelta)
      ? (r.rankDelta > 0 ? `<span class="text-emerald-400">▲+${r.rankDelta}</span>` : r.rankDelta < 0 ? `<span class="text-red-400">▼${r.rankDelta}</span>` : `<span class="text-obs-t3">0</span>`)
      : '<span class="text-obs-t3">NEW</span>';
    const l5Badge = r.l5State === 'ABSORBING'
      ? '<span class="px-1.5 py-0.5 rounded text-[10px] bg-cyan-500/15 text-cyan-300 border border-cyan-400/40">ABSORBING</span>'
      : r.l5State === 'THIN BOOK'
        ? '<span class="px-1.5 py-0.5 rounded text-[10px] bg-amber-500/15 text-amber-300 border border-amber-400/40">THIN BOOK</span>'
        : r.l5State === 'UC <1.5%' || r.l5State === 'LC RISK'
          ? `<span class="px-1.5 py-0.5 rounded text-[10px] bg-red-500/15 text-red-300 border border-red-400/40">${esc(r.l5State)}</span>`
          : '';

    tip.innerHTML = `
      <div class="flex items-start justify-between gap-2 mb-1.5">
        <div>
          <div class="flex items-center gap-1.5">
            <span class="text-sm font-bold text-obs-t1">${esc(r.symbol)}</span>
            ${r.held ? '<span class="px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-500/20 text-amber-300 border border-amber-400/50">HELD</span>' : ''}
            ${l5Badge}
          </div>
          <button type="button" onclick="window.RSPond.setSectorFilter('${jsAttr(r.sector || 'Other')}','swarm')" title="Filter this sector in Universe Swarm" class="text-[10px] text-obs-t3 hover:text-cyan-300 hover:underline truncate max-w-[175px] block text-left cursor-pointer">${esc(r.sector || 'Other')} ↗</button>
        </div>
        <div class="flex items-center gap-1">
          <button type="button" onclick="if(typeof kiteOpen==='function')kiteOpen('${symSafe}')" title="Open in Zerodha Kite" class="w-6 h-6 rounded text-[10px] font-bold bg-orange-500/20 text-orange-300 border border-orange-500/40 hover:bg-orange-500/35 cursor-pointer">Z</button>
          <a href="${tvUrl}" target="_blank" rel="noopener noreferrer" title="Open in TradingView" class="w-6 h-6 rounded text-[10px] font-bold bg-blue-500/20 text-blue-300 border border-blue-500/40 hover:bg-blue-500/35 inline-flex items-center justify-center">T</a>
          ${st.pinnedSym ? `<button type="button" onclick="window.RSPond.unpin()" class="w-6 h-6 rounded text-xs text-obs-t3 hover:text-obs-t1 cursor-pointer">&times;</button>` : ''}
        </div>
      </div>
      <div class="mb-2 flex items-center gap-1.5 flex-wrap">
        <span class="px-1.5 py-0.5 rounded border text-[10px] ${zoneCls}">${zone}</span>
        <button type="button" onclick="window.RSPond.focusStock('${symSafe}','swarm')" class="px-1.5 py-0.5 rounded border border-cyan-400/40 bg-cyan-500/10 hover:bg-cyan-500/20 text-[9.5px] text-cyan-200 cursor-pointer" title="Locate in Universe Swarm">✨ Swarm</button>
        ${r.held ? `<button type="button" onclick="window.RSPond.setSubView('runway')" class="px-1.5 py-0.5 rounded border border-amber-400/40 bg-amber-500/10 hover:bg-amber-500/20 text-[9.5px] text-amber-200 cursor-pointer" title="Open in Holdings Runway">🛫 Runway</button>` : ''}
      </div>
      <div class="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
        <div class="text-obs-t3">LTP</div><div class="text-right font-semibold text-obs-t1">${fin(r.ltp) ? '₹' + r.ltp.toFixed(2) : '—'}</div>
        <div class="text-obs-t3">Live Day %</div><div class="text-right font-semibold ${dayCls}">${pctStr(r.dayPct)}</div>
        <div class="text-obs-t3">Blend3 Rank</div><div class="text-right">#${r.rank} (${deltaHtml})</div>
        <div class="text-obs-t3">Score</div><div class="text-right text-emerald-300">${fin(r.combined) ? r.combined.toFixed(2) : '—'}</div>
        <div class="text-obs-t3">Ticket ₹</div><div class="text-right">₹${inr(r.ticketRs)}</div>
        <div class="text-obs-t3">Stop / SL</div><div class="text-right text-amber-300">${fin(r.slPct) ? r.slPct.toFixed(1) + '%' : '—'}${fin(r.slPx) ? ' (₹' + r.slPx.toFixed(1) + ')' : ''}</div>
      </div>
      ${renderIocBlock(r.symbol, r.held, st.pinnedSym === r.symbol)}
    `;
    tip.classList.remove('hidden');
    // Position cleanly inside canvas bounds (accounting for zoom camera)
    const cam = st.pondCam;
    const sx = (n.x - cam.ox) * cam.z;
    const sy = (n.y - cam.oy) * cam.z;
    const sr = n.r * cam.z;
    const pad = 12;
    const tw = 288, th = 210;
    let left = sx + sr + 14;
    let top = sy - 36;
    if (left + tw > st.canvasW - pad) left = sx - sr - tw - 14;
    if (left < pad) left = pad;
    if (top + th > st.canvasH - pad) top = st.canvasH - th - pad;
    if (top < pad) top = pad;
    tip.style.left = Math.round(left) + 'px';
    tip.style.top = Math.round(top) + 'px';
  }

  function drawPondFrame(ts) {
    st.rafId = null;
    if (st.mode !== 'pond' || st.subView !== 'pond' || st.activeTab !== 'grid' || document.hidden) return;
    const canvas = $('pondVizCanvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = st.canvasW || 900;
    const h = st.canvasH || 560;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const maxR = Math.max(120, Math.min(cx, cy) - 34);
    const dt = st.prevPondTs ? Math.min(0.05, Math.max(0.001, (ts - st.prevPondTs) * 0.001)) : 0.016;
    st.prevPondTs = ts;
    const kPos = 1 - Math.exp(-3.5 * dt);
    const t = ts * 0.001;
    stepCam(st.pondCam, dt);
    const cam = st.pondCam;

    ctx.save();
    ctx.scale(st.dpr, st.dpr);

    // 1. Deep pond radial background
    const bg = ctx.createRadialGradient(cx, cy, 10, cx, cy, maxR * 1.15);
    bg.addColorStop(0, '#07221d');
    bg.addColorStop(0.24, '#081b21');
    bg.addColorStop(0.65, '#07111e');
    bg.addColorStop(1, '#050a12');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Apply smooth viewport zoom/pan transform
    ctx.save();
    ctx.scale(cam.z, cam.z);
    ctx.translate(-cam.ox, -cam.oy);

    // 2. Concentric Net Zones
    const zones = [
      { frac: 0.94, label: 'OUTER POND (#61–#150)', stroke: 'rgba(100,116,139,0.22)', fill: null, dash: [4, 6] },
      { frac: 0.72, label: 'NEARBY POND (#16–#60)', stroke: 'rgba(56,189,248,0.22)', fill: null, dash: [4, 5] },
      { frac: 0.42, label: 'AT THE RIM (#5–#15)', stroke: 'rgba(34,211,238,0.34)', fill: 'rgba(6,182,212,0.03)', dash: [6, 4] },
      { frac: 0.22, label: 'BUY NET (TOP-4 SLOTS)', stroke: 'rgba(16,185,129,0.75)', fill: 'rgba(16,185,129,0.10)', dash: [] },
    ];
    for (const z of zones) {
      const zr = z.frac * maxR;
      ctx.beginPath();
      ctx.arc(cx, cy, zr, 0, Math.PI * 2);
      if (z.fill) { ctx.fillStyle = z.fill; ctx.fill(); }
      ctx.setLineDash(z.dash);
      ctx.strokeStyle = z.stroke;
      ctx.lineWidth = z.frac === 0.22 ? 2 : 1;
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Subtle net mesh lines inside the Buy Net (center circle)
    const netR = 0.22 * maxR;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, netR, 0, Math.PI * 2);
    ctx.clip();
    ctx.strokeStyle = 'rgba(16,185,129,0.13)';
    ctx.lineWidth = 1;
    const step = 16;
    for (let x = cx - netR; x <= cx + netR; x += step) {
      ctx.beginPath(); ctx.moveTo(x, cy - netR); ctx.lineTo(x, cy + netR); ctx.stroke();
    }
    for (let y = cy - netR; y <= cy + netR; y += step) {
      ctx.beginPath(); ctx.moveTo(cx - netR, y); ctx.lineTo(cx + netR, y); ctx.stroke();
    }
    ctx.restore();

    // Zone labels at top-center of each ring
    ctx.font = '600 10px "DM Mono", ui-monospace, monospace';
    ctx.textAlign = 'center';
    for (const z of zones) {
      const zr = z.frac * maxR;
      ctx.fillStyle = z.frac === 0.22 ? 'rgba(52,211,153,0.92)' : z.frac === 0.42 ? 'rgba(103,232,249,0.75)' : 'rgba(148,163,184,0.58)';
      ctx.fillText(z.label, cx, cy - zr + 13);
    }

    // 3. Draw swimming stock nodes
    const now = Date.now();
    for (let i = st.rows.length - 1; i >= 0; i--) {
      const r = st.rows[i];
      const n = st.nodes.get(r.symbol);
      if (!n) continue;
      const visible = matchesFilter(r);
      if (!visible) continue; // Sir UX: completely hide non-matching dots when filter active (zero dimmed ghosts)

      // Continuous Newtonian inertia (vx, vy) with soft spring + viscous damping (silky underwater glide, zero jitter)
      const dxT = n.tx - n.x, dyT = n.ty - n.y, drT = n.tr - n.r;
      const damp = Math.exp(-2.6 * dt);
      n.vx = ((n.vx || 0) + dxT * 2.2 * dt) * damp;
      n.vy = ((n.vy || 0) + dyT * 2.2 * dt) * damp;
      const sp = Math.hypot(n.vx, n.vy);
      if (sp > 420) { n.vx = (n.vx / sp) * 420; n.vy = (n.vy / sp) * 420; }
      if (Math.abs(dxT) < 0.08 && Math.abs(n.vx) < 0.25) { n.x = n.tx; n.vx = 0; } else { n.x += n.vx * dt; }
      if (Math.abs(dyT) < 0.08 && Math.abs(n.vy) < 0.25) { n.y = n.ty; n.vy = 0; } else { n.y += n.vy * dt; }
      n.r = Math.abs(drT) < 0.05 ? n.tr : n.r + drT * kPos;

      const alpha = visible ? 1 : 0.12;
      const isHot = r.symbol === st.hoveredSym || r.symbol === st.pinnedSym;
      const l5 = st.l5Map.get(r.symbol);

      // Subtle inward streak tail for big ΔRank jumpers (>= +100)
      if (visible && fin(r.rankDelta) && r.rankDelta >= 100) {
        const dx = n.x - cx, dy = n.y - cy;
        const dist = Math.hypot(dx, dy) || 1;
        const tailLen = Math.min(34, 14 + Math.log10(r.rankDelta) * 8);
        const tx = n.x + (dx / dist) * tailLen;
        const ty = n.y + (dy / dist) * tailLen;
        const grad = ctx.createLinearGradient(n.x, n.y, tx, ty);
        grad.addColorStop(0, 'rgba(52,211,153,0.75)');
        grad.addColorStop(1, 'rgba(52,211,153,0)');
        ctx.beginPath();
        ctx.moveTo(n.x, n.y);
        ctx.lineTo(tx, ty);
        ctx.strokeStyle = grad;
        ctx.lineWidth = 2.2;
        ctx.stroke();
      }

      // SSE tick pulse ripple
      if (visible && l5 && l5.flashAt && (now - l5.flashAt) < 900) {
        const p = (now - l5.flashAt) / 900;
        ctx.beginPath();
        ctx.arc(n.x, n.y, n.r + p * 16, 0, Math.PI * 2);
        ctx.strokeStyle = l5.flashDir >= 0 ? `rgba(52,211,153,${(1 - p) * 0.7})` : `rgba(248,113,113,${(1 - p) * 0.7})`;
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }

      // Cyan pulse ring for ABSORBING
      if (visible && r.l5State === 'ABSORBING') {
        const pulse = 3.5 + Math.sin(t * 4.5 + n.phase) * 2;
        ctx.beginPath();
        ctx.arc(n.x, n.y, n.r + pulse, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(34,211,238,0.85)';
        ctx.lineWidth = 1.8;
        ctx.stroke();
      }

      // Amber dashed ring for THIN BOOK
      if (visible && r.l5State === 'THIN BOOK') {
        ctx.beginPath();
        ctx.arc(n.x, n.y, n.r + 4, 0, Math.PI * 2);
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = 'rgba(245,158,11,0.85)';
        ctx.lineWidth = 1.6;
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Gold halo for Held
      if (visible && r.held) {
        ctx.beginPath();
        ctx.arc(n.x, n.y, n.r + 4.5, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(251,191,36,0.95)';
        ctx.lineWidth = 2.4;
        ctx.stroke();
      }

      // Node fill color by live Day %
      const dp = fin(r.dayPct) ? r.dayPct : 0;
      let fill;
      if (dp >= 4) fill = `rgba(16,185,129,${0.95 * alpha})`;
      else if (dp > 0.15) fill = `rgba(52,211,153,${0.82 * alpha})`;
      else if (dp <= -4) fill = `rgba(220,38,38,${0.95 * alpha})`;
      else if (dp < -0.15) fill = `rgba(248,113,113,${0.82 * alpha})`;
      else fill = `rgba(148,163,184,${0.65 * alpha})`;

      ctx.beginPath();
      ctx.arc(n.x, n.y, isHot ? n.r + 2 : n.r, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = isHot ? '#ffffff' : `rgba(15,23,42,${0.8 * alpha})`;
      ctx.lineWidth = isHot ? 2 : 1.2;
      ctx.stroke();

      // Label for Top-15, Held, Big Jumpers, search match, or hovered
      const showLabel = visible && (isHot || r.rank <= 15 || r.held || (fin(r.rankDelta) && r.rankDelta >= 150) || !!st.search);
      if (showLabel) {
        ctx.font = (r.rank <= 4 || r.held || isHot) ? '700 10.5px "DM Mono", ui-monospace, monospace' : '500 9.5px "DM Mono", ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillStyle = isHot ? '#ffffff' : (r.held ? '#fde68a' : 'rgba(241,245,249,0.92)');
        ctx.fillText(r.symbol, n.x, n.y - n.r - 4);
      }
    }

    ctx.restore();
    drawRubberBand(ctx, 'pond');
    ctx.restore();
    st.rafId = requestAnimationFrame(drawPondFrame);
  }

  function renderSectorsView() {
    const el = $('pondSubSectors');
    if (!el) return;
    const bySec = new Map();
    for (const r of st.rows.slice(0, 120)) {
      const sec = r.sector || 'Other';
      if (!bySec.has(sec)) bySec.set(sec, []);
      bySec.get(sec).push(r);
    }
    const groups = [...bySec.entries()].map(([sector, list]) => {
      const validDay = list.filter(x => fin(x.dayPct));
      const avgDay = validDay.length ? validDay.reduce((a, b) => a + b.dayPct, 0) / validDay.length : 0;
      const validSc = list.filter(x => fin(x.combined));
      const avgScore = validSc.length ? validSc.reduce((a, b) => a + b.combined, 0) / validSc.length : 0;
      const inNet = list.filter(x => x.rank <= 15).length;
      return { sector, list, count: list.length, avgDay, avgScore, inNet };
    }).sort((a, b) => b.count - a.count || b.avgDay - a.avgDay);

    if (!groups.length) {
      el.innerHTML = '<div class="py-10 text-center text-xs font-mono text-obs-t3">Loading Top-120 Blend3 sector clusters…</div>';
      return;
    }

    const maxCnt = Math.max(1, groups[0].count);
    const activeSecNorm = st.sectorFilter ? normSec(st.sectorFilter) : null;
    el.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2 mb-3 text-[11px] font-mono text-obs-t3">
        <div><strong class="text-obs-t1">Sector Gravity Map</strong> — Top-120 Blend3 candidates · Click any bubble to filter <strong class="text-cyan-200">Universe Swarm</strong> · Click a stock chip to zoom</div>
        <div class="flex items-center gap-2">
          ${activeSecNorm ? `<button type="button" onclick="window.RSPond.clearSectorFilter()" class="px-2 py-0.5 rounded border border-cyan-400/50 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25 cursor-pointer">Clear: ${esc(st.sectorFilter)} &times;</button>` : ''}
          <span>${groups.length} active sectors</span>
        </div>
      </div>
      <div class="flex flex-wrap items-center justify-center gap-3.5 py-2">
        ${groups.map(g => {
          const size = Math.round(156 + (g.count / maxCnt) * 96);
          const pos = g.avgDay >= 0;
          const intensity = Math.min(0.32, 0.08 + Math.abs(g.avgDay) * 0.05);
          const isActive = activeSecNorm && normSec(g.sector) === activeSecNorm;
          const bg = pos ? `rgba(16,185,129,${intensity.toFixed(2)})` : `rgba(239,68,68,${intensity.toFixed(2)})`;
          const brd = isActive ? 'rgba(34,211,238,0.95)' : (pos ? 'rgba(52,211,153,0.45)' : 'rgba(248,113,113,0.45)');
          const secJs = jsAttr(g.sector);
          const top3 = g.list.slice(0, 3);
          return `
            <div onclick="window.RSPond.setSectorFilter('${secJs}','swarm')" role="button" tabindex="0"
                 title="Click to filter ${esc(g.sector)} in Universe Swarm (${g.count} Blend3 stocks)"
                 class="rounded-full flex flex-col items-center justify-center text-center p-3 transition-all hover:scale-[1.04] cursor-pointer ${isActive ? 'ring-2 ring-cyan-400/80 shadow-lg shadow-cyan-500/30' : 'shadow-lg'}"
                 style="width:${size}px;height:${size}px;background:radial-gradient(circle at 35% 30%, ${bg}, rgba(9,13,20,0.94));border:1.5px solid ${brd};">
              <div class="text-[11px] font-bold text-obs-t1 leading-tight px-2 truncate max-w-[90%]" title="${esc(g.sector)}">${esc(g.sector)}</div>
              <div class="font-mono text-xs font-bold mt-0.5 ${pos ? 'text-emerald-300' : 'text-red-300'}">${pctStr(g.avgDay)}</div>
              <div class="font-mono text-[10px] text-obs-t3">${g.count} stocks${g.inNet ? ` · <span class="text-cyan-300">${g.inNet} in rim</span>` : ''}</div>
              <div class="mt-1.5 flex flex-wrap items-center justify-center gap-1 px-1">
                ${top3.map(s => `<button type="button" onclick="event.stopPropagation();window.RSPond.focusStock('${jsAttr(s.symbol)}','swarm')"
                    class="px-1.5 py-0.5 rounded bg-obs-bg/85 border border-obs-border text-[9.5px] font-mono text-obs-t1 hover:border-cyan-400 hover:text-cyan-200 cursor-pointer"
                    title="Zoom to #${s.rank} ${esc(s.symbol)} (${pctStr(s.dayPct)}) in Universe Swarm">${esc(s.symbol)}</button>`).join('')}
              </div>
              <div class="mt-1.5 flex items-center justify-center gap-1">
                <button type="button" onclick="event.stopPropagation();window.RSPond.setSectorFilter('${secJs}','swarm')"
                    class="px-1.5 py-0.5 rounded bg-cyan-500/15 hover:bg-cyan-500/30 border border-cyan-400/40 text-[9px] font-mono text-cyan-200 cursor-pointer"
                    title="View ${esc(g.sector)} in Universe Swarm">✨ Swarm</button>
                <button type="button" onclick="event.stopPropagation();window.RSPond.setSectorFilter('${secJs}','pond')"
                    class="px-1.5 py-0.5 rounded bg-emerald-500/15 hover:bg-emerald-500/30 border border-emerald-400/40 text-[9px] font-mono text-emerald-200 cursor-pointer"
                    title="View ${esc(g.sector)} in Pond & Net">🕸️ Net</button>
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
      const cutPct = -3.0; // B0 EOD Cut (v2137 E_Close1m_Vol30_Cut30)
      const armPct = (avg && fin(r.armPx)) ? ((r.armPx / avg) - 1) * 100 : 0.65;
      const slPct = (avg && fin(r.slPx)) ? ((r.slPx / avg) - 1) * 100 : (fin(r.slPct) ? r.slPct : -6.0);
      const greenArmed = slPct >= 0;

      const minScale = Math.min(-8, Math.floor(Math.min(retPct, slPct, cutPct) - 1.5));
      const maxScale = Math.max(8, Math.ceil(Math.max(retPct, slPct, armPct) + 2));
      const span = Math.max(1, maxScale - minScale);
      const pos = v => Math.max(1, Math.min(99, ((v - minScale) / span) * 100));

      const symSafe = r.symbol.replace(/[^A-Z0-9._&-]/gi, '');
      const tvUrl = `https://in.tradingview.com/chart/?symbol=NSE%3A${encodeURIComponent(r.symbol)}`;
      const distCut = (retPct - cutPct).toFixed(2);
      const distArm = (armPct - retPct).toFixed(2);

      return `
        <div class="rounded-xl bg-[#0b1220] border border-obs-border p-3.5 space-y-2.5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="text-sm font-bold text-obs-t1 font-mono">${esc(r.symbol)}</span>
              <span class="text-[11px] font-mono text-obs-t3">${qty} sh @ ₹${fin(avg) ? avg.toFixed(2) : '—'}</span>
              <button type="button" onclick="window.RSPond.setSectorFilter('${jsAttr(r.sector || 'Other')}','swarm')" class="px-1.5 py-0.5 rounded text-[10px] font-mono bg-obs-bg hover:bg-cyan-500/15 text-obs-t2 hover:text-cyan-200 border border-obs-border hover:border-cyan-400/40 cursor-pointer" title="Filter ${esc(r.sector || 'Other')} in Universe Swarm">${esc(r.sector || 'Other')}</button>
              <span class="px-1.5 py-0.5 rounded text-[10px] font-mono ${greenArmed ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-400/40' : retPct <= cutPct ? 'bg-red-500/20 text-red-300 border border-red-400/50' : 'bg-obs-bg text-obs-t2 border border-obs-border'}">${greenArmed ? 'GREEN GTT ARMED' : retPct <= cutPct ? 'B0 EOD CUT ZONE' : 'IN FLIGHT'}</span>
            </div>
            <div class="flex items-center gap-3 font-mono text-xs">
              <span>LTP <strong class="text-obs-t1">₹${fin(ltp) ? ltp.toFixed(2) : '—'}</strong></span>
              <span class="${retPct >= 0 ? 'text-emerald-400' : 'text-red-400'} font-bold">${pctStr(retPct)} (${mtmRs >= 0 ? '+' : ''}₹${inr(mtmRs)})</span>
              <span class="inline-flex items-center gap-1">
                <button type="button" onclick="window.RSPond.focusStock('${symSafe}','pond')" title="Locate in Pond & Net" class="px-1.5 h-5 rounded text-[9.5px] font-bold bg-emerald-500/15 text-emerald-200 border border-emerald-400/40 hover:bg-emerald-500/25 cursor-pointer">🕸️ Net</button>
                <button type="button" onclick="window.RSPond.focusStock('${symSafe}','swarm')" title="Locate in Universe Swarm" class="px-1.5 h-5 rounded text-[9.5px] font-bold bg-cyan-500/15 text-cyan-200 border border-cyan-400/40 hover:bg-cyan-500/25 cursor-pointer">✨ Swarm</button>
                <button type="button" onclick="if(typeof kiteOpen==='function')kiteOpen('${symSafe}')" class="w-5 h-5 rounded text-[10px] font-bold bg-orange-500/20 text-orange-300 border border-orange-500/40 cursor-pointer">Z</button>
                <a href="${tvUrl}" target="_blank" rel="noopener noreferrer" class="w-5 h-5 rounded text-[10px] font-bold bg-blue-500/20 text-blue-300 border border-blue-500/40 inline-flex items-center justify-center">T</a>
              </span>
            </div>
          </div>

          <!-- Horizontal Runway Gauge -->
          <div class="relative h-9 select-none">
            <div class="absolute left-0 right-0 top-4 h-2 rounded-full bg-slate-800/90 overflow-hidden">
              <div class="absolute top-0 bottom-0 left-0 bg-red-500/25" style="width:${pos(cutPct)}%"></div>
              <div class="absolute top-0 bottom-0 bg-emerald-500/20" style="left:${pos(armPct)}%;right:0"></div>
            </div>
            <!-- -3% B0 EOD Cut marker -->
            <div class="absolute top-2.5 w-0.5 h-5 bg-red-400" style="left:${pos(cutPct)}%" title="-3.0% B0 EOD Cut">
              <span class="absolute -top-3.5 -translate-x-1/2 text-[9px] font-mono text-red-300 whitespace-nowrap">-3% B0</span>
            </div>
            <!-- Avg Cost (0%) marker -->
            <div class="absolute top-2.5 w-0.5 h-5 bg-slate-300" style="left:${pos(0)}%" title="Avg Cost">
              <span class="absolute top-5 -translate-x-1/2 text-[9px] font-mono text-slate-300 whitespace-nowrap">Cost</span>
            </div>
            <!-- BE Arm marker -->
            <div class="absolute top-2.5 w-0.5 h-5 bg-cyan-400" style="left:${pos(armPct)}%" title="BE Arm ₹${fin(r.armPx) ? r.armPx.toFixed(2) : '—'}">
              <span class="absolute -top-3.5 -translate-x-1/2 text-[9px] font-mono text-cyan-300 whitespace-nowrap">Arm</span>
            </div>
            <!-- GTT / SL marker -->
            <div class="absolute top-2 w-1 h-6 rounded ${greenArmed ? 'bg-emerald-400' : 'bg-amber-400'}" style="left:${pos(slPct)}%" title="${greenArmed ? 'Green GTT Trail' : 'SL'} ₹${fin(r.slPx) ? r.slPx.toFixed(2) : '—'}">
              <span class="absolute top-5 -translate-x-1/2 text-[9px] font-mono ${greenArmed ? 'text-emerald-300' : 'text-amber-300'} whitespace-nowrap">${greenArmed ? 'GTT' : 'SL'}</span>
            </div>
            <!-- Live LTP Pin -->
            <div class="absolute top-2 -translate-x-1/2 transition-all duration-300" style="left:${pos(retPct)}%">
              <div class="w-4 h-4 rounded-full border-2 border-white shadow-lg ${retPct >= 0 ? 'bg-emerald-400' : 'bg-red-400'}"></div>
            </div>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-mono text-obs-t3 pt-1">
            <span>Buffer to -3% B0 Cut: <strong class="${Number(distCut) > 0 ? 'text-obs-t1' : 'text-red-300'}">${Number(distCut) >= 0 ? '+' : ''}${distCut}%</strong></span>
            <span>${retPct >= armPct ? '<strong class="text-emerald-300">Above BE Arm</strong>' : `To BE Arm: <strong class="text-cyan-300">+${distArm}%</strong>`}</span>
            <span>SL / GTT: <strong class="text-obs-t1">${fin(r.slPx) ? '₹' + r.slPx.toFixed(2) : '—'} (${pctStr(slPct)})</strong></span>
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

  function updateFilterCounts() {
    const setTxt = (id, v) => { const e = $(id); if (e) e.textContent = String(v); };
    const pool = st.sectorFilter ? st.rows.filter(r => normSec(r.sector) === normSec(st.sectorFilter)) : st.rows;
    const heldPool = st.sectorFilter ? st.heldRows.filter(r => normSec(r.sector) === normSec(st.sectorFilter)) : st.heldRows;
    setTxt('pfCntAll', pool.length);
    setTxt('pfCntNet', pool.filter(r => r.rank <= 15).length);
    setTxt('pfCntJump', pool.filter(r => fin(r.rankDelta) && r.rankDelta >= 100).length);
    setTxt('pfCntHeld', heldPool.length);
    setTxt('pfCntAbs', pool.filter(r => r.l5State === 'ABSORBING').length);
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

  function sectorColorFor(secIdx) {
    return SWARM_SECTOR_PALETTE[(secIdx || 0) % SWARM_SECTOR_PALETTE.length];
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
      h = Math.max(480, Math.min(640, Math.floor(window.innerHeight * 0.65)));
    }
    st.dpr = Math.min(window.devicePixelRatio || 1, 2);
    st.swarmCanvasW = w;
    st.swarmCanvasH = h;
    canvas.style.height = h + 'px';
    canvas.width = Math.floor(w * st.dpr);
    canvas.height = Math.floor(h * st.dpr);
    recomputeSwarmTargets();
  }

  function updateSwarmColorButtons() {
    document.querySelectorAll('.swarm-clr-btn').forEach(btn => {
      const on = btn.getAttribute('data-swarm-clr') === st.swarmColorBy;
      btn.className = 'swarm-clr-btn px-2.5 py-0.5 rounded-md border cursor-pointer transition-all ' +
        (on ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200' : 'bg-obs-bg border-obs-border text-obs-t3 hover:text-obs-t1');
    });
    document.querySelectorAll('.swarm-ax-btn').forEach(btn => {
      const on = btn.getAttribute('data-swarm-ax') === st.swarmAxisMode;
      btn.className = 'swarm-ax-btn px-2 py-0.5 rounded-md border cursor-pointer transition-all ' +
        (on ? 'bg-violet-500/20 border-violet-400/60 text-violet-200 font-semibold' : 'bg-obs-bg border-obs-border text-obs-t3 hover:text-obs-t1');
    });
    const cap = $('swarmAxisCaption');
    if (cap) {
      cap.textContent = st.swarmAxisMode === 'flow'
        ? 'X = Price vs VWAP % · Y = Live 5m ₹Flow Impulse · Bright ring = CIR ≥ 80% · Tails = Liquid ≥₹50L/5m Surge'
        : 'X = Live Day % · Y = Day Range (CIR) · Dot size = log(Turnover ₹Cr) · Zero Artificial Gravity';
    }
    document.querySelectorAll('.swarm-scp-btn').forEach(btn => {
      const on = btn.getAttribute('data-swarm-scp') === st.swarmScope;
      btn.className = 'swarm-scp-btn px-2 py-0.5 rounded-md border cursor-pointer transition-all ' +
        (on ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200' : 'bg-obs-bg border-obs-border text-obs-t3 hover:text-obs-t1');
    });
    renderSwarmLegend();
  }

  function togglePondLegend(key) {
    st.pondLegendFilter = (st.pondLegendFilter === key) ? null : key;
    document.querySelectorAll('.pond-leg-btn').forEach(btn => {
      const on = btn.getAttribute('data-pleg') === st.pondLegendFilter;
      btn.className = 'pond-leg-btn px-1.5 py-0.5 rounded border inline-flex items-center gap-1.5 cursor-pointer transition-all ' +
        (on ? 'bg-cyan-500/20 border-cyan-400/60 text-cyan-200 font-semibold' : 'border-transparent hover:border-obs-borderHi text-obs-t3');
    });
  }

  function toggleSwarmLegend(key) {
    if (key && key.startsWith('sec:')) {
      const si = Number(key.slice(4));
      const secName = st.swarmSectors[si] || 'Other';
      const nextSame = st.sectorFilter && normSec(st.sectorFilter) === normSec(secName);
      st.sectorFilter = nextSame ? null : secName;
      st.swarmLegendFilter = nextSame ? null : key;
      updateSectorFilterPill();
      updateFilterCounts();
      updateSwarmCountLabel();
      renderSwarmLegend();
      return;
    }
    st.swarmLegendFilter = (st.swarmLegendFilter === key) ? null : key;
    renderSwarmLegend();
  }

  function renderSwarmLegend() {
    const leg = $('swarmLegendBar');
    if (!leg) return;
    const btnCls = on => 'px-1.5 py-0.5 rounded border inline-flex items-center gap-1.5 cursor-pointer transition-all ' +
      (on ? 'bg-cyan-500/20 border-cyan-400/60 text-cyan-200 font-semibold' : 'border-transparent hover:border-obs-borderHi text-obs-t3');
    if (st.swarmColorBy === 'day') {
      const f = st.swarmLegendFilter;
      const execMode = (window.COCKPIT_DATA && window.COCKPIT_DATA.executionMode) || 'blend4_m4_m6_m7_m9';
      const top20Lbl = execMode === 'blend4_m4_m6_m7_m9' ? 'Blend4 Top-20' : (execMode === 'blend3_m4_m6_m7' ? 'Blend3 Top-20' : 'Model Top-20');
      leg.innerHTML = `
        <button type="button" onclick="window.RSPond.toggleSwarmLegend('b3top20')" class="${btnCls(f === 'b3top20')}"><span class="text-emerald-300 font-bold">◈</span>${top20Lbl} (${st.b3Top20.size || 20})</button>
        <button type="button" onclick="window.RSPond.toggleSwarmLegend('up')" class="${btnCls(f === 'up')}"><span class="w-2.5 h-2.5 rounded-full bg-emerald-400"></span>Up Today</button>
        <button type="button" onclick="window.RSPond.toggleSwarmLegend('down')" class="${btnCls(f === 'down')}"><span class="w-2.5 h-2.5 rounded-full bg-red-400"></span>Down Today</button>
        <button type="button" onclick="window.RSPond.toggleSwarmLegend('fast')" class="${btnCls(f === 'fast')}"><span class="text-cyan-300">━━●</span>Fast Velocity</button>
        <button type="button" onclick="window.RSPond.toggleSwarmLegend('held')" class="${btnCls(f === 'held')}"><span class="w-2.5 h-2.5 rounded-full border-2 border-amber-400"></span>Held</button>
      `;
      if (isImmersive()) requestAnimationFrame(resizeSwarmCanvas);
      return;
    }
    // Clickable top-10 sectors legend when Color: Sector is active
    const counts = new Map();
    for (let i = 0; i < st.swarmDots.length; i++) {
      const si = st.swarmDots[i].secIdx;
      counts.set(si, (counts.get(si) || 0) + 1);
    }
    const topSecs = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
    const f = st.swarmLegendFilter;
    const sfNorm = st.sectorFilter ? normSec(st.sectorFilter) : null;
    leg.innerHTML = topSecs.map(([si, cnt]) => {
      const rawName = st.swarmSectors[si] || 'Other';
      const name = rawName.slice(0, 16);
      const key = 'sec:' + si;
      const isOn = f === key || (sfNorm && normSec(rawName) === sfNorm);
      return `<button type="button" onclick="window.RSPond.toggleSwarmLegend('${key}')" class="${btnCls(isOn)}"><span class="w-2.5 h-2.5 rounded-full" style="background:${sectorColorFor(si)}"></span><span>${esc(name)} (${cnt})</span></button>`;
    }).join('');
    if (isImmersive()) requestAnimationFrame(resizeSwarmCanvas);
  }

  function computeSwarmDotTarget(d, padX, padY, innerW, innerH) {
    if (st.swarmAxisMode === 'flow') {
      const vp = Number.isFinite(d.vwapPct) ? d.vwapPct : (Number.isFinite(d.dayPct) ? d.dayPct : 0);
      const clampedX = Math.max(-6, Math.min(6, vp));
      const nx = (clampedX + 6) / 12;
      const fy = Number.isFinite(d.flowImpY) ? Math.max(0, Math.min(1, d.flowImpY)) : 0;
      const ny = 1 - fy;
      d.tx = padX + nx * innerW + d.jx * 4;
      d.ty = padY + ny * innerH + d.jy * 4;
    } else {
      const clampedDay = Math.max(-10, Math.min(10, Number.isFinite(d.dayPct) ? d.dayPct : 0));
      const nx = (clampedDay + 10) / 20;
      const ny = 1 - Math.max(0, Math.min(1, Number.isFinite(d.cir) ? d.cir : 0.5));
      d.tx = padX + nx * innerW + d.jx * 6;
      d.ty = padY + ny * innerH + d.jy * 6;
    }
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

  function updatePhaseBadge() {
    const el = $('swarmPhaseBadge');
    if (!el) return;
    const ist = new Date(Date.now() + 19800000);
    const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
    if (mins >= 555 && mins < 585) {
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

  function toggleChime() {
    st.chimeOn = !st.chimeOn;
    const b = $('btnSwarmChime');
    if (b) {
      b.textContent = st.chimeOn ? '🔔 Chime: ON' : '🔕 Chime: OFF';
      b.className = 'px-2 py-0.5 rounded border cursor-pointer transition-all ' +
        (st.chimeOn ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200' : 'border-obs-border bg-obs-bg text-obs-t3 hover:text-obs-t1');
    }
    if (st.chimeOn) playCometChime();
  }

  const COMET_LIVE_TTL_MS = 30000; // 30s strict freshness; ZERO sticky latch for already-fired comets
  const COMET_FIRING_VEL_PCT = 0.35; // Must be actively accelerating right now (velPct >= +0.35%)

  function liveCometScore(d) {
    if (!d) return -Infinity;
    const vel = Math.max(0, Number.isFinite(d.velPct) ? d.velPct : 0);
    const flow = Math.max(0, Number.isFinite(d.flowImpY) ? d.flowImpY : 0);
    const day = Math.max(0, Number.isFinite(d.dayPct) ? d.dayPct : 0);
    const cir = Math.max(0, Math.min(1, Number.isFinite(d.cir) ? d.cir : 0.5));
    return (d.cometHot ? 2.5 : 0) + vel * 5.0 + flow * 1.5 + day * cir * 0.1;
  }

  function isActivelyFiringComet(d) {
    if (!d || !d.tradeable) return false;
    return Boolean(
      Number.isFinite(d.velPct) && d.velPct >= COMET_FIRING_VEL_PCT &&
      Number.isFinite(d.dayPct) && d.dayPct > 0.5 &&
      Number.isFinite(d.cir) && d.cir >= 0.60
    );
  }

  function computeLiveWavefronts() {
    if (!st.swarmDots.length) return st.wavefronts || [];
    const bySec = new Map();
    for (let i = 0; i < st.swarmDots.length; i++) {
      const d = st.swarmDots[i];
      if (!d || !d.tradeable) continue;
      if (d.dayPct >= 1.5 && d.cir >= 0.65) {
        const sec = st.swarmSectors[d.secIdx] || 'Other';
        if (sec === 'Other') continue;
        let g = bySec.get(sec);
        if (!g) { g = { sector: sec, cnt: 0, sumDay: 0 }; bySec.set(sec, g); }
        g.cnt++;
        g.sumDay += d.dayPct;
      }
    }
    const live = [...bySec.values()]
      .filter(g => g.cnt >= 3)
      .map(g => ({ sector: g.sector, cnt: g.cnt, avgDay: g.sumDay / g.cnt }))
      .sort((a, b) => (b.cnt - a.cnt) || (b.avgDay - a.avgDay))
      .slice(0, 3);
    return live.length ? live : (st.wavefronts || []);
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

    // STRICTLY ACTIVELY FIRING COMETS ONLY (velPct >= +0.35% right now — ZERO sticky cache, ZERO quiet-market padding!)
    const picked = [];
    const seen = new Set();
    const firingBreakaways = [];
    for (const c of (st.comets || [])) {
      if (!c || !c.sym || seen.has(c.sym)) continue;
      const d = st.swarmBySym.get(c.sym);
      if (!d || !isActivelyFiringComet(d)) continue;
      seen.add(c.sym);
      firingBreakaways.push({ sym: d.sym, dayPct: d.dayPct, vel: d.velPct, cir: d.cir, score: liveCometScore(d), isBreakaway: true });
    }
    firingBreakaways.sort((a, b) => b.score - a.score);
    for (const c of firingBreakaways) {
      picked.push(c);
      if (picked.length >= 5) break;
    }

    if (picked.length < 5 && st.swarmDots.length) {
      const firingNow = st.swarmDots
        .filter(d => d && !seen.has(d.sym) && isActivelyFiringComet(d))
        .sort((a, b) => liveCometScore(b) - liveCometScore(a));
      for (const d of firingNow) {
        seen.add(d.sym);
        picked.push({ sym: d.sym, dayPct: d.dayPct, vel: d.velPct, cir: d.cir, isBreakaway: Boolean(d.cometHot === 1) });
        if (picked.length >= 5) break;
      }
    }

    const cHtml = picked.map(c => {
      const symSafe = String(c.sym || '').replace(/[^A-Z0-9._&-]/gi, '');
      const isSpot = spot && spot.type === 'sym' && spot.value === c.sym;
      const cls = isSpot
        ? 'px-2 py-0.5 rounded bg-cyan-500/40 border border-cyan-200 ring-1 ring-cyan-200/90 text-white font-bold shadow-sm shadow-cyan-400/50 cursor-pointer transition-all'
        : c.isBreakaway
          ? 'px-2 py-0.5 rounded bg-cyan-500/25 hover:bg-cyan-500/40 border border-cyan-300 text-cyan-100 font-bold shadow-sm shadow-cyan-500/30 cursor-pointer transition-all'
          : 'px-2 py-0.5 rounded bg-obs-bg hover:bg-obs-raised border border-obs-borderHi text-obs-t1 cursor-pointer transition-all';
      return `<button type="button" onclick="window.RSPond.focusComet('${symSafe}')" onmouseenter="window.RSPond.hoverSpotlight('sym','${symSafe}')" onmouseleave="window.RSPond.clearHoverSpotlight()" class="${cls}" title="Hover to spotlight · Click to lock ${esc(c.sym)} (zero zoom) · CIR ${Math.round((c.cir || 0) * 100)}% · Vel ${pctStr(c.vel)} · Click again or Esc to clear">${c.isBreakaway ? '☄️' : '⚡'} ${esc(c.sym)} <span class="text-emerald-300">${pctStr(c.dayPct)}</span></button>`;
    }).join('');
    const clearSpotHtml = spot
      ? `<button type="button" onclick="window.RSPond.clearSwarmSpotlight()" class="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 border border-cyan-400/40 text-cyan-200 text-[10px] cursor-pointer transition-all" title="Clear spotlight (Esc)">✕ Clear</button>`
      : '';
    box.onmouseleave = clearHoverSpotlight;
    box.innerHTML = `<span class="text-cyan-300 font-semibold">☄️ Live Comets:</span> ${cHtml || '<span class="text-obs-t3">No active comets firing right now</span>'} ${wfHtml} ${clearSpotHtml}`;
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
      updateFilterCounts();
      updateSwarmCountLabel();
      renderSwarmLegend();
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
      updateFilterCounts();
      updateSwarmCountLabel();
      renderSwarmLegend();
    }
    if (st.swarmLegendFilter && !matchesSwarmLegend(d)) {
      st.swarmLegendFilter = null;
      renderSwarmLegend();
    }
    if (st.swarmScope === 'tradeable' && !d.tradeable && !d.held) {
      st.swarmScope = 'all';
      updateSwarmColorButtons();
    }
    st.swarmSpotlight = { type: 'sym', value: cleanSym };
    st.swarmPinSym = cleanSym;
    st.swarmHoverSym = cleanSym;
    renderSwarmTooltip(cleanSym);
    renderCometStrip();
  }

  function applySwarmInit(j) {
    if (!j || !Array.isArray(j.rows) || !Array.isArray(j.syms)) return;
    st.swarmSectors = Array.isArray(j.sectors) ? j.sectors : [];
    st.swarmCount = j.rows.length;

    const heldSet = new Set(st.heldRows.map(x => x.symbol));
    const w = st.swarmCanvasW || 960;
    const h = st.swarmCanvasH || 580;
    const nextDots = [];
    st.swarmByIdx = new Array(j.syms.length);
    for (let i = 0; i < j.rows.length; i++) {
      const row = j.rows[i];
      const idx = row[0], secIdx = row[1], ltp = row[2], dayPct = row[3], cir = row[4], turnCr = row[5], vel = row[6], trd = row[7] ? 1 : 0;
      const vwapPct = Number.isFinite(row[10]) ? row[10] : dayPct;
      const flowImpY = Number.isFinite(row[11]) ? row[11] : 0;
      const cometHot = row[12] ? 1 : 0;
      const sym = j.syms[idx];
      if (!sym) continue;
      let d = st.swarmBySym.get(sym);
      const rad = 2.2 + Math.min(5.5, Math.log10(1 + Math.max(0, turnCr)) * 2.1);
      if (!d) {
        const ha = hashAngle(sym);
        const hb = hashAngle(sym + '_j');
        d = {
          idx, sym, secIdx, ltp, prevLtp: ltp, dayPct, cir, turnCr, velPct: vel, burstPct: 0, tradeable: !!trd,
          vwapPct, flowImpY, cometHot,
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
        d.idx = idx; d.secIdx = secIdx; d.ltp = ltp; d.dayPct = dayPct; d.cir = cir;
        d.turnCr = turnCr; d.velPct = vel; d.tradeable = !!trd; d.r = rad; d.held = heldSet.has(sym);
        d.vwapPct = vwapPct; d.flowImpY = flowImpY; d.cometHot = cometHot;
      }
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
    if (j.b3Top20 && typeof j.b3Top20 === 'object') {
      st.b3Top20.clear();
      for (const [k, v] of Object.entries(j.b3Top20)) st.b3Top20.set(k, Number(v));
    }
    recomputeSwarmTargets();
    updateSwarmCountLabel();
    renderCometStrip();
    renderSwarmLegend();
    if (st.swarmPinSym || st.swarmHoverSym) renderSwarmTooltip(st.swarmPinSym || st.swarmHoverSym);
  }

  function applySwarmDelta(j) {
    if (!j || typeof j !== 'object') return;
    const w = st.swarmCanvasW || 960, h = st.swarmCanvasH || 580;
    const padX = 44, padY = 38;
    const innerW = w - padX * 2, innerH = h - padY * 2;
    if (Array.isArray(j.d)) {
      for (let i = 0; i < j.d.length; i++) {
        const row = j.d[i];
        const d = st.swarmByIdx[row[0]];
        if (!d) continue;
        d.prevLtp = d.ltp;
        d.ltp = row[1];
        d.dayPct = row[2];
        d.cir = row[3];
        d.turnCr = row[4];
        d.velPct = row[5];
        if (Number.isFinite(row[6])) d.vwapPct = row[6];
        if (Number.isFinite(row[7])) d.flowImpY = row[7];
        if (row.length > 8) d.cometHot = row[8] ? 1 : 0;
        d.r = 2.2 + Math.min(5.5, Math.log10(1 + Math.max(0, d.turnCr)) * 2.1);
        computeSwarmDotTarget(d, padX, padY, innerW, innerH);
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
    if (j.b3Top20 && typeof j.b3Top20 === 'object') {
      st.b3Top20.clear();
      for (const [k, v] of Object.entries(j.b3Top20)) st.b3Top20.set(k, Number(v));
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
    if (st.mode !== 'pond' || st.subView !== 'swarm' || st.swarmFetching) return;
    st.swarmFetching = true;
    try {
      const r = await fetch(HELPER + '/api/universe-swarm', { cache: 'no-store' });
      if (!r.ok) return;
      const j = await r.json();
      if (!j || !Array.isArray(j.rows)) return;
      st.swarmSectors = Array.isArray(j.sectors) ? j.sectors : [];
      st.swarmCount = j.rows.length;
      if (j.b3Top20 && typeof j.b3Top20 === 'object') {
        st.b3Top20.clear();
        for (const [k, v] of Object.entries(j.b3Top20)) st.b3Top20.set(k, Number(v));
      }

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
        let d = st.swarmBySym.get(sym);
        const rad = 2.2 + Math.min(5.5, Math.log10(1 + Math.max(0, turnCr)) * 2.1);
        if (!d) {
          const ha = hashAngle(sym);
          const hb = hashAngle(sym + '_j');
          d = {
            sym, secIdx, ltp, prevLtp: ltp, dayPct, cir, turnCr, velPct: vel5, burstPct: 0, tradeable: !!trd,
            vwapPct, flowImpY, cometHot,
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
          d.ltp = ltp;
          d.secIdx = secIdx;
          d.dayPct = dayPct;
          d.cir = cir;
          d.turnCr = turnCr;
          d.burstPct = burst;
          d.velPct = Math.abs(burst) >= 0.15 ? (vel5 + burst * 2) : vel5;
          d.tradeable = !!trd;
          d.vwapPct = vwapPct;
          d.flowImpY = flowImpY;
          d.cometHot = cometHot;
          d.r = rad;
          d.held = heldSet.has(sym);
        }
        nextDots.push(d);
      }
      st.swarmDots = nextDots;
      recomputeSwarmTargets();
      updateSwarmCountLabel();
      renderCometStrip();
      if (st.swarmColorBy === 'sector') renderSwarmLegend();
      if (st.swarmPinSym || st.swarmHoverSym) renderSwarmTooltip(st.swarmPinSym || st.swarmHoverSym);
    } catch (_) { /* ignore transient poll errors */ }
    finally { st.swarmFetching = false; }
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
    const hit = hitTestSwarm(ev.clientX, ev.clientY);
    const canvas = $('swarmVizCanvas');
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
    const hit = hitTestSwarm(ev.clientX, ev.clientY);
    if (hit) {
      if (st.swarmSpotlight && st.swarmSpotlight.type === 'sym' && st.swarmSpotlight.value !== hit) {
        st.swarmSpotlight = null;
        renderCometStrip();
      }
      st.swarmPinSym = (st.swarmPinSym === hit) ? null : hit;
      st.swarmHoverSym = hit;
      if (st.swarmPinSym) renderSwarmTooltip(st.swarmPinSym);
      else hideSwarmTooltip();
    } else {
      if (st.swarmSpotlight) {
        clearSwarmSpotlight();
      } else {
        st.swarmPinSym = null;
        st.swarmHoverSym = null;
        hideSwarmTooltip();
      }
    }
  }

  function hideSwarmTooltip() {
    if (st.miniChartTimer) { clearTimeout(st.miniChartTimer); st.miniChartTimer = null; }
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
    const chartRes = renderMiniChartHtml(d, isPinned);
    const flow5mStr = fmtFlowRs(chartRes.flow5mRs);
    tip.innerHTML = `
      <div class="flex items-start justify-between gap-2 mb-1">
        <div>
          <div class="flex items-center gap-1.5">
            <span class="text-sm font-bold text-obs-t1">${esc(d.sym)}</span>
            ${d.held ? '<span class="px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-500/20 text-amber-300 border border-amber-400/50">HELD</span>' : ''}
            ${st.cometAtBySym.has(d.sym) ? '<span class="px-1.5 py-0.5 rounded text-[9px] font-bold bg-cyan-500/20 text-cyan-200 border border-cyan-400/50">☄️ COMET</span>' : ''}
            ${(d.dayPct >= 2.0 && d.cir < 0.45) ? '<span class="px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-500/15 text-amber-300 border border-amber-400/40">FADING SPIKE</span>' : ''}
          </div>
          <button type="button" onclick="window.RSPond.setSectorFilter('${jsAttr(sec)}',null)" title="Filter ${esc(sec)} across Swarm & Net" class="text-[10px] text-obs-t3 hover:text-cyan-300 hover:underline truncate max-w-[175px] block text-left cursor-pointer">${esc(sec)} ↗</button>
        </div>
        <div class="flex items-center gap-1">
          <button type="button" onclick="if(typeof kiteOpen==='function')kiteOpen('${symSafe}')" title="Open in Zerodha Kite" class="w-6 h-6 rounded text-[10px] font-bold bg-orange-500/20 text-orange-300 border border-orange-500/40 cursor-pointer">Z</button>
          <a href="${tvUrl}" target="_blank" rel="noopener noreferrer" title="Open in TradingView" class="w-6 h-6 rounded text-[10px] font-bold bg-blue-500/20 text-blue-300 border border-blue-500/40 inline-flex items-center justify-center">T</a>
          ${st.swarmPinSym ? `<button type="button" onclick="window.RSPond.unpinSwarm()" class="w-6 h-6 rounded text-xs text-obs-t3 hover:text-obs-t1 cursor-pointer">&times;</button>` : ''}
        </div>
      </div>
      ${(st.bySym.has(d.sym) || d.held) ? `<div class="mb-1 flex items-center gap-1.5 flex-wrap">
        ${st.bySym.has(d.sym) ? `<button type="button" onclick="window.RSPond.focusStock('${symSafe}','pond')" class="px-1.5 py-0.5 rounded border border-emerald-400/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-[9.5px] text-emerald-200 cursor-pointer" title="Locate in Pond & Net">🕸️ Net</button>` : ''}
        ${d.held ? `<button type="button" onclick="window.RSPond.setSubView('runway')" class="px-1.5 py-0.5 rounded border border-amber-400/40 bg-amber-500/10 hover:bg-amber-500/20 text-[9.5px] text-amber-200 cursor-pointer" title="Open in Holdings Runway">🛫 Runway</button>` : ''}
      </div>` : ''}
      ${chartRes.html}
      <div class="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
        <div class="text-obs-t3">LTP</div><div class="text-right font-semibold text-obs-t1">₹${d.ltp.toFixed(2)}</div>
        <div class="text-obs-t3">Day %</div><div class="text-right font-semibold ${dayCls}">${pctStr(d.dayPct)}</div>
        <div class="text-obs-t3">Velocity (5m)</div><div class="text-right font-semibold ${velCls}">${pctStr(d.velPct)}</div>
        <div class="text-obs-t3">Flow (5m)</div><div class="text-right font-semibold text-cyan-200">${flow5mStr}</div>
        <div class="text-obs-t3">Day Range (CIR)</div><div class="text-right text-obs-t1">${Math.round(d.cir * 100)}%</div>
        <div class="text-obs-t3">Turnover</div><div class="text-right text-obs-t1">₹${d.turnCr.toFixed(2)} Cr</div>
      </div>
      ${renderIocBlock(d.sym, d.held, isPinned)}
    `;
    tip.classList.remove('hidden');
    const pad = 12, tw = 288, th = isPinned ? 398 : 302;
    const sx = fin(d.sx) ? d.sx : d.x;
    const sy = fin(d.sy) ? d.sy : d.y;
    const sr = fin(d.sr) ? d.sr : d.r;
    let left = sx + sr + 14, top = sy - 32;
    if (left + tw > st.swarmCanvasW - pad) left = sx - sr - tw - 14;
    if (left < pad) left = pad;
    if (top + th > st.swarmCanvasH - pad) top = st.swarmCanvasH - th - pad;
    if (top < pad) top = pad;
    tip.style.left = Math.round(left) + 'px';
    tip.style.top = Math.round(top) + 'px';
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

    // Dynamic Flow Field axes & quadrant labels (auto-update accurately when zoomed!)
    {
      const padX = 44, padY = 38;
      const innerW = w - padX * 2, innerH = h - padY * 2;
      const worldXToScreen = wx => (wx - cam.ox) * cam.z;
      const worldYToScreen = wy => (wy - cam.oy) * cam.z;
      const xMaxAbs = st.swarmAxisMode === 'flow' ? 6 : 10;
      const pctToScreenX = pct => worldXToScreen(padX + ((pct + xMaxAbs) / (xMaxAbs * 2)) * innerW);
      const yNormToScreenY = yn => worldYToScreen(padY + (1 - yn) * innerH);

      // Compute visible X range for dynamic ticks
      const visMin = (((cam.ox - padX) / innerW) * (xMaxAbs * 2)) - xMaxAbs;
      const visMax = ((((cam.ox + w / cam.z) - padX) / innerW) * (xMaxAbs * 2)) - xMaxAbs;
      const spanX = Math.max(0.5, visMax - visMin);
      const tickStep = spanX <= 2 ? 0.5 : spanX <= 6 ? 1 : spanX <= 12 ? 2 : 5;
      const firstTick = Math.ceil(visMin / tickStep) * tickStep;

      ctx.strokeStyle = 'rgba(100,116,139,0.16)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 5]);
      ctx.font = '600 10px "DM Mono", ui-monospace, monospace';
      ctx.textAlign = 'center';
      for (let pct = firstTick; pct <= visMax + 0.001; pct += tickStep) {
        const sx = pctToScreenX(pct);
        if (sx < 18 || sx > w - 18) continue;
        ctx.strokeStyle = Math.abs(pct) < 0.01 ? 'rgba(148,163,184,0.32)' : 'rgba(100,116,139,0.15)';
        ctx.beginPath(); ctx.moveTo(sx, 22); ctx.lineTo(sx, h - 22); ctx.stroke();
        ctx.fillStyle = Math.abs(pct) < 0.01 ? 'rgba(203,213,225,0.68)' : 'rgba(148,163,184,0.48)';
        const lbl = Math.abs(pct) < 0.01
          ? (st.swarmAxisMode === 'flow' ? 'VWAP' : '0%')
          : (pct > 0 ? '+' : '') + (tickStep < 1 ? pct.toFixed(1) : Math.round(pct)) + '%';
        ctx.fillText(lbl, sx, h - 7);
      }
      // Horizontal Y lines
      ctx.textAlign = 'left';
      const yGuides = st.swarmAxisMode === 'flow'
        ? [[0.20, '₹10L'], [0.40, '₹50L'], [0.65, '₹2Cr'], [0.85, '₹5Cr+']]
        : [[0.25, '25%'], [0.50, '50%'], [0.75, '75%']];
      for (const [yn, ylbl] of yGuides) {
        const sy = yNormToScreenY(yn);
        if (sy < 22 || sy > h - 22) continue;
        ctx.strokeStyle = yn === 0.40 || yn === 0.50 ? 'rgba(148,163,184,0.22)' : 'rgba(100,116,139,0.12)';
        ctx.beginPath(); ctx.moveTo(28, sy); ctx.lineTo(w - 12, sy); ctx.stroke();
        ctx.fillStyle = 'rgba(148,163,184,0.42)';
        ctx.fillText(ylbl, 6, sy + 3);
      }
      ctx.setLineDash([]);

      if (cam.z < 1.25) {
        if (st.swarmAxisMode === 'flow') {
          ctx.fillStyle = 'rgba(52,211,153,0.48)';
          ctx.textAlign = 'right';
          ctx.fillText('INSTITUTIONAL BREAKOUT (>VWAP · HEAVY 5m ₹FLOW) ↗', w - padX, 16);
          ctx.fillStyle = 'rgba(148,163,184,0.38)';
          ctx.fillText('THIN RETAIL NOISE FLOOR (LOW ₹FLOW)', w - padX, h - 24);
          ctx.textAlign = 'left';
          ctx.fillStyle = 'rgba(248,113,113,0.48)';
          ctx.fillText('↖ INSTITUTIONAL DISTRIBUTION (<VWAP · HEAVY ₹FLOW)', padX, 16);
          ctx.fillStyle = 'rgba(148,163,184,0.38)';
          ctx.fillText('↙ QUIET PULLBACK / THIN FLOOR', padX, h - 24);
        } else {
          ctx.fillStyle = 'rgba(52,211,153,0.45)';
          ctx.textAlign = 'right';
          ctx.fillText('BREAKOUT RUNNERS (GREEN · NEAR DAY HIGH) ↗', w - padX, 16);
          ctx.fillStyle = 'rgba(251,191,36,0.38)';
          ctx.fillText('FADING SPIKES ↘', w - padX, h - 24);
          ctx.textAlign = 'left';
          ctx.fillStyle = 'rgba(56,189,248,0.42)';
          ctx.fillText('↖ REBOUNDING DIPS', padX, 16);
          ctx.fillStyle = 'rgba(248,113,113,0.45)';
          ctx.fillText('↙ SELLOFF / CAPITULATION', padX, h - 24);
        }
      }
    }

    // Rebuild O(1) spatial hash grid in screen-space & draw all ~2,500 dots
    // When Swarm Spotlight is active (hovered or clicked Live Comet / Sector pill), dim all others & draw spotlit dots on top!
    st.swarmGrid.clear();
    const q = st.search;
    const hotSym = st.swarmPinSym || st.swarmHoverSym;
    const radScale = Math.min(2.2, Math.sqrt(cam.z));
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
      const b3Rank = st.b3Top20.get(d.sym);
      const cometAt = st.cometAtBySym.get(d.sym);
      const isFreshComet = Boolean(cometAt && (nowMs - cometAt) < 120000);
      const flashAt = st.cometFlashBySym.get(d.sym);
      const isFlashing = Boolean(flashAt && (nowMs - flashAt) < COMET_FLASH_MS);

      // Velocity-based background dimming: calm ambient opacity (~0.18) for stationary non-movers, smooth ramp to 1.0 for active movers
      let alpha;
      if (dimmed) {
        alpha = 0.11;
      } else if (isSpotlit || isHot || d.held || b3Rank || d.cometHot === 1 || isFreshComet || isFlashing || q) {
        alpha = 1;
      } else {
        const flow = Math.max(0, Number.isFinite(d.flowImpY) ? d.flowImpY : 0);
        const motion = Math.max(0, Math.min(1, Math.max(speed / 0.75, flow / 0.45, stepDist / 1.4)));
        const smooth = motion * motion * (3 - 2 * motion);
        alpha = 0.18 + 0.82 * smooth;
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

      // Smooth velocity comet tail ONLY on genuine liquid surges in Institutional Flow mode
      const showTail = !dimmed && (st.swarmAxisMode === 'flow'
        ? Boolean(d.cometHot === 1)
        : Boolean(d.turnCr >= 2.0 && (speed >= 0.7 || stepDist >= 0.6)));
      if (showTail) {
        const tailScale = Math.min(28, 6 + speed * 5 + stepDist * 4.5);
        const dirX = stepDist > 0.15 ? (dx / stepDist) : (d.velPct >= 0 ? 0.85 : -0.85);
        const dirY = stepDist > 0.15 ? (dy / stepDist) : (d.velPct >= 0 ? -0.52 : 0.52);
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx - dirX * tailScale, sy - dirY * tailScale);
        ctx.strokeStyle = d.dayPct >= 0 ? `rgba(34,211,238,${0.62 * alpha})` : `rgba(248,113,113,${0.62 * alpha})`;
        ctx.lineWidth = Math.max(1.2, sr * 0.42);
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

      // Color by Day % OR Sector (smoothly scaled by velocity-based alpha)
      let fill;
      if (st.swarmColorBy === 'sector') {
        ctx.globalAlpha = dimmed ? 0.11 : (0.86 * alpha);
        fill = sectorColorFor(d.secIdx);
      } else {
        ctx.globalAlpha = 1;
        if (d.dayPct >= 5) fill = `rgba(16,185,129,${0.95 * alpha})`;
        else if (d.dayPct >= 1.5) fill = `rgba(52,211,153,${0.82 * alpha})`;
        else if (d.dayPct > 0.15) fill = `rgba(52,211,153,${0.52 * alpha})`;
        else if (d.dayPct <= -5) fill = `rgba(220,38,38,${0.95 * alpha})`;
        else if (d.dayPct <= -1.5) fill = `rgba(248,113,113,${0.82 * alpha})`;
        else if (d.dayPct < -0.15) fill = `rgba(248,113,113,${0.52 * alpha})`;
        else fill = `rgba(148,163,184,${0.38 * alpha})`;
      }

      const drawR = isSpotlit ? (spot.type === 'sym' ? sr + 3.2 : sr + 1.5) : (isHot ? sr + 3 : sr);
      ctx.beginPath();
      ctx.arc(sx, sy, drawR, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.globalAlpha = 1;

      if (dimmed) return;

      // In Institutional Flow mode, demote CIR >= 0.80 to a crisp subtle bright glow ring
      if (st.swarmAxisMode === 'flow' && d.cir >= 0.80 && d.dayPct > 0 && d.flowImpY >= 0.20) {
        ctx.beginPath();
        ctx.arc(sx, sy, drawR + 2.2, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(52,211,153,${0.45 * alpha})`;
        ctx.lineWidth = 1.1;
        ctx.stroke();
      }

      // Blend4/Blend3 Top-20 always-visible emerald/cyan diamond halo + PH-063 Holy-Grail double-pulse ring
      if (b3Rank) {
        const dr = drawR + 5.5;
        ctx.beginPath();
        ctx.moveTo(sx, sy - dr);
        ctx.lineTo(sx + dr, sy);
        ctx.lineTo(sx, sy + dr);
        ctx.lineTo(sx - dr, sy);
        ctx.closePath();
        ctx.strokeStyle = b3Rank <= 4 ? 'rgba(52,211,153,0.98)' : 'rgba(34,211,238,0.88)';
        ctx.lineWidth = b3Rank <= 4 ? 2.1 : 1.5;
        ctx.stroke();

        if (d.dayPct >= 4.0 && d.cir >= 0.85) {
          const ph = ((ts * 0.0018) % 1);
          ctx.beginPath();
          ctx.arc(sx, sy, drawR + 5 + ph * 16, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(251,191,36,${(1 - ph) * 0.9})`;
          ctx.lineWidth = 1.8;
          ctx.stroke();
        }
      }

      // Crisp highlight ring for Spotlight, Held, or Hovered/Pinned
      if (isSpotlit) {
        ctx.beginPath();
        ctx.arc(sx, sy, drawR + 1.4, 0, Math.PI * 2);
        ctx.strokeStyle = spot.type === 'sym' ? '#ffffff' : '#67e8f9';
        ctx.lineWidth = spot.type === 'sym' ? 2.4 : 1.8;
        ctx.stroke();
      } else if (d.held) {
        ctx.beginPath();
        ctx.arc(sx, sy, drawR, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(251,191,36,0.95)';
        ctx.lineWidth = 1.8;
        ctx.stroke();
      } else if (isHot) {
        ctx.beginPath();
        ctx.arc(sx, sy, drawR, 0, Math.PI * 2);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      // Labels (normal mode: Blend4 Top-20, Held, Search, Hover, deep zoom; spotlight & flash labels drawn in foreground)
      if (!spot && !isFlashing && (isHot || b3Rank || q || d.held || (cam.z >= 3.5 && sr >= 3.2))) {
        ctx.font = (isHot || d.held || (b3Rank && b3Rank <= 4)) ? '700 10px "DM Mono", ui-monospace, monospace' : '600 9.5px "DM Mono", ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillStyle = isHot ? '#ffffff' : (d.held ? '#fde68a' : (b3Rank ? (b3Rank <= 4 ? '#6ee7b7' : '#a5f3fc') : 'rgba(226,232,240,0.82)'));
        ctx.fillText(b3Rank ? `#${b3Rank} ${d.sym}` : d.sym, sx, sy - drawR - (b3Rank ? 7 : 4));
      }
    };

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

      const matchSearch = !q || d.sym.toLowerCase().includes(q) || (st.swarmSectors[d.secIdx] || '').toLowerCase().includes(q);
      const matchScope = st.swarmScope !== 'tradeable' || d.tradeable || d.held;
      const match = matchSearch && matchScope && matchesSwarmLegend(d);
      if (!match) continue;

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
        drawDot(d, false, false);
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
        ctx.fillText(`☄️ ${d.sym} ${pctStr(d.dayPct)}`, sx, sy - sr - 12);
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
    const fbar = $('pondFilterBar'), sbar = $('swarmControlBar');
    if (fbar) fbar.classList.toggle('hidden', st.subView !== 'pond');
    if (sbar) sbar.classList.toggle('hidden', st.subView !== 'swarm');
    const pPond = $('pondSubPond'), pSwarm = $('pondSubSwarm'), pSec = $('pondSubSectors'), pRun = $('pondSubRunway');
    if (pPond) pPond.classList.toggle('hidden', st.subView !== 'pond');
    if (pSwarm) pSwarm.classList.toggle('hidden', st.subView !== 'swarm');
    if (pSec) pSec.classList.toggle('hidden', st.subView !== 'sectors');
    if (pRun) pRun.classList.toggle('hidden', st.subView !== 'runway');
    updateResetZoomBtn();
  }

  function updateFilterButtons() {
    document.querySelectorAll('.pond-flt-btn').forEach(btn => {
      const on = btn.getAttribute('data-pond-flt') === st.filter;
      btn.className = 'pond-flt-btn px-2 py-0.5 rounded-md border cursor-pointer transition-all ' +
        (on ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200' : 'bg-obs-bg border-obs-border text-obs-t3 hover:text-obs-t1');
    });
  }

  function syncAnimationLoop() {
    const isCanvas = st.subView === 'pond' || st.subView === 'swarm';
    const shouldRun = st.mode === 'pond' && isCanvas && st.activeTab === 'grid' && !document.hidden;
    if (st.rafId) {
      cancelAnimationFrame(st.rafId);
      st.rafId = null;
    }
    if (shouldRun) {
      if (st.subView === 'pond') {
        resizeCanvas();
        st.rafId = requestAnimationFrame(drawPondFrame);
      } else if (st.subView === 'swarm') {
        resizeSwarmCanvas();
        st.rafId = requestAnimationFrame(drawSwarmFrame);
      }
    }
    // Manage sub-second 350ms Swarm SSE stream strictly when Swarm is active & visible (zero leaks!)
    const shouldStreamSwarm = st.mode === 'pond' && st.subView === 'swarm' && st.activeTab === 'grid' && !document.hidden;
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
      st.pinnedSym = null;
      st.hoveredSym = null;
      st.swarmPinSym = null;
      st.swarmHoverSym = null;
      st.swarmSpotlight = null;
      st.swarmHoverSpotlight = null;
      syncAnimationLoop();
    }
  }

  function setSubView(sub) {
    if (!['pond', 'swarm', 'sectors', 'runway'].includes(sub)) return;
    st.subView = sub;
    updateSubViewButtons();
    if (sub === 'sectors') renderSectorsView();
    else if (sub === 'runway') renderRunwayView();
    syncAnimationLoop();
  }

  function setSwarmAxis(ax) {
    if (!['flow', 'daycir'].includes(ax)) return;
    st.swarmAxisMode = ax;
    st.swarmCam = { z: 1, tz: 1, ox: 0, oy: 0, tox: 0, toy: 0 };
    recomputeSwarmTargets();
    updateSwarmColorButtons();
  }

  function setSwarmScope(scp) {
    if (!['all', 'tradeable'].includes(scp)) return;
    st.swarmScope = scp;
    updateSwarmColorButtons();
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
  }

  function setFilter(flt) {
    if (!['all', 'net', 'jumpers', 'held', 'absorbing'].includes(flt)) return;
    st.filter = flt;
    updateFilterButtons();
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
    } else if (st.subView === 'pond') {
      const tipSym = st.pinnedSym || st.hoveredSym;
      if (tipSym && q[tipSym]) renderTooltip(tipSym);
    } else if (st.subView === 'swarm') {
      const tipSym = st.swarmPinSym || st.swarmHoverSym;
      if (tipSym && q[tipSym]) renderSwarmTooltip(tipSym);
      if (now - (st._lastCometStripAt || 0) > 750) renderCometStrip();
    }
  }

  function onCockpitPayload(p) {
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
  }

  window.RSPond = {
    setMode,
    setSubView,
    setSwarmAxis,
    setSwarmScope,
    setSwarmColor,
    setFilter,
    setSectorFilter,
    clearSectorFilter,
    focusStock,
    togglePondLegend,
    toggleSwarmLegend,
    executeIocBuy,
    executeSellIoc,
    focusComet,
    spotlightSector,
    hoverSpotlight,
    clearHoverSpotlight,
    clearSwarmSpotlight,
    toggleChime,
    toggleExpand,
    toggleFullscreen,
    resetZoom,
    unpin: () => {
      clearTerminalIocStatus(st.pinnedSym);
      st.pinnedSym = null;
      st.hoveredSym = null;
      hideTooltip();
    },
    unpinSwarm: () => {
      clearTerminalIocStatus(st.swarmPinSym);
      st.swarmPinSym = null;
      st.swarmHoverSym = null;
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
})();
