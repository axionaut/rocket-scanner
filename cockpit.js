/* Rocket Scanner cockpit UI.
 * Loaded by index.html AFTER app.js. The Founder's render functions and templates
 * (company/ui-redesign/Rocket_Scanner.founder.html) live inside the IIFE below with the text kept as close as
 * possible; every deviation is marked with a "// DEV:" comment. All engine globals (switchTab, showToast,
 * toggleAutoBuy ...) belong to app.js and are only called/wrapped here, never replaced with different logic.
 * This file never places orders, changes exits or touches the selector.
 */
(function () {
  'use strict';
  if (window.CK) return; // single instance: never bind the listeners twice

  const STUB = /[?&]cockstub=1\b/.test(location.search); // DEV: test-only switch, feeds a contract-shaped stub instead of /api/cockpit
  const HELPER = (typeof KITE_HELPER !== 'undefined') ? KITE_HELPER : '';
  const $ = id => document.getElementById(id);
  const fin = v => typeof v === 'number' && Number.isFinite(v);
  const EM = '&mdash;';
  const sw = v => (fin(v) ? (v > 0 ? '+' : '') + v.toFixed(1) : '—'); // signed one-decimal (negatives keep their minus)
  const fx = (v, d) => (fin(v) ? v.toFixed(d) : '—'); // DEV: null-safe toFixed (em dash where the backend returns null)
  const inr = v => (fin(v) ? v.toLocaleString('en-IN') : '—');

  // -------------------------------------------------------------------------
  // 1. CORE DATA (live): 7 regimes, grid + arena models, stocks, filters. Arrays are mutated in place.
  // -------------------------------------------------------------------------
  // 4-Dial Comb3 continuous Market Physics replaces legacy 7-box regime labels.
  const REGIMES = [];
  const ACTIVE_IDS = [];
  const SHADOW_IDS = [];
  const MODELS = {};
  const STOCKS = [];
  const FALLBACK_COLORS = ['#22c55e', '#38bdf8', '#a78bfa', '#f59e0b', '#ec4899', '#14b8a6', '#f97316', '#eab308', '#06b6d4', '#10b981', '#fb7185', '#818cf8', '#fbbf24', '#94a3b8'];

  const state = {
    activeTab: 'grid',
    activeRegimeId: 'COMB3_4DIAL',
    liveRegimeId: null,
    sortCol: 'COMBINED',
    sortDir: 'desc',
    modalSymbol: null,
    filterSearch: '',
    dialCategory: 'ALL',
    dialSearch: '',
    dialSort: 'impact',
    filters: [],
    feedAt: 0, feedAgeSec: null, feedErr: null, feedWarnings: [], weightSum: null, weightNet: null,
    page: { limit: 20, offset: 0, total: null, server: false }, pinHeld: false, heldOnly: false
  };

  function modelFrom(g, i, isGrid) {
    return {
      id: g.id, name: g.name || g.id, color: g.color || FALLBACK_COLORS[i % FALLBACK_COLORS.length],
      trades: fin(g.trades) ? g.trades : null,
      velocity: fin(g.velocity) ? g.velocity : null,
      netPnlRs: fin(g.netMtm) ? g.netMtm : null,
      globalPerTradeRs: fin(g.perTradeRs) ? g.perTradeRs : null,
      pf: fin(g.pf) ? g.pf : null,
      maxDdPct: fin(g.ddPct) ? g.ddPct : null,
      state: ['ACTIVE', 'BENCH', 'INCUBATING', 'RETIRE', 'READY'].includes(g.state) ? g.state : (g.tier || null),
      weightPct: isGrid && fin(g.weightPct) ? g.weightPct : 0
    };
  }

  function applyPayload(p, opts) {
    if (!p || typeof p !== 'object') return;
    const skipStocks = !!(opts && opts.skipStocks);
    if (['blend4_m4_m6_m7_m9', 'blend3_m4_m6_m7', 'blend50_m4_m6', 'm4_dialwave1', 'combined', 'single'].includes(p.executionMode)) { state.executionMode = p.executionMode; renderExecModeBar(); }
    if (p.marketPhysics && typeof p.marketPhysics === 'object') {
      state.marketPhysics = p.marketPhysics;
      syncSharedPhysics(p.marketPhysics);
    }
    if (Array.isArray(p.regimes)) {
      for (const r of REGIMES) {
        const src = p.regimes.find(x => x && x.id === r.id);
        r.breadthPct = src && fin(src.breadthPct) ? src.breadthPct : null;
        r.live = !!(src && src.live);
      }
    }
    const live = p.activeRegimeId || (REGIMES.find(r => r.live) || {}).id || null;
    if (live) {
      state.liveRegimeId = live;
      for (const r of REGIMES) r.live = r.id === live;
      if (!state.activeRegimeId || !state.userPickedRegime) state.activeRegimeId = live;
    }
    if (p.weightsByRegime && typeof p.weightsByRegime === 'object') state.weightsByRegime = p.weightsByRegime;
    if (p.weightSumByRegime && typeof p.weightSumByRegime === 'object') state.weightSumByRegime = p.weightSumByRegime;
    if (p.weightNetByRegime && typeof p.weightNetByRegime === 'object') state.weightNetByRegime = p.weightNetByRegime;
    if (p.modelsByRegime && typeof p.modelsByRegime === 'object') state.modelsByRegime = p.modelsByRegime;
    if (Array.isArray(p.gridModels)) {
      ACTIVE_IDS.length = 0;
      p.gridModels.forEach((g, i) => { if (g && g.id) { MODELS[g.id] = modelFrom(g, i, true); ACTIVE_IDS.push(g.id); } });
    }
    if (Array.isArray(p.arenaModels)) {
      SHADOW_IDS.length = 0;
      p.arenaModels.forEach((g, i) => { if (g && g.id) { MODELS[g.id] = modelFrom(g, i + ACTIVE_IDS.length, false); SHADOW_IDS.push(g.id); } });
    }
    if (!skipStocks && Array.isArray(p.stocks)) {
      STOCKS.length = 0;
      for (const s of p.stocks) if (s && s.symbol) STOCKS.push(s);
    }
    if (!skipStocks) {
      if (fin(p.total)) { state.page.server = true; state.page.total = p.total; } else { state.page.server = false; }
    }
    const rg = state.activeRegimeId || state.liveRegimeId;
    const sumRg = rg && state.weightSumByRegime && fin(state.weightSumByRegime[rg]) ? state.weightSumByRegime[rg] : (fin(p.weightSum) ? p.weightSum : null);
    const netRg = rg && state.weightNetByRegime && fin(state.weightNetByRegime[rg]) ? state.weightNetByRegime[rg] : (fin(p.weightNet) ? p.weightNet : null);
    state.weightSum = sumRg; // |w| sum
    state.weightNet = netRg; // signed sum; null on the old contract
    state.feedWarnings = Array.isArray(p.warnings) ? p.warnings : [];
    state.feedAgeSec = fin(p.ageSec) ? p.ageSec : null;
    state.feedAt = Date.now();
    state.feedErr = null;
    if (typeof window !== 'undefined') {
      window.__CK_EXEC = {
        executableGoCount: fin(p.executableGoCount) ? Number(p.executableGoCount) : null,
        fundedCount: fin(p.fundedCount) ? Number(p.fundedCount) : null,
        fundedRs: fin(p.fundedRs) ? Number(p.fundedRs) : null,
        equity: fin(p.equity ?? (p.account && p.account.equity)) ? Number(p.equity ?? (p.account && p.account.equity)) : null,
      };
      try { if (document.getElementById('goalModal')?.open && typeof window.renderGoalModalBody === 'function') window.renderGoalModalBody(); } catch (_) {}
      try { if (window.RSPond && typeof window.RSPond.onCockpitPayload === 'function') window.RSPond.onCockpitPayload(p); } catch (_) {}
    }
  }

  function modelForActiveRegime(m, isGrid) {
    const rg = state.activeRegimeId || state.liveRegimeId;
    const ov = rg && state.modelsByRegime && state.modelsByRegime[rg] && state.modelsByRegime[rg][m.id];
    const wOv = isGrid && rg && state.weightsByRegime && state.weightsByRegime[rg] && fin(state.weightsByRegime[rg][m.id]) ? state.weightsByRegime[rg][m.id] : null;
    if (!ov && wOv == null) return { ...m };
    return {
      ...m,
      velocity: ov ? (fin(ov.velocity) ? ov.velocity : null) : m.velocity,
      state: ov && ov.state ? ov.state : m.state,
      weightPct: wOv != null ? wOv : (ov && isGrid && fin(ov.weightPct) ? ov.weightPct : m.weightPct)
    };
  }

  function getWeightedActiveModels() {
    // Signed weights ordered DESCENDING (best positive models left -> 0% -> negative models right).
    return ACTIVE_IDS.map(id => MODELS[id]).filter(Boolean)
      .map(m => modelForActiveRegime(m, true))
      .sort((a, b) => (b.weightPct - a.weightPct) || String(a.name || '').localeCompare(String(b.name || '')));
  }

  function getScoredStocks() {
    const activeModels = getWeightedActiveModels();
    return STOCKS.map(st => {
      const trigSet = new Set(Array.isArray(st.triggeredModels) ? st.triggeredModels : []);
      const votes = activeModels.map(m => {
        const rawVal = fin(st.rawScores && st.rawScores[m.id]) ? st.rawScores[m.id] : (fin(st.scores && st.scores[m.id]) ? st.scores[m.id] : null);
        const normSc = (m.id === 'M4_DIALWAVE1_ALL5' || m.id === 'BLEND50_M4_M6' || m.id === 'BLEND3_M4_M6_M7' || m.id === 'BLEND4_M4_M6_M7_M9')
          ? (rawVal != null ? Math.round(Math.tanh(rawVal / 6.0) * 1000) / 10 : null)
          : (fin(st.scores && st.scores[m.id]) ? Math.round(st.scores[m.id]) : null);
        return {
          id: m.id,
          name: m.name,
          color: m.color,
          weightPct: m.weightPct,
          score: normSc, // signed zero-anchored tanh score (-100..+100)
          raw: rawVal,
          triggered: trigSet.has(m.id)
        };
      });
      const useClientComb = state.activeRegimeId && state.liveRegimeId && state.activeRegimeId !== state.liveRegimeId;
      const combinedScore = (!useClientComb && fin(st.combined)) ? st.combined : votes.reduce((s, v) => s + (v.score || 0) * (v.weightPct / 100), 0);
      const totalTicketRs = fin(st.ticketRs) ? Math.round(st.ticketRs) : (fin(st.qty) && fin(st.ltp) ? Math.round(st.qty * st.ltp) : null);
      return {
        ...st,
        sector: st.sector || '',
        votes,
        combinedScore,
        totalTicketRs,
        slPx: fin(st.slPx) ? st.slPx : null,
        slPctDisplay: fin(st.slPct) ? st.slPct.toFixed(2) : null,
        armPx: fin(st.armPx) ? st.armPx : null
      };
    });
  }

  function getFilteredRows() {
    const input = document.getElementById('searchInput');
    const q = (input ? input.value : '').trim().toLowerCase();
    const rows = getScoredStocks().filter(r =>
      state.page.server || !q || r.symbol.toLowerCase().includes(q) || r.sector.toLowerCase().includes(q)
    );
    const dir = state.sortDir === 'asc' ? 1 : -1;
    const held = x => (state.pinHeld && x.held ? 1 : 0);
    const base = rows.filter(x => !state.heldOnly || x.held);
    const buyRank = x => x.buyStatus === 'BUY' ? 3 : x.buyStatus === 'GO' ? 2 : x.buyStatus === 'SKIP' ? 0 : 1;
    return base.sort((a, b) => {
      if (held(a) !== held(b)) return held(b) - held(a); // pinned held stocks first within the page
      if (state.sortCol === 'COMBINED' && state.sortDir === 'desc' && buyRank(a) !== buyRank(b)) return buyRank(b) - buyRank(a);
      if (state.sortCol === 'COMBINED') return (a.combinedScore - b.combinedScore) * dir;
      if (state.sortCol === 'LTP') return ((a.ltp || 0) - (b.ltp || 0)) * dir;
      if (state.sortCol === 'DAY') return ((a.dayPct || 0) - (b.dayPct || 0)) * dir;
      const va = (a.votes.find(v => v.id === state.sortCol) || {}).score || 0;
      const vb = (b.votes.find(v => v.id === state.sortCol) || {}).score || 0;
      return (va - vb) * dir;
    });
  }

  function renderZTButtons(symbol) {
    const symSafe = String(symbol || '').replace(/[^A-Z0-9._&-]/gi, '');
    const tUrl = `https://in.tradingview.com/chart/?symbol=NSE%3A${encodeURIComponent(symbol)}`;
    return `
        <span class="inline-flex items-center gap-1 ml-1.5" onclick="event.stopPropagation()">
          <button type="button" onclick="event.stopPropagation();if(typeof kiteOpen==='function')kiteOpen('${symSafe}')" title="Open ${symSafe} in Zerodha Kite"
             class="w-4 h-4 rounded text-[9px] font-mono font-bold bg-orange-500/20 text-orange-300 border border-orange-500/40 hover:bg-orange-500/35 inline-flex items-center justify-center cursor-pointer">Z</button>
          <a href="${tUrl}" target="_blank" rel="noopener noreferrer" title="Open ${symSafe} in TradingView"
             class="w-4 h-4 rounded text-[9px] font-mono font-bold bg-blue-500/20 text-blue-300 border border-blue-500/40 hover:bg-blue-500/35 inline-flex items-center justify-center">T</a>
        </span>
      `;
  }

  // -------------------------------------------------------------------------
  // 7A. RENDER: 7-REGIME STRIP, RANKINGS GRID & ARENA
  // -------------------------------------------------------------------------
  let _lastPhysicsSig = '';
  function syncSharedPhysics(mp) {
    if (!mp || !mp.ready) return;
    window.__RS_LATEST_PHYSICS = mp;
    try {
      if (typeof AUTO_REGIME_STATE !== 'undefined' && AUTO_REGIME_STATE && AUTO_REGIME_STATE.lastDecision) {
        AUTO_REGIME_STATE.lastDecision.marketPhysics = mp;
      }
    } catch (_) {}
    renderRegimeStrip();
    const sig = `${mp.mode}|${mp.exposureMultiplier}|${Math.round(mp.pct4DialPct || 0)}|${mp.panicShield}|${mp.vacuumRelax}`;
    if (sig !== _lastPhysicsSig) {
      _lastPhysicsSig = sig;
      try { if (typeof window.renderStats === 'function') window.renderStats(); } catch (_) {}
    }
  }

  function renderRegimeStrip() {
    const mp = window.__RS_LATEST_PHYSICS || state.marketPhysics || (typeof AUTO_REGIME_STATE !== 'undefined' && AUTO_REGIME_STATE?.lastDecision?.marketPhysics) || null;
    const expPct = mp?.ready ? Math.round((mp.exposureMultiplier != null ? mp.exposureMultiplier : 1) * 100) : null;
    const physLbl = mp?.ready
      ? `${mp.panicShield ? 'PANIC SHIELD' : (mp.vacuumRelax ? 'VACUUM RELAX' : 'NORMAL')} ${expPct}%${mp.pct4DialPct != null ? ` (4D P${Math.round(mp.pct4DialPct)})` : ''}`
      : (state.activeRegimeId || '4-Dial Comb3');
    const lblReg = document.getElementById('lblActiveRegime');
    if (lblReg) lblReg.textContent = physLbl;
    const lblArenaReg = document.getElementById('lblActiveTableRegime');
    if (lblArenaReg) lblArenaReg.textContent = physLbl;
  }

  // DEV: dynamic counts (Founder fixed them at 8 / 6 / 14 / 12)
  function renderCounts() {
    const nGrid = ACTIVE_IDS.length, nShadow = SHADOW_IDS.length;
    const set = (id, t) => { const e = $(id); if (e) e.textContent = t; };
    const tot = pageTotal();
    set('navColCount', tot ? tot.toLocaleString('en-IN') : String(STOCKS.length));
    set('navArenaCount', String(nGrid + nShadow));
    set('lblLeagueCount', String(nGrid + nShadow));
    set('lblGridCount', String(nGrid));
    set('lblShadowCount', String(nShadow));
    set('lblActiveGrid', state.executionMode === 'blend4_m4_m6_m7_m9' ? 'Blend4 M4+M6+M7D+M9 (Live)' : (state.executionMode === 'blend3_m4_m6_m7' ? 'Blend3 M4+M6+M7D (Live)' : (state.executionMode === 'blend50_m4_m6' ? 'Blend50 M4+M6 (Live)' : (state.executionMode === 'm4_dialwave1' ? 'M4 DialWave1 (Live)' : `${nGrid} Models`))));
    try { state.filters = liveFilters(); } catch (_) { /* engine rules not loaded yet */ }
    const dialCnt = (typeof TOP10_DATA !== 'undefined' && TOP10_DATA && Array.isArray(TOP10_DATA.dialBoard) && TOP10_DATA.dialBoard.length) ? TOP10_DATA.dialBoard.length : 0;
    set('navMethCount', String(dialCnt > 0 ? dialCnt : state.filters.filter(f => f.enabled).length));
  }

  function renderFeed() {
    const el = $('lblFeed');
    if (!el) return;
    if (state.feedErr) { el.textContent = 'unavailable'; el.className = 'text-red-300'; el.title = String(state.feedErr); return; }
    if (!state.feedAt) { el.textContent = 'connecting…'; el.className = 'text-obs-t3'; return; }
    const age = Math.round((Date.now() - state.feedAt) / 1000) + (fin(state.feedAgeSec) ? state.feedAgeSec : 0);
    const stale = age > 90;
    el.textContent = (STUB ? 'STUB ' : '') + (stale ? `stale ${age}s` : `live ${age}s`);
    el.className = stale ? 'text-amber-300' : 'text-emerald-300';
    el.title = state.feedWarnings.length ? state.feedWarnings.join(' | ') : '';
  }

  function renderGrid() {
    const activeModels = getWeightedActiveModels();
    const allRows = getFilteredRows();
    const rows = pageSlice(allRows);

    // DEV: backend-published weight sum when present, else the sum of the weights shown
    const wtSum = fin(state.weightSum) ? state.weightSum : activeModels.reduce((s, m) => s + Math.abs(m.weightPct), 0);
    const wtNet = fin(state.weightNet) ? state.weightNet : (activeModels.some(m => m.weightPct < 0) ? activeModels.reduce((s, m) => s + m.weightPct, 0) : null);
    const wtEl = document.getElementById('lblWeightSum');
    if (wtEl) wtEl.textContent = wtNet == null ? `${wtSum.toFixed(1)}%` : `${wtSum.toFixed(1)}% |w| · net ${wtNet >= 0 ? '+' : ''}${wtNet.toFixed(1)}%`;

    const arrow = col => state.sortCol === col ? (state.sortDir === 'desc' ? ' ▼' : ' ▲') : '';
    const isSingle = activeModels.length === 1;
    const minPosEst = (() => {
      try {
        const ec = (typeof executionControls !== 'undefined' && executionControls) ? executionControls : null;
        return Number(ec?.minPositionRs) > 0 ? Number(ec.minPositionRs) : 25000;
      } catch (_) { return 25000; }
    })();

    const thead = document.getElementById('gridThead');
    if (thead) {
      thead.innerHTML = `
          <tr>
            <th class="px-3.5 py-2.5 sticky left-0 bg-[#090d14] z-10 min-w-[200px] border-r border-obs-border/50">Symbol</th>
            <th onclick="CK.toggleSort('LTP')" class="px-2.5 py-2.5 text-right font-mono cursor-pointer hover:text-obs-t1 whitespace-nowrap">LTP${arrow('LTP')}</th>
            <th onclick="CK.toggleSort('DAY')" class="px-2.5 py-2.5 text-right font-mono cursor-pointer hover:text-obs-t1 whitespace-nowrap border-r border-obs-border/50">Day %${arrow('DAY')}</th>
            ${activeModels.map(m => `
              <th onclick="CK.toggleSort('${m.id}')" class="px-2 py-2.5 text-right font-mono cursor-pointer hover:text-obs-t1 min-w-[116px]">
                <div class="flex items-center justify-end gap-1">
                  <span class="w-1.5 h-1.5 rounded-full shrink-0" style="background:${m.color}"></span>
                  <span class="truncate text-[11px]">${m.name}${arrow(m.id)}</span>
                </div>
                <div class="text-[10.5px] text-obs-t3 font-normal mt-0.5"><span class="${m.weightPct < 0 ? 'text-red-400' : m.weightPct > 0 ? 'text-emerald-400' : ''}">${sw(m.weightPct)}% wt</span>${m.weightPct < 0 ? ' <span class="text-[10px] px-1 rounded bg-red-500/15 text-red-300 border border-red-500/30">NEG</span>' : ''}</div>
              </th>
            `).join('')}
            ${isSingle ? `
              <th class="px-3 py-2.5 text-left font-mono border-l border-obs-border/70 bg-[#0a0f18] min-w-[165px]">Status</th>
              <th class="px-3 py-2.5 text-right font-mono bg-[#0a0f18] min-w-[118px]">Qty / Ticket</th>
              <th class="px-3 py-2.5 text-right font-mono bg-[#0a0f18] min-w-[112px]">Stop / SL %</th>
              <th class="px-3 py-2.5 text-right font-mono bg-[#0a0f18] min-w-[112px]">BE Arm</th>
            ` : `
              <th onclick="CK.toggleSort('COMBINED')" class="px-3.5 py-2.5 text-right font-mono cursor-pointer hover:text-obs-t1 text-orange-300 bg-[#0a0f18] border-l border-obs-border/70 min-w-[112px]">
                COMBINED${arrow('COMBINED')}
              </th>
            `}
          </tr>
        `;
    }

    const tbody = document.getElementById('gridTbody');
    if (!tbody) return;
    if (!rows.length) {
      // DEV: distinguishes "feed down" from "filter matched nothing"
      const msg = (!STOCKS.length && state.feedErr) ? 'Cockpit feed unavailable — retrying.' : (!STOCKS.length && !state.feedAt ? 'Waiting for cockpit feed…' : 'No stocks match filter.');
      tbody.innerHTML = `<tr><td colspan="${isSingle ? 8 : activeModels.length + 4}" class="px-4 py-8 text-center font-mono text-obs-t3">${msg}</td></tr>`;
      renderPager(allRows.length);
      return;
    }

    const htmls = rows.map(row => {
      const neg = row.combinedScore < 0;
      const combCls = neg ? 'text-red-400' : row.combinedScore >= 60 ? 'text-emerald-300' : row.combinedScore >= 35 ? 'text-amber-300' : 'text-obs-t3';
      const combBar = neg ? 'bg-red-500' : row.combinedScore >= 60 ? 'bg-emerald-400' : row.combinedScore >= 35 ? 'bg-amber-400' : 'bg-slate-600';
      const stBadge = row.buyStatus === 'HELD'
        ? `<span title="${String(row.buyReason || 'Held').replace(/"/g, '&quot;')}" class="ml-1.5 text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-fuchsia-500/15 text-fuchsia-300 border border-fuchsia-500/35">HELD</span>`
        : row.buyStatus === 'BUY'
          ? `<span title="${String(row.buyReason || 'Funded for Auto-Buy').replace(/"/g, '&quot;')}" class="ml-1.5 text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/40">BUY</span>`
          : row.buyStatus === 'GO'
            ? `<span title="${String(row.buyReason || 'Executable GO — awaiting funding').replace(/"/g, '&quot;')}" class="ml-1.5 text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 border border-sky-400/50">GO</span>`
            : row.buyStatus === 'SKIP'
              ? `<span title="${String(row.buyReason || 'Skipped by allocator').replace(/"/g, '&quot;')}" class="ml-1.5 text-[10px] font-mono font-medium px-1.5 py-0.5 rounded bg-obs-raised text-obs-t3 border border-obs-borderHi">SKIP</span>`
              : '';
      const rowActiveExec = row.buyStatus === 'BUY' || row.buyStatus === 'GO' || row.held;
      const singleTail = (() => {
        if (!isSingle) return `
            <td class="px-3.5 py-2.5 text-right font-mono bg-[#0a0f18] group-hover:bg-[#0e1522] border-l border-obs-border/70 ${rowActiveExec ? '' : 'opacity-55'}">
              <div class="text-sm font-bold ${combCls}">${sw(row.combinedScore)}%</div>
              <div class="w-full h-1.5 bg-obs-bg rounded-full overflow-hidden mt-1">
                <div class="h-full ${combBar} rounded-full" style="width:${Math.min(100, Math.abs(row.combinedScore))}%"></div>
              </div>
            </td>`;
        const stTxt = row.buyStatus === 'BUY' ? (row.buyReason || 'Funded for Auto-Buy')
          : row.buyStatus === 'GO' ? (row.buyReason || 'Executable GO')
            : row.buyStatus === 'HELD' ? (row.buyReason || 'Held position')
              : row.buyStatus === 'SKIP' ? (row.buyReason || 'Skipped')
                : (row.buyReason || 'Preview (outside window)');
        const stClr = row.buyStatus === 'BUY' ? 'text-emerald-300'
          : row.buyStatus === 'GO' ? 'text-sky-300'
            : row.buyStatus === 'HELD' ? 'text-fuchsia-300'
              : row.buyStatus === 'SKIP' ? 'text-amber-300'
                : 'text-obs-t3';
        const estQty = (!fin(row.qty) && fin(row.ltp) && row.ltp > 0) ? Math.floor(minPosEst / row.ltp) : null;
        const showQty = fin(row.qty) ? row.qty : estQty;
        const lowGran = showQty != null && showQty <= 2;
        const qtyHtml = fin(row.qty)
          ? `<div class="text-[12px] font-semibold ${lowGran ? 'text-amber-300' : 'text-obs-t1'}">${row.qty} sh${lowGran ? ' ⚠' : ''}</div><div class="text-[10px] text-obs-t3">${fin(row.totalTicketRs) ? '₹' + row.totalTicketRs.toLocaleString('en-IN') : '—'}</div>`
          : (estQty != null
            ? `<div class="text-[12px] ${lowGran ? 'text-amber-300 font-semibold' : 'text-obs-t2'}" title="${lowGran ? 'Low trim granularity (<=2 sh at minPositionRs)' : 'Estimated shares at minPositionRs'}">~${estQty} sh${lowGran ? ' ⚠' : ''}</div><div class="text-[10px] text-obs-t3">@ ₹${Math.round(minPosEst / 1000)}K min</div>`
            : '<div class="text-[12px] text-obs-t3">—</div>');
        const slHtml = fin(row.slPx)
          ? `<div class="text-[12px] text-red-300">₹${row.slPx.toFixed(2)}</div><div class="text-[10px] text-obs-t3">${row.slPctDisplay != null ? row.slPctDisplay + '%' : '—'}</div>`
          : '<div class="text-[12px] text-obs-t3">—</div>';
        const armHtml = fin(row.armPx)
          ? `<div class="text-[12px] text-emerald-300">₹${row.armPx.toFixed(2)}</div><div class="text-[10px] text-obs-t3">${fin(row.armBonusRs) ? '+₹' + Math.round(row.armBonusRs) : '—'}</div>`
          : '<div class="text-[12px] text-obs-t3">—</div>';
        return `
            <td class="px-3 py-2.5 text-left font-mono text-[11px] bg-[#0a0f18] group-hover:bg-[#0e1522] border-l border-obs-border/70 ${stClr} max-w-[190px] truncate" title="${String(stTxt).replace(/"/g, '&quot;')}">${String(stTxt).replace(/</g, '&lt;')}</td>
            <td class="px-3 py-2.5 text-right font-mono bg-[#0a0f18] group-hover:bg-[#0e1522]">${qtyHtml}</td>
            <td class="px-3 py-2.5 text-right font-mono bg-[#0a0f18] group-hover:bg-[#0e1522]">${slHtml}</td>
            <td class="px-3 py-2.5 text-right font-mono bg-[#0a0f18] group-hover:bg-[#0e1522]">${armHtml}</td>`;
      })();
      const prevRkBadge = (() => {
        const pr = row.prevRank, rd = row.rankDelta;
        if (rd === 'NEW') return '<span class="ml-1.5 px-1 py-0.2 rounded text-[9px] font-mono bg-sky-500/20 text-sky-300 border border-sky-400/40" title="New Top Rank entry (unranked yesterday)">NEW</span>';
        if (fin(pr) && fin(rd)) {
          const dCls = rd > 0 ? 'text-emerald-400' : (rd < 0 ? 'text-red-400' : 'text-obs-t3');
          const dTxt = rd > 0 ? `▲+${rd}` : (rd < 0 ? `▼${rd}` : '—');
          return `<span class="ml-1.5 text-[9.5px] font-mono text-obs-t3" title="Yesterday's 15:25 IST rank: #${pr}">prev #${pr} <span class="${dCls}">${dTxt}</span></span>`;
        }
        return '';
      })();
      return `
          <tr onclick="CK.openModal('${row.symbol}')" class="group bg-obs-card hover:bg-obs-hover transition cursor-pointer">
            <td class="px-3.5 py-2.5 sticky left-0 bg-obs-card group-hover:bg-obs-hover z-10 border-r border-obs-border/50">
              <div class="flex items-center flex-wrap">
                <span class="font-mono font-bold text-obs-t1">${row.symbol}</span>
                ${renderZTButtons(row.symbol)}${stBadge}${prevRkBadge}<span data-sym="${row.symbol}" data-field="l5Badge" class="ml-1"></span>
              </div>
              <div class="text-[10px] text-obs-t3 truncate max-w-[190px]">${row.sector}</div>
            </td>
            <td data-sym="${row.symbol}" data-field="ltp" class="px-2.5 py-2.5 text-right font-mono text-obs-t1 whitespace-nowrap">${fin(row.ltp) ? '₹' + row.ltp.toFixed(2) : '—'}</td>
            <td data-sym="${row.symbol}" data-field="dayPct" class="px-2.5 py-2.5 text-right font-mono whitespace-nowrap border-r border-obs-border/50 ${(row.dayPct || 0) >= 0 ? 'text-emerald-400' : 'text-red-400'}">${fin(row.dayPct) ? (row.dayPct >= 0 ? '+' : '') + row.dayPct.toFixed(2) + '%' : '—'}</td>
            ${row.votes.map(v => {
              const sc = v.score == null ? null : v.score;
              const isTrig = Boolean(v.triggered);
              const isNeg = sc != null && sc < 0;
              const barCls = sc == null ? 'bg-slate-700' : isNeg ? 'bg-red-500' : sc >= 60 ? 'bg-emerald-400' : sc >= 35 ? 'bg-amber-400' : 'bg-slate-600';
              const txtCls = sc == null ? 'text-obs-t3' : isNeg ? 'text-red-400' : sc >= 60 ? 'text-emerald-300' : sc >= 35 ? 'text-amber-300' : 'text-obs-t3';
              const isM4 = v.id === 'M4_DIALWAVE1_ALL5' || v.id === 'BLEND50_M4_M6' || v.id === 'BLEND3_M4_M6_M7' || v.id === 'BLEND4_M4_M6_M7_M9';
              const lbl = sc == null ? '—' : (sc > 0 ? '+' : '') + (isM4 ? sc.toFixed(1) : sc) + '%';
              const subScoreHtml = (isM4 && v.raw != null) ? `<span class="ml-1 text-[10px] text-obs-t3">(${Number(v.raw).toFixed(2)})</span>` : '';
              const rawTxt = v.raw != null ? ` · Raw: ${v.raw > 0 ? '+' : ''}${v.raw}` : '';
              const trigPrefix = isTrig ? 'LIVE TRIGGER · ' : 'Preview only (not triggered / outside window) · ';
              const tip = `${trigPrefix}${v.name}: ${lbl}${rawTxt}`;
              const dimCls = isTrig ? '' : 'opacity-45';
              const dot = isTrig ? `<span class="inline-block w-1.5 h-1.5 rounded-full ${isNeg ? 'bg-red-400' : 'bg-emerald-400'} mr-1 align-middle"></span>` : '';
              return `
                <td class="px-2 py-2.5 text-right font-mono ${dimCls}" title="${tip.replace(/"/g, '&quot;')}">
                  <div class="text-[12.5px] font-medium ${txtCls}">${dot}${lbl}${subScoreHtml}</div>
                  <div class="w-full h-1 bg-obs-bg rounded-full overflow-hidden mt-1">
                    <div class="h-full ${barCls} rounded-full" style="width:${sc == null ? 0 : Math.min(100, Math.abs(sc))}%"></div>
                  </div>
                </td>
              `;
            }).join('')}
            ${singleTail}
          </tr>
        `;
    });
    patchRows(tbody, rows.map(x => x.symbol), htmls);
    renderPager(allRows.length);
    if (typeof syncLiveStreamWatch === 'function') syncLiveStreamWatch(rows.map(x => x.symbol));
  }

  // pagination + keyed row patching (rows whose HTML is unchanged keep their DOM node)
  function pageSlice(all) {
    const pg = state.page;
    if (pg.server) return all.slice(0, pg.limit); // enforce fixed 20 rows even when SSE appends held names
    pg.total = all.length;
    if (pg.offset >= all.length) pg.offset = Math.max(0, Math.floor((all.length - 1) / pg.limit) * pg.limit);
    return all.slice(pg.offset, pg.offset + pg.limit);
  }
  function hashStr(s) { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return String(h); }
  function patchRows(tbody, syms, htmls) {
    const old = new Map();
    Array.from(tbody.children).forEach(tr => { if (tr.dataset && tr.dataset.sym) old.set(tr.dataset.sym, tr); });
    const frag = document.createDocumentFragment();
    htmls.forEach((html, i) => {
      const h = hashStr(html), sym = syms[i], prev = old.get(sym);
      if (prev && prev.dataset.h === h) { frag.appendChild(prev); return; }
      const tpl = document.createElement('template');
      tpl.innerHTML = html.trim().replace('<tr ', `<tr data-sym="${sym}" data-h="${h}" `);
      frag.appendChild(tpl.content.firstElementChild);
    });
    tbody.replaceChildren(frag);
  }
  function pageTotal() { return fin(state.page.total) ? state.page.total : STOCKS.length; }
  function renderPager(shown) {
    const el = $('gridPager');
    const pg = state.page, total = pageTotal(), n = Math.min(pg.limit, pg.server ? STOCKS.length : Math.max(0, total - pg.offset));
    const a = total ? pg.offset + 1 : 0, b = pg.offset + n;
    const uc = $('lblUniverseCount');
    if (uc) uc.textContent = total ? `${a}–${b} of ${total.toLocaleString('en-IN')}` : '0 stocks';
    const clr = $('searchClear'), si = $('searchInput');
    if (clr && si) { const has = !!si.value.trim(); clr.classList.toggle('hidden', !has); clr.classList.toggle('inline-flex', has); }
    if (!el) return;
    const pages = Math.max(1, Math.ceil(total / pg.limit)), cur = Math.floor(pg.offset / pg.limit) + 1;
    const btn = 'px-2.5 py-1 rounded-lg border border-obs-borderHi bg-obs-raised text-obs-t1 text-xs font-mono cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed';
    el.innerHTML = `
      <div class="w-full flex flex-wrap items-center justify-between gap-2.5 bg-obs-card border border-obs-border rounded-xl px-3.5 py-2 font-mono text-xs text-obs-t2">
        <span>Showing <strong class="text-obs-t1">${a}–${b}</strong> of <strong class="text-obs-t1">${total.toLocaleString('en-IN')}</strong></span>
        <span class="flex flex-wrap items-center gap-2.5">
          <label class="inline-flex items-center gap-1 cursor-pointer"><input type="checkbox" ${state.pinHeld ? 'checked' : ''} onchange="CK.setPinHeld(this.checked)"> Pin held</label>
          <label class="inline-flex items-center gap-1 cursor-pointer"><input type="checkbox" ${state.heldOnly ? 'checked' : ''} onchange="CK.setHeldOnly(this.checked)"> Held only</label>
          <button class="${btn}" onclick="CK.gotoPage(-1)" ${pg.offset <= 0 ? 'disabled' : ''}>&larr; Prev</button>
          <span>Page ${cur} / ${pages}</span>
          <button class="${btn}" onclick="CK.gotoPage(1)" ${pg.offset + pg.limit >= total ? 'disabled' : ''}>Next &rarr;</button>
        </span>
      </div>`;
  }
  function gotoPage(d) {
    const pg = state.page, total = pageTotal();
    pg.offset = Math.max(0, Math.min(Math.max(0, total - 1), pg.offset + d * pg.limit));
    pg.offset -= pg.offset % pg.limit;
    if (pg.server) fetchCockpit(); else renderGrid();
  }
  function pagingChanged() { state.page.offset = 0; if (state.page.server || !state.feedAt) fetchCockpit(); else { fetchCockpit(); renderGrid(); } }
  function setPageSize() { state.page.limit = 20; pagingChanged(); }
  function setPinHeld(on) { state.pinHeld = !!on; pagingChanged(); }
  function setHeldOnly(on) { state.heldOnly = !!on; pagingChanged(); }

  // DEV helpers for null-safe signed cells (Founder inlined number formatting)
  const sgn = (v, txt) => (fin(v) ? (v >= 0 ? '+' : '') + txt : '—');
  const posCls = v => (fin(v) ? (v >= 0 ? 'text-emerald-400' : 'text-red-400') : 'text-obs-t3');

  function renderArena() {
    const activeModels = getWeightedActiveModels();
    const benchModels = SHADOW_IDS.map(id => modelForActiveRegime(MODELS[id], false))
      .sort((a, b) => ((b.velocity == null ? -1e9 : b.velocity) - (a.velocity == null ? -1e9 : a.velocity)) || ((b.netPnlRs == null ? -1e9 : b.netPnlRs) - (a.netPnlRs == null ? -1e9 : a.netPnlRs)));
    const leagueBody = document.getElementById('arenaLeagueBody');
    if (leagueBody) {
      const badgeCls = t => t === 'ACTIVE'
        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
        : t === 'BENCH'
          ? 'bg-amber-500/15 text-amber-300 border-amber-500/35'
          : t === 'RETIRE'
            ? 'bg-red-500/15 text-red-300 border-red-500/35'
            : 'bg-obs-raised text-obs-t3 border-obs-borderHi';
      const rows = [
        ...activeModels.map(m => ({ ...m, _tier: 'ACTIVE' })),
        ...benchModels.map(m => ({ ...m, _tier: (m.state === 'RETIRE' || m.state === 'INCUBATING' || m.state === 'BENCH') ? m.state : ((m.trades || 0) < 25 ? 'INCUBATING' : 'BENCH') })),
      ];
      leagueBody.innerHTML = rows.map((m, idx) => {
        const vel = m.velocity;
        const isCut = idx === activeModels.length && activeModels.length > 0;
        const cutRow = isCut ? `<tr class="bg-[#090d14]"><td colspan="10" class="px-4 py-2 text-[11px] font-mono text-amber-300/80 border-y border-amber-500/30 uppercase tracking-wider">&#9660; Below Top ${activeModels.length} Cut Line — Bench / Relegation Zone (0% Combined Score weight; earns Active slot by beating #${activeModels.length} on MTM Capital Velocity)</td></tr>` : '';
        const wtCell = m._tier === 'ACTIVE'
          ? `<span class="${m.weightPct < 0 ? 'text-red-400' : m.weightPct > 0 ? 'text-emerald-400' : 'text-obs-t3'}">${sw(m.weightPct)}%</span>${m.weightPct < 0 ? ' <span class="text-[10px] px-1 rounded bg-red-500/15 text-red-300 border border-red-500/30">NEG</span>' : ''}`
          : '<span class="text-obs-t3">—</span>';
        return cutRow + `
          <tr class="${m._tier === 'ACTIVE' ? 'bg-obs-card' : 'bg-obs-bg/50 opacity-85'} hover:bg-obs-hover transition">
            <td class="px-3 py-2.5 text-obs-t3">${idx + 1}</td>
            <td class="px-3 py-2.5 text-obs-t1 font-medium flex items-center gap-1.5">
              <span class="w-1.5 h-1.5 rounded-full shrink-0" style="background:${m.color}"></span>
              <span>${m.name}</span>
            </td>
            <td class="px-2 py-2.5 text-center">
              <span class="text-[10px] px-1.5 py-0.5 rounded border font-semibold ${badgeCls(m._tier)}">${m._tier}</span>
            </td>
            <td class="px-2 py-2.5 text-right">${wtCell}</td>
            <td class="px-2 py-2.5 text-right text-obs-t2">${m.trades == null ? '—' : m.trades}</td>
            <td class="px-2 py-2.5 text-right ${posCls(vel)}" title="Current regime MTM Capital Velocity over ${m.tradesInRegime ?? 0} regime trades (shrunk by min(1, n/25) for ranking & weights)">${sgn(vel, '₹' + fx(vel, 1))}${fin(vel) && m.tradesInRegime != null ? ` <span class="text-[10px] text-obs-t3">(${m.tradesInRegime}t)</span>` : ''}</td>
            <td class="px-2 py-2.5 text-right ${posCls(m.netPnlRs)}">${sgn(m.netPnlRs, '₹' + inr(m.netPnlRs))}</td>
            <td class="px-2 py-2.5 text-right ${posCls(m.globalPerTradeRs)}">${sgn(m.globalPerTradeRs, '₹' + inr(m.globalPerTradeRs))}</td>
            <td class="px-2 py-2.5 text-right text-obs-t1">${fx(m.pf, 2)}</td>
            <td class="px-3 py-2.5 text-right text-obs-t2">${fin(m.maxDdPct) ? m.maxDdPct.toFixed(1) + '%' : '—'}</td>
          </tr>`;
      }).join('');
    }
  }

  // -------------------------------------------------------------------------
  // 7B. RENDER: TAB 3 — METHODOLOGY: ACTIVE REG1 & UNIVERSAL HARD FILTERS (live saved state)
  // -------------------------------------------------------------------------
  // DEV: rows are built from the live saved state instead of the mock DEFAULT_FILTERS list.
  //  REG1: getSurvRules() = configured hard filters (enabled); other REG1 file columns are listed OFF.
  //  Universal: only rules the engine really enforces (EQ series, price band >= 20% - AGENTS.md 27 Nov / 7 Dec 2026)
  //  plus the saved Day % band; these cannot be toggled here (locked).
  function liveFilters() {
    const rows = [];
    let cfg = [];
    try { cfg = getSurvRules(); } catch (_) { cfg = []; }
    const cfgKeys = new Set(cfg.map(r => r.key));
    let hits = {};
    try { hits = (typeof SURV_RULE_HITS !== 'undefined' && SURV_RULE_HITS) || {}; } catch (_) { hits = {}; }
    let op = null;
    try { op = typeof currentFilterOpportunity === 'function' ? currentFilterOpportunity() : null; } catch (_) { op = null; }
    cfg.forEach(r => {
      const b = op && op.byRule && op.byRule[r.key];
      rows.push({
        id: 'reg1:' + r.key, key: r.key, column: r.column, group: 'REG1', name: r.label || r.column, enabled: true, locked: false,
        desc: `Hard filter on REG1 column "${r.column}" · ${Number(hits[r.key] || 0).toLocaleString('en-IN')} flagged today`,
        onlyNet: b && b.soleSamples ? b.soleNet : null
      });
    });
    let fileRules = [];
    try { fileRules = (typeof SURV_FILE_RULES !== 'undefined' && SURV_FILE_RULES) || []; } catch (_) { fileRules = []; }
    fileRules.filter(r => !cfgKeys.has(r.key)).forEach(r => {
      rows.push({ id: 'reg1:' + r.key, key: r.key, column: r.column, group: 'REG1', name: r.label || r.column, enabled: false, locked: false,
        desc: 'REG1 file column · not configured as a hard filter', onlyNet: null });
    });
    rows.push({ id: 'u:eq', group: 'Universal', name: 'EQ Series Only (No BE/BZ/SM)', desc: 'Native entries restricted to EQ-series equities (engine policy, not toggleable here)', enabled: true, locked: true, onlyNet: null });
    rows.push({ id: 'u:band', group: 'Universal', name: 'Price Band >= 10% or No Band (D-030)', desc: 'Dated NSE price-band report must show a band of 10% or higher, or an explicit No Band (5%/2%/missing blocked; engine policy)', enabled: true, locked: true, onlyNet: null });
    let dMin = null, dMax = null;
    try { dMin = executionControls && executionControls.dayChangeMinPct; dMax = executionControls && executionControls.dayChangeMaxPct; } catch (_) { /* controls not loaded */ }
    const band = dMin != null || dMax != null;
    rows.push({ id: 'u:day', group: 'Universal', name: 'Day % Band', locked: true, enabled: band,
      desc: band ? `Day change outside ${dMin != null ? dMin + '%' : 'no min'} to ${dMax != null ? dMax + '%' : 'no max'} is blocked (edit under Execution Controls below)` : 'Not set (edit under Execution Controls below)', onlyNet: null });
    return rows;
  }

  function toggleFilterRule(id) {
    const f = state.filters.find(x => x.id === id);
    if (!f || f.locked) return;
    // DEV: toggling writes the live saved REG1 rules through the engine's own add/remove functions (same as the old Add/Remove buttons).
    const done = () => { try { renderMethodology(); } catch (_) { /* ignore */ } };
    try {
      const p = f.enabled ? window.removeSurvRule(f.key) : window.addSurvRule(f.column);
      Promise.resolve(p).catch(e => window.showToast('Filter change failed: ' + (e && e.message || e), 5000, true)).finally(done);
    } catch (e) { window.showToast('Filter change failed: ' + (e && e.message || e), 5000, true); }
  }

  function setFilterSearch(val) {
    state.filterSearch = val;
    renderMethodology();
    // DEV: renderMethodology replaces the input node; restore focus/caret so typing is not interrupted
    const inp = document.getElementById('ckLegacyFilterSearch');
    if (inp) { inp.focus(); try { inp.setSelectionRange(val.length, val.length); } catch (_) { /* ignore */ } }
  }

  function setDialCategory(cat) {
    state.dialCategory = cat || 'ALL';
    renderMethodology();
  }

  function setDialSearch(val) {
    state.dialSearch = val;
    renderMethodology();
    const inp = document.getElementById('ckDialSearch');
    if (inp) { inp.focus(); try { inp.setSelectionRange(val.length, val.length); } catch (_) { /* ignore */ } }
  }

  function setDialSort(sortKey) {
    state.dialSort = sortKey || 'impact';
    renderMethodology();
  }

  function dialCatBadgeCls(cat) {
    if (cat === 'Price/Vol') return 'bg-sky-500/15 text-sky-300 border-sky-500/30';
    if (cat === 'Volume') return 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30';
    if (cat === 'L5 Book') return 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30';
    if (cat === 'Sector') return 'bg-violet-500/15 text-violet-300 border-violet-500/30';
    if (cat === 'Fundamental') return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
    if (cat === 'REG1 Surv') return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
    if (cat === 'Deals/Band') return 'bg-orange-500/15 text-orange-300 border-orange-500/30';
    if (cat === 'Event') return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
    if (cat === 'League') return 'bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-500/30';
    return 'bg-obs-raised text-obs-t2 border-obs-borderHi';
  }

  function dialWeightCell(w, maxAbs, kind) {
    if (w == null || !fin(w) || Math.abs(w) < 1e-9) {
      return '<span class="text-obs-t3 text-[11px]">0.000</span>';
    }
    const pct = Math.min(100, Math.round((Math.abs(w) / Math.max(0.05, maxAbs)) * 100));
    const good = kind === 'bag' ? (w < 0) : (w > 0);
    const txtCls = good ? 'text-emerald-300' : 'text-red-400';
    const barCls = good ? 'bg-emerald-400/75' : 'bg-red-400/75';
    return `<div class="flex flex-col items-end gap-0.5"><span class="font-mono text-[11.5px] font-semibold ${txtCls}">${w > 0 ? '+' : ''}${Number(w).toFixed(3)}</span><div class="w-16 h-1 bg-obs-bg rounded-full overflow-hidden"><div class="h-full ${barCls}" style="width:${pct}%"></div></div></div>`;
  }

  function renderMethodology() {
    state.filters = liveFilters(); // DEV: live state, not a local mock copy
    const activeCount = state.filters.filter(f => f.enabled).length;
    const reg1Count = state.filters.filter(f => f.group === 'REG1' && f.enabled).length;
    const uhfCount = state.filters.filter(f => f.group === 'Universal' && f.enabled).length;
    const q = (state.filterSearch || '').trim().toLowerCase();
    const rows = state.filters.filter(f => !q || f.name.toLowerCase().includes(q) || f.desc.toLowerCase().includes(q) || f.group.toLowerCase().includes(q));

    const board = (TOP10_DATA && Array.isArray(TOP10_DATA.dialBoard)) ? TOP10_DATA.dialBoard : [];
    const navBadge = document.getElementById('navMethCount');
    if (navBadge) navBadge.textContent = String(board.length > 0 ? board.length : activeCount);
    const host = document.getElementById('ckMethContent'); // DEV: id renamed (app.js owns #methContent)
    if (!host) return;
    const money = v => (fin(v) ? (typeof fmtSignedINR === 'function' ? fmtSignedINR(v) : (v >= 0 ? '+' : '') + '₹' + inr(v)) : '&mdash;');

    const catOrder = ['ALL', 'Price/Vol', 'Volume', 'L5 Book', 'Sector', 'Fundamental', 'REG1 Surv', 'Deals/Band', 'Event', 'League'];
    const catCounts = { ALL: board.length };
    const m4IsLive = ['blend4_m4_m6_m7_m9', 'blend3_m4_m6_m7', 'blend50_m4_m6', 'm4_dialwave1'].includes(state.executionMode || 'blend4_m4_m6_m7_m9');
    const isBlendLiveKpi = ['blend4_m4_m6_m7_m9', 'blend3_m4_m6_m7', 'blend50_m4_m6'].includes(state.executionMode || 'blend4_m4_m6_m7_m9');
    let learnedCnt = 0, observingCnt = 0, maxAbsW = 0.05;
    board.forEach(d => {
      catCounts[d.category] = (catCounts[d.category] || 0) + 1;
      if (d.status === 'LEARNED' || d.status === 'SHADOW_M4' || d.status === 'LIVE_M4') learnedCnt++;
      else observingCnt++;
      const m = Math.max(Math.abs(d.rocketWeight || 0), Math.abs(d.bagWeight || 0), Math.abs(d.legacyWeight || 0));
      if (m > maxAbsW) maxAbsW = m;
    });

    const dq = (state.dialSearch || '').trim().toLowerCase();
    const dCat = state.dialCategory || 'ALL';
    const dSort = state.dialSort || 'impact';
    const filteredDials = board.filter(d => {
      if (dCat !== 'ALL' && d.category !== dCat) return false;
      if (dq && !d.key.toLowerCase().includes(dq) && !d.label.toLowerCase().includes(dq) && !d.category.toLowerCase().includes(dq)) return false;
      return true;
    }).slice();
    filteredDials.sort((a, b) => {
      if (dSort === 'rocket') return (Math.abs(b.rocketWeight || 0) - Math.abs(a.rocketWeight || 0)) || ((b.rocketWeight || 0) - (a.rocketWeight || 0));
      if (dSort === 'bag') return (Math.abs(b.bagWeight || 0) - Math.abs(a.bagWeight || 0)) || ((b.bagWeight || 0) - (a.bagWeight || 0));
      if (dSort === 'coverage') return (b.coverage || 0) - (a.coverage || 0);
      if (dSort === 'name') return a.label.localeCompare(b.label);
      const ma = Math.max(Math.abs(a.rocketWeight || 0), Math.abs(a.bagWeight || 0), Math.abs(a.legacyWeight || 0));
      const mb = Math.max(Math.abs(b.rocketWeight || 0), Math.abs(b.bagWeight || 0), Math.abs(b.legacyWeight || 0));
      return (mb - ma) || ((b.coverage || 0) - (a.coverage || 0)) || a.key.localeCompare(b.key);
    });

    const wSrc = (TOP10_DATA && TOP10_DATA.weightSource) || 'loading…';
    const mpCur = state.marketPhysics || (typeof AUTO_REGIME_STATE !== 'undefined' && AUTO_REGIME_STATE?.lastDecision?.marketPhysics) || null;
    const regId = mpCur?.ready
      ? `${mpCur.mode || 'NORMAL'} (${Math.round((mpCur.exposureMultiplier ?? 1) * 100)}% EXP · 4D P${Math.round(mpCur.pct4DialPct ?? 0)})`
      : '4-Dial Comb3';
    const uCount = (TOP10_DATA && TOP10_DATA.universeStats && TOP10_DATA.universeStats.count) || 0;
    const updatedIst = (TOP10_DATA && TOP10_DATA.liveUpdatedAtIst) || '';
    const hasTwoHead = board.some(d => d.rocketWeight != null || d.bagWeight != null);

    const pillsHtml = catOrder.filter(c => c === 'ALL' || (catCounts[c] || 0) > 0).map(c => {
      const active = dCat === c;
      const lbl = c === 'ALL' ? 'All' : c;
      return `<button type="button" onclick="CK.setDialCategory('${c}')" class="px-2.5 py-1 rounded-lg text-[10.5px] font-mono border transition cursor-pointer ${active ? 'bg-amber-500/20 text-amber-300 border-amber-400/60 font-semibold' : 'bg-obs-bg text-obs-t2 border-obs-border hover:text-obs-t1'}">${lbl} <span class="opacity-70">${catCounts[c] || 0}</span></button>`;
    }).join('');

    const dialRowsHtml = board.length === 0
      ? `<tr><td colspan="7" class="px-4 py-8 text-center font-mono text-xs text-obs-t3">${TOP10_ERR ? 'Dial Board feed error: ' + escTop(TOP10_ERR) : 'Loading live Prediction Engine Dial Board…'}</td></tr>`
      : (filteredDials.length === 0
        ? `<tr><td colspan="7" class="px-4 py-6 text-center font-mono text-xs text-obs-t3">No dials match your filter.</td></tr>`
        : filteredDials.map(d => {
          const isSparse = d.norm === 'raw' && (d.key.startsWith('surv_') || d.key.startsWith('ev_') || d.key.startsWith('bulk_') || d.key.startsWith('block_') || d.key === 'band_change_delta' || d.key === 'is_no_band');
          const univ = d.universeCount || uCount;
          let covTxt;
          if (isSparse) {
            const noun = d.key.startsWith('surv_') ? 'flagged' : (d.key.startsWith('ev_') ? 'filed' : 'active');
            covTxt = `<span class="${d.coverage > 0 ? 'text-amber-300' : 'text-obs-t3'}">${Number(d.coverage || 0).toLocaleString('en-IN')} ${noun}</span>`;
          } else {
            const pct = univ > 0 ? Math.round((d.coverage / univ) * 100) : 0;
            covTxt = `<span class="text-obs-t1">${Number(d.coverage || 0).toLocaleString('en-IN')}</span> <span class="text-obs-t3">/ ${Number(univ || 0).toLocaleString('en-IN')} (${pct}%)</span>`;
          }
          const modeHtml = `<span class="text-[10px] px-1.5 py-0.5 rounded border ${d.norm === 'raw' ? 'bg-orange-500/10 text-orange-300 border-orange-500/30' : 'bg-obs-bg text-obs-t2 border-obs-border'}">${d.norm === 'raw' ? 'Raw' : 'Rank [-1,+1]'}</span>${(d.center != null && d.width != null) ? `<div class="text-[9px] text-sky-300 mt-0.5">Bell μ=${d.center} σ=${d.width}</div>` : ''}`;
          const rW = hasTwoHead ? d.rocketWeight : d.legacyWeight;
          const bW = hasTwoHead ? d.bagWeight : null;
          const isM4Dial = d.status === 'SHADOW_M4' || d.status === 'LIVE_M4';
          const isActiveDial = d.status === 'LEARNED' || (isM4Dial && m4IsLive);
          const statusLbl = isM4Dial ? (m4IsLive ? 'LIVE_M4' : 'SHADOW_M4') : (d.status === 'LEARNED' ? 'LEARNED' : 'OBSERVING (0 wt)');
          const statusCls = isActiveDial
            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
            : (isM4Dial ? 'bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-500/40' : 'bg-sky-500/10 text-sky-300 border-sky-500/30');
          const statusTip = isM4Dial
            ? (m4IsLive ? 'Active feature inside live M4_DialWave1_All5 model (15:20–15:25 IST Auto-Buy)' : 'Shadow feature inside M4_DialWave1_All5 model (0% live cash)')
            : (d.status === 'LEARNED' ? 'Active learned dial weight' : 'Collected raw signal (0.000 weight) — tracked for research, not currently feeding M4 live score');
          return `<tr class="bg-obs-card hover:bg-obs-hover transition ${isActiveDial ? '' : 'opacity-80'}">
            <td class="px-3 py-2"><div class="text-obs-t1 font-sans font-medium text-[12.5px]">${escTop(d.label)}</div><div class="text-[10px] font-mono text-obs-t3">${escTop(d.key)}</div></td>
            <td class="px-3 py-2"><span class="text-[10px] px-1.5 py-0.5 rounded border whitespace-nowrap ${dialCatBadgeCls(d.category)}">${escTop(d.category)}</span></td>
            <td class="px-3 py-2 font-mono whitespace-nowrap">${modeHtml}</td>
            <td class="px-3 py-2 text-right">${dialWeightCell(rW, maxAbsW, 'rocket')}</td>
            <td class="px-3 py-2 text-right">${dialWeightCell(bW, maxAbsW, 'bag')}</td>
            <td class="px-3 py-2 text-right font-mono text-[11px] whitespace-nowrap">${covTxt}</td>
            <td class="px-3 py-2 text-right"><span title="${statusTip}" class="text-[10px] px-1.5 py-0.5 rounded border font-mono font-semibold whitespace-nowrap ${statusCls}">${statusLbl}</span></td>
          </tr>`;
        }).join(''));

    host.innerHTML = `
      <div class="flex flex-col gap-4">
        <section class="w-full bg-obs-card border border-obs-border rounded-2xl overflow-hidden shadow-xl">
          <div class="px-4 py-3 bg-[#090d14] border-b border-obs-border flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 class="text-sm font-bold text-obs-t1 flex items-center gap-2 flex-wrap">
                <span>🎛️</span>
                <span>Prediction Engine Dial Board (${board.length})</span>
                <span class="px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/40">0 Hard Filters</span>
              </h2>
              <p class="text-[11px] font-mono text-obs-t3 mt-0.5">
                Physics: <span class="text-obs-t1">${escTop(regId)}</span> &middot;
                Weights: <span class="text-amber-300">${escTop(wSrc)}</span> &middot;
                <span class="text-emerald-300">${learnedCnt} ${m4IsLive ? 'LIVE_M4 / LEARNED' : 'LEARNED'}</span> &middot;
                <span class="text-sky-300" title="Collected raw signals with 0.000 weight — not currently feeding M4 live score">${observingCnt} OBSERVING (0 wt)</span>${updatedIst ? ` &middot; Updated ${escTop(updatedIst)}` : ''}
              </p>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <select onchange="CK.setDialSort(this.value)" class="bg-obs-bg border border-obs-borderHi focus:border-amber-400 rounded-lg px-2.5 py-1.5 text-xs font-mono text-obs-t1 outline-none cursor-pointer">
                <option value="impact" ${dSort === 'impact' ? 'selected' : ''}>Sort: Impact</option>
                <option value="rocket" ${dSort === 'rocket' ? 'selected' : ''}>Sort: Rocket-5D</option>
                <option value="bag" ${dSort === 'bag' ? 'selected' : ''}>Sort: Bag-Risk-5D</option>
                <option value="coverage" ${dSort === 'coverage' ? 'selected' : ''}>Sort: Coverage</option>
                <option value="name" ${dSort === 'name' ? 'selected' : ''}>Sort: Name</option>
              </select>
              <input
                id="ckDialSearch"
                type="text"
                value="${escTop(state.dialSearch || '')}"
                placeholder="Search dial or key..."
                oninput="CK.setDialSearch(this.value)"
                class="bg-obs-bg border border-obs-borderHi focus:border-amber-400 rounded-lg px-3 py-1.5 text-xs font-mono text-obs-t1 placeholder-obs-t3 outline-none w-52 transition"
              />
            </div>
          </div>
          <div class="px-4 py-2.5 bg-[#080b12] border-b border-obs-border flex flex-wrap items-center gap-1.5">
            ${pillsHtml}
            <span class="ml-auto text-[10px] font-mono text-obs-t3">Showing ${filteredDials.length} of ${board.length} dials &middot; Negative Bag-Risk weight = safer stock</span>
          </div>
          <div class="w-full overflow-x-auto max-h-[620px] overflow-y-auto">
            <table class="w-full border-collapse text-left">
              <thead class="bg-[#080b12] sticky top-0 z-10 border-b border-obs-border text-[10.5px] font-mono uppercase text-obs-t2">
                <tr>
                  <th class="px-3 py-2.5 min-w-[230px]">Dial</th>
                  <th class="px-3 py-2.5 w-28">Category</th>
                  <th class="px-3 py-2.5 w-28">Mode</th>
                  <th class="px-3 py-2.5 text-right w-32">${hasTwoHead ? 'Rocket-5D Wt' : 'Dial Wt'}</th>
                  <th class="px-3 py-2.5 text-right w-32">Bag-Risk-5D Wt</th>
                  <th class="px-3 py-2.5 text-right w-40">Today's Coverage</th>
                  <th class="px-3 py-2.5 text-right w-24">Status</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-obs-border/60 text-[12px]">
                ${dialRowsHtml}
              </tbody>
            </table>
          </div>
        </section>

        <section class="w-full bg-obs-card border border-obs-border rounded-2xl overflow-hidden shadow-xl">
          <div class="px-4 py-3 bg-[#090d14] border-b border-obs-border flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 class="text-sm font-bold text-obs-t1 flex items-center gap-2 flex-wrap">
                <span>🛡️</span>
                <span>Legacy K=1 Live Auto-Buy Guardrails (${activeCount} active &middot; Transitional)</span>
              </h2>
              <p class="text-[11px] font-mono text-obs-t3 mt-0.5">Applies ONLY to legacy K=1 live Auto-Buy while active capital migrates &middot; Zero effect on Prediction Engine (0 hard filters above) &middot; ${reg1Count} REG1 &middot; ${uhfCount} Universal</p>
            </div>
            <input
              id="ckLegacyFilterSearch"
              type="text"
              value="${(state.filterSearch || '').replace(/"/g, '&quot;')}"
              placeholder="Search legacy rule..."
              oninput="CK.setFilterSearch(this.value)"
              class="bg-obs-bg border border-obs-borderHi focus:border-orange-400 rounded-lg px-3 py-1.5 text-xs font-mono text-obs-t1 placeholder-obs-t3 outline-none w-52 transition"
            />
          </div>
          <div class="w-full overflow-x-auto">
            <table class="w-full border-collapse text-left">
              <thead class="bg-[#080b12] border-b border-obs-border text-[11px] font-mono uppercase text-obs-t2">
                <tr>
                  <th class="px-3 py-2.5 w-16 text-center">Active</th>
                  <th class="px-3 py-2.5 w-28">Group</th>
                  <th class="px-3 py-2.5 min-w-[260px]">Rule Name</th>
                  <th class="px-3 py-2.5 min-w-[300px]">Description</th>
                  <th class="px-3 py-2.5 text-right w-28">Only-This Net</th>
                  <th class="px-3 py-2.5 text-right w-28">Verdict</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-obs-border/70 text-[12.5px] font-mono">
                ${rows.map(f => `
                  <tr class="bg-obs-card hover:bg-obs-hover transition ${f.enabled ? '' : 'opacity-55'}">
                    <td class="px-3 py-2.5 text-center">
                      <button
                        onclick="CK.toggleFilterRule('${f.id}')"
                        ${f.locked ? 'disabled' : ''}
                        class="w-9 h-5 rounded-full border transition-all relative ${f.locked ? 'cursor-not-allowed' : 'cursor-pointer'} ${f.enabled ? 'bg-emerald-500/30 border-emerald-400' : 'bg-obs-bg border-obs-borderHi'}"
                        title="${f.locked ? 'Enforced by the engine or set under Execution Controls; not toggleable here' : 'Toggle ' + f.name}"
                      >
                        <span class="block w-3.5 h-3.5 rounded-full bg-white transition-transform ${f.enabled ? 'translate-x-4' : 'translate-x-0.5'}"></span>
                      </button>
                    </td>
                    <td class="px-3 py-2.5">
                      <span class="text-[10px] px-1.5 py-0.5 rounded border ${f.group === 'REG1' ? 'bg-amber-500/15 text-amber-300 border-amber-500/30' : 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'}">${f.group}</span>
                    </td>
                    <td class="px-3 py-2.5 text-obs-t1 font-medium">${f.name}</td>
                    <td class="px-3 py-2.5 text-obs-t2 font-sans text-[12.5px]">${f.desc}</td>
                    <td class="px-3 py-2.5 text-right text-obs-t3">${money(f.onlyNet)}</td>
                    <td class="px-3 py-2.5 text-right">
                      <span class="text-[10px] px-1.5 py-0.5 rounded border ${f.enabled ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' : 'bg-obs-raised text-obs-t3 border-obs-borderHi'}">${f.enabled ? 'ON' : 'OFF'}</span>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    `;
  }

  // -------------------------------------------------------------------------
  // 7C. RENDER: TAB 4 — PERFORMANCE (period pills + 10 KPI cards + monthly breakdown), bound to the live tradebook builders
  // -------------------------------------------------------------------------
  function setPerfPeriod(periodKey) {
    // DEV: pills are keyed by the engine's PERF_PRESETS keys (mtd, 30d ...) rather than by label
    PERF_PERIOD_FILTER = periodKey;
    if (typeof PERF_DIRTY !== 'undefined') PERF_DIRTY = false;
    window.renderPerformance(); // engine render keeps the hidden/detail view in sync; wrapper re-renders this tab
  }

  function kpiCard(label, value, cls, sub) {
    // DEV: the Founder repeats this card markup literally ten times; one helper emits the identical markup.
    return `
          <div class="bg-obs-card border border-obs-border rounded-xl p-4">
            <div class="text-[10px] font-mono uppercase tracking-wider text-obs-t3">${label}</div>
            <div class="text-2xl font-mono font-bold ${cls} mt-1.5">${value}</div>
            <div class="text-[11px] text-obs-t3 mt-1">${sub}</div>
          </div>`;
  }

  function renderPerformance() {
    const host = document.getElementById('ckPerfContent'); // DEV: id renamed (app.js owns #perfContent)
    if (!host) return;
    const tb = (typeof TRADEBOOK_STATS !== 'undefined') ? TRADEBOOK_STATS : null;
    if (!tb || !(tb.tripsData || []).length) {
      host.innerHTML = `<div class="bg-obs-card border border-obs-border rounded-xl p-8 text-center text-obs-t2 text-xs font-mono">${tb ? 'Re-upload TRADEBOOK.csv to rebuild trip data.' : 'Syncing Tradebook… waiting for the local helper to deliver TRADEBOOK.csv.'}</div>`;
      return;
    }
    const today = getSessionDate();
    const cutoff = perfPresetStart(PERF_PERIOD_FILTER, today);
    const perfTrips = selectPerformanceTrips(tb.tripsData || [], PERF_PERIOD_FILTER, cutoff, PERF_FROM, PERF_TO);
    const p = computePerfStats(perfTrips);
    const entries = performanceEntrySummary(perfTrips);
    const dates = perfTrips.map(r => r.sellDate).filter(Boolean).sort();
    const periodLabel = PERF_PERIOD_FILTER === 'custom' ? `Realised exits ${PERF_FROM || 'start'} to ${PERF_TO || 'today'}` : cutoff ? `Realised exits since ${cutoff}` : 'All recorded history';
    const settledNet = perfTrips.reduce((n, r) => n + (Number(r.netPnl) || 0), 0);
    const charges = perfTrips.reduce((n, r) => n + (Number(r.charges) || 0), 0);
    const dpTotal = perfTrips.reduce((n, r) => n + (Number(r.dpCharge) || 0), 0);
    const money = v => (v == null ? '—' : fmtSignedINR(v));
    const pnlCls = v => (v == null || v === 0 ? 'text-obs-t1' : v > 0 ? 'text-emerald-400' : 'text-red-400');
    const range = PERF_PERIOD_FILTER === 'custom'
      ? `${perfFmtDate(PERF_FROM) || 'start'} – ${perfFmtDate(PERF_TO || today)}`
      : (cutoff ? `${perfFmtDate(cutoff)} – ${perfFmtDate(today)}` : 'Full Tradebook');
    const subtitle = `${periodLabel} · tradebook exits through ${dates.at(-1) || '—'} · ${p.roundTrips} realised FIFO lots.`;

    const monthMap = {};
    perfTrips.forEach(r => {
      const ym = r.sellDate.substring(0, 7);
      if (!monthMap[ym]) monthMap[ym] = { month: ym, pnl: 0, trades: 0, _dates: new Set(), _min: r.sellDate, _max: r.sellDate };
      const m = monthMap[ym];
      m.pnl += r.netPnl; m.trades += 1; m._dates.add(r.sellDate);
      if (r.sellDate < m._min) m._min = r.sellDate;
      if (r.sellDate > m._max) m._max = r.sellDate;
    });
    const monthRows = Object.values(monthMap).sort((a, b) => (a.month < b.month ? 1 : -1)).map(m => {
      const calDays = Math.round((new Date(m._max) - new Date(m._min)) / 86400000) + 1;
      return { month: m.month, pnl: m.pnl, trades: m.trades, days: m._dates.size, avgDay: m._dates.size ? Math.round(m.pnl / m._dates.size) : 0, calDays, avgCalDay: calDays > 0 ? Math.round(m.pnl / calDays) : 0 };
    });
    const tot = {
      pnl: monthRows.reduce((s, r) => s + r.pnl, 0), trades: monthRows.reduce((s, r) => s + r.trades, 0),
      days: monthRows.reduce((s, r) => s + r.days, 0), calDays: monthRows.reduce((s, r) => s + r.calDays, 0)
    };
    tot.avgDay = tot.days ? Math.round(tot.pnl / tot.days) : 0;
    tot.avgCalDay = tot.calDays ? Math.round(tot.pnl / tot.calDays) : 0;
    const mrow = (label, r, cls) => `
                <tr class="${cls}">
                  <td class="px-4 py-2.5 ${label === 'TOTAL' ? 'text-obs-t1' : 'text-obs-t1 font-medium'}">${label}</td>
                  <td class="px-3 py-2.5 text-right ${pnlCls(r.pnl)}">${money(r.pnl)}</td>
                  <td class="px-3 py-2.5 text-right text-obs-t1">${r.trades}</td>
                  <td class="px-3 py-2.5 text-right text-obs-t1">${r.days}</td>
                  <td class="px-3 py-2.5 text-right ${pnlCls(r.avgDay)}">${money(r.avgDay)}</td>
                  <td class="px-3 py-2.5 text-right text-obs-t1">${r.calDays}</td>
                  <td class="px-4 py-2.5 text-right ${pnlCls(r.avgCalDay)}">${money(r.avgCalDay)}</td>
                </tr>`;

    host.innerHTML = `
        <!-- Period Selector Row -->
        <div class="space-y-2">
          <div class="flex flex-wrap items-center gap-2">
            <span class="text-[11px] font-mono uppercase tracking-wider text-obs-t3 mr-1">Period</span>
            ${PERF_PRESETS.map(([key, label]) => {
              const act = key === PERF_PERIOD_FILTER;
              return `
                <button
                  onclick="CK.setPerfPeriod('${key}')"
                  class="px-3 py-1 rounded-full text-xs font-medium border transition-all cursor-pointer ${
                    act
                      ? 'bg-amber-500/15 border-amber-400/70 text-amber-300'
                      : 'bg-obs-card border-obs-border text-obs-t2 hover:text-obs-t1 hover:border-obs-borderHi'
                  }"
                >${label}</button>
              `;
            }).join('')}
            <span class="px-3 py-1 rounded-full text-xs font-mono bg-obs-card border border-obs-borderHi text-obs-t1 inline-flex items-center gap-1.5">
              <span>📅</span>
              <span>${range}</span>
            </span>
          </div>
          <div class="text-[11px] text-obs-t2 leading-relaxed">
            <div>${subtitle}</div>
            <div class="text-obs-t3">Account trades in this period; recommendation attribution is recorded separately. Open positions are excluded.</div>
          </div>
        </div>

        <!-- 10-Card KPI Grid (5 × 2) Matching Live Performance Layout -->
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          ${kpiCard('Net Realised', money(settledNet), pnlCls(settledNet), 'Tradebook &middot; after charges, excl. DP (Zerodha basis)')}
          ${kpiCard('Trading Costs', fmtINR(charges), 'text-obs-t1', `Estimated, on realised fills &middot; DP ${fmtINR(dpTotal)} billed separately`)}
          ${kpiCard('Realised Exits', entries.count, 'text-obs-t1', 'Grouped by sell order &middot; includes partial trims')}
          ${kpiCard('Win Rate', entries.winRate == null ? '—' : entries.winRate.toFixed(1) + '%', 'text-obs-t1', `${entries.wins} wins &middot; ${entries.losses} losses &middot; ${entries.flat} flat; after charges`)}
          ${kpiCard('Avg Net / Exit', money(entries.expectancy), pnlCls(entries.expectancy), 'All realised exits in period')}

          ${kpiCard('Average Winner', money(entries.avgWin), 'text-emerald-400', 'Net profit per winning exit')}
          ${kpiCard('Average Loser', money(entries.avgLoss), 'text-red-400', 'Net loss per losing exit (incl. trims)')}
          ${kpiCard('Profit Factor', entries.profitFactor == null ? (entries.noLosses ? 'No losses' : '—') : entries.profitFactor.toFixed(2), 'text-obs-t1', 'Net winning P&amp;L &divide; absolute net losing P&amp;L')}
          ${kpiCard('Realised Drawdown', perfTrips.length ? money(-p.maxDrawdown) : '—', p.maxDrawdown ? 'text-red-400' : 'text-obs-t1', 'Daily realised P&amp;L only; excludes open losses')}
          ${kpiCard('Profitable Exit Days', p.totalTradingDays ? p.pctProfitableDays + '%' : '—', 'text-obs-t1', `${p.profitableDays} of ${p.totalTradingDays} days with realised exits`)}
        </div>

        <!-- Monthly Breakdown Table -->
        <section class="w-full bg-obs-card border border-obs-border rounded-xl overflow-hidden shadow-xl">
          <div class="px-4 py-2.5 bg-[#090d14] border-b border-obs-border">
            <h2 class="text-[11px] font-mono uppercase tracking-wider text-obs-t2 font-semibold">Monthly Breakdown</h2>
          </div>
          <div class="w-full overflow-x-auto">
            <table class="w-full border-collapse text-left">
              <thead class="bg-[#080b12] border-b border-obs-border text-[11px] font-mono text-obs-t2">
                <tr>
                  <th class="px-4 py-2.5">Month ▼</th>
                  <th class="px-3 py-2.5 text-right">Net P&amp;L</th>
                  <th class="px-3 py-2.5 text-right">FIFO lots</th>
                  <th class="px-3 py-2.5 text-right">Exit days</th>
                  <th class="px-3 py-2.5 text-right">Avg/Exit Day</th>
                  <th class="px-3 py-2.5 text-right">Cal Days</th>
                  <th class="px-4 py-2.5 text-right">Avg/Cal Day</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-obs-border/70 text-[12.5px] font-mono">
                ${monthRows.map(r => mrow(r.month, r, 'bg-obs-card hover:bg-obs-hover transition')).join('')}
                ${monthRows.length ? mrow('TOTAL', tot, 'bg-[#090d14] font-bold') : '<tr><td colspan="7" class="px-4 py-6 text-center text-obs-t3">No realised exits in this period.</td></tr>'}
              </tbody>
            </table>
          </div>
        </section>
      `;
  }

  // -------------------------------------------------------------------------
  // 8. TRADER MODAL (live per-stock data)
  // -------------------------------------------------------------------------
  function openModal(symbol) {
    state.modalSymbol = symbol;
    renderModal();
    document.getElementById('stockModal').classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }

  function closeModal() {
    state.modalSymbol = null;
    document.getElementById('stockModal').classList.add('hidden');
    document.body.style.overflow = '';
  }

  function onBackdropClick(e) {
    if (e.target.id === 'stockModal') closeModal();
  }

  function stepModal(delta) {
    if (!state.modalSymbol) return;
    const visible = getFilteredRows();
    if (visible.length === 0) return;
    const idx = visible.findIndex(r => r.symbol === state.modalSymbol);
    const next = (idx + delta + visible.length) % visible.length;
    state.modalSymbol = visible[next].symbol;
    renderModal();
  }

  function renderModal() {
    const card = document.getElementById('modalCard');
    const all = getScoredStocks();
    const visible = getFilteredRows();
    const row = all.find(r => r.symbol === state.modalSymbol);
    if (!row) return;

    const idx = visible.findIndex(r => r.symbol === row.symbol);
    const posTxt = idx >= 0 ? `${idx + 1}/${visible.length}` : '1/1';
    const isStrong = row.combinedScore >= 60;
    const combNeg = row.combinedScore < 0;
    const firingCount = row.votes.filter(v => (v.score || 0) >= 60).length;
    const nModels = row.votes.length; // DEV: dynamic model count instead of the literal 8

    card.innerHTML = `
        <!-- BLOCK 1: Header (Symbol + Z/T, LTP, Day %, Combined Score) -->
        <div class="px-5 py-4 bg-[#090d14] border-b border-obs-border flex items-center justify-between gap-3">
          <div>
            <div class="flex items-center gap-1">
              <span class="font-mono font-bold text-xl text-obs-t1">${row.symbol}</span>
              ${renderZTButtons(row.symbol)}
            </div>
            <div class="flex items-center gap-3 font-mono text-xs mt-1">
              <span class="text-obs-t1">${fin(row.ltp) ? '₹' + row.ltp.toFixed(2) : '—'}</span>
              <span class="${(row.dayPct || 0) >= 0 ? 'text-emerald-400' : 'text-red-400'}">${fin(row.dayPct) ? (row.dayPct >= 0 ? '+' : '') + row.dayPct.toFixed(2) + '%' : '—'}</span>
              <span class="text-obs-t3">&middot;</span>
              <span class="text-obs-t2">Combined <strong class="${combNeg ? 'text-red-400' : isStrong ? 'text-emerald-300' : row.combinedScore >= 35 ? 'text-amber-300' : 'text-obs-t1'}">${sw(row.combinedScore)}%</strong></span>
            </div>
          </div>

          <div class="flex items-center gap-1 font-mono text-xs">
            <span class="text-[11px] text-obs-t3 mr-1">${posTxt}</span>
            <button onclick="CK.stepModal(-1)" title="Prev (←)" class="w-7 h-7 rounded-lg bg-obs-raised hover:bg-obs-hover border border-obs-borderHi text-obs-t1 flex items-center justify-center cursor-pointer">&larr;</button>
            <button onclick="CK.stepModal(1)" title="Next (→)" class="w-7 h-7 rounded-lg bg-obs-raised hover:bg-obs-hover border border-obs-borderHi text-obs-t1 flex items-center justify-center cursor-pointer">&rarr;</button>
            <button onclick="CK.closeModal()" title="Close (Esc)" class="ml-1 w-7 h-7 rounded-lg bg-obs-raised hover:bg-red-500/20 border border-obs-borderHi text-obs-t2 hover:text-red-300 flex items-center justify-center cursor-pointer">&times;</button>
          </div>
        </div>

        <div class="p-5 space-y-5">
          <!-- BLOCK 2: Execution Levels (CNC) -->
          <div>
            <div class="text-[10px] font-mono uppercase tracking-wider text-obs-t3 mb-2">Execution Levels (CNC)</div>
            <div class="grid grid-cols-3 gap-2.5 font-mono">
              <div class="bg-obs-bg border border-obs-border rounded-xl p-3">
                <div class="text-[10px] text-obs-t3">Qty &amp; Ticket</div>
                <div class="text-sm font-medium text-obs-t1 mt-1">${fin(row.qty) ? row.qty + ' sh' : '—'}</div>
                <div class="text-[11px] text-cyan-300 mt-0.5">${row.totalTicketRs == null ? '—' : '₹' + row.totalTicketRs.toLocaleString('en-IN')}</div>
              </div>
              <div class="bg-obs-bg border border-obs-border rounded-xl p-3">
                <div class="text-[10px] text-obs-t3">B0 EOD -3% Loss Cut (2% Cap / Max 2/d)</div>
                <div class="text-sm font-medium text-red-400 mt-1">${row.slPx == null ? '—' : '₹' + row.slPx.toFixed(2)}</div>
                <div class="text-[11px] text-obs-t2 mt-0.5">${row.slPctDisplay == null ? '—' : '-' + row.slPctDisplay + '% risk'}</div>
              </div>
              <div class="bg-obs-bg border border-obs-border rounded-xl p-3">
                <div class="text-[10px] text-obs-t3">BE Arm Trigger</div>
                <div class="text-sm font-medium text-amber-300 mt-1">${row.armPx == null ? '—' : '₹' + row.armPx.toFixed(2)}</div>
                <div class="text-[11px] text-obs-t2 mt-0.5">${fin(row.armBonusRs) ? 'BE + ₹' + row.armBonusRs : '—'}</div>
              </div>
            </div>
          </div>

          <!-- BLOCK 3: Model Votes Mini-Bars -->
          <div>
            <div class="flex items-center justify-between mb-2">
              <span class="text-[10px] font-mono uppercase tracking-wider text-obs-t3">${nModels}-Model Votes (${state.marketPhysics?.ready ? `${state.marketPhysics.mode} ${Math.round((state.marketPhysics.exposureMultiplier ?? 1) * 100)}%` : '4-Dial Comb3'})</span>
              <span class="text-[10px] font-mono text-obs-t3">${firingCount}/${nModels} positive (&gt;0%)</span>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2.5 bg-obs-bg border border-obs-border rounded-xl p-3.5">
              ${row.votes.map(v => {
                const sc = fin(v.score) ? Number(v.score) : null;
                const absW = sc == null ? 0 : Math.min(100, Math.abs(sc));
                const barCls = sc == null ? 'bg-slate-700' : sc < 0 ? 'bg-red-500' : sc >= 60 ? 'bg-emerald-400' : sc >= 35 ? 'bg-amber-400' : 'bg-slate-500';
                const tagCls = sc == null ? 'text-obs-t3' : sc < 0 ? 'text-red-400' : sc >= 60 ? 'text-emerald-300' : sc >= 35 ? 'text-amber-300' : 'text-obs-t3';
                const scTxt = sc == null ? '—' : (sc > 0 ? '+' : '') + sc + '%';
                return `
                  <div class="space-y-1 font-mono text-[11px]">
                    <div class="flex items-center justify-between">
                      <span class="text-obs-t1 flex items-center gap-1.5 truncate">
                        <span class="w-1.5 h-1.5 rounded-full shrink-0" style="background:${v.color}"></span>
                        ${v.name}
                      </span>
                      <span class="flex items-center gap-1.5 shrink-0">
                        <span class="text-[9px] ${v.weightPct < 0 ? 'text-red-400' : v.weightPct > 0 ? 'text-emerald-400' : 'text-obs-t3'}">${sw(v.weightPct)}%</span>
                        <span class="text-[9px] ${v.weightPct < 0 ? 'text-red-400' : v.weightPct > 0 ? 'text-emerald-400' : 'text-obs-t3'}" title="contribution = weight/100 x score">${v.score == null ? '' : '(' + sw(v.weightPct * v.score / 100) + ')'}</span>
                        <span class="font-medium w-11 text-right ${tagCls}">${scTxt}</span>
                      </span>
                    </div>
                    <div class="w-full h-1.5 bg-obs-card rounded-full overflow-hidden">
                      <div class="h-full ${barCls} rounded-full" style="width:${absW}%"></div>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          </div>

          <!-- BLOCK 4: Actions -->
          <div class="pt-1 flex flex-wrap items-center justify-between gap-3">
            <p class="text-xs text-obs-t2 font-mono">
              ${isStrong ? `${firingCount}/${nModels} active model signal above hurdle.` : `Score below active buy hurdle.`}
            </p>
          </div>
        </div>
      `;
  }

  // -------------------------------------------------------------------------
  // 9. UI CONTROLS & KEYBOARD SHORTCUTS
  // -------------------------------------------------------------------------
  function switchTab(tab) {
    state.activeTab = tab;
    try { if (window.RSPond && typeof window.RSPond.onTabChange === 'function') window.RSPond.onTabChange(tab); } catch (_) {}
    const isGrid = tab === 'grid';
    const isArena = tab === 'arena';
    const isMeth = tab === 'meth';
    const isPerf = tab === 'perf';
    const isTop10 = tab === 'top10';
    document.getElementById('viewGrid').classList.toggle('hidden', !isGrid);
    const vArena = document.getElementById('viewArena');
    if (vArena) vArena.classList.toggle('hidden', !isArena);
    document.getElementById('viewMeth').classList.toggle('hidden', !isMeth);
    document.getElementById('viewPerf').classList.toggle('hidden', !isPerf);
    const vTop10 = document.getElementById('viewTop10');
    if (vTop10) vTop10.classList.toggle('hidden', !isTop10);

    const activeCls = 'px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer bg-obs-raised text-obs-t1 border border-obs-borderHi shadow-sm';
    const idleCls = 'px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer text-obs-t2 hover:text-obs-t1 border border-transparent';

    document.getElementById('tabBtnGrid').className = isGrid ? activeCls : idleCls;
    document.getElementById('tabBtnArena').className = isArena ? activeCls : idleCls;
    document.getElementById('tabBtnMeth').className = isMeth ? activeCls : idleCls;
    document.getElementById('tabBtnPerf').className = isPerf ? activeCls : idleCls;
    const bTop10 = document.getElementById('tabBtnTop10');
    if (bTop10) bTop10.className = isTop10 ? activeCls : idleCls;

    renderAll();
    if (isGrid || isArena) fetchCockpit();
    if (isTop10) fetchTop10();
    if (isMeth) { if (!TOP10_DATA) fetchTop10(); try { if (typeof METHODOLOGY_DIRTY === 'undefined' || METHODOLOGY_DIRTY || !METHODOLOGY_BUILT) window.renderMethodology(); } catch (_) {} }
    if (isPerf) { try { window.schedulePerformanceRender(); } catch (_) {} }
  }

  function selectRegime(id) {
    state.activeRegimeId = id;
    state.userPickedRegime = (id !== state.liveRegimeId);
    if (state.weightSumByRegime && fin(state.weightSumByRegime[id])) state.weightSum = state.weightSumByRegime[id];
    if (state.weightNetByRegime && fin(state.weightNetByRegime[id])) state.weightNet = state.weightNetByRegime[id];
    state.page.offset = 0;
    if (state.sortCol !== 'COMBINED' && state.sortCol !== 'LTP' && state.sortCol !== 'DAY') {
      state.sortCol = 'COMBINED';
    }
    renderAll();
    fetchCockpit();
  }

  function toggleSort(col) {
    if (state.sortCol === col) {
      state.sortDir = state.sortDir === 'desc' ? 'asc' : 'desc';
    } else {
      state.sortCol = col;
      state.sortDir = 'desc';
    }
    state.page.offset = 0;
    renderGrid();
    if (state.page.server) fetchCockpit(); // sorting spans all pages: the server sorts
  }

  // DEV: toggleAutoBuy / toggleAutoSell / showToast are NOT redefined: the markup calls the live engine functions
  // (backend POSTs). Header state is mirrored from the engine's own render functions below.

  window.addEventListener('keydown', e => {
    if (!state.modalSymbol) return;
    e.stopImmediatePropagation(); // one handler per key press (no second listener may advance the modal again)
    if (e.key === 'Escape') {
      e.preventDefault();
      closeModal();
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      stepModal(1);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      stepModal(-1);
    }
  });

  function renderAll() {
    // DEV: only the visible view is rendered (Founder rendered all four every time); Methodology/Performance do real work.
    if ((state.stocks && state.stocks.length > 0) || Number(state.total) > 0) {
      const nd = $('noDataBanner');
      if (nd) nd.style.display = 'none';
    }
    renderRegimeStrip();
    renderCounts();
    renderFeed();
    if (state.activeTab === 'grid') renderGrid();
    if (state.activeTab === 'arena') renderArena();
    if (state.activeTab === 'meth') renderMethodology();
    if (state.activeTab === 'perf') renderPerformance();
    if (state.activeTab === 'top10') renderTop10();
    if (state.modalSymbol) renderModal();
  }

  // -------------------------------------------------------------------------
  // 10. LIVE ADAPTER (not in the Founder file): feed, header mirrors, legacy-DOM mounting, tab bridge
  // -------------------------------------------------------------------------
  function stubPayload(qp) {
    qp = qp || {};
    const ids = ['MOM_ROT_15D', 'CALMAR_TREND_20D', 'UPTREND_DIP_EMA10', 'VOL_SQUEEZE', 'MVWAP_MOM_20D', 'RSI3_SNAP', 'ROCKET_DNA_218_V1'];
    const grid = ids.slice(0, 5).map((id, i) => ({ id, name: id, color: FALLBACK_COLORS[i], weightPct: 20, trades: 30 + i, velocity: (i - 2) * 3.1, netMtm: (i - 1) * 12000, perTradeRs: (i - 1) * 400, pf: 0.9 + i * 0.1, ddPct: 10 + i, state: i % 2 ? 'READY' : 'IMMUNE' }));
    const arena = ids.slice(5).map((id, i) => ({ id, name: id, color: FALLBACK_COLORS[7 + i], trades: 12 + i, velocity: null, netMtm: 1500 * i, perTradeRs: null, pf: null, ddPct: 8, state: 'IMMUNE' }));
    const names = Array.from({ length: 320 }, (_, i) => 'STUB' + String(i + 1).padStart(3, '0'));
    let stocks = names.map((symbol, k) => {
      const scores = {}; grid.forEach((g, i) => { scores[g.id] = (k * 17 + i * 23) % 100; });
      const combined = grid.reduce((s, g) => s + scores[g.id] * g.weightPct / 100, 0);
      return { symbol, sector: 'Stub sector', ltp: 100 + k * 250.5, dayPct: k - 1.2, qty: k ? 10 * k : null, ticketRs: k ? 10 * k * (100 + k * 250.5) : null, slPx: k > 1 ? 95 + k : null, slPct: k > 1 ? 1.5 : null, armPx: null, armBonusRs: null, scores, combined, held: k % 37 === 0 };
    });
    if (qp.q) stocks = stocks.filter(s => (s.symbol + ' ' + s.sector).toLowerCase().includes(String(qp.q).toLowerCase()));
    if (qp.held) stocks = stocks.filter(s => s.held);
    const keyOf = s => qp.sort === 'ltp' ? s.ltp : qp.sort === 'day' ? s.dayPct : (qp.sort && qp.sort !== 'combined') ? (s.scores[qp.sort] || 0) : s.combined;
    const dirm = qp.dir === 'asc' ? 1 : -1;
    stocks.sort((a, b) => ((qp.pinHeld ? (b.held - a.held) : 0) || (keyOf(a) - keyOf(b)) * dirm));
    const total = stocks.length, off = Number(qp.offset) || 0, lim = Number(qp.limit) || 50;
    stocks = stocks.slice(off, off + lim);
    return { ok: true, asOf: new Date().toISOString(), ageSec: 2, regimes: REGIMES.map((r, i) => ({ id: r.id, label: r.label, breadthPct: 20 + i * 10, live: r.id === 'PURE_NEUTRAL' })), activeRegimeId: 'PURE_NEUTRAL', gridModels: grid, arenaModels: arena, stocks, total, weightSum: 100, warnings: ['stub data'] };
  }

  let fetchBusy = false, fetchAgain = false, fetchSeq = 0;
  function hasCustomQuery() {
    const q = ($('searchInput') ? $('searchInput').value : '').trim();
    return !!(q || state.userPickedRegime || state.page.offset > 0 || state.pinHeld || state.heldOnly || state.page.limit !== 20 || state.sortCol !== 'COMBINED' || state.sortDir !== 'desc');
  }
  function cockpitQuery() {
    const pg = state.page, q = ($('searchInput') ? $('searchInput').value : '').trim();
    const sortKey = state.sortCol === 'COMBINED' ? 'combined' : state.sortCol === 'LTP' ? 'ltp' : state.sortCol === 'DAY' ? 'day' : state.sortCol;
    const p = { limit: pg.limit, offset: pg.offset, q, sort: sortKey, dir: state.sortDir };
    if (state.activeRegimeId && state.activeRegimeId !== state.liveRegimeId) p.regime = state.activeRegimeId;
    if (state.pinHeld) p.pinHeld = 1;
    if (state.heldOnly) p.held = 1;
    return p;
  }
  async function fetchCockpit() {
    if (fetchBusy) { fetchAgain = true; return; }
    fetchBusy = true;
    const seq = ++fetchSeq;
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 6000);
    try {
      let j;
      const qp = cockpitQuery();
      if (STUB) j = stubPayload(qp);
      else {
        const r = await fetch(HELPER + '/api/cockpit?' + new URLSearchParams(qp).toString(), { signal: ctl.signal, cache: 'no-store' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        j = await r.json();
        if (!j || j.ok === false) throw new Error((j && (j.why || j.error)) || 'cockpit feed refused');
      }
      if (seq === fetchSeq) applyPayload(j);
    } catch (e) {
      if (seq === fetchSeq) state.feedErr = e && e.name === 'AbortError' ? 'timeout' : (e && e.message || String(e));
    } finally {
      clearTimeout(t);
      fetchBusy = false;
      renderAll();
      if (fetchAgain) { fetchAgain = false; fetchCockpit(); }
    }
  }

  // SSE hook (app.js receive(): data.cockpit -> CockpitLive.accept)
  window.CockpitLive = {
    accept(p) {
      const custom = hasCustomQuery();
      applyPayload(p, { skipStocks: custom });
      renderAll();
      if (custom) fetchCockpit();
    }
  };

  // --- header mirrors (Auto-Buy / Auto-Sell / Goal / version) ---
  const BTN_ON = 'px-3.5 py-1.5 rounded-xl border text-xs font-mono font-medium transition-all flex items-center gap-1.5 cursor-pointer bg-emerald-500/15 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25';
  const BTN_OFF_BUY = 'px-3.5 py-1.5 rounded-xl border text-xs font-mono font-medium transition-all flex items-center gap-1.5 cursor-pointer bg-obs-raised border-obs-borderHi text-obs-t2 hover:text-obs-t1';
  const BTN_OFF_SELL = 'px-3.5 py-1.5 rounded-xl border text-xs font-mono font-medium transition-all flex items-center gap-1.5 cursor-pointer bg-red-500/15 border-red-500/40 text-red-300 hover:bg-red-500/25';
  function syncHeader() {
    try {
      if (typeof APP_VERSION !== 'undefined') {
        const vtxt = 'v' + APP_VERSION;
        if ($('ckVer') && $('ckVer').textContent !== vtxt) $('ckVer').textContent = vtxt;
        const ttl = 'Rocket Scanner ' + vtxt;
        if (document.title !== ttl) document.title = ttl;
      }
      const buySpan = $('autoBuyStatus'), sellSpan = $('autoSellStatus');
      if (buySpan && $('lblAutoBuy')) {
        const on = buySpan.textContent.trim() === 'ON';
        $('lblAutoBuy').textContent = buySpan.textContent.trim() || '—';
        $('btnAutoBuy').className = on ? BTN_ON : BTN_OFF_BUY;
        $('btnAutoBuy').title = ($('autoBuyBtn') && $('autoBuyBtn').title) || '';
      }
      if (sellSpan && $('lblAutoSell')) {
        const on = sellSpan.textContent.trim() === 'ON';
        $('lblAutoSell').textContent = sellSpan.textContent.trim() || '—';
        $('btnAutoSell').className = on ? BTN_ON : BTN_OFF_SELL;
        $('btnAutoSell').title = ($('autoSellBtn') && $('autoSellBtn').title) || '';
      }
      const g = $('goalBtn');
      if (g && $('btnGoal')) {
        const txt = g.textContent.replace('🎯', '').trim();
        const lbl = $('btnGoal').lastElementChild;
        if (txt && lbl && lbl.textContent !== txt) lbl.textContent = txt;
        $('btnGoal').title = g.title || 'Daily Income Goal';
      }
      const v = $('verLabel');
      if ($('ckVer') && v && v.textContent.trim()) $('ckVer').title = 'Engine build ' + v.textContent.trim() + ($('appUpdateVal') && $('appUpdateVal').textContent ? ' · ' + $('appUpdateVal').textContent.trim() : '');
    } catch (_) { /* mirror only */ }
  }

  function wrapGlobal(name, after) {
    const orig = window[name];
    if (typeof orig !== 'function' || orig.__cockpitWrapped) return;
    const w = function () {
      const r = orig.apply(this, arguments);
      try { after(); } catch (e) { console.warn('cockpit ' + name + ' hook failed', e); }
      return r;
    };
    w.__cockpitWrapped = true;
    window[name] = w;
  }

  // --- live switchTab understands the Founder tab ids; numeric ids from engine callers are mapped ---
  const legacySwitchTab = window.switchTab;
  const NUM_TO_ID = { 0: 'grid', 1: 'meth', 2: 'perf', 4: 'grid', 5: 'grid' };
  const ID_TO_NUM = { grid: 0, arena: 0, meth: 1, perf: 2, top10: 0 };
  window.switchTab = function (t) {
    const id = typeof t === 'string' ? (ID_TO_NUM[t] != null ? t : 'grid') : (NUM_TO_ID[t] || 'grid');
    try { legacySwitchTab(ID_TO_NUM[id]); } catch (e) { console.warn('legacy switchTab failed', e); } // keeps engine dirty-rebuild logic and hidden tab state
    switchTab(id);
  };

  // --- mount legacy engine DOM into the cockpit (DOM moves keep ids, handlers and saved state) ---
  function mountLegacy() {
    const st = $('ckStatus');
    if (st) ['statsBar', 'infoBar', 'intradayBar', 'noDataBanner'].forEach(id => { const e = $(id); if (e) st.appendChild(e); });
    try { if (typeof window.renderStats === 'function') window.renderStats(); else if (typeof window.balanceGrids === 'function') window.balanceGrids(); } catch (_) {}
    const sb = $('statusBar'); if (sb) sb.style.display = 'none'; // superseded by cockpit telemetry bar (avoids "0 shown | 2562 WAIT" conflict)
    const ld = $('ckLoader'), ldSt = $('ldSt');
    if (ld && ldSt) ld.appendChild(ldSt);

    const body = $('methSettingsBody');
    if (body) {
      const modeRow = document.createElement('div');
      modeRow.id = 'ckExecModeBar';
      modeRow.className = 'mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-obs-border bg-obs-bg/70 px-3 py-2 text-[12px]';
      body.appendChild(modeRow);
      renderExecModeBar();
      const ctrls = $('ctrlsPanel'), adv = $('ctrlsAdvanced');
      const fs = $('fSearch'); if (fs && fs.closest('.fg')) fs.closest('.fg').style.display = 'none'; // Founder has its own search (mirrored)
      ['autoBuyBtn', 'autoSellBtn'].forEach(id => { const e = $(id); if (e) e.style.display = 'none'; }); // header owns Auto-Buy/Sell
      if (ctrls) body.appendChild(ctrls);
      if (adv) { body.appendChild(adv); adv.classList.add('open'); const rb = $('btnMoreRules'); if (rb) { rb.style.borderColor = 'var(--blue)'; rb.style.color = 'var(--t1)'; } } // Rules panel expanded by default
      const brain = $('brainIn'); if (brain) body.appendChild(brain);
      const wrap = $('hdrMenuWrap');
      if (wrap) { const g = $('goalBtn'); if (g) g.style.display = 'none'; body.appendChild(wrap); wrap.style.flexWrap = 'wrap'; wrap.style.gap = '6px'; }
    }
    // Always expanded — no collapsed <details> or inert hosts
    const lm = $('methLegacyHost'), mc = $('methContent'); if (lm && mc) lm.appendChild(mc);
    const lp = $('perfLegacyHost'), pc = $('perfContent'); if (lp && pc) lp.appendChild(pc);
  }

  // search box: Founder grid + the engine's search (drives Open Positions / Latest Session filtering)
  let searchTimer = null, srvSearchTimer = null;
  function search(immediate) {
    state.page.offset = 0;
    const clr = $('searchClear'), si = $('searchInput');
    if (clr && si) { const has = !!si.value.trim(); clr.classList.toggle('hidden', !has); clr.classList.toggle('inline-flex', has); }
    renderGrid();
    try { if (window.RSPond && typeof window.RSPond.onSearch === 'function') window.RSPond.onSearch(si ? si.value : ''); } catch (_) {}
    clearTimeout(srvSearchTimer);
    if (immediate) fetchCockpit();
    else srvSearchTimer = setTimeout(fetchCockpit, 150); // server-side search across the full universe
    const s = $('searchInput'), f = $('fSearch');
    if (s && f) {
      f.value = s.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => { try { window.scheduleApplyFilters(); } catch (_) { /* ignore */ } }, 120);
    }
  }
  function clearSearch() {
    const s = $('searchInput');
    if (s) { s.value = ''; s.focus(); }
    search(true);
  }

  function renderExecModeBar() {
    const bar = $('ckExecModeBar'); if (!bar) return;
    const mode = state.executionMode || 'blend4_m4_m6_m7_m9';
    const btn = (m, lbl) => `<button type="button" onclick="CK.setExecutionMode('${m}')" class="px-2.5 py-1 rounded-md border font-mono text-[11px] font-semibold transition-all ${mode === m ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-300' : 'bg-obs-surface border-obs-border text-obs-t2 hover:text-obs-t1'}">${lbl}</button>`;
    bar.innerHTML = `<div><span class="font-semibold text-obs-t1">Live Auto-Buy Execution Mode</span><span class="ml-2 text-obs-t3">Blend4 (92% Blend3 + 8% M9 1m Micro) buys Top-4 T-1 rockets at 15:20–15:25 IST (≤30% cap + 2% ADV + Vol-scaled 1m trail + B0 -3%); 1-click rollback to Blend3 / Blend50 / M4 / Combined / Single.</span></div><div class="flex items-center gap-1.5 flex-wrap">${btn('blend4_m4_m6_m7_m9', 'Blend4 M4+M6+M7D+M9 (Live)')}${btn('blend3_m4_m6_m7', 'Blend3 M4+M6+M7D')}${btn('blend50_m4_m6', 'Blend50 M4+M6')}${btn('m4_dialwave1', 'M4 DialWave1')}${btn('combined', 'Combined')}${btn('single', 'Single Model')}</div>`;
  }
  async function setExecutionMode(mode) {
    if (!['blend4_m4_m6_m7_m9', 'blend3_m4_m6_m7', 'blend50_m4_m6', 'm4_dialwave1', 'combined', 'single'].includes(mode)) return;
    state.executionMode = mode; renderExecModeBar(); renderMethodology(); renderTop10();
    try {
      const r = await fetch(HELPER + '/api/execution-controls', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ executionMode: mode }) });
      if (r.ok) { const j = await r.json(); if (j?.controls?.executionMode) { state.executionMode = j.controls.executionMode; renderExecModeBar(); renderMethodology(); renderTop10(); } }
    } catch (e) { console.warn('setExecutionMode failed', e); }
  }

  function openControls() {
    window.switchTab('meth');
    setTimeout(() => { const el = $('methSettings'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 60);
  }

  window.CK = {
    search, clearSearch, gotoPage, setPageSize, setPinHeld, setHeldOnly, selectRegime, toggleSort, openModal, closeModal, stepModal, onBackdropClick,
    toggleFilterRule, setFilterSearch, setDialCategory, setDialSearch, setDialSort, setPerfPeriod, setExecutionMode, openControls, _state: state, _applyPayload: applyPayload,
    getStocks: () => STOCKS, syncWatch: syncLiveStreamWatch
  };

  // --- boot ---
  // Open Positions: the engine builder returns '' when HOLDINGS/POSITIONS/ORDERS_TODAY are empty, which left a blank 2px section.
  function openPosPlaceholder() {
    const el = $('rankOpenPositions');
    if (!el || el.children.length) return;
    let h = 0, p = 0, hydrated = true;
    try { h = HOLDINGS.length; p = POSITIONS.length; hydrated = Object.keys(_helperInputSigs || {}).length > 0 || h > 0 || p > 0; } catch (_) { /* not loaded */ }
    if (!hydrated) {
      el.innerHTML = '<div class="px-4 py-5 text-center text-xs font-mono text-obs-t3">Loading positions…</div>';
      pollHydration();
      return;
    }
    el.innerHTML = `<div class="px-4 py-5 text-center text-xs font-mono text-obs-t3">No open positions to show &mdash; engine holds ${h} holdings / ${p} positions from Holdings.csv / Positions.csv.</div>`;
  }

  // re-render Open Positions once the engine's first helper hydrate completes (poll briefly; the engine also re-renders itself)
  let hydratePoll = null;
  function pollHydration() {
    if (hydratePoll) return;
    let n = 0;
    hydratePoll = setInterval(() => {
      n++;
      let done = false;
      try { done = Object.keys(_helperInputSigs || {}).length > 0 || HOLDINGS.length > 0 || POSITIONS.length > 0; } catch (_) { done = n > 5; }
      if (done || n > 90) {
        clearInterval(hydratePoll); hydratePoll = null;
        try { window.renderRankingsPanels(); } catch (_) { /* ignore */ }
      }
    }, 1000);
  }

  // score floor label: the engine names it after the single active model; with combined scoring there is none
  function relabelFloor() {
    const l = $('scoreFloorLabel');
    if (!l) return;
    const txt = 'Score floor (active engine model)';
    const fix = () => { if (l.textContent !== txt) l.textContent = txt; };
    fix();
    new MutationObserver(fix).observe(l, { childList: true, characterData: true, subtree: true });
    const wrap = $('scoreFloorWrap');
    if (wrap && !$('scoreFloorNote')) {
      const n = document.createElement('div');
      n.id = 'scoreFloorNote';
      n.style.cssText = 'font-size:10px;color:var(--t3);max-width:180px;line-height:1.3;margin-top:3px';
      n.textContent = 'Governs the current single-model path until the combined execution mode takes over.';
      wrap.appendChild(n);
    }
  }

  let TOP10_DATA = null;
  let TOP10_ERR = null;
  let TOP10_FETCHING = false;
  async function fetchTop10() {
    if (TOP10_FETCHING) return;
    TOP10_FETCHING = true;
    try {
      const r = await fetch(HELPER + '/api/top10-predictions', { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const d = await r.json();
      if (d && d.ok) {
        TOP10_DATA = d;
        TOP10_ERR = null;
        const nav = document.getElementById('navTop10Count');
        if (nav) nav.textContent = String((d.liveTop10 && d.liveTop10.length) || 0);
        const navMeth = document.getElementById('navMethCount');
        if (navMeth && Array.isArray(d.dialBoard) && d.dialBoard.length) navMeth.textContent = String(d.dialBoard.length);
      } else {
        TOP10_ERR = (d && d.error) || 'Top-10 feed returned ok=false';
      }
    } catch (e) {
      TOP10_ERR = String((e && e.message) || e || 'Top-10 fetch failed');
    } finally {
      TOP10_FETCHING = false;
      if (state.activeTab === 'top10') renderTop10();
      if (state.activeTab === 'meth') renderMethodology();
    }
  }

  function escTop(v) {
    return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function renderTop10() {
    const kEl = document.getElementById('top10Kpis');
    const lEl = document.getElementById('top10LiveCard');
    const bEl = document.getElementById('top10Batches');
    if (!kEl || !lEl || !bEl) return;
    if (!TOP10_DATA) {
      kEl.innerHTML = '';
      lEl.innerHTML = TOP10_ERR
        ? `<div class="p-6 text-center font-mono text-xs text-red-400">Top-10 Desk error: ${escTop(TOP10_ERR)} — retrying…</div>`
        : '<div class="p-6 text-center font-mono text-xs text-obs-t3">Loading real-time Top-10 Tomorrow\'s Gainers Desk…</div>';
      bEl.innerHTML = '';
      return;
    }
    const sc = TOP10_DATA.scorecard || {};
    const mode = TOP10_DATA.mode || 'LIVE_EVOLVING';
    const isFrozen = mode === 'FROZEN_EOD';
    const wSrc = TOP10_DATA.weightSource || 'bootstrap_uniform';
    const uStats = TOP10_DATA.universeStats || {};
    const kpi = (lbl, val, sub, cls, titleTxt) => `<div ${titleTxt ? `title="${escTop(titleTxt)}"` : ''} class="bg-obs-card border border-obs-border rounded-xl px-3.5 py-2.5${titleTxt ? ' cursor-help' : ''}"><div class="text-[10px] font-mono uppercase tracking-wider text-obs-t3">${lbl}</div><div class="text-lg font-mono font-bold mt-0.5 ${cls || 'text-obs-t1'}">${val}</div><div class="text-[10px] text-obs-t3 font-mono">${sub}</div></div>`;
    const m4IsLive = ['blend4_m4_m6_m7_m9', 'blend3_m4_m6_m7', 'blend50_m4_m6', 'm4_dialwave1'].includes(state.executionMode || 'blend4_m4_m6_m7_m9');
    const isBlendLiveKpi = ['blend4_m4_m6_m7_m9', 'blend3_m4_m6_m7', 'blend50_m4_m6'].includes(state.executionMode || 'blend4_m4_m6_m7_m9');
    const se = TOP10_DATA.shadowEngine || null;
    const shScTop = (se && se.scorecard) || TOP10_DATA.shadowScorecard || {};
    // Strict M4 truth: NEVER fall back to legacy m121c scorecard when M4 DIALWAVE1 is live!
    const perfSc = m4IsLive ? shScTop : sc;
    const icVal = perfSc.meanSpearmanIC != null ? Number(perfSc.meanSpearmanIC) : null;
    const icTxt = icVal != null ? (icVal >= 0 ? '+' : '') + icVal.toFixed(3) : '—';
    const icCls = icVal == null ? 'text-obs-t1' : (icVal >= 0.03 ? 'text-emerald-300' : icVal >= 0 ? 'text-amber-300' : 'text-red-400');
    const exTxt = perfSc.avgExcessClosePct != null ? (perfSc.avgExcessClosePct >= 0 ? '+' : '') + Number(perfSc.avgExcessClosePct).toFixed(2) + '%' : '—';
    const m4ZeroGraded = m4IsLive && !(perfSc.totalGradedPicks > 0);
    const pRankSub = perfSc.meanPctRank != null ? `Mean NSE rank: P${perfSc.meanPctRank}` : (m4ZeroGraded ? 'Grades today 15:45 IST' : `${sc.totalCheckpoints || 0} intraday cp`);
    const t2Val = perfSc.top2PctRate != null ? perfSc.top2PctRate + '%' : (perfSc.topDecileRate != null ? perfSc.topDecileRate + '%' : '—');
    const bdVal = perfSc.bottomDecileRate != null ? perfSc.bottomDecileRate + '%' : '—';
    const dialArr = Array.isArray(TOP10_DATA.dialBoard) ? TOP10_DATA.dialBoard : [];
    const liveM4Dials = dialArr.filter(d => d && (d.status === 'LIVE_M4' || d.status === 'SHADOW_M4' || d.status === 'LEARNED')).length || (se && se.nFeatures) || 135;
    kEl.innerHTML = [
      kpi('Live Model', (state.executionMode || 'blend4_m4_m6_m7_m9') === 'blend4_m4_m6_m7_m9' ? 'BLEND4 M4+M6+M7D+M9' : ((state.executionMode || 'blend4_m4_m6_m7_m9') === 'blend3_m4_m6_m7' ? 'BLEND3 M4+M6+M7D' : (isBlendLiveKpi ? 'BLEND50 M4+M6' : (m4IsLive ? 'M4 DIALWAVE1' : (isFrozen ? 'FROZEN EOD' : 'LIVE EVOLVING')))), `${isFrozen ? 'Frozen 15:25 IST' : 'Buys 15:20–15:25 IST'} · ${liveM4Dials} LIVE_M4 Dials`, 'text-emerald-300'),
      kpi('Graded Picks', String(perfSc.totalGradedPicks || 0), m4ZeroGraded ? '0 graded M4 picks yet (grades today 15:45 IST)' : `${perfSc.totalBatches || 0} EOD batch(es) · ${uStats.count || '—'} univ`, 'text-obs-t1'),
      kpi('Top 2% (≥ P98)', t2Val, 'Rolling rocket capture', perfSc.top2PctRate != null && perfSc.top2PctRate >= 10 ? 'text-emerald-300' : 'text-amber-300'),
      kpi('Avg Excess vs NSE', exTxt, `Close: ${perfSc.avgRetClosePct != null ? (perfSc.avgRetClosePct >= 0 ? '+' : '') + perfSc.avgRetClosePct + '%' : '—'} · High: ${perfSc.avgRetHighPct != null ? (perfSc.avgRetHighPct >= 0 ? '+' : '') + perfSc.avgRetHighPct + '%' : '—'}`, perfSc.avgExcessClosePct == null ? 'text-obs-t1' : perfSc.avgExcessClosePct >= 0 ? 'text-emerald-300' : 'text-red-400'),
      kpi('Mean Rank IC ⓘ', icTxt, pRankSub, icCls, "Information Coefficient: Spearman rank correlation (-1 to +1) between predicted order and tomorrow's actual returns. +0.03 to +0.05 = institutional edge."),
      kpi('Tail Trap (≤ P10)', bdVal, 'Bottom decile T+1 close', perfSc.bottomDecileRate != null && perfSc.bottomDecileRate > 12 ? 'text-red-400' : 'text-emerald-300'),
    ].join('');

    const batches = Array.isArray(TOP10_DATA.batches) ? TOP10_DATA.batches : [];
    const pill = out => {
      if (out === 'TOP_2PCT') return '<span class="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-400/50">TOP 2%</span>';
      if (out === 'TOP_QUARTILE') return '<span class="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-sky-500/20 text-sky-300 border border-sky-400/50">TOP P75</span>';
      if (out === 'BOTTOM_DECILE') return '<span class="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-red-500/20 text-red-300 border border-red-400/50">BOT P10</span>';
      if (out === 'MID_PACK') return '<span class="px-1.5 py-0.5 rounded text-[10px] font-mono bg-obs-raised text-obs-t2 border border-obs-border">MID</span>';
      if (out === 'TOP_DECILE') return '<span class="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-400/50">TOP P90</span>';
      if (out === 'ROCKET') return '<span class="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-400/50">ROCKET</span>';
      if (out === 'HIT') return '<span class="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-sky-500/20 text-sky-300 border border-sky-400/50">HIT</span>';
      if (out === 'BAG') return '<span class="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-red-500/20 text-red-300 border border-red-400/50">BAG</span>';
      if (out === 'FLAT') return '<span class="px-1.5 py-0.5 rounded text-[10px] font-mono bg-obs-raised text-obs-t2 border border-obs-border">FLAT</span>';
      return '<span class="px-1.5 py-0.5 rounded text-[10px] font-mono bg-amber-500/15 text-amber-300 border border-amber-500/35">PENDING</span>';
    };

    if (m4IsLive) {
      // Decluttered 2-section Top-10 view (Sir's directive, v2096):
      // Section 1: Our Live Model (M4 DialWave1 Live Top-10 + compact Dial Board strip)
      // Section 2: How It Is Performing (Frozen EOD batches tracking live T+1 & graded history)
      const ic = (se && se.indexContext) || {};
      const fPct = v => fin(v) ? (v >= 0 ? '+' : '') + (Number(v) * 100).toFixed(2) + '%' : '—';
      const ctxLine = `LC ${fPct(ic.ctx_lc_rcc)} · SC ${fPct(ic.ctx_sc_rcc)} · VIX(SC) ${fin(ic.ctx_vix_sc) ? (ic.ctx_vix_sc * 100).toFixed(1) + '%' : '—'} · Br ${fin(ic.ctx_breadth) ? (ic.ctx_breadth * 100).toFixed(0) + '%' : '—'}`;
      const curModeTop = state.executionMode || 'blend4_m4_m6_m7_m9';
      const isBlend4Live = curModeTop === 'blend4_m4_m6_m7_m9';
      const isBlend3Live = curModeTop === 'blend3_m4_m6_m7';
      const isBlendLive = isBlend4Live || isBlend3Live || curModeTop === 'blend50_m4_m6';
      const b4e = TOP10_DATA.blend4Engine || null;
      const b3e = TOP10_DATA.blend3Engine || null;
      const be = TOP10_DATA.blend50Engine || null;
      const topList = (isBlend4Live && b4e && Array.isArray(b4e.top10) && b4e.top10.length)
        ? b4e.top10
        : ((isBlend3Live && b3e && Array.isArray(b3e.top10) && b3e.top10.length)
          ? b3e.top10
          : ((isBlendLive && be && Array.isArray(be.top10) && be.top10.length) ? be.top10 : (se && Array.isArray(se.top10) ? se.top10 : [])));
      const fmtDelta = p => {
        if (p.rankDelta === 'NEW') return '<span class="px-1 py-0.5 rounded text-[9px] font-mono bg-sky-500/20 text-sky-300 border border-sky-400/40">NEW</span>';
        if (fin(p.prevRank) && fin(p.rankDelta)) {
          const cls = p.rankDelta > 0 ? 'text-emerald-400' : (p.rankDelta < 0 ? 'text-red-400' : 'text-obs-t3');
          return `<span class="text-obs-t3">#${p.prevRank}</span> <span class="${cls}">${p.rankDelta > 0 ? '▲+' + p.rankDelta : (p.rankDelta < 0 ? '▼' + p.rankDelta : '—')}</span>`;
        }
        return '<span class="text-obs-t3">—</span>';
      };
      const m4LiveRows = topList.length
        ? topList.map(p => `<tr class="border-t border-obs-border/40 hover:bg-obs-hover transition text-xs">
            <td class="px-3 py-2 font-mono font-bold text-obs-t2">#${p.rank}</td>
            <td class="px-2 py-2 font-mono text-[10.5px] whitespace-nowrap">${fmtDelta(p)}</td>
            <td class="px-3 py-2"><div class="flex items-center"><span class="font-mono font-bold text-obs-t1">${escTop(p.sym)}</span>${renderZTButtons(p.sym)}<span data-sym="${escTop(p.sym)}" data-field="l5Badge" class="ml-1"></span></div><div class="text-[10px] text-obs-t3">${escTop(p.sector || '—')}</div></td>
            <td data-sym="${escTop(p.sym)}" data-field="ltp" class="px-2.5 py-2 text-right font-mono text-obs-t1">${fin(p.liveLtp) ? '₹' + Number(p.liveLtp).toFixed(2) : '—'}</td>
            <td data-sym="${escTop(p.sym)}" data-field="dayPct" class="px-2.5 py-2 text-right font-mono ${(p.dayPct || 0) >= 0 ? 'text-emerald-400' : 'text-red-400'}">${fin(p.dayPct) ? (p.dayPct >= 0 ? '+' : '') + p.dayPct.toFixed(2) + '%' : '—'}</td>
            <td class="px-2.5 py-2 text-right font-mono text-emerald-400">${fin(p.pRocket5Pct) ? p.pRocket5Pct.toFixed(2) + '%' : '—'}</td>
            <td class="px-2.5 py-2 text-right font-mono ${p.pBag5Pct >= 15 ? 'text-red-400' : 'text-sky-300'}">${fin(p.pBag5Pct) ? p.pBag5Pct.toFixed(2) + '%' : '—'}</td>
            <td class="px-3 py-2 text-right font-mono font-bold text-emerald-300">${fin(p.blendScore) ? p.blendScore.toFixed(3) : (fin(p.shadowScore) ? p.shadowScore.toFixed(2) : '—')}</td>
          </tr>`).join('')
        : '<tr><td colspan="8" class="px-4 py-8 text-center font-mono text-xs text-obs-t3">Warming up live Top-10…</td></tr>';
      lEl.innerHTML = `<div class="px-4 py-3 bg-[#090d14] border-b border-obs-border flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2.5 flex-wrap">
            <span class="text-sm font-bold text-obs-t1">🚀 1. Our Live Model — ${isBlend4Live ? 'Blend4 M4+M6+M7D+M9 Top-10' : (isBlend3Live ? 'Blend3 M4+M6+M7D + PH-022 Top-10' : (isBlendLive ? 'Blend50 M4+M6 + PH-022 Top-10' : 'M4 DialWave1 Top-10'))}</span>
            <span class="px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/40">${isFrozen ? 'FINAL FROZEN' : '● LIVE (15:20–15:25 T-1)'}</span>
            <button type="button" onclick="window.switchTab('meth')" class="px-2 py-0.5 rounded-full text-[10px] font-mono bg-obs-bg text-amber-300 border border-amber-400/40 hover:text-amber-200 cursor-pointer transition" title="Inspect all dials in Methodology tab">${liveM4Dials} LIVE_M4 Dials Active · 0 Hard Filters →</button>
          </div>
          <div class="text-[11px] font-mono text-obs-t3">${ctxLine} · Updated: <span class="text-obs-t1">${escTop(TOP10_DATA.liveUpdatedAtIst || '—')}</span></div>
        </div>
        <div class="overflow-x-auto"><table class="w-full text-left border-collapse">
          <thead><tr class="text-[10px] font-mono uppercase tracking-wider text-obs-t3 bg-obs-bg/50">
            <th class="px-3 py-2">#</th><th class="px-2 py-2">Prev / ΔRank</th><th class="px-3 py-2">Symbol</th><th class="px-2.5 py-2 text-right">LTP</th><th class="px-2.5 py-2 text-right">Day %</th><th class="px-2.5 py-2 text-right">P(Rocket5)</th><th class="px-2.5 py-2 text-right">P(Bag5)</th><th class="px-3 py-2 text-right">${isBlend3Live ? 'Blend3' : (isBlendLive ? 'Blend50' : 'M4 Skew')}</th>
          </tr></thead><tbody>${m4LiveRows}</tbody></table></div>`;

      const nonEmptyBatches = batches.filter(b => (Array.isArray(b.shadowPicks) && b.shadowPicks.length) || (Array.isArray(b.picks) && b.picks.length));
      const m4BatchesHtml = nonEmptyBatches.length
        ? `<div class="px-1 pt-1 font-mono text-xs font-bold text-obs-t1 flex items-center justify-between"><span>📊 2. How It Is Performing</span><span class="text-[10px] font-normal text-obs-t3">Frozen EOD batches graded vs NSE Top 2% (P98)</span></div>` + nonEmptyBatches.map(b => {
            const m4Picks = (Array.isArray(b.shadowPicks) && b.shadowPicks.length) ? b.shadowPicks : (Array.isArray(b.picks) ? b.picks : []);
            const bm = b.shadowBatchMetrics || b.batchMetrics || null;
            const bmBadge = bm ? ` · IC ${bm.spearmanIC != null ? bm.spearmanIC : '—'} · Avg Rank ${bm.top10AvgPctRank != null ? 'P' + bm.top10AvgPctRank : '—'}` : '';
            const rowsHtml = m4Picks.map(pk => {
              const gr = pk.graded || {};
              const lRet = fin(pk.liveRetPct) ? (pk.liveRetPct >= 0 ? '+' : '') + pk.liveRetPct.toFixed(2) + '%' : '—';
              const lCls = (pk.liveRetPct || 0) >= 0 ? 'text-emerald-400' : 'text-red-400';
              const exRet = fin(gr.excessClosePct) ? (gr.excessClosePct >= 0 ? '+' : '') + gr.excessClosePct.toFixed(2) + '%' : (fin(gr.retHighPct) ? (gr.retHighPct >= 0 ? '+' : '') + gr.retHighPct.toFixed(2) + '%' : '—');
              const pr = fin(gr.crossSectionPctRank) ? `P${gr.crossSectionPctRank}` : '';
              const probTxt = (fin(pk.pRocket5Pct) && fin(pk.pBag5Pct))
                ? `<span class="text-emerald-400">${pk.pRocket5Pct.toFixed(1)}%</span> / <span class="${pk.pBag5Pct >= 15 ? 'text-red-400' : 'text-sky-300'}">${pk.pBag5Pct.toFixed(1)}%</span>`
                : '—';
              return `<tr class="border-t border-obs-border/40 text-xs">
                <td class="px-3 py-1.5 font-mono text-obs-t3">#${pk.rank || '—'}</td>
                <td class="px-3 py-1.5 font-mono font-bold text-obs-t1">${escTop(pk.sym)}${renderZTButtons(pk.sym)}</td>
                <td class="px-2 py-1.5 text-right font-mono text-obs-t2">${fin(pk.closePx) ? '₹' + Number(pk.closePx).toFixed(2) : '—'}</td>
                <td data-sym="${escTop(pk.sym)}" data-field="batchLtp" class="px-2 py-1.5 text-right font-mono text-obs-t1">${fin(pk.liveLtp) ? '₹' + Number(pk.liveLtp).toFixed(2) : (fin(gr.nextClose) ? '₹' + Number(gr.nextClose).toFixed(2) : '—')}</td>
                <td data-sym="${escTop(pk.sym)}" data-field="batchRet" data-lock="${fin(pk.closePx) ? Number(pk.closePx) : ''}" class="px-2 py-1.5 text-right font-mono ${lCls}">${lRet}</td>
                <td class="px-2 py-1.5 text-right font-mono text-amber-300">${exRet}${pr ? ` <span class="text-[9px] text-obs-t3">${pr}</span>` : ''}</td>
                <td class="px-2 py-1.5 text-right font-mono text-[10px]">${probTxt}</td>
                <td class="px-3 py-1.5 text-right">${pill(gr.outcome || 'PENDING')}</td>
              </tr>`;
            }).join('');
            const missed = Array.isArray(b.actualTop10Missed) && b.actualTop10Missed.length
              ? `<div class="px-4 py-2 bg-obs-bg/50 border-t border-obs-border/50 text-[10px] font-mono text-obs-t3">Actual NSE Top-10 Gainers (${escTop(b.targetDate)}): ${b.actualTop10Missed.map(m => `<span class="${m.caught ? 'text-emerald-300 font-bold' : 'text-obs-t2'}">${escTop(m.sym)} +${m.dayPct}%${m.caught ? ' ✓' : ''}</span>`).join(' · ')}</div>`
              : '';
            return `<div class="bg-obs-card border border-emerald-500/30 rounded-2xl overflow-hidden shadow-lg">
              <div class="px-4 py-2.5 bg-[#090d14] border-b border-obs-border flex flex-wrap items-center justify-between gap-2">
                <div class="font-mono text-xs font-bold text-obs-t1">Batch: ${escTop(b.predictDate)} → ${escTop(b.targetDate)}</div>
                <div class="font-mono text-[10px] text-obs-t3">Frozen ${escTop(b.lockedAtIst)}${escTop(bmBadge)}</div>
              </div>
              <div class="overflow-x-auto"><table class="w-full text-left border-collapse">
                <thead><tr class="text-[10px] font-mono uppercase tracking-wider text-obs-t3 bg-obs-bg/40"><th class="px-3 py-1.5">#</th><th class="px-3 py-1.5">Symbol</th><th class="px-2 py-1.5 text-right">Lock Px</th><th class="px-2 py-1.5 text-right">Live / T+1</th><th class="px-2 py-1.5 text-right">Live %</th><th class="px-2 py-1.5 text-right">Excess / Rank</th><th class="px-2 py-1.5 text-right">P(R5)/P(B5)</th><th class="px-3 py-1.5 text-right">Outcome</th></tr></thead>
                <tbody>${rowsHtml}</tbody></table></div>${missed}
            </div>`;
          }).join('')
        : `<div class="bg-obs-card border border-obs-border rounded-2xl p-4 text-xs font-mono text-obs-t2">No frozen EOD batches yet — today's Top-10 freezes at <span class="text-emerald-300">15:25 IST</span> and grades automatically against NSE's Top 2% (P98) rockets at <span class="text-amber-300">15:45 IST</span>.</div>`;
      bEl.innerHTML = m4BatchesHtml;
      return;
    }

    const liveRows = Array.isArray(TOP10_DATA.liveTop10) ? TOP10_DATA.liveTop10 : [];
    const deltaBadge = d => {
      if (d === 'NEW') return '<span class="px-1.5 py-0.5 rounded text-[9px] font-mono bg-sky-500/20 text-sky-300 border border-sky-400/40">NEW</span>';
      const n = Number(d) || 0;
      if (n > 0) return `<span class="text-emerald-400 font-mono text-[11px]">▲+${n}</span>`;
      if (n < 0) return `<span class="text-red-400 font-mono text-[11px]">▼${n}</span>`;
      return '<span class="text-obs-t3 font-mono text-[11px]">—</span>';
    };
    const bodyRows = liveRows.length ? liveRows.map(pk => {
      const dp = fin(pk.dayPct) ? (pk.dayPct >= 0 ? '+' : '') + pk.dayPct.toFixed(2) + '%' : '—';
      const dpCls = (pk.dayPct || 0) >= 0 ? 'text-emerald-400' : 'text-red-400';
      const r5 = fin(pk.ret5dPct) ? (pk.ret5dPct >= 0 ? '+' : '') + pk.ret5dPct.toFixed(1) + '%' : '—';
      const r5Cls = (pk.ret5dPct || 0) >= 0 ? 'text-emerald-400' : 'text-red-400';
      const l5 = pk.l5 || {};
      const l5Txt = (fin(l5.spreadBps) || fin(l5.obi5))
        ? `${fin(l5.spreadBps) ? l5.spreadBps.toFixed(0) + 'bp' : '—'} / ${fin(l5.obi5) ? (l5.obi5 >= 0 ? '+' : '') + l5.obi5.toFixed(2) : '—'}`
        : '—';
      const sigTxt = pk.signalCount ? `${pk.signalCount} sig` : (pk.setup || 'MULTI_SIGNAL');
      const capTxt = fin(pk.capWeight) ? `cap ${pk.capWeight.toFixed(2)}` : '';
      const probSub = (fin(pk.pRocket5Pct) && fin(pk.pBag5Pct))
        ? `<div class="text-[9px] font-normal whitespace-nowrap"><span class="text-emerald-400">R5 ${pk.pRocket5Pct.toFixed(1)}%</span> · <span class="${pk.pBag5Pct >= 15 ? 'text-red-400' : 'text-sky-300'}">B5 ${pk.pBag5Pct.toFixed(1)}%</span></div>`
        : `<div class="text-[9px] text-obs-t3 font-normal">${fin(pk.rawEdge) ? 'edge ' + (pk.rawEdge >= 0 ? '+' : '') + pk.rawEdge.toFixed(1) : ''}</div>`;
      return `<tr class="border-t border-obs-border/50 hover:bg-obs-hover transition">
        <td class="px-3 py-2 font-mono font-bold text-obs-t2">#${pk.rank}</td>
        <td class="px-2 py-2 text-center">${deltaBadge(pk.rankDelta)}</td>
        <td class="px-3 py-2"><div class="flex items-center"><span class="font-mono font-bold text-obs-t1">${escTop(pk.sym)}</span>${renderZTButtons(pk.sym)}</div><div class="text-[10px] text-obs-t3">${escTop(pk.sector || '—')}</div></td>
        <td class="px-2.5 py-2 text-right font-mono text-obs-t1">${fin(pk.liveLtp) ? '₹' + pk.liveLtp.toFixed(2) : '—'}</td>
        <td class="px-2.5 py-2 text-right font-mono ${dpCls}">${dp}</td>
        <td class="px-2.5 py-2 text-right font-mono ${r5Cls}">${r5}</td>
        <td class="px-2.5 py-2 text-right font-mono text-[10px] text-obs-t2">${l5Txt}</td>
        <td class="px-2.5 py-2 font-mono text-[10px]"><span class="px-1.5 py-0.5 rounded ${pk.triggered ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/35' : 'bg-obs-raised text-obs-t2 border border-obs-border'}">${escTop(sigTxt)}</span>${capTxt ? `<div class="text-[9px] text-obs-t3 mt-0.5">${capTxt}</div>` : ''}</td>
        <td class="px-2.5 py-2 text-[10px] text-obs-t2 max-w-[160px] truncate" title="${escTop(pk.catalyst)}">${escTop(pk.catalyst)}</td>
        <td class="px-2.5 py-2 text-right font-mono font-bold text-amber-300">${fin(pk.confidence) ? pk.confidence.toFixed(1) : '—'}${probSub}</td>
        <td class="px-3 py-2 text-[11px] text-obs-t2">${escTop(pk.thesis)}</td>
      </tr>`;
    }).join('') : '<tr><td colspan="11" class="px-4 py-8 text-center font-mono text-xs text-obs-t3">Waiting for live universe snapshot to compute multi-signal Top-10…</td></tr>';

    lEl.innerHTML = `<div class="px-4 py-3 bg-[#090d14] border-b border-obs-border flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2.5">
          <span class="text-sm font-bold text-obs-t1">🎯 Multi-Signal Prediction Engine (Top-10 Desk)</span>
          <span class="px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold ${isFrozen ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40' : 'bg-sky-500/15 text-sky-300 border border-sky-400/40'}">${isFrozen ? 'FINAL FROZEN' : '● LIVE EVOLVING'}</span>
        </div>
        <div class="text-[11px] font-mono text-obs-t3">Everything-Is-a-Dial (0 hard filters) · <button type="button" onclick="window.switchTab('meth')" class="text-amber-300 hover:text-amber-200 underline decoration-amber-400/50 underline-offset-2 cursor-pointer transition" title="Open Prediction Engine Dial Board in Methodology tab">${uStats.totalDialsTracked || uStats.signalFeaturesTotal || 26} dials → View Dial Board</button> · Weights: <span class="text-amber-300">${escTop(wSrc)}</span> · Physics: <span class="text-obs-t1">${escTop(state.marketPhysics?.ready ? `${state.marketPhysics.mode} ${Math.round((state.marketPhysics.exposureMultiplier ?? 1) * 100)}%` : '4-Dial Comb3')}</span> · Updated: <span class="text-obs-t1">${escTop(TOP10_DATA.liveUpdatedAtIst || '—')}</span></div>
      </div>
      <div class="overflow-x-auto"><table class="w-full text-left border-collapse">
        <thead><tr class="text-[10px] font-mono uppercase tracking-wider text-obs-t3 bg-obs-bg/50">
          <th class="px-3 py-2">#</th><th class="px-2 py-2 text-center">Δ</th><th class="px-3 py-2">Symbol</th><th class="px-2.5 py-2 text-right">LTP</th><th class="px-2.5 py-2 text-right">Day %</th><th class="px-2.5 py-2 text-right">5D %</th><th class="px-2.5 py-2 text-right">L5 Spd/OBI</th><th class="px-2.5 py-2">Signals</th><th class="px-2.5 py-2">Event/Fund</th><th class="px-2.5 py-2 text-right">Rank Score</th><th class="px-3 py-2">Top Drivers</th>
        </tr></thead><tbody>${bodyRows}</tbody></table></div>`;

    const seHtml = (se && Array.isArray(se.top10) && se.top10.length)
      ? (() => {
          const ic = se.indexContext || {};
          const fPct = v => fin(v) ? (v >= 0 ? '+' : '') + (Number(v) * 100).toFixed(2) + '%' : '—';
          const ctxLine = `LC ${fPct(ic.ctx_lc_rcc)} · SC ${fPct(ic.ctx_sc_rcc)} · Spread ${fPct(ic.ctx_sp_sl_rcc)} · VIX(SC) ${fin(ic.ctx_vix_sc) ? (ic.ctx_vix_sc * 100).toFixed(1) + '%' : '—'} · Br ${fin(ic.ctx_breadth) ? (ic.ctx_breadth * 100).toFixed(0) + '%' : '—'}`;
          const sr = se.top10.map(p => `<tr class="border-t border-obs-border/40 text-xs">
            <td class="px-3 py-1.5 font-mono text-obs-t3">#${p.rank}</td>
            <td class="px-3 py-1.5 font-mono font-bold text-obs-t1">${escTop(p.sym)}${renderZTButtons(p.sym)} <span class="text-[10px] font-normal text-obs-t3">${escTop(p.sector || '')}</span></td>
            <td class="px-2 py-1.5 text-right font-mono text-obs-t1">${fin(p.liveLtp) ? '₹' + Number(p.liveLtp).toFixed(2) : '—'}</td>
            <td class="px-2 py-1.5 text-right font-mono ${(p.dayPct || 0) >= 0 ? 'text-emerald-400' : 'text-red-400'}">${fin(p.dayPct) ? (p.dayPct >= 0 ? '+' : '') + p.dayPct.toFixed(2) + '%' : '—'}</td>
            <td class="px-2 py-1.5 text-right font-mono text-emerald-400">${fin(p.pRocket5Pct) ? p.pRocket5Pct.toFixed(2) + '%' : '—'}</td>
            <td class="px-2 py-1.5 text-right font-mono ${p.pBag5Pct >= 15 ? 'text-red-400' : 'text-sky-300'}">${fin(p.pBag5Pct) ? p.pBag5Pct.toFixed(2) + '%' : '—'}</td>
            <td class="px-3 py-1.5 text-right font-mono font-bold text-fuchsia-300">${fin(p.shadowScore) ? p.shadowScore.toFixed(2) : '—'}</td>
          </tr>`).join('');
          const shSc = se.scorecard || {};
          const shScTxt = shSc.totalGradedPicks > 0
            ? `Graded ${shSc.totalGradedPicks} · IC ${shSc.meanSpearmanIC != null ? (shSc.meanSpearmanIC >= 0 ? '+' : '') + Number(shSc.meanSpearmanIC).toFixed(3) : '—'} · P98 ${shSc.top2PctRate != null ? shSc.top2PctRate + '%' : '—'} · P10 ${shSc.bottomDecileRate != null ? shSc.bottomDecileRate + '%' : '—'} · Excess ${shSc.avgExcessClosePct != null ? (shSc.avgExcessClosePct >= 0 ? '+' : '') + Number(shSc.avgExcessClosePct).toFixed(2) + '%' : '—'}`
            : 'Auto-freezes 15:25 IST · 0 graded yet';
          return `<div class="mt-4 bg-obs-card border border-fuchsia-500/35 rounded-2xl overflow-hidden shadow-lg">
            <div class="px-4 py-2.5 bg-[#090d14] border-b border-obs-border flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-2"><span class="text-xs font-bold text-obs-t1">🧪 M4 Pure-JS HistGBDT Shadow (0% Live Cash)</span><span class="px-1.5 py-0.5 rounded text-[9px] font-mono bg-fuchsia-500/15 text-fuchsia-300 border border-fuchsia-500/40">${se.nFeatures} feats · ${se.latencyMs}ms</span><span class="text-[10px] font-mono text-fuchsia-200/90">${escTop(shScTxt)}</span></div>
              <div class="text-[10px] font-mono text-obs-t3">${ctxLine} · Embargo ${se.embargoTradingDays}d</div>
            </div>
            <div class="overflow-x-auto"><table class="w-full text-left border-collapse">
              <thead><tr class="text-[10px] font-mono uppercase tracking-wider text-obs-t3 bg-obs-bg/40"><th class="px-3 py-1.5">#</th><th class="px-3 py-1.5">Symbol</th><th class="px-2 py-1.5 text-right">LTP</th><th class="px-2 py-1.5 text-right">Day %</th><th class="px-2 py-1.5 text-right">P(Rocket5)</th><th class="px-2 py-1.5 text-right">P(Bag5)</th><th class="px-3 py-1.5 text-right">Skew</th></tr></thead>
              <tbody>${sr}</tbody></table></div></div>`;
        })()
      : '';
    if (!batches.length) {
      bEl.innerHTML = seHtml + `<div class="mt-4 bg-obs-card border border-obs-border rounded-2xl p-4 text-xs font-mono text-obs-t2">No frozen EOD batches yet — today's multi-signal Top-10 freezes server-side at <span class="text-amber-300">15:25 IST</span> (independent of browser polling) and grades automatically against the full NSE distribution at <span class="text-emerald-300">15:45 IST</span>.</div>`;
      return;
    }
    bEl.innerHTML = seHtml + batches.map(b => {
      const bm = b.batchMetrics || null;
      const bmBadge = bm ? ` · IC: ${bm.spearmanIC != null ? bm.spearmanIC : '—'} · Avg Rank: ${bm.top10AvgPctRank != null ? 'P' + bm.top10AvgPctRank : '—'}` : '';
      const pRows = (b.picks || []).map(pk => {
        const gr = pk.graded || {};
        const lRet = fin(pk.liveRetPct) ? (pk.liveRetPct >= 0 ? '+' : '') + pk.liveRetPct.toFixed(2) + '%' : '—';
        const lCls = (pk.liveRetPct || 0) >= 0 ? 'text-emerald-400' : 'text-red-400';
        const exRet = fin(gr.excessClosePct) ? (gr.excessClosePct >= 0 ? '+' : '') + gr.excessClosePct.toFixed(2) + '%' : (fin(gr.retHighPct) ? (gr.retHighPct >= 0 ? '+' : '') + gr.retHighPct.toFixed(2) + '%' : '—');
        const pr = fin(gr.crossSectionPctRank) ? `P${gr.crossSectionPctRank}` : '';
        const bProb = (fin(pk.pRocket5Pct) && fin(pk.pBag5Pct))
          ? `<div class="text-[9px] font-mono"><span class="text-emerald-400">R5 ${pk.pRocket5Pct.toFixed(1)}%</span> · <span class="${pk.pBag5Pct >= 15 ? 'text-red-400' : 'text-sky-300'}">B5 ${pk.pBag5Pct.toFixed(1)}%</span></div>`
          : '';
        return `<tr class="border-t border-obs-border/40 text-xs">
          <td class="px-3 py-1.5 font-mono text-obs-t3">#${pk.rank || '—'}</td>
          <td class="px-3 py-1.5 font-mono font-bold text-obs-t1">${escTop(pk.sym)}${renderZTButtons(pk.sym)}</td>
          <td class="px-2 py-1.5 text-right font-mono text-obs-t2">${fin(pk.closePx) ? '₹' + Number(pk.closePx).toFixed(2) : '—'}</td>
          <td class="px-2 py-1.5 text-right font-mono text-obs-t1">${fin(pk.liveLtp) ? '₹' + Number(pk.liveLtp).toFixed(2) : (fin(gr.nextClose) ? '₹' + Number(gr.nextClose).toFixed(2) : '—')}</td>
          <td class="px-2 py-1.5 text-right font-mono ${lCls}">${lRet}</td>
          <td class="px-2 py-1.5 text-right font-mono text-amber-300">${exRet}${pr ? ` <span class="text-[9px] text-obs-t3">${pr}</span>` : ''}${bProb}</td>
          <td class="px-2 py-1.5 font-mono text-[10px] text-obs-t2">${escTop(pk.setup || 'MULTI_SIGNAL')}</td>
          <td class="px-2 py-1.5 text-[11px] text-obs-t2">${escTop(pk.thesis || '—')}</td>
          <td class="px-3 py-1.5 text-right">${pill(gr.outcome || 'PENDING')}</td>
        </tr>`;
      }).join('');
      const shPicks = Array.isArray(b.shadowPicks) ? b.shadowPicks : [];
      const shBm = b.shadowBatchMetrics || null;
      const shBmBadge = shBm ? ` · IC: ${shBm.spearmanIC != null ? shBm.spearmanIC : '—'} · Avg Rank: ${shBm.top10AvgPctRank != null ? 'P' + shBm.top10AvgPctRank : '—'}` : '';
      const shSection = shPicks.length
        ? `<div class="border-t ${m4IsLive ? 'border-emerald-500/35 bg-[#07110d]/60' : 'border-fuchsia-500/30 bg-[#0b0a12]/60'}">
            <div class="px-4 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono border-b border-obs-border/40">
              <span class="${m4IsLive ? 'text-emerald-300' : 'text-fuchsia-300'} font-bold">${m4IsLive ? '🚀 M4 DialWave1 Live Top-10' : '🧪 M4 Shadow Frozen Top-10'}</span>
              <span class="text-obs-t3">Side-by-side EOD lock${escTop(shBmBadge)}</span>
            </div>
            <div class="overflow-x-auto"><table class="w-full text-left border-collapse">
              <thead><tr class="text-[10px] font-mono uppercase tracking-wider text-obs-t3 bg-obs-bg/30"><th class="px-3 py-1">#</th><th class="px-3 py-1">Symbol</th><th class="px-2 py-1 text-right">Lock Px</th><th class="px-2 py-1 text-right">Live / T+1</th><th class="px-2 py-1 text-right">Live %</th><th class="px-2 py-1 text-right">Excess / Rank</th><th class="px-2 py-1 text-right">P(R5)/P(B5)</th><th class="px-3 py-1 text-right">Outcome</th></tr></thead>
              <tbody>${shPicks.map(pk => {
                const gr = pk.graded || {};
                const lRet = fin(pk.liveRetPct) ? (pk.liveRetPct >= 0 ? '+' : '') + pk.liveRetPct.toFixed(2) + '%' : '—';
                const lCls = (pk.liveRetPct || 0) >= 0 ? 'text-emerald-400' : 'text-red-400';
                const exRet = fin(gr.excessClosePct) ? (gr.excessClosePct >= 0 ? '+' : '') + gr.excessClosePct.toFixed(2) + '%' : (fin(gr.retHighPct) ? (gr.retHighPct >= 0 ? '+' : '') + gr.retHighPct.toFixed(2) + '%' : '—');
                const pr = fin(gr.crossSectionPctRank) ? `P${gr.crossSectionPctRank}` : '';
                const probTxt = (fin(pk.pRocket5Pct) && fin(pk.pBag5Pct))
                  ? `<span class="text-emerald-400">${pk.pRocket5Pct.toFixed(1)}%</span> / <span class="${pk.pBag5Pct >= 15 ? 'text-red-400' : 'text-sky-300'}">${pk.pBag5Pct.toFixed(1)}%</span>`
                  : '—';
                return `<tr class="border-t border-obs-border/30 text-xs">
                  <td class="px-3 py-1 font-mono text-obs-t3">#${pk.rank || '—'}</td>
                  <td class="px-3 py-1 font-mono font-bold text-obs-t1">${escTop(pk.sym)}${renderZTButtons(pk.sym)}</td>
                  <td class="px-2 py-1 text-right font-mono text-obs-t2">${fin(pk.closePx) ? '₹' + Number(pk.closePx).toFixed(2) : '—'}</td>
                  <td class="px-2 py-1 text-right font-mono text-obs-t1">${fin(pk.liveLtp) ? '₹' + Number(pk.liveLtp).toFixed(2) : (fin(gr.nextClose) ? '₹' + Number(gr.nextClose).toFixed(2) : '—')}</td>
                  <td class="px-2 py-1 text-right font-mono ${lCls}">${lRet}</td>
                  <td class="px-2 py-1 text-right font-mono text-amber-300">${exRet}${pr ? ` <span class="text-[9px] text-obs-t3">${pr}</span>` : ''}</td>
                  <td class="px-2 py-1 text-right font-mono text-[10px]">${probTxt}</td>
                  <td class="px-3 py-1 text-right">${pill(gr.outcome || 'PENDING')}</td>
                </tr>`;
              }).join('')}</tbody></table></div></div>`
        : '';
      const missed = Array.isArray(b.actualTop10Missed) && b.actualTop10Missed.length
        ? `<div class="px-4 py-2 bg-obs-bg/50 border-t border-obs-border/50 text-[10px] font-mono text-obs-t3">Actual Top-10 Gainers (${escTop(b.targetDate)}): ${b.actualTop10Missed.map(m => `<span class="${m.caught ? 'text-emerald-300 font-bold' : 'text-obs-t2'}">${escTop(m.sym)} +${m.dayPct}%${m.caught ? ' ✓' : ''}</span>`).join(' · ')}</div>`
        : '';
      return `<div class="bg-obs-card border border-obs-border rounded-2xl overflow-hidden shadow-lg">
        <div class="px-4 py-2.5 bg-[#090d14] border-b border-obs-border flex flex-wrap items-center justify-between gap-2">
          <div class="font-mono text-xs font-bold text-obs-t1">${escTop(b.batchId)} · Predict ${escTop(b.predictDate)} → Target ${escTop(b.targetDate)}</div>
          <div class="font-mono text-[10px] text-obs-t3">Frozen: ${escTop(b.lockedAtIst)} · Regime: ${escTop(b.regime)}${escTop(bmBadge)} · ${escTop(b.version || '')}</div>
        </div>
        <div class="overflow-x-auto"><table class="w-full text-left border-collapse">
          <thead><tr class="text-[10px] font-mono uppercase tracking-wider text-obs-t3 bg-obs-bg/40"><th class="px-3 py-1.5">#</th><th class="px-3 py-1.5">Symbol</th><th class="px-2 py-1.5 text-right">Lock Px</th><th class="px-2 py-1.5 text-right">Live / T+1</th><th class="px-2 py-1.5 text-right">Live %</th><th class="px-2 py-1.5 text-right">Excess / Rank</th><th class="px-2 py-1.5">Signals</th><th class="px-2 py-1.5">Top Drivers</th><th class="px-3 py-1.5 text-right">Outcome</th></tr></thead>
          <tbody>${pRows}</tbody></table></div>${shSection}${missed}
      </div>`;
    }).join('');
  }

  // ── PHASE 2 REAL-TIME SSE STREAMING (SINGLETON EventSource + SURGICAL DOM CELL PATCH) ──
  const LIVE_SSE = { es: null, clientId: null, lastAt: 0, lastWatchKey: '', lastPrices: new Map(), watched: [] };
  function updateSsePill(mode, tip) {
    const el = document.getElementById('sseFeedPill');
    if (!el) return;
    if (mode === 'live') {
      el.className = 'px-2.5 py-1.5 rounded-xl border text-[11px] font-mono font-semibold flex items-center gap-1.5 bg-emerald-500/15 border-emerald-500/40 text-emerald-300';
      el.textContent = '● LIVE';
    } else if (mode === 'stale') {
      el.className = 'px-2.5 py-1.5 rounded-xl border text-[11px] font-mono font-semibold flex items-center gap-1.5 bg-amber-500/15 border-amber-400/50 text-amber-300';
      el.textContent = '⚠ STALE';
    } else {
      el.className = 'px-2.5 py-1.5 rounded-xl border text-[11px] font-mono font-semibold flex items-center gap-1.5 bg-obs-card border-obs-border text-obs-t3';
      el.textContent = '○ LIVE';
    }
    if (tip) el.title = tip;
  }
  function l5BadgeHtml(st) {
    if (!st) return '';
    if (st === 'LC RISK') return '<span class="px-1 py-0.5 rounded text-[9px] font-mono font-bold bg-red-500/20 text-red-300 border border-red-500/45">LC RISK</span>';
    if (st === 'UC <1.5%') return '<span class="px-1 py-0.5 rounded text-[9px] font-mono font-bold bg-amber-500/20 text-amber-300 border border-amber-400/45">UC &lt;1.5%</span>';
    if (st === 'THIN BOOK') return '<span class="px-1 py-0.5 rounded text-[9px] font-mono bg-orange-500/15 text-orange-300 border border-orange-400/40">THIN BOOK</span>';
    if (st === 'ABSORBING') return '<span class="px-1 py-0.5 rounded text-[9px] font-mono bg-emerald-500/15 text-emerald-300 border border-emerald-400/40">ABSORBING</span>';
    return '';
  }
  function flashTick(el, dir) {
    if (!el || !dir) return;
    el.classList.remove('rs-tick-up', 'rs-tick-dn');
    void el.offsetWidth;
    el.classList.add(dir > 0 ? 'rs-tick-up' : 'rs-tick-dn');
  }
  function syncLiveStreamWatch(extraSyms) {
    const set = new Set();
    if (Array.isArray(extraSyms)) extraSyms.forEach(s => s && set.add(String(s).toUpperCase()));
    else LIVE_SSE.watched.forEach(s => set.add(s));
    if (TOP10_DATA && TOP10_DATA.blend50Engine && Array.isArray(TOP10_DATA.blend50Engine.top10)) {
      TOP10_DATA.blend50Engine.top10.forEach(r => r && r.sym && set.add(String(r.sym).toUpperCase()));
    }
    if (TOP10_DATA && Array.isArray(TOP10_DATA.batches) && TOP10_DATA.batches[0]) {
      const b0 = TOP10_DATA.batches[0];
      (b0.shadowPicks || b0.picks || []).forEach(p => p && p.sym && set.add(String(p.sym).toUpperCase()));
    }
    const arr = [...set].slice(0, 60);
    if (Array.isArray(extraSyms)) LIVE_SSE.watched = arr;
    const key = arr.join(',');
    if (!LIVE_SSE.clientId || !arr.length || key === LIVE_SSE.lastWatchKey) return;
    LIVE_SSE.lastWatchKey = key;
    const base = typeof HELPER_URL === 'string' && HELPER_URL ? HELPER_URL : 'http://127.0.0.1:8787';
    fetch(`${base}/api/live-stream/watch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientId: LIVE_SSE.clientId, syms: arr }),
    }).catch(() => {});
  }
  function applyLiveSseDelta(payload) {
    if (!payload || typeof payload !== 'object') return;
    LIVE_SSE.lastAt = Date.now();
    const scoreAge = fin(payload.scoreAgeSec) ? `${payload.scoreAgeSec}s` : '—';
    updateSsePill('live', `SSE Live · Score age: ${scoreAge} · Clients: ${payload.clients || 1}`);
    if (payload.physics && payload.physics.ready) {
      state.marketPhysics = { ...(state.marketPhysics || {}), ...payload.physics };
      syncSharedPhysics(state.marketPhysics);
    }
    const q = payload.q;
    if (!q || typeof q !== 'object') return;
    // Update in-memory caches so tab switches stay 100% price-synced
    if (Array.isArray(state.stocks)) {
      for (let i = 0; i < state.stocks.length; i++) {
        const s = state.stocks[i];
        const u = s && q[s.symbol];
        if (!u) continue;
        if (fin(u.ltp)) s.ltp = u.ltp;
        if (fin(u.dayPct)) s.dayPct = u.dayPct;
      }
    }
    if (TOP10_DATA && TOP10_DATA.blend50Engine && Array.isArray(TOP10_DATA.blend50Engine.top10)) {
      for (const p of TOP10_DATA.blend50Engine.top10) {
        const u = p && q[p.sym];
        if (!u) continue;
        if (fin(u.ltp)) p.liveLtp = u.ltp;
        if (fin(u.dayPct)) p.dayPct = u.dayPct;
      }
    }
    // Surgical DOM cell patch (zero innerHTML table rebuilds!)
    const cells = document.querySelectorAll('[data-sym][data-field]');
    for (let i = 0; i < cells.length; i++) {
      const el = cells[i];
      const sym = el.getAttribute('data-sym');
      const fld = el.getAttribute('data-field');
      const u = sym && q[sym];
      if (!u) continue;
      if (fld === 'ltp' || fld === 'batchLtp') {
        if (!fin(u.ltp)) continue;
        const nextTxt = '₹' + Number(u.ltp).toFixed(2);
        if (el.textContent !== nextTxt) {
          const prevPx = LIVE_SSE.lastPrices.get(sym);
          el.textContent = nextTxt;
          if (fin(prevPx) && prevPx !== u.ltp) flashTick(el, u.ltp > prevPx ? 1 : -1);
        }
      } else if (fld === 'dayPct') {
        if (!fin(u.dayPct)) continue;
        const nextTxt = (u.dayPct >= 0 ? '+' : '') + Number(u.dayPct).toFixed(2) + '%';
        if (el.textContent !== nextTxt) {
          el.textContent = nextTxt;
          el.classList.toggle('text-emerald-400', u.dayPct >= 0);
          el.classList.toggle('text-red-400', u.dayPct < 0);
        }
      } else if (fld === 'batchRet') {
        const lockPx = Number(el.getAttribute('data-lock'));
        if (!fin(u.ltp) || !(lockPx > 0)) continue;
        const retPct = ((u.ltp / lockPx) - 1) * 100;
        if (!fin(retPct)) continue;
        const nextTxt = (retPct >= 0 ? '+' : '') + retPct.toFixed(2) + '%';
        if (el.textContent !== nextTxt) {
          el.textContent = nextTxt;
          el.classList.toggle('text-emerald-400', retPct >= 0);
          el.classList.toggle('text-red-400', retPct < 0);
        }
      } else if (fld === 'l5Badge') {
        const html = l5BadgeHtml(u.l5State);
        if (el.innerHTML !== html) el.innerHTML = html;
      }
    }
    for (const sym of Object.keys(q)) {
      if (fin(q[sym]?.ltp)) LIVE_SSE.lastPrices.set(sym, q[sym].ltp);
    }
    try { if (window.RSPond && typeof window.RSPond.onSseDelta === 'function') window.RSPond.onSseDelta(q, payload); } catch (_) {}
  }
  function startLiveSseSingleton() {
    if (typeof EventSource === 'undefined') return;
    if (window.__RS_LIVE_SSE_ES) {
      try { window.__RS_LIVE_SSE_ES.close(); } catch (_) {}
    }
    const base = typeof HELPER_URL === 'string' && HELPER_URL ? HELPER_URL : 'http://127.0.0.1:8787';
    const es = new EventSource(`${base}/api/live-stream`);
    window.__RS_LIVE_SSE_ES = es;
    LIVE_SSE.es = es;
    es.addEventListener('hello', ev => {
      try {
        const j = JSON.parse(ev.data);
        if (j && j.clientId) {
          LIVE_SSE.clientId = j.clientId;
          LIVE_SSE.lastWatchKey = '';
          syncLiveStreamWatch();
        }
      } catch (_) {}
    });
    es.addEventListener('delta', ev => {
      try { applyLiveSseDelta(JSON.parse(ev.data)); } catch (_) {}
    });
    es.onerror = () => {
      if (Date.now() - LIVE_SSE.lastAt > 5000) updateSsePill('stale', 'SSE reconnecting...');
    };
    window.addEventListener('beforeunload', () => {
      try { if (window.__RS_LIVE_SSE_ES) window.__RS_LIVE_SSE_ES.close(); } catch (_) {}
    });
    setInterval(() => {
      if (!LIVE_SSE.lastAt) return;
      const ist = new Date(Date.now() + 19800000);
      const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
      const dow = ist.getUTCDay();
      const mktOpen = dow >= 1 && dow <= 5 && mins >= 555 && mins <= 930;
      if (mktOpen && (Date.now() - LIVE_SSE.lastAt) > 5000) {
        updateSsePill('stale', `Live feed stale (${Math.round((Date.now() - LIVE_SSE.lastAt) / 1000)}s since last SSE frame)`);
      }
    }, 1000);
  }

  function init() {
    relabelFloor();
    mountLegacy();
    wrapGlobal('renderAutoBuyBtn', syncHeader);
    wrapGlobal('renderAutoSellBtn', syncHeader);
    wrapGlobal('renderRankingsPanels', openPosPlaceholder);
    wrapGlobal('renderPerformance', () => { if (state.activeTab === 'perf') renderPerformance(); });
    wrapGlobal('renderMethodology', () => { if (state.activeTab === 'meth') renderMethodology(); });
    syncHeader();
    setInterval(syncHeader, 2000);
    renderAll();
    fetchCockpit();
    fetchTop10();
    startLiveSseSingleton();
    setInterval(() => {
      if (document.hidden) return;
      if (state.activeTab === 'grid' || state.activeTab === 'arena') fetchCockpit();
      else if (state.activeTab === 'top10') fetchTop10();
      else { renderFeed(); renderCounts(); }
    }, 5000);
  }
  init();
})();
