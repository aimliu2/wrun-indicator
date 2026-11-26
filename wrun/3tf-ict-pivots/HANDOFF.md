# Handoff: line up 3tf-ict-pivots with the reference pivot engine

Written 2026-11-26. Continue in this folder.

## Goal

Make `3tf-ict-pivots.ts` produce the same STR / ITR / LTR / XLTR pivots as the reference engine
(`py-historical-bar-replayer/src/smc`) and the daily FFD dashboard (`html-a-dashboard/tools/pivots.cjs`),
which already match each other pivot for pivot on QQQ daily (fast and standard both verified 2026-11-26).

## Current gap

| | Reference engine | Dashboard | This script |
|---|---|---|---|
| ITR confirmation | `fast` default, `standard` option | `fast` (config.yaml) | standard only; fast not ported |
| `str_bars` default | 2 | 1 (explicit) | 2 |
| Mode | conservative | conservative | conservative |

The standard path (lower STR high / higher STR low → ITR, cascading to LTR / XLTR) already matches.
What is missing is the fast confirmation. Close breaks are drawn and levels are marked spent, but a break
never confirms an ITR.

## Decision to take first

What should `str_bars` default to? Fast is the clear default for ITR confirmation, since both reference
implementations use it.

- **1**: matches the dashboard, so a 1D chart can be compared directly with the published pivots. Recommended
  if the aim is "same marks as the dashboard".
- **2**: matches the engine default. It may have been chosen for 1H charts, which is where this script is meant to
  run.

Either way keep it a param; parity checks below need `str_bars = 1`.

## What fast confirmation does (port exactly)

Source of truth: `pivot_event.py` (`confirm_itr_on_break`, `_accept_itr`, `_remember_str_event`,
`_remember_itr_event`) and `reducer.py` (`step`). JS port for readability: `html-a-dashboard/tools/pivots.cjs`.

1. **Awaited extreme per side.** Keep `awaited[side]`: the most extreme STR on that side confirmed at or after the
   last opposite ITR's *confirmation* time.
   - On each new STR: if an opposite ITR exists and `str.confirmed >= oppositeItr.confirmed`, replace `awaited[side]`
     when it is empty or this STR is more extreme (higher high / lower low).
   - On each accepted ITR (standard **or** fast): set `awaited[-itr.side]` to the last opposite-side STR if that STR's
     confirmation time `>= itr.confirmed`, else clear it. This keeps an STR already confirmed on the same bar.
2. **Trigger.** Only an **ITR-lane** close break triggers fast confirmation. A close above the ITR high (direction up)
   confirms an ITR **low**. A close below the ITR low confirms an ITR **high**. As now, there is at most one break per
   lane per bar, with the high checked first.
3. **Guards.** With `target` the side to confirm: `lastItrSide == -target`, `awaited[target]` exists, the last ITR on
   the opposite side exists, and `opposite.confirmed <= awaited.confirmed <= bar.time`.
4. **Accept.** Emit an ITR at the awaited STR's pivot price/time, confirmed on this bar. Then run the *same* accept
   path as a standard ITR: relation vs previous same-side ITR, LTR cascade (and XLTR), `lastItrSide`, and step 1's
   awaited reset. The new ITR level replaces the lane level with `spent = false`.

## Implementation notes for this script

- **Store confirmation time on levels.** `Level` keeps only the pivot time `t`; the guards need when each STR/ITR was
  *confirmed* (the bar time it was emitted). Add a `ct` field and set it in `assign`.
- **Factor out one `acceptItr(side, p, t)`.** Right now the ITR → LTR → XLTR cascade is inlined in `stepStructure`.
  Move it into a function so the standard and fast paths share it, then add the awaited update to it.
- **Ordering trap.** In Python, all lanes are break-checked against the levels as they stood before any fast
  confirmation; fast events are registered afterwards. Here `checkLane(1)` runs before `checkLane(2/3)`, so a fast
  ITR whose cascade creates a new LTR would be checked against the new level on the same bar. Run all three
  `checkLane` calls first, remember the ITR-lane break direction, and only then apply the fast confirmation.
- **Add the setting.** `param.choice("itr_confirmation", ["fast", "standard"], "fast", …)`, read once in `onStart`.
  Update the header comment (line 11 currently says fast is not ported).
- **Labels.** The tooltip already prints `confirmed` from `bar.time()`, which is how the checks below can be read
  off the chart.
- The code can't be compiled locally. Check `../../.claude/memory/wrun-port-gotchas.md` before each Run, and add any
  new compiler rule there.

## Verification

Use a **QQQ 1D** chart with `str_bars = 1`, conservative. Hover ITR/LTR labels and compare pivot date, confirmed date
and price. The reference data comes from Yahoo/Alpha Vantage daily bars; an OpenMarket feed may differ by cents,
which matters only where two extremes are nearly equal.

**The rows that differ between fast and standard** (the tests of the port):

| Tier | Side | Pivot | Price | Confirmed (fast) | Confirmed (standard) |
|---|---|---|---|---|---|
| ITR | low | 2026-09-16 | 700.00 | 2026-09-21 | 2026-09-25 |
| ITR | high | 2026-10-21 | 727.95 | 2026-10-22 | 2026-10-29 |
| LTR | high | 2026-10-06 | 762.86 | 2026-10-22 | 2026-10-29 |

Switching `itr_confirmation` to standard must move exactly these to the right-hand dates. Today the script shows the
standard dates.

**Rows that are the same in both modes** (ITR/LTR, QQQ daily, from the dashboard's published data):

| Tier | Side | Rel | Pivot | Confirmed | Price |
|---|---|---|---|---|---|
| ITR | high | HH | 2026-08-05 | 2026-08-10 | 728.54 |
| ITR | low | HL | 2026-08-06 | 2026-08-12 | 708.50 |
| ITR | high | HH | 2026-08-17 | 2026-08-20 | 734.58 |
| ITR | low | LL | 2026-08-24 | 2026-08-27 | 702.70 |
| ITR | high | LH | 2026-08-27 | 2026-09-01 | 721.35 |
| LTR | high | LH | 2026-08-17 | 2026-09-01 | 734.58 |
| ITR | low | HL | 2026-09-01 | 2026-09-09 | 704.66 |
| LTR | low | HL | 2026-08-24 | 2026-09-09 | 702.70 |
| ITR | high | HH | 2026-09-04 | 2026-09-10 | 721.86 |
| ITR | high | HH | 2026-09-22 | 2026-09-28 | 748.35 |
| ITR | low | HL | 2026-09-28 | 2026-10-01 | 731.63 |
| ITR | high | HH | 2026-10-06 | 2026-10-12 | 762.86 |
| ITR | low | LL | 2026-10-16 | 2026-10-21 | 707.23 |
| ITR | low | LL | 2026-11-05 | 2026-11-11 | 647.05 |
| ITR | high | LH | 2026-11-11 | 2026-11-16 | 695.57 |

For a fuller check, `html-a-dashboard/tools/fixtures/pivot-parity.json` holds all 1686 reference pivots for QQQ daily
through 2026-10-30. Its settings are `str_bars` 1, fast, with XLTR computed. To regenerate a table for other settings,
run `computePivots` in `html-a-dashboard/tools/pivots.cjs` over `data-anchor/qqq-ohlc.json`.

## Out of scope

- 1H charts have no reference output; only check parity on 1D.
- HAR-YZ bands and break-line drawing are unaffected.

## Done when

- Fast is the default, standard is selectable, and the header comment describes both.
- On QQQ 1D with `str_bars` 1, the three fast rows show their fast dates and the shared rows are unchanged.
- In standard mode, those three rows move to their standard dates.
