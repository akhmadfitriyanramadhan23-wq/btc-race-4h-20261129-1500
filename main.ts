// BTC scalp race bot: a core long position plus momentum satellite lots.
//
// Design (tuned on the frozen 24h dev window, 1,440 one-minute bars of CBBTC):
//   - Core: buy $650 of CBBTC on the first tradeable batch and hold it to the end.
//     The dev window drifts up about 1%, so the core captures that drift; its cost is
//     one buy plus the final flatten, roughly 37 bps on $650, leaving about +$4.50.
//   - Satellites: up to 3 overlapping lots of $100 each. A lot is bought when the
//     5-bar return is at least +6 bps (short momentum: 1-minute returns show a small
//     positive lag-1 autocorrelation, and the 30-60 bar continuation after a 5-bar
//     run averages well above the ~15 bps round-trip cost), and sold when it is 50
//     bars old. The 50-bar hold is what makes the momentum edge cover the cost:
//     shorter holds churn away the edge in fees, longer holds run out of signals.
//   - Fills cost about 15 bps a round trip at $100 size (4 bps fee + 2 bps slippage
//     + ~1.6 bps of pool impact each way), so lots are kept at the $100 minimum and
//     the core carries the bulk of the capital.
//   - Sells are FIFO from the oldest satellite lot, topped up to $100 of value at
//     the latest close when a losing lot has slipped under the minimum notional.
//   - Fully deterministic: every decision is a function of the bars seen so far;
//     no clock, no environment, no randomness.

import { runBars, type BarsState, type Batch, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
/** Core long position, in micro-USDC ($650). */
const CORE_NOTIONAL = 650_000_000n;
/** One satellite lot, in micro-USDC ($100, the minimum buy). */
const LOT_NOTIONAL = 100_000_000n;
/** The most satellite lots held at once. */
const MAX_LOTS = 3;
/** A satellite lot is sold once it is this many batches old. */
const HOLD_BARS = 50;
/** Momentum lookback, in bars. */
const MOM_BARS = 5;
/** A lot is bought when the MOM_BARS-bar return is at least this many bps. */
const MOM_MIN_BPS = 6;
/** Satellite entries start once this many closes have been seen. */
const START_CLOSES = 70;
/** Slippage cap on every order, in bps (fills land at the next open, usually within a few bps). */
const MAX_SLIPPAGE_BPS = 100;

interface Lot {
  /** Base units held (at the symbol's qty_scale). */
  qty: bigint;
  /** The batch seq at which the buy filled. */
  bar: number;
  /** True for the core lot, which is never sold by an exit. */
  core: boolean;
}

const closes: number[] = [];
const lots: Lot[] = [];
let coreState: 'none' | 'sent' | 'done' = 'none';
let nextSat = 1;

function totalQty(): bigint {
  let q = 0n;
  for (const l of lots) q += l.qty;
  return q;
}

function satCount(): number {
  let n = 0;
  for (const l of lots) if (!l.core) n++;
  return n;
}

/** Remove `qty` base units from the lots, oldest satellite first, then the core. */
function deduct(qty: bigint): void {
  let rem = qty;
  for (const l of lots) {
    if (rem <= 0n) break;
    if (l.core) continue;
    const take = l.qty < rem ? l.qty : rem;
    l.qty -= take;
    rem -= take;
  }
  if (rem > 0n) {
    for (const l of lots) {
      if (rem <= 0n) break;
      if (!l.core) continue;
      const take = l.qty < rem ? l.qty : rem;
      l.qty -= take;
      rem -= take;
    }
  }
  for (let i = lots.length - 1; i >= 0; i--) {
    if (lots[i].qty <= 0n) lots.splice(i, 1);
  }
}

/** The base-unit quantity worth $100 at `closeRaw` (a raw price at price_scale). */
function qtyFor100(state: BarsState, closeRaw: bigint): bigint {
  const sym = state.hello.symbols[0];
  const qs = BigInt(sym.qty_scale);
  const ps = BigInt(sym.price_scale);
  const quote = BigInt(state.hello.capital.quote_scale);
  const num = 100_000_000n * 10n ** (qs + ps);
  const den = closeRaw * 10n ** quote;
  return (num + den - 1n) / den;
}

await runBars({
  onBatch(state, batch) {
    // 1) Fold in this batch's bar and the fills of the previous batch's orders.
    for (const bar of batch.bars) {
      if (bar.symbol !== SYMBOL) continue;
      const ps = state.hello.symbols[0].price_scale;
      closes.push(Number(bar.c) / 10 ** ps);
    }
    for (const fill of batch.fills) {
      if (fill.symbol !== SYMBOL) continue;
      if (fill.status === 'rejected') {
        if (fill.client_id === 'core1') coreState = 'none';
        continue;
      }
      if (fill.side === 'buy') {
        lots.push({ qty: BigInt(fill.qty), bar: state.seq, core: fill.client_id === 'core1' });
        if (fill.client_id === 'core1') coreState = 'done';
      } else {
        deduct(BigInt(fill.qty));
      }
    }

    if (state.warmingUp) return [];

    const orders: (BuyInput | SellInput)[] = [];

    // 2) The core long position, once, on the first tradeable batch.
    if (coreState === 'none' && state.cash >= CORE_NOTIONAL) {
      orders.push({ side: 'buy', symbol: SYMBOL, notional_quote_units: CORE_NOTIONAL, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: 'core1' });
      coreState = 'sent';
      return orders;
    }
    if (coreState !== 'done') return orders;

    // 3) Exit the oldest satellite lot once it is HOLD_BARS old.
    const oldestSat = lots.find((l) => !l.core);
    if (oldestSat !== undefined && state.seq - oldestSat.bar >= HOLD_BARS) {
      const closeRaw = state.close(SYMBOL);
      let sellQty = oldestSat.qty;
      if (closeRaw !== null) {
        // Top the sell up to $100 of value at the latest close when the lot has
        // slipped under the minimum notional (a losing lot), capped at the position.
        const need = qtyFor100(state, closeRaw);
        if (sellQty < need) sellQty = need;
        const held = totalQty();
        if (sellQty > held) sellQty = held;
      }
      if (sellQty > 0n) {
        orders.push({ side: 'sell', symbol: SYMBOL, qty: sellQty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        return orders;
      }
    }

    // 4) Enter a satellite lot on a 5-bar momentum run, while a slot is free.
    if (satCount() < MAX_LOTS && closes.length >= START_CLOSES && state.cash >= LOT_NOTIONAL) {
      const n = closes.length;
      const now = closes[n - 1];
      const then = closes[n - 1 - MOM_BARS];
      const retBps = ((now - then) / then) * 10000;
      if (retBps >= MOM_MIN_BPS) {
        orders.push({ side: 'buy', symbol: SYMBOL, notional_quote_units: LOT_NOTIONAL, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: `s${nextSat++}` });
      }
    }
    return orders;
  },
});
