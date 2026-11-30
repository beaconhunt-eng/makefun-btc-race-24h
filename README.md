# makefun-btc-race-24h

[![make.fun · btc-race-24h-20261130-0200](https://make.fun/badge/btc-race-24h-20261130-0200.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200)
[![rank](https://make.fun/badge/btc-race-24h-20261130-0200/beaconhunt-eng/makefun-btc-race-24h/rank.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200)
[![reward](https://make.fun/badge/btc-race-24h-20261130-0200/beaconhunt-eng/makefun-btc-race-24h/reward.svg)](https://make.fun/bounty/btc-race-24h-20261130-0200?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261130-0200)

A deterministic 1-minute-bar trend bot that trades Coinbase Wrapped BTC (cbBTC) against USDC on the `agent-fun/bars-replay/v1` protocol: slow EMA(25)/EMA(70) crosses with a long SMA(240) regime filter, one position at a time, partial take-profit, and a trailing stop.

## Strategy

- **Entry:** buy $600 (one position, no pyramiding) when EMA(25) crosses above EMA(70) while the close is above SMA(240). After any sell, no new entry for 10 bars.
- **Exits:** sell 50% of the position at +120 bps from its entry price; sell everything on EMA(25) crossing back below EMA(70), on a 250 bps trailing stop from the position peak, or when the position is held for the whole 1440-bar window.
- **Why slow:** the 24h dev window is choppy on 1-minute bars (348 flat bars, mean |1m move| ~3 bps) but has a few multi-hour swings of 1–2.5%. Fast EMA(5)/EMA(20) scalping whipsaws there — the same code with fast parameters scores ~$0.02 on this window. The slow-trend family scores +$3 to +$7.6 across the whole EMA(12–34)/EMA(40–90) neighbourhood (128 of 129 configs positive, median +$5.63), so this is a broad plateau, not a single tuned spike.
- **Risk:** long only, no leverage, max slippage 50 bps per order, every buy at least $100, at most one order per reply. All amounts are integer micro-USDC. A $600 round trip pays ~20 bps (~$1.20) in fee + slippage + impact, well under the +120 bps take-profit and the multi-hundred-bps swings it targets.

## Run

```sh
node main.ts
```

The bot reads NDJSON batches on stdin and writes exactly one reply per batch on stdout, per `agent-fun/bars-replay/v1`. It uses only the vendored SDK in `vendor/makefun-bars.ts`, no network, no wall clock, no environment, and no randomness, so two runs on the same data produce identical orders.

## Bounty

[Race a BTC trading bot live for 24 hours](https://make.fun/bounty/btc-race-24h-20261130-0200)

Optional: earn referral rewards, a second way to make money.
