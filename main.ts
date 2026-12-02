// xStocks momentum bot for make.fun stocks-race-24h-20261202-0400.
//
// Trades NVDAX, QQQX, SPYX and TSLAX (tokenized US stocks/ETFs on Solana) on
// 1-minute bars, long only, through the agent-fun/bars-replay/v1 protocol.
//
// Strategy — dual-lookback momentum with a trailing stop, tuned on the kit's
// frozen dev window with an offline replay of the same fill model (fee 10 bps,
// slippage 5 bps, constant-product impact against the bar's open depth):
//
//   - Entry: a symbol's close is up more than 0.30% over the last 60 bars, or
//     more than 0.60% over the last 120 bars. One-minute xStock bars are
//     mostly flat (the pools only move when someone trades), so a 60-bar
//     return above 0.30% is a real move, not noise, and it clears the ~0.42%
//     round-trip cost of a full-size trade only when the move keeps going —
//     which is what the exit below is for.
//   - Exit: the whole position, when its value falls 2% below its peak value
//     since entry (trailing stop, lets winners run through the 1–3% intraday
//     swings these names show) or 0.3% below its cost (hard stop: a move that
//     reverses immediately was noise, cut it before fees compound).
//   - Size: at most half of equity per position (the cap), so at most two
//     names at full size, and at most 90% of the cash on hand per buy: the
//     reserve left behind lets a later signal on another name enter too,
//     instead of one buy taking every dollar and starving the rest of the
//     universe for the day. Sells are sent before buys, and a sell's
//     proceeds never fund a buy in the same reply.
//   - Every order caps slippage at 100 bps past the close it was decided on,
//     so a fill into a liquidity gap is refused and retried rather than
//     filled for almost nothing.
//
// Everything is deterministic: closes are carried forward across missing
// bars, all arithmetic is plain float64 on the bar closes, and no clock,
// environment or randomness is read. The same bars give the same orders,
// run after run.

import { BPS, runBars, type BarsState, type BuyInput, type OrderInput, type SellInput } from './vendor/makefun-bars.ts';

/** Entry: 60-bar return above this (0.30%). */
const ENTRY_60 = 0.003;
/** Entry: 120-bar return above this (0.60%). */
const ENTRY_120 = 0.006;
/** Trailing stop: sell when the position's value is this far below its peak. */
const TRAIL = 0.02;
/** Hard stop: sell when the position's value is this far below its cost. */
const STOP = 0.003;
/** Position size: at most this share of equity per symbol. */
const SIZE_FRAC = 0.5;
/** Slippage cap on every order, in bps past the deciding close. */
const MAX_SLIPPAGE_BPS = 100;

/** Each symbol's close per batch seq (carried forward over a missing bar). */
const closes = new Map<string, (number | null)[]>();
/** Each held symbol's peak position value (quote units) since entry. */
const peaks = new Map<string, bigint>();

function pushCloses(state: BarsState, fresh: Set<string>): void {
  for (const { symbol } of state.hello.symbols) {
    const hist = closes.get(symbol) ?? [];
    const bar = state.latest.get(symbol);
    const last = hist.length > 0 ? hist[hist.length - 1]! : null;
    hist.push(fresh.has(symbol) && bar !== undefined ? Number(bar.c) : last);
    closes.set(symbol, hist);
  }
}

/** Trailing return over `look` batches back, or null without both closes. */
function trailingReturn(symbol: string, look: number): number | null {
  const hist = closes.get(symbol);
  if (hist === undefined || hist.length <= look) return null;
  const now = hist[hist.length - 1]!;
  const then = hist[hist.length - 1 - look]!;
  if (now === null || then === null || then === 0) return null;
  return now / then - 1;
}

await runBars({
  onBatch(state, batch) {
    if (state.warmingUp) return [];
    const fresh = new Set(batch.bars.map((b) => b.symbol));
    pushCloses(state, fresh);

    const sells: SellInput[] = [];
    const entries: string[] = [];
    for (const { symbol } of state.hello.symbols) {
      const held = state.positions.get(symbol);
      if (held !== undefined) {
        const value = state.value(symbol, held.qty);
        const peak = peaks.get(symbol);
        const best = peak === undefined || value > peak ? value : peak;
        peaks.set(symbol, best);
        if (value * 100n <= best * 98n || value * 1000n <= held.cost * 997n) {
          sells.push({ side: 'sell', symbol, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
          peaks.delete(symbol);
        }
        continue;
      }
      peaks.delete(symbol);
      const r60 = trailingReturn(symbol, 60);
      const r120 = trailingReturn(symbol, 120);
      if ((r60 !== null && r60 > ENTRY_60) || (r120 !== null && r120 > ENTRY_120)) {
        entries.push(symbol);
      }
    }

    const orders: OrderInput[] = sells.slice(0, state.hello.caps.max_orders_per_bar);
    let cash = state.cash;
    for (const symbol of entries) {
      if (orders.length >= state.hello.caps.max_orders_per_bar) break;
      if (state.close(symbol) === null) continue;
      const room = state.weightRoom(symbol);
      const half = (state.equity * BigInt(Math.round(SIZE_FRAC * 10000))) / BPS;
      // Spend at most 90% of the cash on hand: the reserve left behind lets a
      // later signal on another name enter too, instead of one buy taking
      // every dollar and starving the rest of the universe for the day.
      const cashCap = (cash * 9n) / 10n;
      let slice = half < room ? half : room;
      if (cashCap < slice) slice = cashCap;
      if (slice <= 0n || slice < BigInt(state.hello.fees.min_notional_quote_units)) continue;
      orders.push({ side: 'buy', symbol, notional_quote_units: slice, max_slippage_bps: MAX_SLIPPAGE_BPS });
      cash -= slice;
    }
    return orders;
  },
});
