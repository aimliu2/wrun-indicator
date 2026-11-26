//@lang=wrun-ts
// 3TF ICT pivots structure: wrun port of the Layer 2 structure reducer
// (py-historical-bar-replayer src/smc/pivot_event.py + structure_breaks.py), drawn in the replayer's chart style.
// STR: a candle high/low that survives `str_bars` later candles (alternating sides, low first).
// ITR compresses confirmed STR extremes, LTR compresses ITR, XLTR compresses LTR.
// Relations HH/LH/HL/LL compare each tier pivot to the previous same-side pivot of that tier.
// Pivot label: tier letter (S/I/L/X) plus relation glyph (HH ▽, LH ▼, HL ▲, LL △, seed ·), glyph nearest the bar.
//   When several shown tiers share one pivot, only the highest tier's label is drawn.
// Close breaks (ITR/LTR/XLTR lanes, one per lane per bar): solid line from the pivot to the break bar,
//   blue = structure break (sb, continuation), orange = change of character (choch); width 1/2/3 by tier.
// ITR confirmation: standard = a lower STR high / higher STR low confirms the previous STR extreme;
//   fast (default, as the replayer and dashboard) also lets an ITR-lane close break confirm the most extreme opposite STR
//   confirmed since the last ITR (close above the ITR high -> ITR low, below the ITR low -> ITR high), cascading to LTR/XLTR.
// State advances only on closed bars (Pine's barstate.isconfirmed): the forming bar (bar.isLast()) is skipped,
// and the chart evaluates it once more as a closed bar when it closes.
// HAR-YZ day bands port src/quant/har_yz.py: daily Yang-Zhang log variance, expanding OLS on its 1 / 5 / 22-day means
//   (running normal-equation sums, one training pair per daily close), sigma_hat = tomorrow's 1D 1-SD log move.
//   Drawn on intraday charts for the last few days: day open and open x exp(+-1 / +-2 sigma_hat).
//   The fit reads up to 5000 closed daily candles from a stream, so it does not depend on the chart's loaded history.
// Pivots run on the chart timeframe (use a 1H chart); the HAR-YZ forecast always comes from 1D candles.

param.choice("mode", ["conservative", "aggressive"], "conservative", { label: "STR break mode" });
param.int("str_bars", 1, { min: 1, max: 50, label: "STR survival bars" });
param.choice("itr_confirmation", ["fast", "standard"], "fast", { label: "ITR confirmation" });
param.bool("show_str", false, { label: "Show STR pivots", group: "Tiers" });
param.bool("show_itr", true, { label: "Show ITR pivots", group: "Tiers" });
param.bool("show_ltr", true, { label: "Show LTR pivots", group: "Tiers" });
param.bool("show_xltr", true, { label: "Show XLTR pivots", group: "Tiers" });
param.color("str_color", "#808080", { label: "STR color", group: "Tiers" });
param.color("itr_color", "#ffb74d", { label: "ITR color", group: "Tiers" });
param.color("ltr_color", "#26c6da", { label: "LTR color", group: "Tiers" });
param.color("xltr_color", "#ab47bc", { label: "XLTR color", group: "Tiers" });
param.int("str_size", 10, { min: 6, max: 64, label: "STR label size (px)", group: "Tiers" });
param.int("itr_size", 13, { min: 6, max: 64, label: "ITR label size (px)", group: "Tiers" });
param.int("ltr_size", 17, { min: 6, max: 64, label: "LTR label size (px)", group: "Tiers" });
param.int("xltr_size", 20, { min: 6, max: 64, label: "XLTR label size (px)", group: "Tiers" });
param.bool("show_brk", true, { label: "Show close-break lines", group: "Breaks" });
param.bool("show_brk_code", false, { label: "Show break codes (isb / ichoch ...)", group: "Breaks" });
param.color("sb_color", "#1a73e8", { label: "Structure break (sb) color", group: "Breaks" });
param.color("choch_color", "#f29900", { label: "Change of character (choch) color", group: "Breaks" });
param.bool("show_har", true, { label: "Show HAR-YZ day bands", group: "HAR-YZ" });
param.bool("show_sd1", true, { label: "Show +-1 SD lines", group: "HAR-YZ" });
param.bool("show_sd2", true, { label: "Show +-2 SD lines", group: "HAR-YZ" });
param.int("har_days", 3, { min: 1, max: 20, label: "Days drawn", group: "HAR-YZ" });
param.time("har_from", "2019-01-01 00:00", { label: "Fit from (Python study data starts 2019-01-02)", group: "HAR-YZ" });
param.int("har_min", 30, { min: 5, max: 5000, label: "Minimum fit rows", group: "HAR-YZ" });
param.color("har_color", "#8d6e63", { label: "Band color", group: "HAR-YZ" });

market.tick_size();
chart.interval_sec();

input("close", ohlcv.close);
input("d1", candles.cells, { interval: "1d", bars: 5000, description: "Closed daily candles for the HAR-YZ fit" });
input("d1_open", candles.cells, { interval: "1d", view: "forming_open", description: "Open of the day holding each bar" });

output("har_sigma", none, overlay, { description: "Today's HAR-YZ sigma_hat (1-SD daily log move)" });

string("piv_text", { max_bytes: 16 });
string("piv_tip", { max_bytes: 128 });
handles.label({ text: "piv_text", size: 9 });
handles.line({ width: 1 });

// ── Handle pools (one id space across kinds; live caps are 1000 per kind, 1500 in total) ──
const MAX_PIVOTS: i32 = 500; // newest pivot labels kept
const MAX_BREAKS: i32 = 300; // newest close breaks kept; each is a line plus a code label
const MAX_HAR_DAYS: i32 = 20; // matches har_days max; five lines per day

function makeLabels(first: i32, count: i32): LabelHandle[] {
  const out: LabelHandle[] = [];
  for (let i = 0; i < count; i += 1) out.push(draw.label(first + i));
  return out;
}
function makeLines(first: i32, count: i32): LineHandle[] {
  const out: LineHandle[] = [];
  for (let i = 0; i < count; i += 1) out.push(draw.line(first + i));
  return out;
}
const pivotLabels = makeLabels(0, MAX_PIVOTS);
const breakTags = makeLabels(MAX_PIVOTS, MAX_BREAKS);
const breakLines = makeLines(MAX_PIVOTS + MAX_BREAKS, MAX_BREAKS);
const harLines = makeLines(MAX_PIVOTS + 2 * MAX_BREAKS, 5 * MAX_HAR_DAYS);
let pivotSerial: i32 = 0;
let breakSerial: i32 = 0;
let harSerial: i32 = 0;
// What each pivot label slot currently shows, so a higher tier on the same pivot redraws it in place.
const slotT = new StaticArray<f64>(MAX_PIVOTS);
const slotSide = new StaticArray<i32>(MAX_PIVOTS);
const slotRank = new StaticArray<i32>(MAX_PIVOTS);

// ── Settings, read once ─────────────────────────────────────────────────────
// Tier rank: 0 = STR, 1 = ITR, 2 = LTR, 3 = XLTR.
const tierShow = new StaticArray<bool>(4);
const tierColor = new StaticArray<i32>(4);
const tierSize = new StaticArray<i32>(4);
let aggressive = false;
let strBars: i32 = 1;
let fastItr = true;
let showBrk = true;
let showBrkCode = false;
let sbColor: i32 = 0;
let chochColor: i32 = 0;
let showHar = true;
let showSd1 = true;
let showSd2 = true;
let harDays: i32 = 3;
let harFrom: f64 = 0.0;
let harMin: i32 = 30;
let harColor: i32 = 0;
let tick: f64 = 0.0;
let intraday = true;

function onStart(): void {
  aggressive = i32(p_mode()) == 1;
  strBars = i32(p_str_bars());
  fastItr = i32(p_itr_confirmation()) == 0;
  tierShow[0] = pb_show_str();
  tierShow[1] = pb_show_itr();
  tierShow[2] = pb_show_ltr();
  tierShow[3] = pb_show_xltr();
  tierColor[0] = fromPacked(p_str_color());
  tierColor[1] = fromPacked(p_itr_color());
  tierColor[2] = fromPacked(p_ltr_color());
  tierColor[3] = fromPacked(p_xltr_color());
  tierSize[0] = i32(p_str_size());
  tierSize[1] = i32(p_itr_size());
  tierSize[2] = i32(p_ltr_size());
  tierSize[3] = i32(p_xltr_size());
  showBrk = pb_show_brk();
  showBrkCode = pb_show_brk_code();
  sbColor = fromPacked(p_sb_color());
  chochColor = fromPacked(p_choch_color());
  showHar = pb_show_har();
  showSd1 = pb_show_sd1();
  showSd2 = pb_show_sd2();
  harDays = i32(p_har_days());
  harFrom = p_har_from();
  harMin = i32(p_har_min());
  harColor = fromPacked(p_har_color());
  tick = p_market_tick_size();
  intraday = p_chart_interval_sec() < 86400.0;
}

// ── Structure state ─────────────────────────────────────────────────────────
const REL_SEED: i32 = 0;
const REL_HH: i32 = 1;
const REL_LH: i32 = 2;
const REL_HL: i32 = 3;
const REL_LL: i32 = 4;

function relName(rel: i32): string {
  if (rel == REL_HH) return "HH";
  if (rel == REL_LH) return "LH";
  if (rel == REL_HL) return "HL";
  if (rel == REL_LL) return "LL";
  return "seed";
}
function relGlyph(rel: i32): string {
  if (rel == REL_HH) return "▽";
  if (rel == REL_LH) return "▼";
  if (rel == REL_HL) return "▲";
  if (rel == REL_LL) return "△";
  return "·";
}
function tierLetter(rank: i32): string {
  if (rank == 1) return "I";
  if (rank == 2) return "L";
  if (rank == 3) return "X";
  return "S";
}
function tierName(rank: i32): string {
  if (rank == 1) return "ITR";
  if (rank == 2) return "LTR";
  if (rank == 3) return "XLTR";
  return "STR";
}
function lanePrefix(rank: i32): string {
  if (rank == 2) return "l";
  if (rank == 3) return "xl";
  return "i";
}

class Level {
  p: f64 = NaN; // NaN = no level yet
  t: f64 = NaN; // pivot time
  ct: f64 = NaN; // confirmation time (the bar the pivot was emitted on)
  rel: i32 = REL_SEED;
  spent: bool = false;
  assign(p: f64, t: f64, ct: f64, rel: i32): void {
    this.p = p;
    this.t = t;
    this.ct = ct;
    this.rel = rel;
    this.spent = false;
  }
  copyFrom(o: Level): void {
    this.assign(o.p, o.t, o.ct, o.rel);
  }
  clear(): void {
    this.p = NaN;
  }
}

// STR candidates: every bar's high and low until broken or aged out (at most 2 x str_bars alive).
const MAX_CAND: i32 = 2 * 50 + 2;
const cSide = new StaticArray<i32>(MAX_CAND);
const cPrice = new StaticArray<f64>(MAX_CAND);
const cTime = new StaticArray<f64>(MAX_CAND);
const cAge = new StaticArray<i32>(MAX_CAND);
let cN: i32 = 0;

let lastConfirmedSide: i32 = 1; // genesis seed: low first
const strHigh = new Level();
const strLow = new Level();
let lastItrSide: i32 = 0;
const itrHigh = new Level();
const itrLow = new Level();
let lastLtrSide: i32 = 0;
const ltrHigh = new Level();
const ltrLow = new Level();
let lastXltrSide: i32 = 0;
const xltrHigh = new Level();
const xltrLow = new Level();
// Fast confirmation: per side, the most extreme STR confirmed at or after the last opposite ITR's confirmation.
// Copies (not references to strHigh/strLow, which are reassigned in place); NaN price = none.
const awaitedHigh = new Level();
const awaitedLow = new Level();

function relationOf(side: i32, price: f64, prev: Level): i32 {
  if (isNaN(prev.p)) return REL_SEED;
  if (side == 1) return price > prev.p ? REL_HH : REL_LH;
  return price > prev.p ? REL_HL : REL_LL;
}

// Slot for a new pivot label: the slot already showing this pivot when the new tier outranks it,
// -1 when a higher-or-equal tier already shows it, else the next recycled slot.
function pivotSlot(rank: i32, side: i32, t: f64): i32 {
  const n = pivotSerial < MAX_PIVOTS ? pivotSerial : MAX_PIVOTS;
  for (let j: i32 = 1; j <= n; j += 1) {
    const k = (pivotSerial - j) % MAX_PIVOTS;
    if (slotT[k] == t && slotSide[k] == side) return slotRank[k] < rank ? k : -1;
  }
  const k = pivotSerial % MAX_PIVOTS;
  pivotSerial += 1;
  return k;
}

function drawPivot(rank: i32, side: i32, p: f64, t: f64, rel: i32): void {
  if (!tierShow[rank]) return;
  const k = pivotSlot(rank, side, t);
  if (k < 0) return;
  slotT[k] = t;
  slotSide[k] = side;
  slotRank[k] = rank;
  const lb = pivotLabels[k];
  // Recycle the slot: delete first so the new pivot starts from the declared defaults.
  lb.delete();
  sb_clear();
  if (side == 1) {
    sb_text(tierLetter(rank));
    sb_text("\n");
    sb_text(relGlyph(rel));
  } else {
    sb_text(relGlyph(rel));
    sb_text("\n");
    sb_text(tierLetter(rank));
  }
  lb.set(t, p).text(str_piv_text_sb).style(LabelStyle.Plain)
    .valign(side == 1 ? VALIGN_BOTTOM : VALIGN_TOP)
    .size(tierSize[rank]).color(tierColor[rank]);
  sb_clear();
  sb_text(tierName(rank));
  sb_text(" ");
  sb_text(relName(rel));
  sb_text(" ");
  sb_price(p, tick);
  sb_text("\npivot ");
  sb_time(t, "yyyy-MM-dd HH:mm", 0);
  sb_text("\nconfirmed ");
  sb_time(bar.time(), "yyyy-MM-dd HH:mm", 0);
  lb.tooltip(str_piv_tip_sb);
}

// Break code as in structure_breaks._break_code: a high breaks as choch unless it was HH/seed,
// a low breaks as choch when it was HL/seed.
function drawBreak(rank: i32, side: i32, lvl: Level): void {
  const choch = side == 1 ? !(lvl.rel == REL_HH || lvl.rel == REL_SEED) : (lvl.rel == REL_HL || lvl.rel == REL_SEED);
  const col = choch ? chochColor : sbColor;
  const k = breakSerial % MAX_BREAKS;
  breakSerial += 1;
  const ln = breakLines[k];
  const tag = breakTags[k];
  ln.delete();
  tag.delete();
  ln.set(lvl.t, lvl.p, bar.time(), lvl.p).color(col).style(LineStyle.Solid).width(f64(rank));
  if (!showBrkCode) return;
  sb_clear();
  sb_text(lanePrefix(rank));
  sb_text(choch ? "choch" : "sb");
  tag.set(bar.time(), lvl.p).text(str_piv_text_sb).style(LabelStyle.Plain)
    .valign(side == 1 ? VALIGN_BOTTOM : VALIGN_TOP).size(8 + rank).color(col);
}

// One close break per lane per bar, high checked first; an unbroken-through level stays live.
// Returns the break direction: 1 = close above the high, -1 = close below the low, 0 = none.
function checkLane(rank: i32, hi: Level, lo: Level): i32 {
  const close = bar.close();
  const show = showBrk && tierShow[rank];
  if (!isNaN(hi.p) && !hi.spent && close > hi.p) {
    hi.spent = true;
    if (show) drawBreak(rank, 1, hi);
    return 1;
  }
  if (!isNaN(lo.p) && !lo.spent && close < lo.p) {
    lo.spent = true;
    if (show) drawBreak(rank, -1, lo);
    return -1;
  }
  return 0;
}

// Accepts an ITR (standard or fast) confirmed on this bar, as pivot_event._accept_itr:
// relation vs the previous same-side ITR, LTR then XLTR cascade, then the opposite side's awaited reset.
// A same-side pivot that fails to exceed the previous one confirms that previous one one tier up.
function acceptItr(side: i32, p: f64, t: f64): void {
  const ct = bar.time();
  const itrPrev = side == 1 ? itrHigh : itrLow;
  const itrRel = relationOf(side, p, itrPrev);
  drawPivot(1, side, p, t, itrRel);
  const ltrOk = !isNaN(itrPrev.p) && (side == 1 ? p < itrPrev.p : p > itrPrev.p) && lastLtrSide != side;
  if (ltrOk) {
    const ltrPrev = side == 1 ? ltrHigh : ltrLow;
    const ltrRel = relationOf(side, itrPrev.p, ltrPrev);
    drawPivot(2, side, itrPrev.p, itrPrev.t, ltrRel);
    const xltrOk = !isNaN(ltrPrev.p) && (side == 1 ? itrPrev.p < ltrPrev.p : itrPrev.p > ltrPrev.p) && lastXltrSide != side;
    if (xltrOk) {
      const xltrPrev = side == 1 ? xltrHigh : xltrLow;
      const xltrRel = relationOf(side, ltrPrev.p, xltrPrev);
      drawPivot(3, side, ltrPrev.p, ltrPrev.t, xltrRel);
      xltrPrev.assign(ltrPrev.p, ltrPrev.t, ct, xltrRel);
      lastXltrSide = side;
    }
    ltrPrev.assign(itrPrev.p, itrPrev.t, ct, ltrRel);
    lastLtrSide = side;
  }
  itrPrev.assign(p, t, ct, itrRel);
  lastItrSide = side;
  // The opposite side's wait restarts at this ITR; keep an opposite STR already confirmed on this bar.
  const oppStr = side == 1 ? strLow : strHigh;
  const aw = side == 1 ? awaitedLow : awaitedHigh;
  if (!isNaN(oppStr.p) && oppStr.ct >= ct) aw.copyFrom(oppStr);
  else aw.clear();
}

// Records a newly confirmed STR, as pivot_event._remember_str_event.
function rememberStr(side: i32, p: f64, t: f64, rel: i32): void {
  const ct = bar.time();
  const oppItr = side == 1 ? itrLow : itrHigh;
  if (!isNaN(oppItr.p) && ct >= oppItr.ct) {
    const aw = side == 1 ? awaitedHigh : awaitedLow;
    if (isNaN(aw.p) || (side == 1 ? p > aw.p : p < aw.p)) aw.assign(p, t, ct, rel);
  }
  (side == 1 ? strHigh : strLow).assign(p, t, ct, rel);
}

// Fast confirmation on an ITR-lane close break, as pivot_event.confirm_itr_on_break.
// target: the ITR side to confirm (a break up confirms a low, a break down confirms a high).
function confirmItrOnBreak(target: i32): void {
  if (lastItrSide != -target) return;
  const aw = target == 1 ? awaitedHigh : awaitedLow;
  const opp = target == 1 ? itrLow : itrHigh;
  if (isNaN(aw.p) || isNaN(opp.p)) return;
  if (!(opp.ct <= aw.ct && aw.ct <= bar.time())) return;
  acceptItr(target, aw.p, aw.t);
}

function stepStructure(): void {
  const o = bar.open();
  const h = bar.high();
  const l = bar.low();
  const c = bar.close();
  const t = bar.time();
  const bodyHigh = Math.max(o, c);
  const bodyLow = Math.min(o, c);
  const expected: i32 = lastConfirmedSide == 1 ? -1 : 1;
  let selP: f64 = NaN;
  let selT: f64 = NaN;

  // Age the pool in place, keeping order; aged-out candidates leave, only the expected side's extreme confirms.
  let w: i32 = 0;
  for (let i: i32 = 0; i < cN; i += 1) {
    const s = cSide[i];
    const p = cPrice[i];
    const broken = s == 1 ? (aggressive ? h > p : bodyHigh > p) : (aggressive ? l < p : bodyLow < p);
    if (broken) continue;
    const age = cAge[i] + 1;
    if (age >= strBars) {
      if (s == expected && (isNaN(selP) || (s == 1 ? p > selP : p < selP))) {
        selP = p;
        selT = cTime[i];
      }
    } else {
      cSide[w] = s;
      cPrice[w] = p;
      cTime[w] = cTime[i];
      cAge[w] = age;
      w += 1;
    }
  }
  cN = w;

  if (!isNaN(selP)) {
    const side = expected;
    const strPrev = side == 1 ? strHigh : strLow;
    const strRel = relationOf(side, selP, strPrev);
    drawPivot(0, side, selP, selT, strRel);
    // Standard confirmation (both modes): this STR failed to exceed the previous same-side STR.
    const itrOk = !isNaN(strPrev.p) && (side == 1 ? selP < strPrev.p : selP > strPrev.p) && lastItrSide != side;
    if (itrOk) acceptItr(side, strPrev.p, strPrev.t);
    rememberStr(side, selP, selT, strRel);
    lastConfirmedSide = side;
  }

  cSide[cN] = 1;
  cPrice[cN] = h;
  cTime[cN] = t;
  cAge[cN] = 0;
  cN += 1;
  cSide[cN] = -1;
  cPrice[cN] = l;
  cTime[cN] = t;
  cAge[cN] = 0;
  cN += 1;

  // All lanes break against the levels as they stood before any fast ITR (as reducer.step);
  // a fast ITR and its LTR/XLTR cascade are registered afterwards, live from the next bar.
  const itrBreak = checkLane(1, itrHigh, itrLow);
  checkLane(2, ltrHigh, ltrLow);
  checkLane(3, xltrHigh, xltrLow);
  if (fastItr && itrBreak != 0) confirmItrOnBreak(-itrBreak);
}

// ── HAR-YZ, one closed daily candle at a time ───────────────────────────────
const YZ_K: f64 = 0.34 / 2.34;
let harPrevClose: f64 = NaN;
const lv = new StaticArray<f64>(22); // newest 22 daily log variances, oldest first
let lvN: i32 = 0;
const xtx = new StaticArray<f64>(16);
const xty = new StaticArray<f64>(4);
let yty: f64 = 0.0;
let nFit: i32 = 0;
let hasX = false;
const prevX = new StaticArray<f64>(3);
const solveA = new StaticArray<f64>(16);
const solveB = new StaticArray<f64>(4);

// Solves xtx * b = xty into solveB (Gaussian elimination, partial pivoting). False when singular.
function solveNormal(): bool {
  for (let i = 0; i < 16; i += 1) solveA[i] = xtx[i];
  for (let i = 0; i < 4; i += 1) solveB[i] = xty[i];
  for (let col = 0; col < 4; col += 1) {
    let piv = col;
    for (let r = col + 1; r < 4; r += 1) {
      if (Math.abs(solveA[r * 4 + col]) > Math.abs(solveA[piv * 4 + col])) piv = r;
    }
    if (Math.abs(solveA[piv * 4 + col]) < 1e-300) return false;
    if (piv != col) {
      for (let j = 0; j < 4; j += 1) {
        const tmp = solveA[col * 4 + j];
        solveA[col * 4 + j] = solveA[piv * 4 + j];
        solveA[piv * 4 + j] = tmp;
      }
      const tb = solveB[col];
      solveB[col] = solveB[piv];
      solveB[piv] = tb;
    }
    for (let r = 0; r < 4; r += 1) {
      if (r == col) continue;
      const f = solveA[r * 4 + col] / solveA[col * 4 + col];
      if (f == 0.0) continue;
      for (let j = col; j < 4; j += 1) solveA[r * 4 + j] -= f * solveA[col * 4 + j];
      solveB[r] -= f * solveB[col];
    }
  }
  for (let i = 0; i < 4; i += 1) solveB[i] /= solveA[i * 4 + i];
  return true;
}

// Returns the forecast for the NEXT day, known at this daily close (NaN until the fit is ready).
function harStep(tOpen: f64, open: f64, high: f64, low: f64, close: f64): f64 {
  let sigmaNext: f64 = NaN;
  if (tOpen < harFrom) return sigmaNext;
  if (!isNaN(harPrevClose)) {
    const lo = Math.log(open);
    const lh = Math.log(high);
    const ll = Math.log(low);
    const lc = Math.log(close);
    const overnight = lo - Math.log(harPrevClose);
    const oc = lc - lo;
    const rs = (lh - lc) * (lh - lo) + (ll - lc) * (ll - lo);
    const v = overnight * overnight + YZ_K * oc * oc + (1.0 - YZ_K) * rs;
    if (v > 0.0) {
      const y = Math.log(v);
      // Training pair: features at the previous close -> today's log variance.
      if (hasX) {
        const z0 = 1.0;
        const z1 = prevX[0];
        const z2 = prevX[1];
        const z3 = prevX[2];
        for (let i = 0; i < 4; i += 1) {
          const zi = i == 0 ? z0 : i == 1 ? z1 : i == 2 ? z2 : z3;
          xty[i] += zi * y;
          for (let j = 0; j < 4; j += 1) {
            const zj = j == 0 ? z0 : j == 1 ? z1 : j == 2 ? z2 : z3;
            xtx[i * 4 + j] += zi * zj;
          }
        }
        yty += y * y;
        nFit += 1;
      }
      if (lvN == 22) {
        for (let i = 0; i < 21; i += 1) lv[i] = lv[i + 1];
        lv[21] = y;
      } else {
        lv[lvN] = y;
        lvN += 1;
      }
      if (lvN == 22) {
        let m5 = 0.0;
        for (let i = 17; i < 22; i += 1) m5 += lv[i];
        let m22 = 0.0;
        for (let i = 0; i < 22; i += 1) m22 += lv[i];
        const x0 = y;
        const x1 = m5 / 5.0;
        const x2 = m22 / 22.0;
        if (nFit >= harMin && solveNormal()) {
          let bxy = 0.0;
          for (let i = 0; i < 4; i += 1) bxy += solveB[i] * xty[i];
          const s2 = (yty - bxy) / f64(nFit - 4);
          const mu = solveB[0] + solveB[1] * x0 + solveB[2] * x1 + solveB[3] * x2;
          sigmaNext = Math.sqrt(Math.exp(mu + s2 / 2.0));
        }
        prevX[0] = x0;
        prevX[1] = x1;
        prevX[2] = x2;
        hasX = true;
      } else {
        hasX = false;
      }
    }
  }
  harPrevClose = close;
  return sigmaNext;
}

let lastSigma: f64 = NaN; // forecast made at the newest closed daily candle
let daySigma: f64 = NaN; // forecast in use for the chart bar's day
let prevDayStart: f64 = NaN;

function stepHar(): void {
  // Closed daily candles: the backlog on the first bar, then each one on the bar it closes with.
  const n = in_d1_cells();
  if (n > 0) {
    const cells = in_d1_view();
    for (let i = 0; i + 5 < n; i += 6) {
      lastSigma = harStep(bar.time() + cells[i] / 1000.0, cells[i + 1], cells[i + 2], cells[i + 3], cells[i + 4]);
    }
  }
  if (in_d1_open_cells() < 2) return;
  const ov = in_d1_open_view();
  const dayStart = bar.time() + ov[0] / 1000.0;
  const dayOpen = ov[1];
  if (dayStart == prevDayStart) return;
  // First chart bar of a new day: yesterday's finished forecast and today's open.
  const firstSeen = isNaN(prevDayStart);
  prevDayStart = dayStart;
  daySigma = lastSigma;
  if (firstSeen || !showHar || !intraday || isNaN(daySigma) || isNaN(dayOpen)) return;
  const dayEnd = dayStart + 86400.0;
  const base = (harSerial % harDays) * 5;
  harSerial += 1;
  for (let k = -2; k <= 2; k += 1) {
    const ln = harLines[base + k + 2];
    const level = dayOpen * Math.exp(f64(k) * daySigma);
    ln.delete();
    if ((k == 1 || k == -1) && !showSd1) continue;
    if ((k == 2 || k == -2) && !showSd2) continue;
    ln.set(dayStart, level, dayEnd, level).color(harColor)
      .style(k == 0 ? LineStyle.Solid : (k == 1 || k == -1) ? LineStyle.Dashed : LineStyle.Dotted)
      .width(k == 0 ? 2.0 : 1.0);
  }
}

function onBar(): void {
  stepHar();
  out_har_sigma(daySigma);
  if (!bar.isLast()) stepStructure();
}
