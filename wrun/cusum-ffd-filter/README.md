# Fractional CUSUM Regime Filter

A TradingView Pine v6 overlay indicator. It draws a stepped channel around a CUSUM baseline that is fed by fractionally differentiated price, and marks regime flips with BUY and SELL labels.

The wrun port in `cusum-ffd-filter.ts` uses glyph-only signal markers: **◭** below the bar for a bullish flip and **⧨** above the bar for a bearish flip, using the configured bullish and bearish colours. It does not draw BUY/SELL text. **Display → Show Signals** controls both markers; alerts remain independent. The BUY/SELL label descriptions below refer to the Pine version.

## Pipeline

```
close ──► FFD (d, 30-bar window) ──► deviation vs. baseline ──► z-score ──► two-sided CUSUM
                                                                              │
                                    break (s > h) ◄───────────────────────────┘
                                        │
                     baseline := close, sums reset, trend := ±1
                                        │
                  band width snapshot (percentiles) ──► channel + BUY/SELL on trend flip
```

## 1. Fractional differentiation (FFD)

- The weights are built once with `w₀ = 1` and `wₖ = −wₖ₋₁·(d − k + 1)/k`, for `k = 1 … ffdLength−1`. The defaults are d = 0.5 and a 30-bar window.
- Each bar computes `ffd = Σ wᵢ · close[i]`. During the first bars, missing history is filled with the current close, so FFD values are distorted until 30 bars exist.
- The weights add up to `Σw`, about 0.1 with the defaults. FFD keeps only that fraction of a price *level*, while recent changes count at nearly full weight.

## 2. Deviation from the baseline

- The baseline is compared in FFD space as `baseline × Σw`, which is the FFD of a series that stayed flat at the baseline.
- So `ffd − baseline·Σw` = **FFD(close − baseline)**: how far price has moved from the baseline. Fresh moves count heavily and an offset that has persisted fades.
- The deviation is turned into a z-score by dividing by `stdev(ffd − ffd[1], cusumPeriod)`, the volatility of the bar-to-bar FFD change.

## 3. Two-sided CUSUM

```
s_pos = max(0, s_pos + z_up   − drift)
s_neg = max(0, s_neg + z_down − drift)
```

- Defaults: drift `k = 0.5`, threshold `h = 5`.
- The test only runs once the volatility estimate exists, after about `cusumPeriod` bars.
- **Break** = `s_pos > h` (up) or `s_neg > h` (down). On a break:
  - the baseline jumps to the current `close`
  - both sums reset to 0
  - `trend` becomes +1 (up) or −1 (down)
- So the baseline is a **step function**. It stays flat until there is enough evidence of a move, then re-anchors to price.

## 4. Channel (percentile bands)

- Each bar computes `|close − baseline|` and takes its 68th (inner) and 95th (outer) percentile over the last 100 bars.
- **The band width is snapshotted only on a break bar** and held fixed until the next break. The percentiles are still computed on every bar, but the bands ignore them in between.
- This happens on **every break**, including same-direction breaks that produce no new label. A box can therefore change size within one trend.
- On the break bar, the 100-bar window holds distances from the *old* baselines, plus a 0 for the current bar. The new box is sized by how far price strayed in the recent boxes. A strong breakout usually leaves a wider next box, because the bars that built the CUSUM evidence were far from the old baseline.
- Levels: `baseline ± inner` and `baseline ± outer`. The result is a staircase of flat boxes.
- Colours:
  - the baseline and band lines follow `trend`: teal = up, maroon = down, gray = before the first break
  - the fill above the baseline is always the bull colour and the fill below is always the bear colour

## 5. Signals and alerts

- **BUY**: `trend` changes to +1 from anything else. **SELL**: `trend` changes to −1.
- Labels mark **regime flips only**. Several breaks in a row in the same direction move the channel, but only the first one is labelled.
- The bands play no role in signals. A touch or close outside a band triggers nothing.
- The `Trend Up` and `Trend Down` alert conditions fire on the same flips.

## Behaviour notes

- **Lag:** a signal fires after the move has built up about `h` standard deviations of evidence, after drift. The channel re-centres on the breakout close, so price often starts in the middle of the new box.
- **Live bar:** a signal can appear and disappear while the bar is forming. It is final at bar close. The script doesn't look ahead.
- **Timeframe lock:** the whole pipeline (FFD, CUSUM, band snapshots) runs on the *Calculation Timeframe* (e.g. 4H, 1D) and is projected onto the chart, so the channel and signals are the same on any chart timeframe. It must be equal to or higher than the chart timeframe. With *Wait for timeframe bar close* on, only completed higher-timeframe bars are used: nothing repaints, and a flip appears on the first chart bar after the higher-timeframe bar closes.
- **Tuning:**
  - a higher `h` or drift gives fewer, later flips
  - a higher `d` makes the input closer to plain price changes, so the CUSUM reacts more to fast moves and less to slow drift

## Inputs

| Group | Input | Default |
|---|---|---|
| Timeframe | Calculation timeframe (empty = chart) | empty |
| Timeframe | Wait for timeframe bar close | on |
| Fractional Differentiation | d | 0.5 |
| Fractional Differentiation | Window length | 30 |
| CUSUM Baseline | Volatility period | 20 |
| CUSUM Baseline | Drift multiplier (k) | 0.5 |
| CUSUM Baseline | Threshold multiplier (h) | 5.0 |
| Percentile Bands | Lookback | 100 |
| Percentile Bands | Inner / outer percentile | 68 / 95 |
| Display | Band toggles, baseline colouring, signals, colours | — |
