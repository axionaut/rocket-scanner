// strategy.js — Clean 3-Tier Strategy Engine for Rocket Scanner
// Tier 1: Universe Selection ("Which")
// Tier 2: Real-time Order Book Trigger ("When")
// Tier 3: Hard Exit Governor ("Exit & Protection")

(function (root, factory) {
  if (typeof define === 'function' && define.amd) {
    define([], factory);
  } else if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.RocketStrategy = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Shared by browser, helper and Python candle readers. JSON block is read verbatim by nse_calendar.py.
  /* NSE_SESSION_RULES_BEGIN */
  const NSE_SESSION_RULES = {"version":"nse-session-2026-11-08","special":{"2026-11-08":{"name":"Diwali Muhurat","preopen":845,"open":860,"close":930,"casClose":915,"postClose":960,"casSymbols":["360ONE","ABB","ABCAPITAL","ADANIENSOL","ADANIENT","ADANIGREEN","ADANIPORTS","ADANIPOWER","ALKEM","AMBER","AMBUJACEM","ANANDRATHI","ANGELONE","APLAPOLLO","APOLLOHOSP","ASHOKLEY","ASIANPAINT","ASTRAL","ATHERENERG","AUBANK","AUROPHARMA","AXISBANK","BAJAJ-AUTO","BAJAJFINSV","BAJFINANCE","BANDHANBNK","BANKBARODA","BANKINDIA","BDL","BEL","BHARATFORG","BHARTIARTL","BHEL","BIOCON","BLUESTARCO","BOSCHLTD","BPCL","BRITANNIA","BSE","CAMS","CANBK","CDSL","CGPOWER","CHOLAFIN","CIPLA","COALINDIA","COCHINSHIP","COFORGE","COLPAL","CONCOR","COROMANDEL","CROMPTON","CUB","CUMMINSIND","DABUR","DATAPATTNS","DELHIVERY","DIVISLAB","DIXON","DLF","DMART","DRREDDY","EICHERMOT","ENRIN","ETERNAL","FEDERALBNK","FORCEMOT","FORTIS","GAIL","GLENMARK","GMRAIRPORT","GODFRYPHLP","GODREJCP","GODREJPROP","GRASIM","GVT&D","HAL","HAVELLS","HCLTECH","HDFCAMC","HDFCBANK","HDFCLIFE","HEROMOTOCO","HINDALCO","HINDPETRO","HINDUNILVR","HINDZINC","HYUNDAI","ICICIBANK","ICICIGI","ICICILIFE","IDEA","IDFCFIRSTB","IEX","INDHOTEL","INDIANB","INDIGO","INDUSINDBK","INDUSTOWER","INFY","INOXWIND","IOC","IREDA","IRFC","ITC","JINDALSTEL","JIOFIN","JSWENERGY","JSWSTEEL","JUBLFOOD","KALYANKJIL","KARURVYSYA","KAYNES","KEI","KFINTECH","KOTAKBANK","KPITTECH","LAURUSLABS","LICHSGFIN","LICI","LODHA","LT","LTF","LTM","LUPIN","M&M","MAHABANK","MANAPPURAM","MANKIND","MARICO","MARUTI","MAXHEALTH","MAZDOCK","MCX","MFSL","MOTHERSON","MOTILALOFS","MPHASIS","MUTHOOTFIN","NAM-INDIA","NATIONALUM","NAUKRI","NAVINFLUOR","NBCC","NESTLEIND","NHPC","NIFTYFPI","NMDC","NTPC","NYKAA","OBEROIRLTY","OFSS","OIL","ONGC","PAGEIND","PATANJALI","PAYTM","PERSISTENT","PETRONET","PFC","PGEL","PHOENIXLTD","PIDILITIND","PIIND","PNB","PNBHOUSING","POLICYBZR","POLYCAB","POWERGRID","POWERINDIA","PREMIERENE","PRESTIGE","RADICO","RBLBANK","RECLTD","RELIANCE","RVNL","SAGILITY","SAIL","SBICARD","SBILIFE","SBIN","SHREECEM","SHRIRAMFIN","SIEMENS","SOLARINDS","SONACOMS","SRF","SUNPHARMA","SUPREMEIND","SUZLON","SWIGGY","SYRMA","TATACONSUM","TATAELXSI","TATAPOWER","TATASTEEL","TCS","TECHM","TIINDIA","TITAN","TMPV","TORNTPHARM","TRENT","TVSMOTOR","UJJIVANSFB","ULTRACEMCO","UNIONBANK","UNITDSPR","UNOMINDA","UPL","VBL","VEDL","VMM","VOLTAS","WAAREEENER","WIPRO","YESBANK","ZYDUSLIFE"],"source":"https://nsearchives.nseindia.com/content/circulars/CMTR76941.pdf","classificationSource":"https://nsearchives.nseindia.com/content/fo/fo_mktlots.csv","classificationAsOf":"2026-11-08","classificationSha256":"a52889218e2ca1a9acd233b986f613833ef239127fab72548663d8eefacd8ceb"}}};
  /* NSE_SESSION_RULES_END */
  const _liveMarketState = {
    nse: { active: false, detectedAt: 0, reason: null },
    us: { active: false, detectedAt: 0, reason: null }
  };
  function setMarketLiveOverride(market, active, reason='tape_active', now=Date.now()){
    if(market==='nse'||market==='all') _liveMarketState.nse = { active: !!active, detectedAt: now, reason };
    if(market==='us'||market==='all') _liveMarketState.us = { active: !!active, detectedAt: now, reason };
  }
  function isMarketLiveOverride(market, now=Date.now(), timeoutMs=300000){
    const st = market === 'us' ? _liveMarketState.us : _liveMarketState.nse;
    return !!st.active && (now - st.detectedAt <= timeoutMs);
  }
  function getMarketLiveState(){
    return { ..._liveMarketState };
  }

  function nseSession(day, holidays=null, symbol=null){
    const date=new Date(String(day)+'T12:00:00Z');
    if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==day)return null;
    const special=NSE_SESSION_RULES.special?.[day];
    if(special){
      const sym=String(symbol||'').toUpperCase().replace(/^NSE:/,'').replace(/-EQ$/,'');
      return {...special,date:day,special:true,close:symbol&&special.casSymbols?.includes(sym)?special.casClose:special.close};
    }
    const c=nseClock();
    // Dynamic market-sensing: verified live ticks flowing today automatically unlock the session without manual code edits
    if(c.day===day && isMarketLiveOverride('nse')){
      return {date:day,name:'Special Session (Auto-Detected)',preopen:540,open:555,close:930,postClose:960,special:true,autoDetected:true};
    }
    const weekday=date.getUTCDay();
    if(weekday===0||weekday===6||(holidays?.has?holidays.has(day):Array.isArray(holidays)&&holidays.includes(day)))return null;
    return {date:day,name:'Regular',preopen:540,open:555,close:930,postClose:960,special:false};
  }
  function nseClock(at=Date.now()){
    const d=new Date(Number(at)+19800000);
    return {day:d.toISOString().slice(0,10),minute:d.getUTCHours()*60+d.getUTCMinutes()};
  }
  function nseContinuous(at=Date.now(),symbol=null,holidays=null){
    if(!Number.isFinite(Number(at)))return false;
    const c=nseClock(at);
    // Dynamic market-sensing override: active live ticks stream continuous trading regardless of static calendars
    if(isMarketLiveOverride('nse', at)){
      const weekday=new Date(c.day+'T12:00:00Z').getUTCDay();
      const sp=NSE_SESSION_RULES.special?.[c.day];
      // Pre-open (09:00-09:14) & post-close (>=15:30) auction protection on standard non-special weekdays
      if(!sp&&weekday>=1&&weekday<=5&&(c.minute<555||c.minute>=930))return false;
      return true;
    }
    const s=nseSession(c.day,holidays,symbol);
    return !!s&&c.minute>=s.open&&c.minute<s.close;
  }

  const CONFIG = {
    // Tier 1: Universe Filters
    MIN_PRICE: 5.0,               // mirrors dev/btst_engine.py LIQ; not read by the app's decision path
    MAX_PRICE: 4000.0,
    MIN_TURNOVER: 50000000,      // ₹5 Crore minimum traded value
    MIN_AVG_VOLUME: 100000,      // 1 Lakh shares 10-day average
    MIN_RVOL: 1.5,               // 1.5x time-of-day expected volume

    // Tier 2: Entry Triggers
    MAX_HIGH_DISTANCE_PCT: 1.2,  // Within 1.2% of Day High
    MIN_CIRCUIT_HEADROOM_PCT: 3.0, // At least 3.0% below Upper Circuit

    // Common bracket start on weighted average cost; the helper ratchets a broker OCO.
    // Profit-funded loss trims are budgeted separately, with no unconditional loss sale.
    TARGET_PCT: 1.25,
    STOP_LOSS_PCT: 0,            // no stop-loss
    TOP_K: 5,                    // positions per day (equal weight)
    MIN_ALLOCATION_RS: 0,        // set below from charges: minOrderRs(false)
    // Profit Lock / Ratchet Trailing Exit
    PROFIT_LOCK_ACTIVATION_PCT: 0,   // v1455: early lock OFF (0). Replay on 65 live signals: every +1-2% lock lost to the target alone; only the runner (arm at target, 1% trail) beat it
    PROFIT_LOCK_FLOOR_PCT: 0.3,      // Legacy protected floor once armed (LIMIT fills are not guaranteed) (+0.3% break-even)
    PROFIT_LOCK_STEP2_PCT: 1.5,      // When peak reaches +1.5%, step floor up to +1.0%
    PROFIT_LOCK_TRAIL_DROP_PCT: 0.5  // Exit if price drops 0.5% from peak (min 10 paise)
  };

  // v1622 (owner 4 Nov 2026): Size from dynamic MLoT breakeven turnover & share count.
  // The minimum profit booked is the dynamic MLoT trail distance (max(0.26%, p50 - p25)).
  // Required turnover is the exact volume at which this dynamic profit covers round-trip charges + the Rs 15.34 DP fee.
  // The minimum order for any stock is the whole shares reaching that turnover. Hardcoded Rs 5,900 removed.
  function dynamicTrailGapPct(mlot) {
    const p25 = Number.isFinite(mlot?.p25) ? mlot.p25 : 0.35;
    const p50 = Number.isFinite(mlot?.p50) ? mlot.p50 : 1.09;
    return Math.max(0.26, +((p50 - p25) || 0).toFixed(2));
  }

  function breakevenTurnover(held = false, mlot = null) {
    if (held) return 0;
    const gapPct = Math.max(0.50, dynamicTrailGapPct(mlot));
    const v = 1e6;
    const buyParts = calcZerodhaChargesSplit(v, 1, false, false, true);
    const sellParts = calcZerodhaChargesSplit(v * (1 + gapPct / 100), 1, true, false, true);
    const propPct = (sumChargeParts(buyParts) + sumChargeParts(sellParts)) / v;
    const margin = (gapPct / 100) - propPct;
    const dp = calcZerodhaChargesSplit(1, 1, true, false, false).dp || 15.34;
    return margin > 0.0001 ? Math.ceil(dp / margin) : Math.ceil(dp / 0.0026);
  }

  function minSharesForStock(price, held = false, mlot = null) {
    if (!(price > 0) || !Number.isFinite(price)) return 0;
    if (held) return 1;
    const t = breakevenTurnover(false, mlot);
    return Math.max(1, Math.ceil(t / price));
  }

  function minOrderRs(held = false, mlot = null) {
    return breakevenTurnover(held, mlot);
  }
  CONFIG.MIN_ALLOCATION_RS = minOrderRs(false);

  // Whole shares must fit the allocation INCLUDING buy charges.
  function quantityWithinBudget(budget, price, unitDebit) {
    if (!(budget > 0) || !Number.isFinite(budget) || !(price > 0) || !Number.isFinite(price)) return 0;
    const unit = unitDebit ?? price + sumChargeParts(calcZerodhaChargesSplit(price, 1, false, false, false));
    if (!(unit >= price) || !Number.isFinite(unit)) return 0;
    let qty = Math.floor(budget / unit + 1e-10);
    while (qty > 0 && qty * unit > budget + 1e-7) qty--;
    return qty;
  }

  // USD fee estimate, checked 5 Nov 2026 against IBKR and FINRA schedules.
  // Tiered includes a conservative 0.0035/share venue reserve, not an exact route fee.
  function ibkrOrderFee(qty,price,plan='fixed',sell=false,day='2026-11-05'){
    if(!(qty>0&&price>0))return 0;
    const commission=Math.min(Math.max(plan==='tiered'?.35:1,qty*(plan==='tiered'?.0035:.005)),qty*price*.01);
    const taf=sell&&(day<'2026-10-01'||day>'2026-12-31')?Math.min(9.79,qty*.000195):0;
    const regulatory=qty*.000003+(sell?qty*price*.0000206+taf:0);
    const routing=plan==='tiered'?qty*(.0035+.0002)+commission*(.000175+.00056):0;
    return Math.ceil((commission+regulatory+routing)*100-1e-9)/100;
  }

  function minimumAllocationRs(price, requested, held = false, unitDebit = null, mlot = null) {
    if (!(price > 0) || !Number.isFinite(price)) return Infinity;
    if (held) return price;
    const minShares = minSharesForStock(price, false, mlot);
    const economic = minShares * price;
    const reqShares = quantityWithinBudget(requested, price, unitDebit);
    return Math.max(economic, reqShares * price);
  }

  // One allocation decision for the live basket, account replay and strategy tests.
  // Callers provide contemporaneous eligibility/quotes, never a different sizing model.
  // Owner 16 Nov 2026: rupee position limits replace "Stocks per allocation" for normal allocation buys.
  // Minimum: no new order smaller than this (cash below it waits). Maximum: a stock's total position
  // (existing holding + this order) never exceeds it. The count of names follows from cash / limits.
  // Opportunity-swap buys keep their own funding rules and do not use these limits.
  function weightedMlotMedian(sessions) {
    const valid=(sessions||[]).filter(s=>s&&Number.isFinite(Number(s.totalRs))&&Number(s.proceedsRs)>0);
    if(valid.length){
      const totRs=valid.reduce((n,s)=>n+Number(s.totalRs),0);
      const totProc=valid.reduce((n,s)=>n+Number(s.proceedsRs),0);
      if(totProc>0)return (totRs/totProc)*100;
    }
    // Fallback for legacy fixtures lacking proceedsRs: covered-stock-weighted mean
    const medians=(sessions||[]).map(s=>({median:s.medianPct,
      count:Number.isFinite(s.coveredStocks)?s.coveredStocks:Number(s.stocks)-Number(s.unknownStocks||0)}))
      .filter(s=>Number.isFinite(s.median)&&s.median>=0&&Number.isFinite(s.count)&&s.count>0);
    if(!medians.length)return null;
    const wSum=medians.reduce((n,s)=>n+s.count,0);
    return wSum>0?medians.reduce((n,s)=>n+s.median*s.count,0)/wSum:null;
  }

  function positionLimits(account) {
    const min=Number(account?.minPositionRs)||0,max=Number(account?.maxPositionRs)||0;
    if(min<0||max<0||!Number.isFinite(min)||!Number.isFinite(max))throw Error('Position limits must be non-negative rupee amounts');
    if(max>0&&min>max)throw Error('Minimum position cannot exceed maximum position');
    return {min,max};
  }

  function planAccountEntries(candidates, account) {
    const maxStocks=account.maxStocks??20;
    if(!Number.isInteger(maxStocks)||maxStocks<1||maxStocks>20)throw Error('Stocks per allocation must be an integer from 1 to 20');
    const limits=positionLimits(account),inr=v=>'₹'+Math.round(v).toLocaleString('en-IN');
    const money=value=>'\u20b9'+Number(value).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
    const cash=Number(account.cash);
    if(!Number.isFinite(cash)||cash<0)throw Error('Recorded available cash is required');
    const capital=Number(account.capital)>0?Math.min(cash,Number(account.capital)):cash;
    const inclusive=Number.isInteger(account.minPositionRs)||Number.isInteger(account.maxPositionRs);
    const spendable=Math.max(0,capital-(inclusive?0:1)),alloc={},reasons={},selected=[];
    const sortByDayPctAsc=account?.sortBy==='dayPctAsc';
    const pool=[...candidates].sort((a,b)=>sortByDayPctAsc
      ? ((Number.isFinite(Number(a.dayPct))?Number(a.dayPct):Infinity)-(Number.isFinite(Number(b.dayPct))?Number(b.dayPct):Infinity)||(b.score||0)-(a.score||0)||a.symbol.localeCompare(b.symbol))
      : ((b.score||0)-(a.score||0)||((a.triggerAt??Infinity)-(b.triggerAt??Infinity))||(b.rvol||0)-(a.rvol||0)||(b.barRs||0)-(a.barRs||0)||a.symbol.localeCompare(b.symbol)));
    const fees=account.orderCharges||((qty,price)=>sumChargeParts(calcZerodhaChargesSplit(price,qty,false,false,false)));
    const quantity=(budget,r)=>{
      if(!(r.price>0))return 0;
      let lo=0,hi=Math.floor(budget/r.price);
      while(lo<hi){const n=Math.ceil((lo+hi)/2);if(n*r.price+fees(n,r.price)<=budget+1e-7)lo=n;else hi=n-1;}
      return lo;
    };
    let reserved=0;
    for(const r of pool){
      let reason=r.reason||null;
      if(!reason&&!(r.price>0&&Number.isFinite(r.price)))reason='No valid buy price';
      if(!reason&&!(r.score>0&&Number.isFinite(r.score)))reason='A positive executable strategy score is required';
      if(!reason&&!(r.liquidityCap>0))reason='No turnover or order-book depth to enforce the market-impact cap';
      const unit=r.unitDebit??r.price+sumChargeParts(calcZerodhaChargesSplit(r.price,1,false,false,false));
      const economicMin=account.minimumShares?account.minimumShares(r.price,!!r.held,account.mlot):minSharesForStock(r.price,!!r.held,account.mlot);
      const economicFloor=account.orderCharges?economicMin*r.price+fees(economicMin,r.price):economicMin*unit;
      const room=limits.max>0?Math.max(0,limits.max-(Number(r.heldValue)||0)):Infinity;
      const ceiling=Math.min(spendable,r.liquidityCap,Number(account.maxAlloc)>0?Number(account.maxAlloc):Infinity,room);
      // Common-sense rounding: if available budget/ceiling is within 5% (or 1 share) of Min position
      // and covers economicFloor, round down cleanly inside available ceiling instead of rejecting the trade.
      const rawFloor=Math.max(economicFloor,limits.min);
      const nearMinOk=rawFloor>ceiling+1e-7&&ceiling>=economicFloor&&limits.min>0&&(ceiling>=limits.min*0.95||rawFloor-ceiling<=unit);
      const floor=nearMinOk?ceiling:rawFloor;
      const minimum=Math.max(economicMin,quantity(floor,{...r,unit}));
      if(!reason&&floor>ceiling+1e-7){
        reason=room<floor
          ? `Remaining all-in position budget ${money(room)} cannot cover the ${money(floor)} minimum allocation`
          : spendable<floor
          ? `Waiting for cash: ${money(spendable)} available; minimum all-in allocation ${money(floor)}`
          : `Market-impact/allocation cap ${money(ceiling)} is below minimum ${money(floor)}; available cash ${money(spendable)}`;
      }
      if(!reason&&selected.length>=maxStocks)reason='Stocks per allocation limit reached; higher scores funded first';
      if(!reason&&reserved+floor>spendable+1e-7)reason=limits.min>=economicFloor&&limits.min>0
        ?`Remaining cash cannot fund another ${inr(limits.min)} minimum position; higher scores funded first`
        :`Cash cannot cover every minimum order (needs ${inr(floor)}); higher scores funded first`;
      if(reason){reasons[r.symbol]=reason;continue;}
      selected.push({...r,unit,minimum,floor,ceiling});reserved+=floor;
    }
    // Weighted water filling: preserve minimum viable orders, cap market impact,
    // and redistribute capacity released by a binding cap to the other names.
    const target=Math.min(spendable,selected.reduce((n,r)=>n+r.ceiling,0));
    let lo=0,hi=selected.reduce((n,r)=>Math.max(n,r.ceiling/r.score),0);
    for(let i=0;i<60;i++){const mid=(lo+hi)/2,total=selected.reduce((n,r)=>n+Math.max(r.floor,Math.min(r.ceiling,mid*r.score)),0);if(total>target)hi=mid;else lo=mid;}
    let remaining=spendable;
    for(const r of selected){
      const cap=Math.min(remaining,r.ceiling),budget=Math.max(r.floor,Math.min(cap,lo*r.score));
      let qty=Math.max(r.minimum,quantity(budget,r));
      while(qty>r.minimum&&(qty*r.price+fees(qty,r.price))>cap+1e-7)qty--;
      const cost=qty*r.price,charges=fees(qty,r.price),debit=cost+charges;
      if(debit>remaining+1e-7||debit>r.ceiling+1e-7)throw Error('Score allocation exceeded its funded capacity');
      alloc[r.symbol]={qty,capital:cost,charges,debit,budget,minimum:inclusive?r.floor:r.minimum*r.price,score:r.score,weight:r.score/selected.reduce((n,x)=>n+x.score,0)};remaining-=debit;
    }
    // Largest remainders; no cash overrun or fractional shares.
    const rounding=[...selected].sort((a,b)=>((alloc[b.symbol].budget/ b.unit)%1)-((alloc[a.symbol].budget/a.unit)%1)||(sortByDayPctAsc?((Number.isFinite(Number(a.dayPct))?Number(a.dayPct):Infinity)-(Number.isFinite(Number(b.dayPct))?Number(b.dayPct):Infinity)):(b.score-a.score)));
    for(const r of rounding){const x=alloc[r.symbol],extra=r.price+fees(x.qty+1,r.price)-x.charges;if(extra>remaining+1e-7||x.debit+extra>r.ceiling+1e-7)continue;x.qty++;x.capital=x.qty*r.price;x.charges=fees(x.qty,r.price);const debit=x.capital+x.charges;remaining-=debit-x.debit;x.debit=debit;x.budget=Math.max(x.budget,debit);}
    return {alloc,reasons,funded:selected.map(r=>r.symbol),remaining,minimum:breakevenTurnover(false,account.mlot),mode:'score-proportional'};
  }

  function accountEntryDebit(qty, price) {
    return qty*price+sumChargeParts(calcZerodhaChargesSplit(price,qty,false,false,false));
  }

  function authorizeAccountEntry(request, live, minimum) {
    const isSwap=request.kind==='opportunity-swap'||request.isOpportunitySwap;
    const budget=Math.min(live.cash,Number.isFinite(live.allocationCap)?live.allocationCap:Infinity,
      !isSwap&&Number(request.allocationBudget)>0?Number(request.allocationBudget):Infinity);
    const unit=isSwap?request.cap*1.003:accountEntryDebit(1,request.cap);
    // Parity with planAccountEntries nearMinOk: if budget is within 5% or 1 share of minAllocationRs
    // and still covers economic cost-coverage minimum, authorize cleanly instead of looping.
    const rawMin=Number(live.minAllocationRs)||0;
    const nearMinOk=!isSwap&&rawMin>budget+1e-7&&rawMin>0&&budget>=Math.max(0,Number(minimum)||0)&&(budget>=rawMin*0.95||rawMin-budget<=unit);
    if(!isSwap&&!nearMinOk&&rawMin>budget+1e-7)throw Error('Cash left is below the minimum all-in allocation');
    let qty=Math.min(request.qty,quantityWithinBudget(budget,request.cap,unit));
    if(!isSwap){while(qty>0&&accountEntryDebit(qty,request.cap)>budget+1e-7)qty--;}
    if(!(qty>0)) {
      if(isSwap)throw Error('Cash unavailable: waiting for sacrifice sell fill');
      throw Error('Entry no longer fits available cash');
    }
    if(minimum>0&&qty*request.cap<minimum) {
      if(isSwap)throw Error('Cash unavailable: waiting for sacrifice sell fill');
      throw Error(`Cash left fits only ${qty} share(s), below the cost-coverage minimum`);
    }
    if(isSwap&&(request.fundingPending||!request.fundingSale))throw Error('Cash unavailable: waiting for sacrifice sell fill');
    return qty;
  }

  /**
   * Opportunity Swap (OS) Engine Evaluation:
   * Finds high-liberation-efficiency, shallow, stagnant holdings that can be sacrificed
   * to immediately fund high-conviction buy setups when available cash is exhausted.
   *
   * Dynamic checks:
   * 1. Market breadth >= 50%
   * 2. Not circuit-broken
   * 3. Buyer anti-chase ceiling (<= 1% above VWAP / Opening Range High)
   * 4. Sacrifice dwell time (>= 60 min, not bought in last hour)
   * 5. Sacrifice momentum failure (pnl < 0 AND (dayChg <= 0 OR ltp <= vwap))
   * 6. Sacrifice shallow loss limit (lossPct <= 2.5% and lossRs <= 250)
   * 7. Deficit-aware partial trimming (bounded by loss limit, preserving winners & balance)
   * 8. Sacrifice ranked by lowest lossPct (highest Liberation Efficiency Ratio)
   */
  function swapSellBasket(sac,now=Date.now()) {
    const symbol=String(sac?.symbol||sac?.sym||'').toUpperCase();
    const qty=Number(sac?.sharesToSell),price=Number(sac?.limitPrice||sac?.sellPrice||sac?.ltp);
    if(!symbol||!Number.isInteger(qty)||qty<1||!(price>0))throw Error('Invalid sacrifice sell basket');
    return [{id:now,instrument:{tradingsymbol:symbol,symbol,exchange:'NSE',type:'EQ',segment:'NSE',lotSize:1},weight:0,
      params:{transactionType:'SELL',product:'CNC',orderType:'LIMIT',validity:'DAY',validityTTL:1,
        quantity:qty,price,triggerPrice:0,disclosedQuantity:0,lastPrice:Number(sac.ltp)||price,variety:'regular',tags:['RS_SWAP']}}];
  }
  // One conservative, fee-inclusive economic contract for preview and executable swaps.
  function swapEconomics(avgCost,sellPrice,sellQty,buyPrice,buyQty,targetPct) {
    if(![avgCost,sellPrice,sellQty,buyPrice,buyQty,targetPct].every(Number.isFinite)||
      !(avgCost>0&&sellPrice>0&&sellQty>=1&&buyPrice>0&&buyQty>=1&&targetPct>0))return null;
    const sellFees=sumChargeParts(calcZerodhaChargesSplit(sellPrice,sellQty,true,false,false));
    const originalBuyFees=sumChargeParts(calcZerodhaChargesSplit(avgCost,sellQty,false,false,true));
    const buyFees=sumChargeParts(calcZerodhaChargesSplit(buyPrice,buyQty,false,false,true));
    const targetPrice=buyPrice*(1+targetPct/100);
    const targetFees=sumChargeParts(calcZerodhaChargesSplit(targetPrice,buyQty,true,false,false));
    const lossRs=Math.max(0,(avgCost-sellPrice)*sellQty);
    const buyerPotentialGain=(targetPrice-buyPrice)*buyQty;
    return {lossRs,
      buyerPotentialGain,
      sellFees,buyFees,targetFees,targetPrice};
  }
  function evaluateOpportunitySwap(unfundedCandidates, heldPositions, options = {}) {
    if (!Array.isArray(unfundedCandidates) || !unfundedCandidates.length) {
      return { eligible: false, reason: 'No pending buy candidates' };
    }
    if (!Array.isArray(heldPositions) || !heldPositions.length) {
      return { eligible: false, reason: 'No open positions to evaluate for sacrifice' };
    }
    if (options.circuitBroken) {
      return { eligible: false, reason: 'Swap circuit breaker active (prior swap stopped out)' };
    }

    const maxLossPct = Number.isFinite(options.maxLossPct) ? Number(options.maxLossPct) : 50.0;
    const minLossPct = Number.isFinite(options.minLossPct) ? Number(options.minLossPct) : 0.75;
    // Profit-underwritten budget: loss is strictly bounded by available banked profit from 5-day pool
    const profitBudget = Number.isFinite(options.profitBudget) ? Math.max(0, Number(options.profitBudget)) : (Number.isFinite(options.maxLossRs) ? Number(options.maxLossRs) : 0);
    const maxLossRs = Number.isFinite(options.maxLossRs) ? Math.max(0, Number(options.maxLossRs)) : profitBudget;
    const targetPct = Number.isFinite(options.targetPct) ? Number(options.targetPct) : 1.25;
    const minDwellMs = Number.isFinite(options.minDwellMs) ? Number(options.minDwellMs) : 3600000;
    const availableCash = Math.max(0, Number(options.availableCash || 0));
    const usableCreditFactor = Number.isFinite(options.usableCreditFactor) ? Number(options.usableCreditFactor) : 0.80; // SEBI / Kite CNC T-day instant credit
    const now = options.now || Date.now();

    // 1. Pick the highest-scoring pending buy candidate (already qualified by active strategy)
    const validBuyers = unfundedCandidates.filter(c => {
      const px = Number(c.price || c.ltp);
      const score = Number(c.score);
      return px > 0 && score > 0;
    }).sort((a, b) => (b.score || 0) - (a.score || 0));

    if (!validBuyers.length) {
      return { eligible: false, reason: 'No buy candidates with valid price and strategy score' };
    }

    const buyer = validBuyers[0];
    const buyerPx = Number(buyer.price || buyer.ltp);
    const minTicket = Number(buyer.minCapital) > 0
      ? Number(buyer.minCapital)
      : Math.max(CONFIG.MIN_ALLOCATION_RS, buyerPx * (buyer.minShares || 1));

    // Deficit calculation against buffered ticket (incl. +0.25% IOC cap and +0.3% charges allowance) to match executeOpportunitySwap
    const buyerCap = +(buyerPx * 1.0025).toFixed(2);
    const targetBudget = Math.max(minTicket * 1.0055, buyerCap * 1.003);
    const deficit = Math.max(0, targetBudget - availableCash);
    if (deficit <= 0) {
      return { eligible: false, buyer, minTicket, availableCash, reason: `Available cash (₹${availableCash.toFixed(0)}) covers minTicket (₹${minTicket.toFixed(0)}); no swap needed` };
    }

    // 2. Filter and rank held positions for the best sacrifice
    const sacrifices = [];
    let greenRunnersCount = 0;
    let freshEntriesCount = 0;
    let bouncingCount = 0;
    let deepLossCount = 0;
    let hasZombieHoldings = false;

    for (const h of heldPositions) {
      const sym = h.symbol || h.sym;
      const qty = Number(h.qty);
      const avgCost = Number(h.avgCost || h.cost);
      const ltp = Number(h.ltp || h.lastPrice);
      if (!sym || !(qty > 0 && avgCost > 0 && ltp > 0)) continue;

      // In profit -> protect running winners!
      if (ltp >= avgCost) {
        greenRunnersCount++;
        continue;
      }

      // Check Zombie Capital Exemption:
      // Underwater position (unrealizedPct < 0) held for >= 7 sessions (or >= 10 calendar days).
      const daysHeld = h.firstAt > 0 ? (now - h.firstAt) / 86400000 : (h.firstSeenDay ? (now - new Date(h.firstSeenDay).getTime()) / 86400000 : 0);
      const sessionsHeld = Number.isFinite(h.sessionsHeld) ? h.sessionsHeld : Math.floor(daysHeld * (5 / 7));
      const isZombie = (ltp < avgCost) && (daysHeld >= 10 || sessionsHeld >= 7);
      if (isZombie) hasZombieHoldings = true;

      const lossPct = ((avgCost - ltp) / avgCost) * 100;
      const dayOpen = Number(h.open || h.dayOpen || 0);
      const dayChg = Number.isFinite(h.dayChg) ? h.dayChg : (dayOpen > 0 ? ((ltp - dayOpen) / dayOpen) * 100 : 0);

      // T1 / BTST exclusion: stocks bought yesterday release ₹0 usable cash today under SEBI / Zerodha rules
      const settledQty = Number(h.settledQty != null ? h.settledQty : (h.t1 ? 0 : qty));
      if (settledQty <= 0 || h.t1 === true || h.isT1 === true) {
        continue;
      }

      const sellPrice = typeof options.sellPriceFor==='function' ? Number(options.sellPriceFor(h)) : Number(h.sellPrice||ltp);
      if(!(sellPrice>0&&sellPrice<=ltp))continue;

      // Deficit-aware partial sizing bounded by profit underwriting budget in absolute rupees.
      const lossPerShare = Math.max(0.01, avgCost - sellPrice);
      const maxSharesByLoss = maxLossRs > 0 ? Math.floor(maxLossRs / lossPerShare) : 0;
      if (maxSharesByLoss <= 0) continue; // Even 1 share exceeds rupee loss ceiling

      const effectiveUsableLtp = sellPrice * usableCreditFactor;
      let sharesNeeded = Math.ceil(deficit / effectiveUsableLtp);
      while (sharesNeeded < settledQty && sharesNeeded < maxSharesByLoss) {
        const gross = sharesNeeded * sellPrice;
        const usable = Math.max(0, gross * usableCreditFactor - sumChargeParts(calcZerodhaChargesSplit(sellPrice, sharesNeeded, true, false, false)));
        const fundedShares = Math.floor((availableCash + usable) / (buyerCap * 1.003));
        if (fundedShares >= 1 && fundedShares * buyerPx + 1e-9 >= minTicket) break;
        sharesNeeded++;
      }
      let sharesToSell = Math.min(settledQty, maxSharesByLoss, sharesNeeded);
      if (sharesToSell <= 0) continue;

      // Fee-inclusive underwriting is monotonic in sell quantity. Resize the sacrifice
      // before testing its whole-share replacement; never promise an unfunded ticket.
      if (maxLossRs > 0) {
        let lo=0,hi=sharesToSell;
        while(lo<hi){
          const mid=Math.ceil((lo+hi)/2);
          const e=swapEconomics(avgCost,sellPrice,mid,buyerPx,1,targetPct);
          const totalLossWithSellFees = e ? (e.lossRs + e.sellFees) : Infinity;
          if(e && totalLossWithSellFees <= maxLossRs + 1e-9) lo=mid; else hi=mid-1;
        }
        sharesToSell=lo;
      }
      if(sharesToSell<1)continue;
      const liberatedGross=sharesToSell*sellPrice;
      const liberatedUsable=Math.max(0,liberatedGross*usableCreditFactor-
        sumChargeParts(calcZerodhaChargesSplit(sellPrice,sharesToSell,true,false,false)));
      const totalFunding=availableCash+liberatedUsable;
      const finalBuyerShares=Math.floor(totalFunding/(buyerCap*1.003));
      if(finalBuyerShares<1||finalBuyerShares*buyerPx+1e-9<minTicket)continue;
      const economics=swapEconomics(avgCost,sellPrice,sharesToSell,buyerPx,finalBuyerShares,targetPct);
      if(!economics)continue;
      const totalLossWithFees = economics.lossRs + economics.sellFees;
      if (totalLossWithFees > maxLossRs + 1e-9) continue;
      const {lossRs,buyerPotentialGain}=economics;
      const totalUnrealizedLossRs = (avgCost - ltp) * settledQty;
      const ler = liberatedUsable / (lossRs || 1);
      sacrifices.push({
        symbol: sym,
        qty,
        sharesToSell,
        isPartial: sharesToSell < qty,
        remainingQty: qty - sharesToSell,
        avgCost,
        ltp,
        lossPct,
        lossRs,
        totalUnrealizedLossRs,
        buyerPotentialGain,
        buyerQty:finalBuyerShares,
        buyerDebit:finalBuyerShares*buyerCap*1.003,
        sellPrice,
        limitPrice:sellPrice,
        isZombie,
        daysHeld: Math.round(daysHeld),
        sessionsHeld,
        liberatedGross,
        liberatedUsable,
        liberatedRs: liberatedGross, // backwards compatibility
        totalFunding,
        deficit,
        ler,
        dayChg,
        position: h
      });
    }

    if (!sacrifices.length) {
      if (greenRunnersCount === heldPositions.length) {
        return { eligible: false, buyer, deficit, minTicket, reason: 'All open positions are profitable; profitable runners are strictly protected' };
      }
      if (maxLossRs <= 0 && !hasZombieHoldings) {
        return { eligible: false, buyer, deficit, minTicket, availableCash, reason: 'No available banked net profit in 5-day pool to underwrite swap loss' };
      }
      let specificReason = 'No held positions qualify for sacrifice';
      if ((greenRunnersCount + freshEntriesCount + bouncingCount) > 0) {
        specificReason = `No eligible sacrifice candidates (${greenRunnersCount} green, ${freshEntriesCount} fresh, ${bouncingCount} bouncing)`;
      }
      return { eligible: false, buyer, deficit, minTicket, reason: specificReason };
    }

    // Rank sacrifices by deepest absolute unrealized rupee P&L loss first (then percentage loss)
    sacrifices.sort((a, b) => (b.totalUnrealizedLossRs - a.totalUnrealizedLossRs) || (b.lossPct - a.lossPct) || (b.lossRs - a.lossRs));
    const chosen = sacrifices[0];
    const trimLabel = chosen.isPartial ? `Trim ${chosen.sharesToSell}/${chosen.qty} sh` : `Sell full ${chosen.sharesToSell} sh`;
    const zombieTag = chosen.isZombie ? ' [Zombie Capital]' : '';

    return {
      eligible: true,
      buyer,
      sacrifice: chosen,
      buyerQty:chosen.buyerQty,
      buyerDebit:chosen.buyerDebit,
      minTicket,
      deficit,
      availableCash,
      reason: `${trimLabel} of ${chosen.symbol}${zombieTag} (-₹${chosen.lossRs.toFixed(1)}, -${chosen.lossPct.toFixed(2)}%) to liberate ₹${chosen.liberatedGross.toFixed(0)} (₹${chosen.liberatedUsable.toFixed(0)} usable) for ${buyer.symbol} (Score ${buyer.score})`
    };
  }

  /**
   * Tier 1: Filter raw universe down to liquid, clean momentum candidates
   * @param {Array} stocks - List of stock objects from Kite universe
   * @param {Set} heldSymbols - Set of uppercase symbols currently open
   * @returns {Array} Filtered candidates
   */
  // Missing measurements cannot establish eligibility. The thresholds are policy,
  // not a validated forecast of profit (see CLAUDE.md evidence limits).
  function inputs(stock = {}) {
    const n=(...values)=>{for(const v of values){if(v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v)))return Number(v);}return null;};
    const price=n(stock.price,stock.ltp,stock.c);
    const volume=n(stock.dayVolume,stock.volume,stock.v,stock.vol);
    return {price,volume,turnover:n(stock.turnover,price>0&&volume>=0?price*volume:null),
      avgVol10:n(stock.avgVol10,stock.av10),rvol:n(stock.relAt,stock.relVolAtTime,stock.relvol,stock.rvol,stock.relVol),
      open:n(stock.open1d,stock.open,stock.dayOpen,stock.o),vwap:n(stock.vwap,stock.vwap5),
      high:n(stock.high1d,stock.high,stock.dayHigh,stock.h),upperCircuit:n(stock.upperCircuit,stock.uc)};
  }
  function evaluateUniverse(stock, heldSymbols = new Set()) {
    const reject=reason=>({eligible:false,reason});
    if(!stock?.symbol)return reject('Invalid stock');
    // Invariant 2 (owner 5 Oct 2026): Re-crossings can add to held positions when below average cost.
    if(heldSymbols.has(String(stock.symbol).trim().toUpperCase()))return reject('Already held (re-crossing requires price below average cost)');
    const x=inputs(stock);
    if(!(x.price>=CONFIG.MIN_PRICE&&x.price<=CONFIG.MAX_PRICE))return reject('Price outside Rs 5 to Rs 4,000 range');
    if(!(x.turnover>=CONFIG.MIN_TURNOVER||x.avgVol10>=CONFIG.MIN_AVG_VOLUME))return reject('Liquidity below Rs 5 Cr turnover / 100,000 average shares, or unavailable');
    if(!(x.rvol>=CONFIG.MIN_RVOL))return reject('RVOL below 1.5x or unavailable');
    if(!(x.open>0&&x.price>x.open))return reject('Price must be above day open (valid open required)');
    if(!(x.vwap>0&&x.price>x.vwap))return reject('Price must be above VWAP (valid VWAP required)');
    return {eligible:true,reason:'Liquid momentum candidate'};
  }
  function filterUniverse(stocks, heldSymbols = new Set()) {
    return Array.isArray(stocks)?stocks.filter(s=>evaluateUniverse(s,heldSymbols).eligible):[];
  }

  /**
   * Tier 2: Real-time Entry Trigger on candidate stock
   * @param {Object} stock - Candidate stock data
   * @param {Object} book - Live order-book data { bids, asks, bidQty, askQty }
   * @returns {Object} Trigger evaluation
   */
  function evaluateTrigger(stock, book = null) {
    const x=inputs(stock),ltp=x.price,dayHigh=x.high,upperCircuit=x.upperCircuit;
    if(!(ltp>0))return {canBuy:false,reason:'Invalid price'};

    if(!(dayHigh>0)||dayHigh<ltp)return {canBuy:false,reason:'Missing or inconsistent day high'};
    const distToHighPct=(dayHigh-ltp)/ltp*100;
    if(distToHighPct>CONFIG.MAX_HIGH_DISTANCE_PCT)return {canBuy:false,reason:`${distToHighPct.toFixed(2)}% from day high (max 1.2%)`};
    if(!(upperCircuit>0))return {canBuy:false,reason:'Upper circuit unavailable'};
    const circuitRoomPct=(upperCircuit-ltp)/ltp*100;
    if(circuitRoomPct<CONFIG.MIN_CIRCUIT_HEADROOM_PCT)return {canBuy:false,reason:`Only ${circuitRoomPct.toFixed(2)}% circuit headroom (min 3%)`};

    const targetPrice = +(ltp * (1 + CONFIG.TARGET_PCT / 100)).toFixed(2);
    const stopPrice = CONFIG.STOP_LOSS_PCT > 0 ? +(ltp * (1 - CONFIG.STOP_LOSS_PCT / 100)).toFixed(2) : null;

    return {
      canBuy: true,
      symbol: stock.symbol,
      limitPrice: ltp,
      targetPrice,
      stopPrice,
      targetPct: CONFIG.TARGET_PCT,
      stopLossPct: CONFIG.STOP_LOSS_PCT,
      reason: 'Near-high and circuit headroom conditions met'
    };
  }

  /**
   * Tier 3: Hard Exit Governor for Open Positions
   * Evaluates active position and signals immediate liquidation if rule is triggered
   * @param {Object} position - Position data { symbol, avgCost, qty, daysHeld }
   * @param {number} liveLtp - Current live market price
   * @returns {Object} Exit verdict
   */
  function evaluateExit(position, liveLtp, nowMinIST) {
    if (!position || !(position.avgCost > 0)) {
      return { shouldExit: false, action: 'HOLD', reason: 'Invalid position cost' };
    }

    const avgCost = Number(position.avgCost);
    const ltp = Number(liveLtp ?? position.ltp);
    if(!(ltp>0))return {shouldExit:false,action:'WAIT',reason:'Live price unavailable'};
    const pnlPct = +(((ltp - avgCost) / avgCost) * 100).toFixed(2);

    const targetPct = Number(position.targetPct) > 0 ? Number(position.targetPct) : CONFIG.TARGET_PCT;
    const hasTarget = Number(position.targetPrice) > 0;
    const targetPrice = hasTarget ? Number(position.targetPrice) : avgCost * (1 + targetPct / 100);
    if(position.bracket) {
      const lower=Number(position.bracketLower)||0,sell=(hasTarget&&ltp>=targetPrice)||(lower>0&&ltp<=lower);
      return {shouldExit:sell,action:sell?'SELL':'HOLD',exitType:sell?'BRACKET':'BRACKET_ACTIVE',pnlPct,
        lockStopPrice:lower||null,reason:sell?'Broker bracket trigger reached; awaiting limit fill.':lower>0?`Trailing stop ${lower.toFixed(2)}`:hasTarget?`Bracket upper ${targetPrice.toFixed(2)}`:'Awaiting breakeven arming'};
    }
    // v1451: a runner's target GTT was cancelled by the helper, which now trails it; the helper's
    // stop replaces both the target and the local lock computation.
    const runnerStop = Number(position.runnerStopPrice);
    if (runnerStop > 0) {
      const stopPct = +(((runnerStop - avgCost) / avgCost) * 100).toFixed(2);
      const sell = ltp <= runnerStop;
      return {
        shouldExit: sell, action: sell ? 'SELL' : 'HOLD', exitType: sell ? 'PROFIT_LOCK' : 'RUNNER',
        pnlPct, runner: true, lockArmed: true, lockStopPrice: runnerStop, lockStopPct: stopPct,
        peakPnlPct: Number.isFinite(Number(position.peakPnlPct)) ? Number(position.peakPnlPct) : null,
        reason: sell
          ? `Runner stop hit: +${pnlPct}% (stop ${stopPct >= 0 ? '+' : ''}${stopPct}%)`
          : `Runner past target: helper trails the peak, stop ${stopPct >= 0 ? '+' : ''}${stopPct}% (P&L ${pnlPct > 0 ? '+' : ''}${pnlPct}%)`
      };
    }
    // v1462: the helper's swing stop below the target (the target GTT stays live above it).
    const swingStop = Number(position.swingStopPrice);
    if (swingStop > 0 && ltp < targetPrice - 1e-8) {
      const stopPct = +(((swingStop - avgCost) / avgCost) * 100).toFixed(2);
      const sell = ltp <= swingStop;
      return {
        shouldExit: sell, action: sell ? 'SELL' : 'HOLD', exitType: sell ? 'PROFIT_LOCK' : 'PROFIT_LOCK_ARMED',
        pnlPct, lockArmed: true, lockStopPrice: swingStop, lockStopPct: stopPct,
        peakPnlPct: Number.isFinite(Number(position.peakPnlPct)) ? Number(position.peakPnlPct) : null,
        reason: sell
          ? `Swing stop hit: +${pnlPct}% (stop +${stopPct}%)`
          : `Profit protected: swing stop +${stopPct}%, target +${targetPct}% (P&L ${pnlPct > 0 ? '+' : ''}${pnlPct}%)`
      };
    }
    // Use the target attached to this executed BTST entry; legacy positions retain +3%.
    if (ltp >= targetPrice - 1e-8) {
      return {
        shouldExit: true,
        action: 'SELL',
        exitType: 'TARGET',
        pnlPct,
        reason: `Target hit: +${pnlPct}% (>= +${targetPct}%)`
      };
    }

    // Rule 1.5: Profit Lock / Ratchet Trailing Exit
    // If trade touched +1.0% or more, lock +0.3% break-even floor (+1.0% floor once peak >= +1.5%) and trail 0.5% (min 10p)
    const peakPnlPct = Number(position.peakPnlPct ?? position.highPnlPct);
    const actPct = Number(CONFIG.PROFIT_LOCK_ACTIVATION_PCT) || 0;
    const floorPct = (Number.isFinite(peakPnlPct) && peakPnlPct >= (CONFIG.PROFIT_LOCK_STEP2_PCT || 1.5))
      ? 1.0
      : (CONFIG.PROFIT_LOCK_FLOOR_PCT || 0.3);
    const dropPct = CONFIG.PROFIT_LOCK_TRAIL_DROP_PCT || 0.5;
    const isLockArmed = actPct > 0 && Number.isFinite(peakPnlPct) && peakPnlPct >= actPct;
    const peakPrice = isLockArmed && avgCost > 0 ? avgCost * (1 + peakPnlPct / 100) : null;
    const trailDropAmount = peakPrice != null ? Math.max(peakPrice * (dropPct / 100), 0.10) : 0;
    const trailStopPrice = peakPrice != null ? +(peakPrice - trailDropAmount).toFixed(2) : null;
    const floorPrice = isLockArmed && avgCost > 0 ? +(avgCost * (1 + floorPct / 100)).toFixed(2) : null;
    const lockStopPrice = isLockArmed ? Math.max(floorPrice, trailStopPrice) : null;
    const effectiveStopPct = lockStopPrice != null && avgCost > 0 ? +(((lockStopPrice - avgCost) / avgCost) * 100).toFixed(2) : null;

    if (isLockArmed && pnlPct <= effectiveStopPct) {
      return {
        shouldExit: true,
        action: 'SELL',
        exitType: 'PROFIT_LOCK',
        pnlPct,
        peakPnlPct,
        effectiveStopPct,
        lockStopPrice,
        reason: `Profit lock triggered: dropped to +${pnlPct}% from +${peakPnlPct}% peak (trail stop was +${effectiveStopPct}%)`
      };
    }

    // Rule 2: Hard Stop-Loss Hit (only when a stop is configured)
    if (CONFIG.STOP_LOSS_PCT > 0 && pnlPct <= -CONFIG.STOP_LOSS_PCT) {
      return {
        shouldExit: true,
        action: 'SELL',
        exitType: 'STOP_LOSS',
        pnlPct,
        reason: `Stop-loss hit: ${pnlPct}% (<= -${CONFIG.STOP_LOSS_PCT}%)`
      };
    }

    // Otherwise maintain position
    return {
      shouldExit: false,
      action: 'HOLD',
      exitType: isLockArmed ? 'PROFIT_LOCK_ARMED' : 'ACTIVE',
      pnlPct,
      peakPnlPct: isLockArmed ? peakPnlPct : null,
      lockStopPct: effectiveStopPct,
      lockStopPrice,
      lockArmed: isLockArmed,
      reason: isLockArmed
        ? `Profit lock active: peak +${peakPnlPct}%, stop ratcheted to +${effectiveStopPct}% (P&L ${pnlPct > 0 ? '+' : ''}${pnlPct}%)`
        : `Target +${targetPct}% with adaptive profit protection (P&L ${pnlPct > 0 ? '+' : ''}${pnlPct}%)`
    };
  }

  /**
   * Composite scoring function (0 to 100) based on 3-Tier criteria
   * @param {Object} stock - Stock data
   * @param {Object} book - Live order-book data
   * @returns {number} Score from 0 to 100
   */
  function scoreStock(stock, book = null) {
    if (!stock) return 0;
    const ltp = Number(stock.ltp || stock.price || stock.c || 0);
    const dayHigh = Number(stock.high1d || stock.high || stock.dayHigh || stock.h || 0);
    const dayOpen = Number(stock.open1d || stock.open || stock.dayOpen || stock.o || 0);
    const volume = Number(stock.dayVolume || stock.volume || stock.v || stock.vol || 0);
    const turnover = Number(stock.turnover || (ltp * volume) || 0);
    const avgVol10 = Number(stock.avgVol10 || stock.av10 || 0);

    // Basic price filter
    if (ltp < CONFIG.MIN_PRICE || ltp > CONFIG.MAX_PRICE) return 0;

    // Liquidity base
    let score = 50;
    if (turnover >= CONFIG.MIN_TURNOVER || avgVol10 >= CONFIG.MIN_AVG_VOLUME) {
      score += 10;
    }

    // Trend alignment (above open)
    if (dayOpen > 0 && ltp > dayOpen) {
      score += 10;
    } else if (dayOpen > 0 && ltp < dayOpen) {
      return 25; // below open: penalized
    }

    // High proximity (up to +20 points, only if within 1.2%)
    if (dayHigh > 0) {
      const distToHighPct = ((dayHigh - ltp) / ltp) * 100;
      if (distToHighPct <= CONFIG.MAX_HIGH_DISTANCE_PCT) {
        const proxScore = Math.max(0, Math.round(20 * (1 - (distToHighPct / CONFIG.MAX_HIGH_DISTANCE_PCT))));
        score += proxScore;
      }
    }

    // Order book depth (up to +10 points)
    if (book) {
      const buyQty = Number(book.buyQty || book.totalBidQty || 0);
      const sellQty = Number(book.sellQty || book.totalAskQty || 0);
      if (buyQty > 0 && sellQty > 0) {
        if (buyQty > sellQty) {
          const depthRatio = buyQty / (buyQty + sellQty);
          score += Math.round(depthRatio * 10);
        }
      }
    }

    return Math.min(100, Math.max(0, score));
  }

function calcZerodhaChargesSplit(price, qty, isSell, isIntraday, skipDp){
  const posVal=price*Math.abs(qty);
  const brokerage=isIntraday?Math.min(0.0003*posVal,20):0;
  const stt=isIntraday?(isSell?0.00025*posVal:0):0.001*posVal;
  const txn=0.0000307*posVal;
  const sebi=0.000001*posVal;
  const gst=0.18*(brokerage+sebi+txn);
  const stamp=isSell?0:(isIntraday?0.00003:0.00015)*posVal;
  const dp=(isSell&&!isIntraday&&!skipDp)?15.34:0;
  return {brokerage,stt,txn,sebi,gst,stamp,dp};
}
function sumChargeParts(parts){
  return Object.values(parts).reduce((sum,v)=>sum+(v||0),0);
}
// Shared realised P&L: the page and profit-funded exits use this exact calculation.
function bookedSession(session,holdingCosts,tradebook){
  const getHoldingAvgCost=sym=>holdingCosts[sym]??null;
  const enrichExitPnlRow=row=>row;
  const TRADEBOOK_STATS=tradebook;
  if(!session) return null;
  const bySym={};
  session.orders.forEach(o=>{
    if(!bySym[o.symbol]) bySym[o.symbol]={buys:[],sells:[]};
    if(o.type==='BUY') bySym[o.symbol].buys.push(o);
    else if(o.type==='SELL') bySym[o.symbol].sells.push(o);
  });

  const rows=[];
  const dpCharged=new Set();
  Object.entries(bySym).forEach(([sym,{buys,sells}])=>{
    if(!sells.length) return;
    const totalSellQty=sells.reduce((s,o)=>s+o.qty,0);
    // v1119: the time of the LAST sell for this symbol, so the panel can say how long after the
    // exit the day high arrived. orders.csv carries fill times to the second (v1096).
    const _sellTime=sells.map(o=>String(o.time||'')).filter(Boolean).sort().pop()||null;
    const avgSell=sells.reduce((s,o)=>s+o.price*o.qty,0)/totalSellQty;
    const holdingAvg=getHoldingAvgCost(sym);
    const totalBuyQty=buys.reduce((s,o)=>s+o.qty,0);
    // v1438: Chronological same-day matching.  Zerodha settles intraday only when
    // buy shares are available at the time of the sell.  A sell-then-rebuy of carried
    // stock (e.g. GTT fires at 10:10, re-buy at 14:30) is a delivery sell + a new
    // position, not an intraday round-trip.  Walk buys and sells by time: a sell
    // share counts as same-day only when a preceding same-day buy share exists.
    // 25 Sep: each leg also keeps its OWN sell proceeds and buy lots. Using the symbol's average
    // sell for every leg priced SHANTIGOLD's 09:26 carried sell (293.97) and its later same-day
    // sells (314.32, 323.65) all at 310.23: the total survived, the legs and their charges did not.
    let sameDayQty=0,deliveryQty=0,sameCost=0,sameProceeds=0,deliveryProceeds=0;
    const sortedSells=sells.slice().sort((a,b)=>String(a.time).localeCompare(String(b.time)));
    const lots=buys.slice().sort((a,b)=>String(a.time).localeCompare(String(b.time))).map(b=>({t:String(b.time||''),q:Number(b.qty),p:Number(b.price),v:0}));
    let li=0;
    const avail=[],sameOrderValues=[];
    for(const s of sortedSells){
      const sTime=String(s.time||'');
      while(li<lots.length&&lots[li].t<=sTime) avail.push(lots[li++]);
      let need=Number(s.qty),sellMatched=0;
      while(need>0&&avail.length){
        const lot=avail[0],use=Math.min(need,lot.q);
        sameDayQty+=use;sameCost+=use*lot.p;sameProceeds+=use*Number(s.price);
        lot.v+=use*lot.p;sellMatched+=use*Number(s.price);
        lot.q-=use;need-=use;
        if(lot.q<=0) avail.shift();
      }
      deliveryQty+=need;deliveryProceeds+=need*Number(s.price);
      if(sellMatched>0) sameOrderValues.push(sellMatched);
    }
    lots.forEach(l=>{if(l.v>0) sameOrderValues.push(l.v);});
    // Zerodha caps intraday brokerage at Rs 20 PER ORDER; charging the leg as one order halved it
    // for SHANTIGOLD's four ~Rs 1 lakh same-day orders (Rs 40 instead of Rs 80, plus GST).
    const sameDayBrokerage=sameOrderValues.reduce((t,v)=>t+Math.min(0.0003*v,20),0);
    const todayAvg=sameDayQty>0?sameCost/sameDayQty:null;
    const sameSellAvg=sameDayQty>0?sameProceeds/sameDayQty:null;
    const deliverySellAvg=deliveryQty>0?deliveryProceeds/deliveryQty:null;
    const components=[];
    const addKnownComponent=(qty,avgBuy,isSameDay)=>{
      const avgSell=isSameDay?sameSellAvg:deliverySellAvg;
      if(!(qty>0)||!(avgBuy>0)) return;
      const skipDp=isSameDay||dpCharged.has(sym);
      if(!isSameDay) dpCharged.add(sym);
      const bcS=calcZerodhaChargesSplit(avgBuy,qty,false,isSameDay,false);
      const scS=calcZerodhaChargesSplit(avgSell,qty,true,isSameDay,skipDp);
      if(isSameDay){
        const shift=sameDayBrokerage-(bcS.brokerage+scS.brokerage);
        scS.brokerage+=shift;scS.gst+=0.18*shift;
      }
      const parts={
        _brok:+(bcS.brokerage+scS.brokerage).toFixed(2),
        _stt:+(bcS.stt+scS.stt).toFixed(2),
        _txn:+(bcS.txn+scS.txn).toFixed(2),
        _sebi:+(bcS.sebi+scS.sebi).toFixed(2),
        _gst:+(bcS.gst+scS.gst).toFixed(2),
        _stamp:+(bcS.stamp+scS.stamp).toFixed(2),
        _dp:+(bcS.dp+scS.dp).toFixed(2)
      };
      const charges=+sumChargeParts(parts).toFixed(2);
      const capital=avgBuy*qty;
      const netPnl=+((avgSell-avgBuy)*qty-charges).toFixed(2);
      components.push({qty,avgBuy,capital,proceeds:avgSell*qty,charges,netPnl,...parts});
    };
    if(sameDayQty>0) addKnownComponent(sameDayQty,todayAvg,true);
    if(deliveryQty>0&&holdingAvg!=null) addKnownComponent(deliveryQty,holdingAvg,false);
    if(deliveryQty>0&&holdingAvg==null){
      if(sameDayQty===0){
        // If tradebook has the same sell date, use its exact FIFO-realized row.
        const tradebookRow=TRADEBOOK_STATS?._loadedThisSession
          && TRADEBOOK_STATS.lastDate===session.date
          && TRADEBOOK_STATS.lastDayRows?.find(r=>r.sym===sym);
        if(tradebookRow){
          rows.push(enrichExitPnlRow({...tradebookRow,_sort:tradebookRow.netPnl},session.date));
          return;
        }
      }
      // Preserve a known intraday component, but disclose carried shares whose cost is unavailable.
      const skipDp=dpCharged.has(sym);
      dpCharged.add(sym);
      const scS=calcZerodhaChargesSplit(deliverySellAvg,deliveryQty,true,false,skipDp);
      const _brok=+scS.brokerage.toFixed(2),_stt=+scS.stt.toFixed(2),_txn=+scS.txn.toFixed(2);
      const _sebi=+scS.sebi.toFixed(2),_gst=+scS.gst.toFixed(2),_stamp=+scS.stamp.toFixed(2),_dp=+scS.dp.toFixed(2);
      const charges=+sumChargeParts({_brok,_stt,_txn,_sebi,_gst,_stamp,_dp}).toFixed(2);
      rows.push(enrichExitPnlRow({sym,sellTime:_sellTime,lots:sells.length,qty:deliveryQty,capital:null,buyPrice:null,sellPrice:+deliverySellAvg.toFixed(2),_brok,_stt,_txn,_sebi,_gst,_stamp,_dp,charges,winRate:null,netPnl:null,netPnlPct:null,_sort:-Infinity,_noAvgCost:true},session.date));
    }
    if(!components.length) return;
    const matchedQty=components.reduce((sum,c)=>sum+c.qty,0);
    const capital=components.reduce((sum,c)=>sum+c.capital,0);
    const avgBuy=capital/matchedQty;
    const avgSellMatched=components.reduce((sum,c)=>sum+c.proceeds,0)/matchedQty;
    const _brok=+components.reduce((sum,c)=>sum+c._brok,0).toFixed(2);
    const _stt=+components.reduce((sum,c)=>sum+c._stt,0).toFixed(2);
    const _txn=+components.reduce((sum,c)=>sum+c._txn,0).toFixed(2);
    const _sebi=+components.reduce((sum,c)=>sum+c._sebi,0).toFixed(2);
    const _gst=+components.reduce((sum,c)=>sum+c._gst,0).toFixed(2);
    const _stamp=+components.reduce((sum,c)=>sum+c._stamp,0).toFixed(2);
    const _dp=+components.reduce((sum,c)=>sum+c._dp,0).toFixed(2);
    const charges=+components.reduce((sum,c)=>sum+c.charges,0).toFixed(2);
    const netPnl=+components.reduce((sum,c)=>sum+c.netPnl,0).toFixed(2);
    const netPnlPct=capital>0?+(netPnl/capital*100).toFixed(2):null;
    rows.push(enrichExitPnlRow({sym,sellTime:_sellTime,lots:sells.length,legs:{sells:sortedSells.map(o=>({time:String(o.time||''),qty:Number(o.qty),price:Number(o.price)})),buys:buys.map(o=>({time:String(o.time||''),qty:Number(o.qty),price:Number(o.price)})).sort((a,b)=>a.time.localeCompare(b.time))},qty:matchedQty,capital,buyPrice:+avgBuy.toFixed(2),sellPrice:+avgSellMatched.toFixed(2),_brok,_stt,_txn,_sebi,_gst,_stamp,_dp,charges,winRate:netPnl>0?100:0,netPnl,netPnlPct,_sort:netPnl},session.date));
  });
  const total=+rows.reduce((s,r)=>s+(r.netPnl||0),0).toFixed(2);
  const unknownRows=rows.filter(r=>r.netPnl==null).length;
  // Only return Orders.csv result if there are actual sell rows — if today only has buys,
  // fall through to tradebook so yesterday's session P&L shows instead of ₹0.
  if(!rows.length) return null;
  return {source:'Orders.csv',date:session.date,total,rows,unknownRows,hasOrders:session.orders.length>0};
}


  // Economic FIFO for exit opportunity: never match an earlier sell to a later buy.
  // A replacement buy ends the old quantity's opportunity window to avoid counting it twice.
  function exitBuyWindows(symbol,date,orders,history=[]){
    const stamp=t=>String(t||'').replace('T',' ').slice(0,19);
    const normal=o=>({side:String(o.type||o.side||'').toUpperCase(),qty:Number(o.qty),price:Number(o.price),time:stamp(o.time)});
    const before=history.filter(o=>o.symbol===symbol&&stamp(o.time).slice(0,10)<date).map(normal).sort((a,b)=>a.time.localeCompare(b.time));
    const open=[];
    const consume=(qty,visit)=>{let left=qty;while(left>0&&open.length){const b=open[0],n=Math.min(left,b.qty);if(visit)visit(b,n);b.qty-=n;left-=n;if(!b.qty)open.shift();}return left;};
    for(const t of before){if(t.side==='BUY')open.push({...t});else consume(t.qty);}
    const day=orders.map(normal).filter(t=>t.qty>0&&t.price>0&&t.time.slice(0,10)===date).sort((a,b)=>a.time.localeCompare(b.time));
    const exits=[];
    for(const t of day){
      if(t.side==='BUY'){
        let left=t.qty;
        for(let i=exits.length-1;i>=0&&left>0;i--){const e=exits[i];if(e.until||e.sellTime>=t.time||!e.qty)continue;const q=Math.min(left,e.qty);e.qty-=q;exits.push({...e,qty:q,until:t.time});left-=q;}
        open.push({...t});
      }else if(t.side==='SELL'){
        const left=consume(t.qty,(b,q)=>exits.push({qty:q,buyTime:b.time,buyPrice:b.price,sellTime:t.time,sellPrice:t.price,until:null}));
        if(left>0)exits.push({qty:left,buyTime:null,sellTime:t.time,sellPrice:t.price,until:null});
      }
    }
    return exits.filter(e=>e.qty>0);
  }

  // Operational inventory basis: one weighted average over every share held.
  // v1600 (owner 29 Oct): a sale releases cost the way Zerodha books it. Same-day buys made before the sale go
  // first (earliest first), then carried shares at their opening average, so a same-day add that is sold again
  // leaves the carried shares at their own cost (LLOYDSENGG: 64 stay at 97.61). Fills are one session's.
  // Re-entry after a complete exit starts a new position and a new peak window.
  function weightedPosition(opening, fills, expectedQty){
    let qty=Number(opening?.qty||0),avgCost=Number(opening?.price||0),buyTime=opening?.time||null,cycles=0;
    let carriedQty=qty,carriedAvg=avgCost;const lots=[];
    const bad=reason=>({ok:false,reason});
    if(!Number.isFinite(qty)||qty<0||(qty>0&&!(avgCost>0&&Number.isFinite(avgCost))))return bad('Opening cost is unknown');
    if(expectedQty!=null&&!(Number.isFinite(Number(expectedQty))&&Number(expectedQty)>=0))return bad('Invalid portfolio quantity');
    const sorted=fills.map((f,i)=>({...f,_i:i})).sort((a,b)=>String(a.time).localeCompare(String(b.time))||a._i-b._i);
    for(const f of sorted){
      const q=Number(f.qty),price=Number(f.price),side=String(f.side||f.type||'').toUpperCase();
      if(!(q>0&&price>0&&Number.isFinite(q)&&Number.isFinite(price))||!f.time||!['BUY','SELL'].includes(side))return bad('Invalid execution fill');
      if(side==='BUY'){
        if(!qty){avgCost=0;buyTime=f.time;cycles++;}
        lots.push({q,p:price});qty+=q;
      }else{
        if(q>qty+1e-6)return bad('Sales exceed explained inventory');
        let left=q;
        while(left>1e-9&&lots.length){const n=Math.min(left,lots[0].q);lots[0].q-=n;left-=n;if(lots[0].q<=1e-9)lots.shift();}
        carriedQty=Math.max(0,carriedQty-left);
        qty=Math.max(0,qty-q);if(!qty){avgCost=0;buyTime=null;carriedQty=0;lots.length=0;}
      }
      if(qty>0)avgCost=(carriedQty*carriedAvg+lots.reduce((n,l)=>n+l.q*l.p,0))/qty;
    }
    if(expectedQty!=null&&Math.abs(qty-Number(expectedQty))>1e-6)return bad('Execution and portfolio quantities disagree');
    return {ok:true,qty,avgCost,buyTime,cycles};
  }

  // The saturation cap belongs to the Ensemble aggregate, not individual models.
  // v1607 (owner 30 Oct): Cumulative Change buys only fresh crossings: score below floor + 0.5. Replayed under the live
  // rules on 29/30 Oct triggers it was the only one-change variant better on both days (+0.06% vs +0.02%; -0.21% vs -0.41%).
  // Owner-approved 5 Nov research candidate DX_market60; raw CUM scoring is unchanged.
  const CUM_REFINEMENT = Object.freeze({version:'cum-v1638',middayCutoffMin:690,maxVwapGapPct:0.75});
  function cumRefinementReason(symbol,context,trigger=null,market='NSE',quote=null,now=null){
    if(market==='NSE'){
      const ist=new Date((now||Date.now())+19800000);
      const m=ist.getUTCHours()*60+ist.getUTCMinutes();
      if(m<570)return 'before the 09:30 opening-range close';
      if(m>=690)return 'CUM midday entry freeze active after 11:30 IST';
    }
    if(quote?.price>0&&quote?.vwap>0&&quote.price>quote.vwap*1.0075)return 'CUM gap ceiling: price stretched >0.75% above VWAP';
    return null;
  }

  const CUM_ENTRY_BAND = 0.5;
  function entryScoreCapped(model, score, floor){
    return model==='CUM'&&Number.isFinite(score)&&Number.isFinite(floor)&&score>=floor+CUM_ENTRY_BAND;
  }

  // Relative admission, not a fixed numeric threshold. Deterministic ties keep
  // the shortlist bounded even when several committee scores are identical.
  const MEM_PICK_POLICY = 'mem-top5-positive-vwap-v1';
  // 16 Nov 2026 (owner): aligned with MRMR (900s / 15 min) so quiet stocks between trades aren't blocked;
  // global WebSocket stream health stays guarded at 30s and IOC entry cap still caps execution price.
  const MEM_QUOTE_TTL_MS = 900000;
  function memQuoteState(quote,now=Date.now()) {
    const price=Number(quote?.price),vwap=Number(quote?.vwap),age=now-Number(quote?.priceAt);
    if(!(price>0))return {state:'WAIT',reason:'Price unavailable; waiting for a live quote'};
    if(!(vwap>0))return {state:'WAIT',reason:'Exchange session VWAP unavailable; waiting for a verified tick'};
    if(quote?.priceSource!=='live tick'||!Number.isFinite(age)||age<0)return {state:'WAIT',reason:'Live quote not verified'};
    if(age>MEM_QUOTE_TTL_MS)return {state:'WAIT',reason:`Quote is ${Math.ceil(age/1000)}s old; needs an update (maximum ${MEM_QUOTE_TTL_MS/1000}s)`};
    const bookAt=Number(quote?.bookAt),bookAge=now-bookAt;
    if(!(bookAt>0)||!Number.isFinite(bookAge)||bookAge<0)return {state:'WAIT',reason:'Waiting for a verified live order book'};
    if(bookAge>MEM_QUOTE_TTL_MS)return {state:'WAIT',reason:`Order book is ${Math.ceil(bookAge/1000)}s old; needs an update (maximum ${MEM_QUOTE_TTL_MS/1000}s)`};
    const ask=Number(quote?.ask),askQty=Number(quote?.askQty);
    if(!(ask>0&&askQty>=1))return {state:'WAIT',reason:'No sell offer available in the live order book'};
    // 17 Nov 2026 (owner): no pre-entry offer-vs-cap gate; the IOC order's own +0.25% price cap bounds execution.
    return {state:'READY',reason:'Fresh quote and executable offer verified'};
  }
  function selectMemCandidates(ranking) {
    const seen=new Set();
    const positive=(ranking||[]).filter(r=>Array.isArray(r)&&typeof r[0]==='string'&&Number.isFinite(r[1])&&r[1]>0)
      .map(([s,score])=>[s.toUpperCase(),score]).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]))
      .filter(([s])=>{if(seen.has(s))return false;seen.add(s);return true;});
    const shortlist=positive.slice(0,5);
    return {policy:MEM_PICK_POLICY,limit:5,positiveCount:positive.length,topSymbols:shortlist.map(r=>r[0]),cutoff:shortlist.length?shortlist[shortlist.length-1][1]:null,shortlist};
  }
  // User-configurable universal day-change eligibility band (default: no limits).
  const DAY_CHANGE_BAND = {minPct:null,maxPct:null};
  function setDayChangeBand(minPct,maxPct) {
    DAY_CHANGE_BAND.minPct = (minPct===null||minPct===undefined||minPct==='') ? null : (Number.isFinite(Number(minPct)) ? Number(minPct) : null);
    DAY_CHANGE_BAND.maxPct = (maxPct===null||maxPct===undefined||maxPct==='') ? null : (Number.isFinite(Number(maxPct)) ? Number(maxPct) : null);
    return {...DAY_CHANGE_BAND};
  }
  function dayChangeBandReason(dayPct,band=DAY_CHANGE_BAND) {
    const minP = band?.minPct ?? null, maxP = band?.maxPct ?? null;
    if(minP===null&&maxP===null)return null;
    if(dayPct===null||dayPct===undefined||dayPct==='')return 'Awaiting day change %';
    const d=Number(dayPct);
    if(!Number.isFinite(d))return 'Awaiting day change %';
    if(minP!==null&&d<minP){
      return `Day change ${d>=0?'+':''}${d.toFixed(2)}% below Min ${minP>=0?'+':''}${minP}%`;
    }
    if(maxP!==null&&d>maxP){
      return `Day change ${d>=0?'+':''}${d.toFixed(2)}% above Max ${maxP>=0?'+':''}${maxP}%`;
    }
    return null;
  }

  function memEntryState(source,symbol,quote,now=Date.now()) {
    if(source?.rules?.pickPolicy!==MEM_PICK_POLICY)return {state:'WAIT',reason:'Awaiting the adaptive top-five strategy update'};
    const p=source.ensemblePipeline,at=Date.parse(p?.asOf),sym=String(symbol||'').toUpperCase();
    if(p?.indicatorVersion!==MRMR_INDICATOR_VERSION)return {state:'WAIT',reason:'Awaiting scores from the corrected indicator engine'};
    if(source.ok!==true||p?.ok!==true||source.session!==nseClock(now).day||!Number.isFinite(at)||now<at||now-at>180000)return {state:'WAIT',reason:'Awaiting fresh combined-model scores'};
    if(!source.selection?.topSymbols?.includes(sym))return {state:'WAIT',reason:source.watchlist?.[sym]?.reason||'Awaiting the failed-stage assessment for this stock'};
    const ready=memQuoteState(quote,now);if(ready.state!=='READY')return ready;
    const price=Number(quote.price),vwap=Number(quote.vwap);
    const prevClose=Number(quote?.prevClose);
    const dayPct=Number.isFinite(Number(quote?.day))?Number(quote.day):(price>0&&prevClose>0?((price/prevClose)-1)*100:null);
    if(dayPct!==null){const bandWhy=dayChangeBandReason(dayPct);if(bandWhy)return {state:'BLOCKED',reason:bandWhy};if(dayPct>=12)return {state:'BLOCKED',reason:`Day change +${dayPct.toFixed(2)}% >= +12.0% near-circuit chase cap`};}
    if(!nseContinuous(now,sym))return {state:'WAIT',reason:'Outside continuous trading session'};
    if(price<vwap)return {state:'WAIT',reason:`Shortlist #${source.selection.topSymbols.indexOf(sym)+1}: needs +${((vwap/price-1)*100).toFixed(2)}% to reclaim VWAP ₹${vwap.toFixed(2)} (last ₹${price.toFixed(2)})`};
    const pick=source.picks?.find(p=>p.symbol===sym);
    if(!pick?.triggered||!source.ranking?.some(r=>r[0]===sym&&Number.isFinite(r[1])&&r[1]>0))return {state:'WAIT',reason:source.watchlist?.[sym]?.reason||'Awaiting current execution eligibility'};
    return {state:'GO',reason:'Top-five positive Ensemble candidate; fresh VWAP entry confirmed'};
  }

  // 17 Nov 2026 (owner): two MRMR entry guards from the 16 Nov loss review. Metrics are computed by the
  // mRMR worker from today's 1-minute bars; the guard is skipped until 15 session bars exist.
  //  - VWAP basing: a stock still below session VWAP must have crossed it at least twice today.
  //  - Heavy selling volume: last 15 bars net down, >=60% of their volume on down bars, and bar volume >=1.5x the session norm.
  const MRMR_GUARD = Object.freeze({minBars:15,minCrossings:2,window:15,sellShare:0.6,volRatio:1.5});
  const MRMR_INDICATOR_VERSION = 'mrmr-completed-indicators-20261117-v1';
  function mrmrEntryGuard(g) {
    if(!g||!(Number(g.bars)>=MRMR_GUARD.minBars))return null;
    if(Number(g.open)>0&&Number(g.price)<=Number(g.open))
      return `Red/flat intraday tape (₹${Number(g.price).toFixed(2)} <= open ₹${Number(g.open).toFixed(2)}); requires green tape`;
    if(Number(g.price)<Number(g.vwap)&&Number(g.vwapCross)<MRMR_GUARD.minCrossings)
      return `Below VWAP with only ${g.vwapCross} VWAP crossing(s) today; needs ${MRMR_GUARD.minCrossings} to show basing`;
    if(g.falling&&Number(g.sellVolShare)>=MRMR_GUARD.sellShare&&Number(g.volRatio)>=MRMR_GUARD.volRatio)
      return `Heavy selling volume: ${Math.round(g.sellVolShare*100)}% of last ${MRMR_GUARD.window} min volume on down bars at ${Number(g.volRatio).toFixed(1)}x normal while falling`;
    return null;
  }

  // ChartIQ connects indicator samples at candle START timestamps. Attribute the
  // drawn intersection to that interval; detection still waits for the later close.
  // Owner 26 Nov 2026: relax AVWAP_CROSS for early breakout coils (2-bar uptrend, flat-open
  // opening-drive breakout, anti-chase extension cap replacing prior-2H ceiling, widened jump cap).
  const AVWAP_POLICY='avwap-t2-5m-v6-price-clv';
  const AVWAP_UPTREND_CANDLES=2;
  const AVWAP_JUMP_BAND=Object.freeze({minPct:0.20,maxPct:5.0});
  const AVWAP_ROOM_MIN_PCT=0.8;
  const AVWAP_MAX_EXT_OPEN_PCT=5.0;
  const AVWAP_MAX_EXT_VWAP_PCT=2.5;
  const AVWAP_OPEN_DRIVE_MAX_GAP_PCT=2.0;
  const AVWAP_CLV_MIN=0.75;
  function avwapChartCrossing(previous,current){
    const d0=Number(previous?.close)-Number(previous?.avwap),d1=Number(current?.close)-Number(current?.avwap);
    const t0=Date.parse(String(previous?.key).replace(' ','T')+'+05:30'),t1=Date.parse(String(current?.key).replace(' ','T')+'+05:30');
    if(!Number.isFinite(d0)||!Number.isFinite(d1)||!(d0<=0&&d1>0&&t1>t0))return null;
    return t0+(-d0/(d1-d0))*(t1-t0);
  }
  function avwapOpenDrive(sessionBars,priorClose){
    if(!Array.isArray(sessionBars)||sessionBars.length!==2)return false;
    const [b0,b1]=sessionBars;
    if(!(b0.close>b0.avwap&&b1.close>b1.avwap))return false;
    const gapPct=Number(priorClose)>0?100*(b0.open/Number(priorClose)-1):0;
    return gapPct<=AVWAP_OPEN_DRIVE_MAX_GAP_PCT&&avwapVwapUptrend(sessionBars);
  }
  function avwapExtensionOk(bar,sessionOpen){
    const c=Number(bar?.close),v=Number(bar?.vwap),o=Number(sessionOpen);
    if(!(c>0&&v>0))return false;
    const extVwap=100*(c/v-1);
    const extOpen=o>0?100*(c/o-1):0;
    return extVwap<=AVWAP_MAX_EXT_VWAP_PCT&&extOpen<=AVWAP_MAX_EXT_OPEN_PCT;
  }
  function avwapVwapUptrend(window){
    if(!Array.isArray(window)||window.length!==AVWAP_UPTREND_CANDLES)return false;
    for(let i=0;i<window.length;i++){
      const w=window[i],v=Number(w?.vwap),o=Number(w?.open),c=Number(w?.close),vol=Number(w?.volume),t=Date.parse(String(w?.key).replace(' ','T')+'+05:30');
      if(!Number.isFinite(v)||!Number.isFinite(o)||!Number.isFinite(c)||!(vol>0)||!Number.isFinite(t)||c<o)return false;
      if(i>0){
        const pw=window[i-1],pv=Number(pw?.vwap),pc=Number(pw?.close),pt=Date.parse(String(pw?.key).replace(' ','T')+'+05:30');
        if(!(t-pt===300000&&v>pv&&c>pc))return false;
      }
    }
    return true;
  }
  function avwapJumpPct(previous,current){
    const pv=Number(previous?.vwap),cv=Number(current?.vwap);
    return pv>0&&Number.isFinite(cv)?100*(cv/pv-1):null;
  }
  function avwapJumpInBand(jumpPct){
    return Number.isFinite(jumpPct)&&jumpPct>=AVWAP_JUMP_BAND.minPct&&jumpPct<=AVWAP_JUMP_BAND.maxPct;
  }
  function avwapBarClv(bar){
    const h=Number(bar?.high),l=Number(bar?.low),c=Number(bar?.close);
    if(!(h>=l&&h>0&&l>0&&c>0))return null;
    return h>l?(c-l)/(h-l):1;
  }
  function avwapRoomPct(prior2High,close){
    const h=Number(prior2High),c=Number(close);
    return h>0&&c>0?100*(h/c-1):null;
  }
  // First qualifying close above T-2 AVWAP, observed at completed 5m closes. No overnight comparison.
  function avwapCrossSignal(bars, session, anchor, now=Date.now(), bounds=null) {
    let ap=0,av=0,sp=0,sv=0,previous=null,last=null,priorDay=null,priorPv=0,priorVol=0,priorBar=null,prior2High=0,priorClose=0;
    const seen=new Set(),sessionBars=[],filtered=[];
    for(let i=0;i<bars.length;i++){
      const r=bars[i],key=String(r[0]),day=key.slice(0,10);
      if(day>=anchor&&day<=session)filtered.push(r);
    }
    filtered.sort((a,b)=>(a[0]<b[0]?-1:a[0]>b[0]?1:0));
    const dayBaseMs=new Map();
    for(let i=0;i<filtered.length;i++){
      const r=filtered[i],key=String(r[0]),day=key.slice(0,10);
      if(seen.has(key))continue;
      let baseMs=dayBaseMs.get(day);
      if(baseMs===undefined){baseMs=Date.parse(day+'T00:00:00+05:30');dayBaseMs.set(day,baseMs);}
      const hh=+key.slice(11,13),mm=+key.slice(14,16);
      const end=(Number.isFinite(hh)&&Number.isFinite(mm)&&key.length===16)?(baseMs+(hh*60+mm)*60000+300000):(Date.parse(key.replace(' ','T')+'+05:30')+300000);
      if(end>now)continue;
      seen.add(key);
      const o=Number(r[1]),h=Number(r[2]),l=Number(r[3]),c=Number(r[4]),v=Number(r[5]),tp=(h+l+c)/3;
      if(!(v>=0&&tp>0&&o>0&&c>0&&h>=l&&Number.isFinite(v)&&Number.isFinite(tp)&&Number.isFinite(o)&&Number.isFinite(c)))return {triggered:false,reason:'Invalid OHLCV history'};
      ap+=tp*v;av+=v;
      if(day<session){if(priorDay!==day){priorDay=day;priorPv=0;priorVol=0;}if(h>prior2High)prior2High=h;priorClose=c;priorPv+=tp*v;priorVol+=v;priorBar={key,end};}
      if(day===session){sp+=tp*v;sv+=v;if(sv>0&&av>0){previous=last;last={key,end,open:o,high:h,low:l,close:c,volume:v,vwap:sp/sv,avwap:ap/av};sessionBars.push(last);}}
    }
    if(!last)return {anchor,prior2High:prior2High||null,...priorBar,vwap:priorVol>0?priorPv/priorVol:null,avwap:av>0?ap/av:null,vwapSession:priorDay,displayOnly:true,triggered:false,reason:'Awaiting the first completed session candle; showing the last completed session'};
    if(!previous)return {...last,anchor,prior2High:prior2High||null,vwapSession:session,triggered:false,reason:'First session candle displayed; entry disabled on the first candle'};
    const sessionOpen=sessionBars[0]?.open||last.open;
    const minute=nseClock(now).minute,crossingAt=avwapChartCrossing(previous,last);
    const openDrive=crossingAt===null&&avwapOpenDrive(sessionBars,priorClose);
    const vwapWindow=sessionBars.slice(-AVWAP_UPTREND_CANDLES),vwapUptrend=avwapVwapUptrend(vwapWindow);
    const vwapJump=avwapJumpPct(previous,last),jumpInBand=avwapJumpInBand(vwapJump);
    let vwapRisingBars=last.volume>0&&last.close>=last.open?1:0;
    if(vwapRisingBars){
      for(let i=sessionBars.length-1;i>0;i--){
        const cur=sessionBars[i],prev=sessionBars[i-1];
        const t1=Date.parse(String(cur.key).replace(' ','T')+'+05:30'),t0=Date.parse(String(prev.key).replace(' ','T')+'+05:30');
        if(t1-t0===300000&&prev.volume>0&&prev.close>=prev.open&&cur.vwap>prev.vwap&&cur.close>prev.close)vwapRisingBars++;
        else break;
      }
    }
    const openAt=Date.parse(session+'T00:00:00+05:30')+(bounds?.open||0)*60000;
    const closeAt=Date.parse(session+'T00:00:00+05:30')+(bounds?.close||0)*60000;
    let firstCrossKey=null,firstCrossAt=null;
    for(let i=AVWAP_UPTREND_CANDLES-1;i<sessionBars.length;i++){
      const pBar=sessionBars[i-1],cBar=sessionBars[i],cCross=avwapChartCrossing(pBar,cBar),cEndMin=nseClock(cBar.end).minute;
      const cAllowed=cCross!==null&&cCross>=openAt+300000&&cCross<closeAt-300000&&(!bounds||(cEndMin>=bounds.open+5&&cEndMin<bounds.close-5));
      if(cAllowed&&avwapVwapUptrend(sessionBars.slice(i+1-AVWAP_UPTREND_CANDLES,i+1))&&avwapJumpInBand(avwapJumpPct(pBar,cBar))){
        firstCrossKey=cBar.key;firstCrossAt=cCross;break;
      }
    }
    const crossingAllowed=openDrive||(crossingAt!==null&&crossingAt>=openAt+300000&&crossingAt<closeAt-300000);
    const executionAllowed=!!bounds&&minute>=bounds.open+5&&minute<bounds.close-5;
    const isFirstCross=openDrive||!firstCrossKey||firstCrossKey===last.key;
    const roomPct=avwapRoomPct(prior2High,last.close),extOk=avwapExtensionOk(last,sessionOpen),roomOk=extOk;
    const clv=avwapBarClv(last),clvOk=Number.isFinite(clv)&&clv>=AVWAP_CLV_MIN;
    const triggered=crossingAllowed&&vwapUptrend&&jumpInBand&&isFirstCross&&extOk&&clvOk&&executionAllowed&&now>=last.end&&now<last.end+300000;
    const crossingCandle=crossingAt===null?(openDrive?last.key:null):new Date(Math.floor((crossingAt-openAt)/300000)*300000+openAt+19800000).toISOString().slice(0,16).replace('T',' ');
    const jumpTxt=Number.isFinite(vwapJump)?(vwapJump>=0?'+':'')+vwapJump.toFixed(2)+'%':'n/a';
    const roomTxt=Number.isFinite(roomPct)?(roomPct>=0?'+':'')+roomPct.toFixed(2)+'%':'n/a';
    const clvTxt=Number.isFinite(clv)?clv.toFixed(2):'n/a';
    const reason=crossingAt!==null&&!crossingAllowed?'Chart price crossover belongs to the first or last session candle; entry disabled':crossingAllowed&&!vwapUptrend?(sessionBars.length<AVWAP_UPTREND_CANDLES?`5m close crossed T-2 AVWAP before ${AVWAP_UPTREND_CANDLES} completed session candles (${sessionBars.length}/${AVWAP_UPTREND_CANDLES})`:`5m close crossed T-2 AVWAP without ${AVWAP_UPTREND_CANDLES} contiguous rising candles and rising session VWAP (${vwapRisingBars}/${AVWAP_UPTREND_CANDLES}); entry disabled`):crossingAllowed&&!jumpInBand?(vwapJump<AVWAP_JUMP_BAND.minPct?`5m VWAP jump ${jumpTxt} is below the ${AVWAP_JUMP_BAND.minPct.toFixed(2)}%-${AVWAP_JUMP_BAND.maxPct.toFixed(2)}% band; entry disabled`:`5m VWAP jump ${jumpTxt} exceeds the ${AVWAP_JUMP_BAND.minPct.toFixed(2)}%-${AVWAP_JUMP_BAND.maxPct.toFixed(2)}% band (overextended); entry disabled`):crossingAllowed&&!isFirstCross?`Not the first qualifying Price > T-2 AVWAP cross today (earlier cross at ${firstCrossKey.slice(11,16)}); 1st cross only`:crossingAllowed&&!extOk?`Price extended beyond anti-chase cap (> ${AVWAP_MAX_EXT_VWAP_PCT}% above VWAP or > ${AVWAP_MAX_EXT_OPEN_PCT}% above open); entry disabled`:crossingAllowed&&!clvOk?`Candle CLV ${clvTxt} is below 0.75 (upper-wick rejection); entry disabled`:triggered?(openDrive?`Flat-open 5m opening-drive breakout above T-2 AVWAP (${jumpTxt} VWAP jump, CLV ${clvTxt})`:`5m close crossed above T-2 AVWAP on ${AVWAP_UPTREND_CANDLES} rising candles (${jumpTxt} VWAP jump, CLV ${clvTxt})`):!executionAllowed?'Entry disabled outside the permitted session candles':'Awaiting a fresh 5m close crossover or opening-drive breakout above T-2 AVWAP';
    return {...last,anchor,prior2High:prior2High||null,priorClose:priorClose||null,sessionOpen,openDrive,roomPct,roomOk,extOk,clv,clvOk,isFirstCross,firstCrossKey,firstCrossAt,vwapSession:session,previous,vwapWindow,vwapUptrend,vwapRisingBars,vwapJumpPct:vwapJump,jumpInBand,sessionCandles:sessionBars.length,crossingAt,crossingCandle,detectedAt:last.end,triggered,expiresAt:last.end+300000,reason};
  }
  function avwapEntryState(source,symbol,now=Date.now()){
    const signal=source?.avwap?.signals?.[symbol];
    if(source?.activeModel!=='AVWAP_CROSS'||source?.avwap?.version!==AVWAP_POLICY||source.session!==nseClock(now).day)return {state:'WAIT',reason:'Awaiting current AVWAP crossover data'};
    const bounds=nseSession(source.session,null,symbol),minute=nseClock(now).minute;
    if(!bounds||minute<bounds.open+5||minute>=bounds.close-5)return {state:'WAIT',reason:'Entry disabled outside the permitted session candles'};
    const cross=avwapChartCrossing(signal?.previous,signal),openAt=Date.parse(source.session+'T00:00:00+05:30')+bounds.open*60000,closeAt=Date.parse(source.session+'T00:00:00+05:30')+bounds.close*60000;
    const openDrive=cross===null&&Boolean(signal?.openDrive)&&signal?.sessionCandles===2&&avwapOpenDrive(signal?.vwapWindow,signal?.priorClose);
    if(cross!==null&&(cross<openAt+300000||cross>=closeAt-300000))return {state:'WAIT',reason:'Chart price crossover belongs to the first or last session candle; entry disabled'};
    const activeEvent=cross!==null||openDrive;
    const uptrend=avwapVwapUptrend(signal?.vwapWindow)&&signal?.vwapWindow?.[AVWAP_UPTREND_CANDLES-1]?.key===signal?.key&&signal?.vwapWindow?.[AVWAP_UPTREND_CANDLES-2]?.key===signal?.previous?.key;
    if(activeEvent&&!uptrend)return {state:'WAIT',reason:signal?.reason||`5m close crossover lacks ${AVWAP_UPTREND_CANDLES} contiguous rising candles and rising session VWAP; entry disabled`};
    const jumpPct=avwapJumpPct(signal?.previous,signal),jumpOk=avwapJumpInBand(jumpPct);
    if(activeEvent&&!jumpOk)return {state:'WAIT',reason:signal?.reason||'5m VWAP crossover jump outside allowed band; entry disabled'};
    const firstCrossOk=openDrive||(signal?.isFirstCross!==false&&(!signal?.firstCrossKey||signal.firstCrossKey===signal?.key));
    if(activeEvent&&!firstCrossOk)return {state:'WAIT',reason:signal?.reason?.includes('first qualifying')?signal.reason:'Not the first qualifying Price > T-2 AVWAP cross today; entry disabled'};
    const extOk=avwapExtensionOk(signal,signal?.sessionOpen);
    if(activeEvent&&!extOk)return {state:'WAIT',reason:signal?.reason||'Price extended beyond anti-chase cap; entry disabled'};
    const clv=avwapBarClv(signal),clvOk=Number.isFinite(clv)&&clv>=AVWAP_CLV_MIN;
    if(activeEvent&&!clvOk)return {state:'WAIT',reason:signal?.reason?.includes('Candle CLV')?signal.reason:'Candle CLV must be >= 0.75; entry disabled'};
    const age=now-Date.parse(source.avwap.asOf);
    if(!(age>=0&&age<=30000))return {state:'WAIT',reason:'Crossover data stale; awaiting current update'};
    if(signal?.triggered&&now>=signal.expiresAt)return {state:'WAIT',reason:'Crossover expired; awaiting a new upward crossing'};
    if(!signal?.triggered||now<signal.end)return {state:'WAIT',reason:source.watchlist?.[symbol]?.reason||'Awaiting a fresh 5m close crossover or opening-drive breakout above T-2 AVWAP'};
    if(!source.crossings?.includes(symbol))return {state:'WAIT',reason:source.watchlist?.[symbol]?.reason||'Hard filters or execution readiness pending'};
    if(!activeEvent||!uptrend||!jumpOk||!firstCrossOk||!extOk||!clvOk||signal.refreshing||signal.displayOnly)return {state:'WAIT',reason:'Awaiting verified current chart crossover evidence'};
    return {state:'GO',score:1,reason:signal.reason,evidence:{policy:AVWAP_POLICY,anchor:signal.anchor,prior2High:signal.prior2High,openDrive,extOk,clv,firstCrossKey:signal.firstCrossKey||signal.key,previous:signal.previous,current:{key:signal.key,end:signal.end,open:signal.open,high:signal.high,low:signal.low,close:signal.close,vwap:signal.vwap,avwap:signal.avwap},vwapWindow:signal.vwapWindow,vwapUptrend:true,vwapJumpPct:jumpPct,jumpInBand:true,crossingAt:cross,crossingCandle:signal.crossingCandle,detectedAt:signal.end,sourceAsOf:source.avwap.asOf}};
  }
  // 27 Oct 2026 (owner): market-trend gates removed for every live and paper model.
  function entryGateApplies(){
    return false;
  }

  const TV_SCREENER_POLICY = 'tv-screener-daypct-asc-v1';
  const TV_SCREENER_EXIT_POLICY = 'rs-atr5m-rebound-ratchet-v2';

  // LuxAlgo Smart Money Concepts (SMC) shared 5-minute layer (owner 26 Nov 2026).
  // Causal on completed 5-minute bars only (no lookahead, no forming candles):
  //   1. Bullish 5m Internal Structure (5-bar pivot BOS/CHoCH, internalTrend === +1)
  //   2. Not inside an unmitigated Bearish Order Block (top 5 active internal/swing OBs)
  //   3. Not in the top-5% Premium zone of the trailing 50-bar swing range
  const SMC_POLICY = 'smc-5m-balanced-v1';
  const SMC_CONFIG = Object.freeze({
    internalLength: 5,
    swingLength: 50,
    atrLength: 200,
    maxOrderBlocks: 100,
    activeOrderBlocks: 5,
    premiumStartRatio: 0.95,
    discountEndRatio: 0.05,
    minBars: 60
  });

  function _smcParseBar(r) {
    if (!r) return null;
    const isArr = Array.isArray(r);
    const k = String(isArr ? r[0] : (r.k ?? r.key ?? r.t ?? ''));
    const o = Number(isArr ? r[1] : r.o);
    const h = Number(isArr ? r[2] : r.h);
    const l = Number(isArr ? r[3] : r.l);
    const c = Number(isArr ? r[4] : r.c);
    const v = Number(isArr ? r[5] : (r.v ?? 0));
    if (!k || !(o > 0 && h > 0 && l > 0 && c > 0) || h < l || !Number.isFinite(o) || !Number.isFinite(h) || !Number.isFinite(l) || !Number.isFinite(c)) return null;
    const end = Date.parse(k.replace(' ', 'T') + (/[Zz]$|[+-]\d\d:?\d\d$/.test(k) ? '' : '+05:30')) + 300000;
    return { k, o, h, l, c, v: Number.isFinite(v) ? v : 0, end };
  }

  function evaluateSmc5m(bars, now = Date.now(), opts = {}) {
    const internalLen = Number(opts.internalLength) > 0 ? Number(opts.internalLength) : SMC_CONFIG.internalLength;
    const swingLen = Number(opts.swingLength) > 0 ? Number(opts.swingLength) : SMC_CONFIG.swingLength;
    const atrLen = Number(opts.atrLength) > 0 ? Number(opts.atrLength) : SMC_CONFIG.atrLength;
    const maxOBs = Number(opts.maxOrderBlocks) > 0 ? Number(opts.maxOrderBlocks) : SMC_CONFIG.maxOrderBlocks;
    const activeOBs = Number(opts.activeOrderBlocks) > 0 ? Number(opts.activeOrderBlocks) : SMC_CONFIG.activeOrderBlocks;
    const minBars = Number(opts.minBars) > 0 ? Number(opts.minBars) : SMC_CONFIG.minBars;

    const clean = [];
    for (let i = 0; i < (bars?.length || 0); i++) {
      const b = _smcParseBar(bars[i]);
      if (!b) continue;
      if (Number.isFinite(now) && Number.isFinite(b.end) && b.end > now) continue;
      clean.push(b);
    }
    const n = clean.length;
    if (!n) {
      return {
        policy: SMC_POLICY, bars: 0, ready: false, asOfKey: null,
        internalTrend: 0, swingTrend: 0, lastInternalEvent: null, lastSwingEvent: null,
        trailingTop: null, trailingBottom: null, premiumFloor: null, discountCeil: null,
        activeBearishOBs: [], activeBullishOBs: [], activeBearishFVGs: [], activeBullishFVGs: []
      };
    }

    const parsedHighs = new Array(n);
    const parsedLows = new Array(n);
    const swingHigh = { currentLevel: null, lastLevel: null, crossed: false, barIndex: -1, key: null };
    const swingLow = { currentLevel: null, lastLevel: null, crossed: false, barIndex: -1, key: null };
    const internalHigh = { currentLevel: null, lastLevel: null, crossed: false, barIndex: -1, key: null };
    const internalLow = { currentLevel: null, lastLevel: null, crossed: false, barIndex: -1, key: null };

    let swingLeg = 0, internalLeg = 0;
    let swingTrend = 0, internalTrend = 0;
    let lastSwingEvent = null, lastInternalEvent = null;
    let trailingTop = null, trailingBottom = null;

    const swingOrderBlocks = [];
    const internalOrderBlocks = [];
    const fairValueGaps = [];

    let cumTr = 0, atrRma = null;

    const updateLegAndPivot = (i, size, prevLeg, pHigh, pLow, isSwing) => {
      if (i < size) return prevLeg;
      const pivotIdx = i - size;
      let maxAfter = -Infinity, minAfter = Infinity;
      for (let j = pivotIdx + 1; j <= i; j++) {
        if (clean[j].h > maxAfter) maxAfter = clean[j].h;
        if (clean[j].l < minAfter) minAfter = clean[j].l;
      }
      let nextLeg = prevLeg;
      if (clean[pivotIdx].h > maxAfter) nextLeg = 0;      // BEARISH_LEG -> pivot high
      else if (clean[pivotIdx].l < minAfter) nextLeg = 1; // BULLISH_LEG -> pivot low

      if (nextLeg !== prevLeg) {
        if (nextLeg === 1) {
          pLow.lastLevel = pLow.currentLevel;
          pLow.currentLevel = clean[pivotIdx].l;
          pLow.crossed = false;
          pLow.barIndex = pivotIdx;
          pLow.key = clean[pivotIdx].k;
          if (isSwing) trailingBottom = pLow.currentLevel;
        } else {
          pHigh.lastLevel = pHigh.currentLevel;
          pHigh.currentLevel = clean[pivotIdx].h;
          pHigh.crossed = false;
          pHigh.barIndex = pivotIdx;
          pHigh.key = clean[pivotIdx].k;
          if (isSwing) trailingTop = pHigh.currentLevel;
        }
      }
      return nextLeg;
    };

    const storeOB = (pivotIdx, curIdx, bias, list, scope) => {
      const start = Math.max(0, pivotIdx);
      const end = curIdx > start ? curIdx : start + 1;
      let pickIdx = start;
      if (bias === -1) {
        let best = -Infinity;
        for (let j = start; j < end; j++) {
          if (parsedHighs[j] > best) { best = parsedHighs[j]; pickIdx = j; }
        }
      } else {
        let best = Infinity;
        for (let j = start; j < end; j++) {
          if (parsedLows[j] < best) { best = parsedLows[j]; pickIdx = j; }
        }
      }
      const ob = {
        barHigh: parsedHighs[pickIdx],
        barLow: parsedLows[pickIdx],
        barIndex: pickIdx,
        key: clean[pickIdx].k,
        bias,
        scope
      };
      if (list.length >= maxOBs) list.pop();
      list.unshift(ob);
    };

    const mitigateOBs = (list, barH, barL) => {
      for (let k = list.length - 1; k >= 0; k--) {
        const ob = list[k];
        if ((ob.bias === -1 && barH > ob.barHigh) || (ob.bias === 1 && barL < ob.barLow)) {
          list.splice(k, 1);
        }
      }
    };

    for (let i = 0; i < n; i++) {
      const b = clean[i];
      const prevC = i > 0 ? clean[i - 1].c : b.o;
      const tr = i === 0 ? (b.h - b.l) : Math.max(b.h - b.l, Math.abs(b.h - prevC), Math.abs(b.l - prevC));
      cumTr += tr;
      if (i + 1 === atrLen) atrRma = cumTr / atrLen;
      else if (i + 1 > atrLen) atrRma = ((atrRma * (atrLen - 1)) + tr) / atrLen;
      const volMeasure = atrRma != null ? atrRma : (cumTr / (i + 1));

      const highVolBar = volMeasure > 0 && (b.h - b.l) >= (2 * volMeasure);
      parsedHighs[i] = highVolBar ? b.l : b.h;
      parsedLows[i] = highVolBar ? b.h : b.l;

      if (trailingTop != null && b.h > trailingTop) trailingTop = b.h;
      if (trailingBottom != null && b.l < trailingBottom) trailingBottom = b.l;

      // Mitigate existing FVGs before detecting new ones
      for (let k = fairValueGaps.length - 1; k >= 0; k--) {
        const g = fairValueGaps[k];
        if ((g.bias === 1 && b.l < g.bottom) || (g.bias === -1 && b.h > g.top)) {
          fairValueGaps.splice(k, 1);
        }
      }

      swingLeg = updateLegAndPivot(i, swingLen, swingLeg, swingHigh, swingLow, true);
      internalLeg = updateLegAndPivot(i, internalLen, internalLeg, internalHigh, internalLow, false);

      // Internal structure BOS / CHoCH
      if (i > 0) {
        if (internalHigh.currentLevel != null && !internalHigh.crossed && internalHigh.currentLevel !== swingHigh.currentLevel) {
          if (prevC <= internalHigh.currentLevel && b.c > internalHigh.currentLevel) {
            const tag = internalTrend === -1 ? 'CHoCH' : 'BOS';
            internalHigh.crossed = true;
            internalTrend = 1;
            lastInternalEvent = { tag, bias: 1, level: internalHigh.currentLevel, barIndex: i, key: b.k };
            storeOB(internalHigh.barIndex, i, 1, internalOrderBlocks, 'internal');
          }
        }
        if (internalLow.currentLevel != null && !internalLow.crossed && internalLow.currentLevel !== swingLow.currentLevel) {
          if (prevC >= internalLow.currentLevel && b.c < internalLow.currentLevel) {
            const tag = internalTrend === 1 ? 'CHoCH' : 'BOS';
            internalLow.crossed = true;
            internalTrend = -1;
            lastInternalEvent = { tag, bias: -1, level: internalLow.currentLevel, barIndex: i, key: b.k };
            storeOB(internalLow.barIndex, i, -1, internalOrderBlocks, 'internal');
          }
        }
        // Swing structure BOS / CHoCH
        if (swingHigh.currentLevel != null && !swingHigh.crossed) {
          if (prevC <= swingHigh.currentLevel && b.c > swingHigh.currentLevel) {
            const tag = swingTrend === -1 ? 'CHoCH' : 'BOS';
            swingHigh.crossed = true;
            swingTrend = 1;
            lastSwingEvent = { tag, bias: 1, level: swingHigh.currentLevel, barIndex: i, key: b.k };
            storeOB(swingHigh.barIndex, i, 1, swingOrderBlocks, 'swing');
          }
        }
        if (swingLow.currentLevel != null && !swingLow.crossed) {
          if (prevC >= swingLow.currentLevel && b.c < swingLow.currentLevel) {
            const tag = swingTrend === 1 ? 'CHoCH' : 'BOS';
            swingLow.crossed = true;
            swingTrend = -1;
            lastSwingEvent = { tag, bias: -1, level: swingLow.currentLevel, barIndex: i, key: b.k };
            storeOB(swingLow.barIndex, i, -1, swingOrderBlocks, 'swing');
          }
        }
      }

      // Mitigate order blocks on current bar high/low
      mitigateOBs(internalOrderBlocks, b.h, b.l);
      mitigateOBs(swingOrderBlocks, b.h, b.l);

      // Detect 3-bar Fair Value Gaps (informational telemetry)
      if (i >= 2) {
        const b1 = clean[i - 1], b2 = clean[i - 2];
        if (b.l > b2.h && b1.c > b2.h) {
          fairValueGaps.unshift({ top: b.l, bottom: b2.h, bias: 1, key: b1.k });
          if (fairValueGaps.length > 50) fairValueGaps.pop();
        } else if (b.h < b2.l && b1.c < b2.l) {
          fairValueGaps.unshift({ top: b2.l, bottom: b.h, bias: -1, key: b1.k });
          if (fairValueGaps.length > 50) fairValueGaps.pop();
        }
      }
    }

    const activeInternal = internalOrderBlocks.slice(0, activeOBs);
    const activeSwing = swingOrderBlocks.slice(0, activeOBs);
    const allActiveOBs = activeInternal.concat(activeSwing);
    const hasRange = trailingTop != null && trailingBottom != null && trailingTop > trailingBottom;
    const premiumFloor = hasRange ? (SMC_CONFIG.premiumStartRatio * trailingTop + (1 - SMC_CONFIG.premiumStartRatio) * trailingBottom) : null;
    const discountCeil = hasRange ? (SMC_CONFIG.discountEndRatio * trailingTop + (1 - SMC_CONFIG.discountEndRatio) * trailingBottom) : null;

    return {
      policy: SMC_POLICY,
      bars: n,
      ready: n >= minBars,
      asOfKey: clean[n - 1].k,
      internalTrend,
      swingTrend,
      lastInternalEvent,
      lastSwingEvent,
      trailingTop,
      trailingBottom,
      premiumFloor,
      discountCeil,
      activeBearishOBs: allActiveOBs.filter(ob => ob.bias === -1),
      activeBullishOBs: allActiveOBs.filter(ob => ob.bias === 1),
      activeBearishFVGs: fairValueGaps.filter(g => g.bias === -1).slice(0, 5),
      activeBullishFVGs: fairValueGaps.filter(g => g.bias === 1).slice(0, 5)
    };
  }

  function smcEntryGuard(smc, price) {
    if (!smc || !smc.ready) return null;
    if (smc.internalTrend !== 1) {
      if (smc.internalTrend === -1) {
        const ev = smc.lastInternalEvent;
        return ev
          ? `SMC 5m: Bearish internal structure (${ev.tag} @ ₹${Number(ev.level).toFixed(2)})`
          : 'SMC 5m: Bearish internal structure';
      }
      return 'SMC 5m: Awaiting bullish 5m internal structure (BOS/CHoCH)';
    }
    const px = Number(price);
    if (px > 0 && Number.isFinite(px)) {
      for (const ob of (smc.activeBearishOBs || [])) {
        if (px >= ob.barLow && px <= ob.barHigh) {
          const scopeLbl = ob.scope === 'swing' ? 'Swing' : 'Internal';
          return `SMC 5m: Price ₹${px.toFixed(2)} inside unmitigated ${scopeLbl} Bearish OB (₹${Number(ob.barLow).toFixed(2)}–₹${Number(ob.barHigh).toFixed(2)})`;
        }
      }
      if (smc.trailingTop > smc.trailingBottom && Number.isFinite(smc.premiumFloor) && px >= smc.premiumFloor) {
        return `SMC 5m: Price ₹${px.toFixed(2)} in Premium zone (>= ₹${smc.premiumFloor.toFixed(2)}, top 5% of swing ₹${smc.trailingBottom.toFixed(2)}–₹${smc.trailingTop.toFixed(2)})`;
      }
    }
    return null;
  }

  function smcSummary(smc, price) {
    if (!smc || !smc.ready) return { ok: true, tag: 'SMC n/a', reason: null };
    const reason = smcEntryGuard(smc, price);
    if (reason) {
      const shortTag = reason.includes('Bearish OB') ? 'SMC ✗ Bear OB'
        : reason.includes('Premium') ? 'SMC ✗ Premium'
        : reason.includes('Bearish internal') ? 'SMC ✗ Bear Int'
        : 'SMC ✗ Wait';
      return { ok: false, tag: shortTag, reason };
    }
    const evTag = smc.lastInternalEvent?.tag || 'Bull';
    return { ok: true, tag: `SMC ✓ ${evTag}`, reason: null };
  }
  function tvScreenerEntryState(source,symbol,quote,now=Date.now()) {
    const sym=String(symbol||'').toUpperCase();
    if(source?.activeModel!=='TV_SCREENER'||source?.rules?.pickPolicy!==TV_SCREENER_POLICY||source?.session!==nseClock(now).day){
      return {state:'WAIT',reason:'Awaiting current MTF Ratings Screener evaluation'};
    }
    const at=Date.parse(source.tvScreener?.asOf||source.asOf||'');
    if(source.ok!==true||source.tvScreener?.ok!==true||!Number.isFinite(at)||now-at<-2000||now-at>180000){
      return {state:'WAIT',reason:'Awaiting fresh MTF Ratings Screener scores'};
    }
    if(!nseContinuous(now,sym))return {state:'WAIT',reason:'Outside continuous trading session'};
    const ready=memQuoteState(quote,now);if(ready.state!=='READY')return ready;
    const pick=source.picks?.find(p=>p.symbol===sym);
    if(!pick?.triggered||!source.crossings?.includes(sym)){
      return {state:'WAIT',reason:source.watchlist?.[sym]?.reason||'Awaiting all 12 Buy/Strong Buy ratings + liquidity & 30m VWAP filters'};
    }
    return {state:'GO',score:1,dayPct:pick.dayPct??null,exitPolicy:TV_SCREENER_EXIT_POLICY,reason:pick.why};
  }

  const WAVE3_1M_POLICY = 'wave3-1m-tight-bo-v3';
  function wave3EntryState(source, symbol, now = Date.now()) {
    const sym = String(symbol || '').trim().toUpperCase();
    if (!sym || !source) return { state: 'WAIT', reason: 'Awaiting Continuous Tight Base BO snapshot' };
    if (source.activeModel !== 'WAVE3_1M' || source.wave3?.version !== WAVE3_1M_POLICY || source.session !== nseClock(now).day) {
      return { state: 'WAIT', reason: 'Awaiting fresh current-session Continuous Tight Base BO ranking' };
    }
    const pick = source.picks?.find(p => p.symbol === sym);
    if (!pick?.triggered || !source.crossings?.includes(sym)) {
      return { state: 'WAIT', reason: source.watchlist?.[sym]?.reason || 'Awaiting Continuous Tight Base BO Top-1 entry (09:20–14:00)' };
    }
    return { state: 'GO', score: Number(pick.score) || 1, reason: pick.why };
  }

  function applySelectedModel(model) {
    const selected=String(model||'CUM').toUpperCase();
    if(!['CUM','MARKOV_3PCT','ENS','PATH','MRMR','AVWAP_CROSS','TV_SCREENER','WAVE3_1M','WAVE3_1SLOT'].includes(selected))throw Error('Unknown selected model');
    if(selected==='TV_SCREENER'){CONFIG.TARGET_PCT=0;CONFIG.STOP_LOSS_PCT=0;CONFIG.MAX_HOLDING_DAYS=null;return;}
    CONFIG.TARGET_PCT=1.25;CONFIG.STOP_LOSS_PCT=0;CONFIG.MAX_HOLDING_DAYS=null;
  }

  return {
    NSE_SESSION_RULES,nseSession,nseClock,nseContinuous,setMarketLiveOverride,isMarketLiveOverride,getMarketLiveState,
    applySelectedModel,AVWAP_POLICY,AVWAP_UPTREND_CANDLES,AVWAP_JUMP_BAND,AVWAP_ROOM_MIN_PCT,AVWAP_CLV_MIN,avwapChartCrossing,avwapVwapUptrend,avwapJumpPct,avwapJumpInBand,avwapBarClv,avwapRoomPct,avwapCrossSignal,avwapEntryState,
    TV_SCREENER_POLICY,TV_SCREENER_EXIT_POLICY,tvScreenerEntryState,
    WAVE3_1M_POLICY,wave3EntryState,
    SMC_POLICY,SMC_CONFIG,evaluateSmc5m,smcEntryGuard,smcSummary,
    entryScoreCapped,
    MEM_PICK_POLICY,MEM_QUOTE_TTL_MS,DAY_CHANGE_BAND,setDayChangeBand,dayChangeBandReason,MRMR_GUARD,MRMR_INDICATOR_VERSION,mrmrEntryGuard,selectMemCandidates,memEntryState,memQuoteState,
    CUM_ENTRY_BAND,
    CUM_REFINEMENT,
    cumRefinementReason,
    entryGateApplies,
    weightedPosition,
    exitBuyWindows,
    bookedSession,
    calcZerodhaChargesSplit,
    minOrderRs,
    breakevenTurnover,
    minSharesForStock,
    dynamicTrailGapPct,
    quantityWithinBudget,
    minimumAllocationRs,
    planAccountEntries,
    positionLimits,
    weightedMlotMedian,
    ibkrOrderFee,
    authorizeAccountEntry,
    accountEntryDebit,
    evaluateOpportunitySwap,
    swapEconomics,
    swapSellBasket,
    CONFIG,
    inputs,
    evaluateUniverse,
    filterUniverse,
    evaluateTrigger,
    evaluateExit,
    scoreStock
  };
}));
