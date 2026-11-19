//@lang=wrun-ts
// 3TF ICT pivots structure (simple): wrun port of pinescript/3TF-ICT-pivots/3tf-ict-pivots-sim.pine.
// Port of the Layer 2 structure reducer (src/smc/pivot_event.py + structure_breaks.py).
// STR: a candle high/low that survives `str_bars` later candles (alternating sides, low first).
// ITR: compresses confirmed STR extremes. LTR: compresses confirmed ITR extremes.
// Relations HH/LH/HL/LL compare each tier pivot to the previous same-side pivot of that tier.
// Close breaks: one per lane per bar, drawn as a line from the pivot to the break bar (ITR dashed, LTR solid).
// State advances only on closed bars (Pine's barstate.isconfirmed): the forming bar (bar.isLast()) is skipped,
// and the chart evaluates it once more as a closed bar when it closes.
// HAR-YZ day bands port src/quant/har_yz.py: daily Yang-Zhang log variance, expanding OLS on its 1 / 5 / 22-day means
//   (running normal-equation sums, one training pair per daily close), sigma_hat = tomorrow's 1D 1-SD log move.
//   Drawn on intraday charts for the last few days: day open and open x exp(+-1 / +-2 sigma_hat).
//   The fit reads up to 5000 closed daily candles from a stream, so it does not depend on the chart's loaded history.
// Pivots run on the chart timeframe (use a 1H chart); the HAR-YZ forecast always comes from 1D candles.

param.choice("mode", ["conservative", "aggressive"], "conservative", { label: "STR break mode" });
param.int("str_bars", 2, { min: 1, max: 50, label: "STR survival bars" });
param.bool("show_itr", true, { label: "Show ITR pivots" });
param.bool("show_ltr", true, { label: "Show LTR pivots" });
param.bool("show_brk", true, { label: "Show close-break lines" });
param.bool("show_text", true, { label: "Show HH/LH/HL/LL text" });
param.color("itr_color", "#546e7a", { label: "ITR color" });
param.color("ltr_color", "#ef6c00", { label: "LTR color" });
param.int("itr_size", 8, { min: 6, max: 64, label: "ITR triangle size (px)" });
param.int("ltr_size", 11, { min: 6, max: 64, label: "LTR triangle size (px)" });
param.int("itr_text_size", 9, { min: 6, max: 64, label: "ITR text size (px)" });
param.int("ltr_text_size", 10, { min: 6, max: 64, label: "LTR text size (px)" });
param.bool("show_har", true, { label: "Show HAR-YZ day bands", group: "HAR-YZ" });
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
const MAX_PIVOTS: i32 = 400; // newest pivots kept; each is a triangle label plus a text label
const MAX_BREAKS: i32 = 400; // newest close-break lines kept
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
const marks = makeLabels(0, MAX_PIVOTS);
const tags = makeLabels(MAX_PIVOTS, MAX_PIVOTS);
const breakLines = makeLines(2 * MAX_PIVOTS, MAX_BREAKS);
const harLines = makeLines(2 * MAX_PIVOTS + MAX_BREAKS, 5 * MAX_HAR_DAYS);
let pivotSerial: i32 = 0;
let breakSerial: i32 = 0;
let harSerial: i32 = 0;

// ── Settings, read once ─────────────────────────────────────────────────────
let aggressive = false;
let strBars: i32 = 2;
let showItr = true;
let showLtr = true;
let showBrk = true;
let showText = true;
let itrColor: i32 = 0;
let ltrColor: i32 = 0;
let itrSize: i32 = 8;
let ltrSize: i32 = 11;
let itrTextSize: i32 = 9;
let ltrTextSize: i32 = 10;
let showHar = true;
let harDays: i32 = 3;
let harFrom: f64 = 0.0;
let harMin: i32 = 30;
let harColor: i32 = 0;
let tick: f64 = 0.0;
let intraday = true;

function onStart(): void {
  aggressive = i32(p_mode()) == 1;
  strBars = i32(p_str_bars());
  showItr = pb_show_itr();
  showLtr = pb_show_ltr();
  showBrk = pb_show_brk();
  showText = pb_show_text();
  itrColor = i32(p_itr_color());
  ltrColor = i32(p_ltr_color());
  itrSize = i32(p_itr_size());
  ltrSize = i32(p_ltr_size());
  itrTextSize = i32(p_itr_text_size());
  ltrTextSize = i32(p_ltr_text_size());
  showHar = pb_show_har();
  harDays = i32(p_har_days());
  harFrom = p_har_from();
  harMin = i32(p_har_min());
  harColor = i32(p_har_color());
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

class Level {
  p: f64 = NaN; // NaN = no level yet
  t: f64 = NaN;
  rel: i32 = REL_SEED;
  spent: bool = false;
  assign(p: f64, t: f64, rel: i32): void {
    this.p = p;
    this.t = t;
    this.rel = rel;
    this.spent = false;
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
let strHiP: f64 = NaN;
let strHiT: f64 = NaN;
let strLoP: f64 = NaN;
let strLoT: f64 = NaN;
let lastItrSide: i32 = 0;
const itrHigh = new Level();
const itrLow = new Level();
let lastLtrSide: i32 = 0;
const ltrHigh = new Level();
const ltrLow = new Level();

function relationOf(side: i32, price: f64, prev: Level): i32 {
  if (isNaN(prev.p)) return REL_SEED;
  if (side == 1) return price > prev.p ? REL_HH : REL_LH;
  return price > prev.p ? REL_HL : REL_LL;
}

function buildTip(isLtr: bool, p: f64, t: f64, rel: i32): void {
  sb_clear();
  sb_text(isLtr ? "LTR " : "ITR ");
  sb_text(relName(rel));
  sb_text(" ");
  sb_price(p, tick);
  sb_text("\npivot ");
  sb_time(t, "yyyy-MM-dd HH:mm", 0);
  sb_text("\nconfirmed ");
  sb_time(bar.time(), "yyyy-MM-dd HH:mm", 0);
}

function drawPivot(isLtr: bool, side: i32, p: f64, t: f64, rel: i32, col: i32): void {
  const k = pivotSerial % MAX_PIVOTS;
  pivotSerial += 1;
  const mark = marks[k];
  const tag = tags[k];
  // Recycle the slot: delete first so the new pivot starts from the declared defaults.
  mark.delete();
  tag.delete();
  buildTip(isLtr, p, t, rel);
  mark.set(t, p).mark().style(LabelStyle.Emblem)
    .emblem(side == 1 ? Emblem.TriangleDown : Emblem.TriangleUp)
    .size(isLtr ? ltrSize : itrSize).color(col).emblemColor(col)
    .tooltip(str_piv_tip_sb);
  if (!showText) return;
  // LTR pivots always sit on an earlier ITR pivot; blank lines push the LTR text clear of the ITR text.
  sb_clear();
  if (isLtr && side != 1) sb_text("\n\n");
  sb_text(relName(rel));
  if (isLtr && side == 1) sb_text("\n\n");
  tag.set(t, p).text(str_piv_text_sb).style(LabelStyle.Plain)
    .valign(side == 1 ? VALIGN_BOTTOM : VALIGN_TOP)
    .size(isLtr ? ltrTextSize : itrTextSize).color(col)
    .fontWeight(isLtr ? FontWeight.Bold : FontWeight.Normal);
  buildTip(isLtr, p, t, rel);
  tag.tooltip(str_piv_tip_sb);
}

function drawBreak(isLtr: bool, lvl: Level, col: i32): void {
  const ln = breakLines[breakSerial % MAX_BREAKS];
  breakSerial += 1;
  ln.delete();
  ln.set(lvl.t, lvl.p, bar.time(), lvl.p).color(col)
    .style(isLtr ? LineStyle.Solid : LineStyle.Dashed).width(1.0);
}

// One close break per lane per bar, high checked first; an unbroken-through level stays live.
function checkLane(isLtr: bool, hi: Level, lo: Level, col: i32, show: bool): void {
  const close = bar.close();
  if (!isNaN(hi.p) && !hi.spent && close > hi.p) {
    hi.spent = true;
    if (show) drawBreak(isLtr, hi, col);
    return;
  }
  if (!isNaN(lo.p) && !lo.spent && close < lo.p) {
    lo.spent = true;
    if (show) drawBreak(isLtr, lo, col);
  }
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
    const prevP = side == 1 ? strHiP : strLoP;
    const prevT = side == 1 ? strHiT : strLoT;
    const itrOk = !isNaN(prevP) && (side == 1 ? selP < prevP : selP > prevP) && lastItrSide != side;
    if (itrOk) {
      const itrPrev = side == 1 ? itrHigh : itrLow;
      const itrRel = relationOf(side, prevP, itrPrev);
      if (showItr) drawPivot(false, side, prevP, prevT, itrRel, itrColor);
      const ltrOk = !isNaN(itrPrev.p) && (side == 1 ? prevP < itrPrev.p : prevP > itrPrev.p) && lastLtrSide != side;
      if (ltrOk) {
        const ltrPrev = side == 1 ? ltrHigh : ltrLow;
        const ltrRel = relationOf(side, itrPrev.p, ltrPrev);
        if (showLtr) drawPivot(true, side, itrPrev.p, itrPrev.t, ltrRel, ltrColor);
        ltrPrev.assign(itrPrev.p, itrPrev.t, ltrRel);
        lastLtrSide = side;
      }
      itrPrev.assign(prevP, prevT, itrRel);
      lastItrSide = side;
    }
    if (side == 1) {
      strHiP = selP;
      strHiT = selT;
    } else {
      strLoP = selP;
      strLoT = selT;
    }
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

  checkLane(false, itrHigh, itrLow, itrColor, showBrk && showItr);
  checkLane(true, ltrHigh, ltrLow, ltrColor, showBrk && showLtr);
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
