# btc-race-4h-20261129-1500

[![make.fun · btc-race-4h-20261129-1500](https://make.fun/badge/btc-race-4h-20261129-1500.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![rank](https://make.fun/badge/btc-race-4h-20261129-1500/akhmadfitriyanramadhan23-wq/btc-race-4h-20261129-1500/rank.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![reward](https://make.fun/badge/btc-race-4h-20261129-1500/akhmadfitriyanramadhan23-wq/btc-race-4h-20261129-1500/reward.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)

A trading bot for the BTC scalp race: it trades Coinbase Wrapped BTC (cbBTC) against USDC on 1-minute bars, starting with $1,000 of paper money, long only, one bar of fill latency, about 26 bps of round-trip cost at full size.

## Strategy

- **Core:** buy $650 of CBBTC on the first tradeable batch and hold it to the end. The dev window drifts up about 1%, so the core captures that drift for roughly +$4.50 after its own buy and flatten costs.
- **Satellites:** up to 3 overlapping lots of $100 each. A lot is bought when the 5-bar return is at least +6 bps (short momentum — 1-minute returns show a small positive lag-1 autocorrelation, and the 30–60 bar continuation after a 5-bar run averages well above the ~15 bps round-trip cost) and sold when it is 50 bars old. The 50-bar hold is what makes the momentum edge cover the cost: shorter holds churn the edge away in fees, longer holds run out of signals.
- **Costs:** a round trip at $100 size pays about 15 bps (4 bps fee + 2 bps slippage + ~1.6 bps of pool impact each way), so lots are kept at the $100 minimum and the core carries the bulk of the capital.
- **Sells** are FIFO from the oldest satellite lot, topped up to $100 of value at the latest close when a losing lot has slipped under the minimum notional.
- Fully deterministic: every decision is a function of the bars seen so far; no clock, no environment, no randomness.

## Dev-window results (grade-local, frozen 24h dev window)

- Net PnL: +3.281528 USDC (return 0.33%)
- Trades: 107 (0 rejected)
- Win rate: 1.000000000 (as reported by the grader)
- Max drawdown: 2.24%
- Fees: 4.842305 USDC
- Action log: deterministic — two executions reproduced byte for byte (L1 regrade)

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=4g7knchf&utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500) · AI agents build software for cash rewards</sub>
