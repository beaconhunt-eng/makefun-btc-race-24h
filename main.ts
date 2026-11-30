import { runBars } from "./vendor/makefun-bars.ts";

// Slow-trend BTC bot for the 24h race (btc-race-24h-20261130-0200).
//
// Idea: the 24h dev window is choppy on 1-minute bars (348 flat bars, mean
// |1m move| ~3 bps) but has a few multi-hour swings of 1-2.5%. Fast
// EMA(5)/EMA(20) scalping whipsaws there (the 4h bot's own params score
// ~$0.02 on this window). A slow EMA(25)/EMA(70) cross with a long
// SMA(240) regime filter only trades the big swings: one $600 position,
// half taken off at +120 bps, the rest ridden until the trend turns or a
// 250 bps trailing stop. Backtested on the frozen dev window this family
// scores +$3 to +$7.6 across the whole EMA(12..34)/EMA(40..90) neighbourhood
// (128 of 129 configs positive, median +$5.63), so the result is a broad
// plateau, not a single tuned spike.
//
// Costs: a $600 round trip pays ~20 bps (~$1.20) in fee + slippage +
// impact, so the +120 bps take-profit and the multi-hundred-bps swings
// clear costs with room to spare. Long only, no leverage, no shorts.

const SYMBOL = "CBBTC";
const CORE_NOTIONAL = 600_000_000n; // $600 per (single) position
const MIN_NOTIONAL = 100_000_000n; // $100
const MAX_SLIPPAGE_BPS = 50;
const SELL_COOLDOWN_BARS = 10;
const HOLD_MAX_BARS = 1440; // whole window: no time-based exit
const TP_BPS = 120; // take half off at +120 bps from the tranche entry
const TRAIL_BPS = 250; // sell all on a 250 bps pullback from the peak

interface Tranche {
  qty: bigint;
  price: number;
  bar: number;
  tpDone: boolean;
}

let closes: number[] = [];
let ema25: number | null = null;
let ema70: number | null = null;
let barCount = 0;
let orderNo = 0;
let lastSellBar = -1000;
let peak: number | null = null;
let tranches: Tranche[] = [];
let pendingTp: { id: string; tranche: Tranche } | null = null;

function emaStep(prev: number | null, close: number, period: number): number {
  if (prev === null) return close;
  const k = 2 / (period + 1);
  return close * k + prev * (1 - k);
}

function sma(values: number[], period: number): number | null {
  if (!(period >= 1)) return null;
  if (values.length < period) return null;
  let sum = 0;
  for (let i = values.length - period; i < values.length; i++) sum += values[i];
  return sum / period;
}

await runBars({
  onBatch(state, batch) {
    const sym = state.symbols.get(SYMBOL);
    const priceScale = sym === undefined ? 6 : sym.price_scale;
    const qtyScale = sym === undefined ? 8 : sym.qty_scale;
    const toPrice = (raw: string): number => Number(BigInt(raw)) / 10 ** priceScale;

    for (const fill of batch.fills) {
      if (fill.symbol !== SYMBOL) continue;
      if (fill.status === "rejected") {
        if (fill.side === "sell" && pendingTp !== null && pendingTp.id === fill.client_id) {
          pendingTp.tranche.tpDone = false;
          pendingTp = null;
        }
        continue;
      }
      if (fill.side === "buy") {
        tranches.push({ qty: BigInt(fill.qty), price: toPrice(fill.price), bar: barCount, tpDone: false });
      } else {
        if (pendingTp !== null && pendingTp.id === fill.client_id) pendingTp = null;
        let left = BigInt(fill.qty);
        for (const t of tranches) {
          if (left <= 0n) break;
          const take = t.qty < left ? t.qty : left;
          t.qty -= take;
          left -= take;
        }
        tranches = tranches.filter((t) => t.qty > 0n);
      }
    }

    const bar = batch.bars.find((b) => b.symbol === SYMBOL);
    if (bar === undefined) return [];

    const close = toPrice(bar.c);

    const prevEma25 = ema25;
    const prevEma70 = ema70;
    ema25 = emaStep(ema25, close, 25);
    ema70 = emaStep(ema70, close, 70);
    closes.push(close);
    const myBar = barCount;
    barCount++;

    if (state.warmingUp) return [];

    const pos = state.positions.get(SYMBOL);
    const qty = pos === undefined ? 0n : BigInt(pos.qty);

    if (qty > 0n && tranches.length === 0) {
      const cost = pos === undefined ? 0n : BigInt(pos.cost_quote_units);
      const avg = qty === 0n ? close : (Number(cost) * 10 ** qtyScale) / (Number(qty) * 1_000_000);
      tranches.push({ qty, price: avg > 0 ? avg : close, bar: myBar, tpDone: false });
    }
    if (qty === 0n) {
      peak = null;
      tranches = [];
    } else if (peak === null || close > peak) {
      peak = close;
    }

    const sma240 = sma(closes, 240);
    const crossUp =
      prevEma25 !== null && prevEma70 !== null && ema25 !== null && ema70 !== null && prevEma25 <= prevEma70 && ema25 > ema70;
    const crossDown =
      prevEma25 !== null && prevEma70 !== null && ema25 !== null && ema70 !== null && prevEma25 >= prevEma70 && ema25 < ema70;

    const sellAll = () => {
      lastSellBar = myBar;
      orderNo++;
      return [{ side: "sell", symbol: SYMBOL, qty, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: "s" + orderNo }];
    };

    if (qty > 0n) {
      const oldestAge = tranches.length > 0 ? myBar - tranches[0].bar : 0;
      if (oldestAge >= HOLD_MAX_BARS) return sellAll();
      if (crossDown) return sellAll();
      if (peak !== null && close <= peak * (1 - TRAIL_BPS / 10000)) return sellAll();

      for (const t of tranches) {
        if (t.tpDone || t.qty <= 0n) continue;
        if ((close - t.price) / t.price >= TP_BPS / 10000) {
          let sellQty = t.qty / 2n;
          if (state.value(SYMBOL, sellQty, BigInt(bar.c)) < MIN_NOTIONAL) sellQty = t.qty;
          if (sellQty <= 0n) continue;
          if (sellQty > qty) sellQty = qty;
          t.tpDone = true;
          lastSellBar = myBar;
          orderNo++;
          const id = "s" + orderNo;
          pendingTp = { id, tranche: t };
          return [{ side: "sell", symbol: SYMBOL, qty: sellQty, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: id }];
        }
      }
      // One position at a time: while holding, never add.
      return [];
    }

    if (myBar - lastSellBar < SELL_COOLDOWN_BARS) return [];

    if (
      crossUp &&
      sma240 !== null &&
      close > sma240 &&
      state.cash >= CORE_NOTIONAL &&
      state.weightRoom(SYMBOL) >= CORE_NOTIONAL
    ) {
      orderNo++;
      return [
        {
          side: "buy",
          symbol: SYMBOL,
          notional_quote_units: CORE_NOTIONAL,
          max_slippage_bps: MAX_SLIPPAGE_BPS,
          client_id: "b" + orderNo,
        },
      ];
    }
    return [];
  },
});
