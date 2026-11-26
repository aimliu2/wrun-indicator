//@lang=wrun-ts
// Fractional CUSUM Regime Filter.
// The calculation timeframe is folded from the chart's own bars with a Resampler:
// wait-for-close reads only closed calc-TF bars; off, it adds the forming bar as a trial step.
warmup({ min: 150 });

param.choice("calc_tf", ["chart", "5m", "15m", "30m", "1h", "4h", "1D", "1W"], "chart", { label: "Calculation Timeframe", group: "Timeframe", hint: "Timeframe the whole filter is calculated on. chart = chart timeframe. Must be equal to or higher than the chart timeframe." });
param.bool("wait_close", true, { label: "Wait for Timeframe Bar Close", group: "Timeframe", hint: "When the calculation timeframe is higher than the chart, only use completed higher-timeframe bars. Prevents the baseline, bands and signals from repainting." });
param.number("ffd_d", 0.5, { min: 0.01, max: 0.99, step: 0.01, label: "Fractional Differentiation Degree (d)", group: "Fractional Differentiation", hint: "Real-valued differentiation order. Lower values retain more historical memory; higher values approach first-difference." });
param.int("ffd_length", 30, { min: 5, max: 200, label: "Fractional Differentiation Window Length", group: "Fractional Differentiation", hint: "Number of historical bars to accumulate memory weights." });
param.int("cusum_period", 20, { min: 2, max: 500, label: "CUSUM Volatility Period", group: "CUSUM Baseline", hint: "Lookback period to estimate rolling volatility of the smoothed series." });
param.number("cusum_drift", 0.5, { min: 0.0, max: 5.0, step: 0.1, label: "CUSUM Drift Multiplier", group: "CUSUM Baseline", hint: "Drift parameter (k) to filter out noise. High values require stronger movement to trigger a baseline shift." });
param.number("cusum_threshold", 5.0, { min: 0.1, max: 10.0, step: 0.1, label: "CUSUM Threshold Multiplier", group: "CUSUM Baseline", hint: "Threshold parameter (h) in standard deviations. When cumulative deviation exceeds this, baseline shifts." });
param.int("percentile_lookback", 100, { min: 20, max: 500, label: "Percentile Lookback Period", group: "Percentile Bands" });
param.number("inner_percentile", 68.0, { min: 50.0, max: 99.0, step: 1.0, label: "Inner Percentile", group: "Percentile Bands" });
param.number("outer_percentile", 95.0, { min: 50.0, max: 99.9, step: 1.0, label: "Outer Percentile", group: "Percentile Bands" });
param.bool("show_inner_bands", true, { label: "Show Inner Percentile Bands", group: "Display" });
param.bool("show_outer_bands", true, { label: "Show Outer Percentile Bands", group: "Display" });
param.bool("color_code_baseline", true, { label: "Color Code Baseline", group: "Display" });
param.bool("show_signals", true, { label: "Show Signals", group: "Display" });
param.color("bull_color", "#089981", { label: "Bullish Color", group: "Display" });
param.color("bear_color", "#880e4f", { label: "Bearish Color", group: "Display" });
param.color("neutral_color", "#787b86", { label: "Neutral Color", group: "Display" });

input("close", ohlcv.close);
input("trade_date", time.trade_date);
chart.interval_sec();

// Colour ladders: 0 bear, 1 neutral, 2 bull, 3 white (baseline with colour coding off).
output("baseline_ink", none, overlay);
output("band_ink", none, overlay);
output("bull_fill", none, overlay);
output("bear_fill", none, overlay);
output("inner_fill_opacity", none, overlay);
output("outer_fill_opacity", none, overlay);
output("cusum_baseline", line, overlay, { color_by: "baseline_ink", colors: ["@bear_color", "@neutral_color", "@bull_color", "#ffffff"], width: 1 });
output("upper_inner_band", line, overlay, { color_by: "band_ink", colors: ["@bear_color", "@neutral_color", "@bull_color"], opacity: 0.2, width: 1 });
output("upper_outer_band", line, overlay, { color_by: "band_ink", colors: ["@bear_color", "@neutral_color", "@bull_color"], opacity: 0.3, width: 1 });
output("lower_inner_band", line, overlay, { color_by: "band_ink", colors: ["@bear_color", "@neutral_color", "@bull_color"], opacity: 0.2, width: 1 });
output("lower_outer_band", line, overlay, { color_by: "band_ink", colors: ["@bear_color", "@neutral_color", "@bull_color"], opacity: 0.3, width: 1 });
// Pine's gradient fills have no wrun equivalent; each becomes one flat opacity.
fill("upper_inner_band", "cusum_baseline", { color_packed_by: "bull_fill", opacity_by: "inner_fill_opacity" });
fill("cusum_baseline", "lower_inner_band", { color_packed_by: "bear_fill", opacity_by: "inner_fill_opacity" });
fill("upper_outer_band", "upper_inner_band", { color_packed_by: "bull_fill", opacity_by: "outer_fill_opacity" });
fill("lower_inner_band", "lower_outer_band", { color_packed_by: "bear_fill", opacity_by: "outer_fill_opacity" });

output("buy_y", none, overlay);
output("buy_on", none, overlay);
output("sell_y", none, overlay);
output("sell_on", none, overlay);
// Glyph-only signal marks; no BUY/SELL text labels.
render.shape("buy_mark", { output: "buy_y", shape: "char", char: "◭", where: "buy_on", color: "@bull_color", location: "below_bar", width: 10 });
render.shape("sell_mark", { output: "sell_y", shape: "char", char: "⧨", where: "sell_on", color: "@bear_color", location: "above_bar", width: 10 });

const trend_up_gate = output("trend_up_gate", none, overlay);
const trend_down_gate = output("trend_down_gate", none, overlay);
alert("trend_up_alert", { when: trend_up_gate, message: "Range Matrix: Bullish regime detected", description: "Trend Up" });
alert("trend_down_alert", { when: trend_down_gate, message: "Range Matrix: Bearish regime detected", description: "Trend Down" });

// ── Settings, read once ─────────────────────────────────────────────────────
const MAX_FFD: i32 = 200;
const MAX_VOL: i32 = 500;
const MAX_PCT: i32 = 500;
// Seconds per calc_tf choice; index 0 (chart) is resolved in onStart().
const TF_SEC: StaticArray<f64> = [0.0, 300.0, 900.0, 1800.0, 3600.0, 14400.0, 86400.0, 604800.0];

let ffd_length: i32 = 30;
let cusum_period: i32 = 20;
let cusum_drift = 0.5;
let cusum_threshold = 5.0;
let percentile_lookback: i32 = 100;
let inner_percentile = 68.0;
let outer_percentile = 95.0;
let show_inner_bands = true;
let show_outer_bands = true;
let color_code_baseline = true;
let show_signals = true;

// FFD weights depend only on d and the window: built once.
const ffd_weights = new StaticArray<f64>(MAX_FFD);
let ffd_weight_sum = 0.0;
const pct_values = new StaticArray<f64>(MAX_PCT);
const pct_scratch = new StaticArray<f64>(MAX_PCT);

// ── Filter state on the calculation timeframe ───────────────────────────────
class Ring {
  data: StaticArray<f64>;
  cap: i32;
  head: i32 = 0;
  count: i32 = 0;
  constructor(cap: i32) {
    this.cap = cap;
    this.data = new StaticArray<f64>(cap);
  }
  push(v: f64): void {
    this.data[this.head] = v;
    this.head = (this.head + 1) % this.cap;
    if (this.count < this.cap) this.count += 1;
  }
  // ago(0) is the newest value; NaN past what has been pushed.
  ago(n: i32): f64 {
    if (n >= this.count) return NaN;
    let i = this.head - 1 - n;
    if (i < 0) i += this.cap;
    return this.data[i];
  }
  copyFrom(o: Ring): void {
    for (let i = 0; i < this.cap; i += 1) this.data[i] = o.data[i];
    this.head = o.head;
    this.count = o.count;
  }
}

class FilterState {
  closes: Ring = new Ring(MAX_FFD);
  deltas: Ring = new Ring(MAX_VOL);
  deviations: Ring = new Ring(MAX_PCT);
  ffd_prev: f64 = NaN;
  baseline: f64 = NaN;
  s_pos: f64 = 0.0;
  s_neg: f64 = 0.0;
  trend: f64 = 0.0;
  inner: f64 = NaN;
  outer: f64 = NaN;

  copyFrom(o: FilterState): void {
    this.closes.copyFrom(o.closes);
    this.deltas.copyFrom(o.deltas);
    this.deviations.copyFrom(o.deviations);
    this.ffd_prev = o.ffd_prev;
    this.baseline = o.baseline;
    this.s_pos = o.s_pos;
    this.s_neg = o.s_neg;
    this.trend = o.trend;
    this.inner = o.inner;
    this.outer = o.outer;
  }

  // Pine's ta.stdev: population deviation over the last cusum_period values.
  volatility(): f64 {
    if (this.deltas.count < cusum_period) return NaN;
    let sum = 0.0;
    for (let i = 0; i < cusum_period; i += 1) sum += this.deltas.ago(i);
    const mean = sum / f64(cusum_period);
    let sq = 0.0;
    for (let i = 0; i < cusum_period; i += 1) {
      const d = this.deltas.ago(i) - mean;
      sq += d * d;
    }
    return Math.sqrt(sq / f64(cusum_period));
  }

  percentile(pct: f64): f64 {
    if (this.deviations.count < percentile_lookback) return NaN;
    for (let i = 0; i < percentile_lookback; i += 1) pct_values[i] = this.deviations.ago(i);
    return stats.percentileLinearInterpolation(pct_values, percentile_lookback, pct, pct_scratch);
  }

  // One closed bar of the calculation timeframe.
  step(price: f64): void {
    this.closes.push(price);
    let ffd = 0.0;
    for (let k = 0; k < ffd_length; k += 1) {
      const c = this.closes.ago(k);
      ffd += ffd_weights[k] * (isNaN(c) ? price : c);
    }
    if (!isNaN(this.ffd_prev)) this.deltas.push(ffd - this.ffd_prev);
    this.ffd_prev = ffd;

    const vol = this.volatility();
    const vol_adj = isNaN(vol) || vol == 0.0 ? 1e-8 : vol;

    let triggered = false;
    if (isNaN(this.baseline)) {
      this.baseline = price;
      triggered = true;
    }
    const baseline_ffd = this.baseline * ffd_weight_sum;
    if (!isNaN(vol)) {
      this.s_pos = Math.max(0.0, this.s_pos + (ffd - baseline_ffd) / vol_adj - cusum_drift);
      this.s_neg = Math.max(0.0, this.s_neg + (baseline_ffd - ffd) / vol_adj - cusum_drift);
      if (this.s_pos > cusum_threshold || this.s_neg > cusum_threshold) {
        this.trend = this.s_pos > cusum_threshold ? 1.0 : -1.0;
        this.baseline = price;
        this.s_pos = 0.0;
        this.s_neg = 0.0;
        triggered = true;
      }
    }

    this.deviations.push(Math.abs(price - this.baseline));
    const inner = this.percentile(inner_percentile);
    const outer = this.percentile(outer_percentile);
    if (triggered || isNaN(this.inner)) {
      this.inner = inner;
      this.outer = outer;
    }
  }
}

let at_chart = true;
let resampler = new Resampler(tf.CHART, true);
const committed = new FilterState();
const trial = new FilterState();
let previous_trend: f64 = NaN;

function onStart(): void {
  const tf_index = i32(p_calc_tf());
  const chart_sec = p_chart_interval_sec();
  const calc_sec = tf_index == 0 ? chart_sec : TF_SEC[tf_index];
  if (calc_sec < chart_sec) abort("Calculation Timeframe must be equal to or higher than the chart timeframe.");
  // Equal to the chart: step every chart bar directly, as Pine does without request.security lag.
  at_chart = calc_sec == chart_sec;
  if (!at_chart) resampler = new Resampler(tf_index, pb_wait_close());

  ffd_length = i32(p_ffd_length());
  cusum_period = i32(p_cusum_period());
  cusum_drift = p_cusum_drift();
  cusum_threshold = p_cusum_threshold();
  percentile_lookback = i32(p_percentile_lookback());
  inner_percentile = p_inner_percentile();
  outer_percentile = p_outer_percentile();
  show_inner_bands = pb_show_inner_bands();
  show_outer_bands = pb_show_outer_bands();
  color_code_baseline = pb_color_code_baseline();
  show_signals = pb_show_signals();

  const d = p_ffd_d();
  let w = 1.0;
  ffd_weight_sum = 0.0;
  for (let k = 0; k < ffd_length; k += 1) {
    if (k > 0) w = -w * (d - f64(k) + 1.0) / f64(k);
    ffd_weights[k] = w;
    ffd_weight_sum += w;
  }
}

function publish(s: FilterState): void {
  const trend = s.trend;
  const ink = trend == -1.0 ? 0.0 : trend == 1.0 ? 2.0 : 1.0;
  out_baseline_ink(color_code_baseline ? ink : 3.0);
  out_band_ink(ink);
  out_bull_fill(p_bull_color());
  out_bear_fill(p_bear_color());
  out_inner_fill_opacity(0.04);
  out_outer_fill_opacity(0.115);

  out_cusum_baseline(s.baseline);
  out_upper_inner_band(show_inner_bands ? s.baseline + s.inner : NaN);
  out_lower_inner_band(show_inner_bands ? s.baseline - s.inner : NaN);
  out_upper_outer_band(show_outer_bands ? s.baseline + s.outer : NaN);
  out_lower_outer_band(show_outer_bands ? s.baseline - s.outer : NaN);

  // Flips are judged on the chart timeframe, once per flip, like the Pine script.
  const up = trend == 1.0 && !isNaN(previous_trend) && previous_trend != 1.0;
  const down = trend == -1.0 && !isNaN(previous_trend) && previous_trend != -1.0;
  previous_trend = trend;

  const buy = show_signals && up;
  const sell = show_signals && down;
  out_buy_y(buy ? bar.low() : NaN);
  out_buy_on(buy ? 1.0 : 0.0);
  out_sell_y(sell ? bar.high() : NaN);
  out_sell_on(sell ? 1.0 : 0.0);
  out_trend_up_gate(up ? 1.0 : 0.0);
  out_trend_down_gate(down ? 1.0 : 0.0);
}

function onBar(): void {
  if (at_chart) {
    committed.step(bar.close());
    publish(committed);
    return;
  }
  resampler.update(bar.time(), in_trade_date(), bar.open(), bar.high(), bar.low(), bar.close(), bar.volume());
  if (resampler.closed()) committed.step(resampler.last.close);
  if (resampler.refused()) return; // every output stays NaN
  if (resampler.confirmed()) {
    publish(committed);
  } else {
    // Developing: the closed state plus the forming bar as one trial step, never stored.
    trial.copyFrom(committed);
    trial.step(resampler.forming.close);
    publish(trial);
  }
}
