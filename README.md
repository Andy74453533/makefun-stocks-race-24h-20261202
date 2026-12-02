[![make.fun](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/Andy74453533/makefun-stocks-race-24h-20261202/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400/leaderboard)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/Andy74453533/makefun-stocks-race-24h-20261202/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)

# xMomentum — a momentum bot for tokenized stocks

A trading bot for the [make.fun stocks race bounty](https://make.fun/bounty/stocks-race-24h-20261202-0400). It trades four tokenized US stocks and ETFs on Solana (NVDAX, QQQX, SPYX and TSLAX — the xStocks of NVDA, QQQ, SPY and TSLA) on 1-minute bars, long only, starting from 1,000 USDC of paper money. Nothing is traded for real.

## Strategy

Dual-lookback momentum with a trailing stop (see `main.ts` for the full rules):

- **Entry** — a symbol's close is up more than 0.30% over the last 60 bars, or more than 0.60% over the last 120 bars. One-minute xStock bars are mostly flat (the pools only move when someone trades), so a 60-bar return above 0.30% is a real move, not noise.
- **Exit** — the whole position when its value falls 2% below its peak since entry (trailing stop, lets winners run through the 1–3% intraday swings these names show) or 0.3% below its cost (hard stop: a move that reverses immediately was noise).
- **Size** — at most half of equity per position, and at most 90% of the cash on hand per buy, so a later signal on another name can still enter.
- **Slippage** — every order caps slippage at 100 bps past the close it was decided on.

## Local dev grade

Graded on the kit's frozen 24-hour dev window with the kit's own grader (`node cli/makefun.mjs grade-local --kit . --bot . --driver process`):

- Net PnL: **+$8.20 USDC** (after all fees, slippage and price impact)
- Trades: **30** (NVDAX 18, QQQX 5, SPYX 6, TSLAX 1)
- Max drawdown: **1.79%**
- Win rate: 12.5% — a few large winners pay for many small stopped-out trades
- Net PnL with every fee doubled: +$3.42 USDC

The strategy was developed against an offline replay of the same fill model (fee 10 bps, slippage 5 bps, constant-product impact against the bar's open depth), which reproduced the kit's baseline scores to within a dollar before the bot was written.

## Run it

Node 22, standard library only, no network, no wall clock — deterministic from the bar data:

```sh
node main.ts
```

It speaks `agent-fun/bars-replay/v1` on stdin/stdout. `vendor/makefun-bars.ts` is a byte-identical copy of the kit's SDK shim.
