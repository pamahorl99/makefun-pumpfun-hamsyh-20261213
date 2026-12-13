// Sharpest-6h pump.fun paper sprint bot.
//
// Strategy in one line: buy only fresh launches whose first wave is already
// real -- several distinct buyers, buy-dominated flow, price up from the
// first print and still rising, enough real SOL in the curve to exit into --
// then leave mechanically on take-profit, stop-loss, a trailing give-back,
// a stall, a creator dump, or a hard time stop.
//
// Why fresh only: on a six-hour replay the fees are about 1.25% a side plus
// a fixed tx fee, so a slow coin bleeds. A new launch that strangers are
// piling into is the one place momentum can outrun that drag, and it also
// gives the exit liquidity a 1%-of-reserve order cap demands.
//
// Deterministic: no clock, no randomness, no environment, no network. The
// same event stream always produces the same orders, which the harness
// requires (it runs every entry twice and compares action logs).

import { runBot } from './vendor/makefun-bot.ts';

// Tunables, searched over the published dev window (see README).
const P = {
  minAgeSlots: 8,        // let the opening prints land before judging
  maxAgeSlots: 3000,     // ~20 minutes: after that the launch wave is over
  minRealSol: 1.2,       // real reserve floor: exit liquidity + order cap
  maxRealSol: 55,        // beyond this the easy multiple is usually gone
  minRunUp: 0.18,        // price vs first print
  maxRunUp: 3.2,         // already parabolic is a top, not an entry
  recentBackSlots: 120,  // momentum lookback (~48 seconds)
  minRecent: 0.04,       // still rising over the lookback
  maxRecent: 0.85,       // a vertical last minute is exhaustion
  minBuys: 7,            // buy prints seen
  minBuyers: 3,          // distinct buyer wallets (wash-trade guard)
  minBuyShare: 0.62,     // buys / (buys + sells) by count
  flowWindowSlots: 400,  // net-flow lookback
  minNetFlowSol: 0.7,    // net buy SOL inside the flow window
  maxRecentSellShare: 0.45,
  sizeSol: 0.55,         // target ticket; the 1% reserve cap binds first
  minTicketSol: 0.012,   // keep round trips above the 0.01 SOL guardrail
  takeProfit: 0.20,
  stopLoss: -0.20,
  trailArm: 0.12,        // arm the trailing exit once up this much
  trailDrop: 0.09,       // leave after giving back this share of the peak
  maxHoldSlots: 1100,    // hard time stop (~7 minutes)
  stallSlots: 260,       // no prints while held: the wave died, leave
  cooldownSlots: 4000,   // never re-enter a mint soon after exiting
  maxEntries: 90,        // churn cap; fees punish overtrading
  maxNewPerBatch: 3,
  buySlippageBps: 900,
  sellSlippageBps: 1600,
  // Coverage guardrail pace: at least 20 qualifying round trips are needed.
  // If entries are behind pace late in the window, relax the entry bars a
  // little rather than fail the guardrail outright.
  paceCheckSlotSpan: 24000,
  paceMinEntries: 18,
};

const SOL = 1_000_000_000;

interface Print { slot: number; price: number; sol: number; buy: boolean }
interface Coin {
  born: number | null;
  creator: string;
  creatorSold: boolean;
  firstPrice: number;
  price: number;
  prints: Print[];
  buys: number;
  sells: number;
  buyers: Set<string>;
  lastTradeSlot: number;
  complete: boolean;
}
interface Held { entrySlot: number; peakRatio: number; selling: boolean }

const coins = new Map<string, Coin>();
const held = new Map<string, Held>();
const cooledUntil = new Map<string, number>();
let entriesSent = 0;
let firstSlot = -1;
let lastPruneSlot = -1;

function priceOf(vQuote: bigint, vToken: bigint): number {
  if (vToken <= 0n) return 0;
  return Number(vQuote) / Number(vToken);
}

function coinFor(mint: string): Coin {
  let c = coins.get(mint);
  if (!c) {
    c = {
      born: null, creator: '', creatorSold: false, firstPrice: 0, price: 0,
      prints: [], buys: 0, sells: 0, buyers: new Set(), lastTradeSlot: -1,
      complete: false,
    };
    coins.set(mint, c);
  }
  return c;
}

// Price at or before `slot - back`, from the coin's own tape (0 if unknown).
function priceAgo(c: Coin, slot: number, back: number): number {
  const target = slot - back;
  let p = 0;
  for (const pr of c.prints) {
    if (pr.slot > target) break;
    p = pr.price;
  }
  return p;
}

function netFlow(c: Coin, slot: number): number {
  let flow = 0;
  for (const pr of c.prints) {
    if (pr.slot < slot - P.flowWindowSlots) continue;
    flow += pr.buy ? pr.sol : -pr.sol;
  }
  return flow;
}

// Share of recent traded SOL that was sells, over the last ~220 slots.
function recentSellShare(c: Coin, slot: number): number {
  let b = 0, s = 0;
  for (const pr of c.prints) {
    if (pr.slot < slot - 220) continue;
    if (pr.buy) b += pr.sol; else s += pr.sol;
  }
  return b + s > 0 ? s / (b + s) : 0;
}

await runBot({
  onBatch(state: any, batch: any) {
    const slot: number = batch.slot;
    if (firstSlot < 0) firstSlot = slot;
    const orders: any[] = [];

    // Ingest this slot's events into our own per-coin tape.
    for (const e of batch.events) {
      if (e.event === 'CreateEvent') {
        const c = coinFor(e.mint);
        c.born = e.slot;
        c.creator = e.creator || e.user || '';
        c.price = priceOf(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves));
        c.firstPrice = c.price;
      } else if (e.event === 'TradeEvent') {
        const c = coinFor(e.mint);
        const p = priceOf(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves));
        if (p > 0) {
          if (c.firstPrice === 0) c.firstPrice = p;
          c.price = p;
          c.prints.push({ slot: e.slot, price: p, sol: Number(BigInt(e.quote_amount)) / SOL, buy: !!e.is_buy });
          if (c.prints.length > 220) c.prints.splice(0, c.prints.length - 220);
        }
        if (e.is_buy) { c.buys++; if (e.user) c.buyers.add(e.user); }
        else {
          c.sells++;
          if (c.creator && e.user === c.creator) c.creatorSold = true;
        }
        c.lastTradeSlot = e.slot;
      } else if (e.event === 'CompleteEvent') {
        coinFor(e.mint).complete = true;
      }
    }

    // Exits first, so a freed slot can be reused in the same batch.
    for (const [mint, pos] of state.positions) {
      let h = held.get(mint);
      if (!h) { h = { entrySlot: slot, peakRatio: 1, selling: false }; held.set(mint, h); }
      if (h.selling) continue;
      const curve = state.curves.get(mint);
      const c = coins.get(mint);
      if (!curve || curve.complete) continue;
      const spot = priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves);
      if (spot <= 0 || pos.cost_lamports <= 0n) continue;
      // Spot overstates a real exit (curve impact + fees): haircut it.
      const value = Number(pos.token_amount) * spot * 0.965;
      const ratio = value / Number(pos.cost_lamports);
      if (ratio > h.peakRatio) h.peakRatio = ratio;
      const age = slot - h.entrySlot;
      const stalled = c !== undefined && slot - c.lastTradeSlot > P.stallSlots && age > P.stallSlots;
      const dumping = c !== undefined && recentSellShare(c, slot) > 0.72 && ratio < 1.02;
      const creatorDump = c !== undefined && c.creatorSold && ratio < 1.05 && age > 20;
      const exit =
        ratio - 1 >= P.takeProfit ||
        ratio - 1 <= P.stopLoss ||
        (h.peakRatio - 1 >= P.trailArm && ratio <= h.peakRatio * (1 - P.trailDrop)) ||
        age >= P.maxHoldSlots ||
        stalled || dumping || creatorDump;
      if (exit) {
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: P.sellSlippageBps });
        h.selling = true;
        cooledUntil.set(mint, slot + P.cooldownSlots);
      }
    }
    for (const mint of [...held.keys()]) {
      if (!state.positions.has(mint)) held.delete(mint);
    }

    // Prune dead coins occasionally so the candidate scan stays cheap.
    if (slot - lastPruneSlot > 1000) {
      lastPruneSlot = slot;
      for (const [mint, c] of coins) {
        if (state.positions.has(mint) || held.has(mint)) continue;
        if (c.complete || (c.born !== null && slot - c.born > P.maxAgeSlots + P.cooldownSlots)) {
          coins.delete(mint);
        }
      }
    }

    // Entries.
    if (entriesSent >= P.maxEntries) return orders;
    const room = Math.min(state.hello.caps.max_open_positions - state.committedPositionCount(), P.maxNewPerBatch);
    if (room <= 0) return orders;
    const freeCash = Number(state.freeCashLamports()) / SOL;
    if (freeCash < 0.25) return orders;

    // Behind guardrail pace? Loosen the bars rather than miss 20 round trips.
    const behindPace = slot - firstSlot > P.paceCheckSlotSpan && entriesSent < P.paceMinEntries;
    const minRealSol = behindPace ? P.minRealSol * 0.6 : P.minRealSol;
    const minBuys = behindPace ? Math.max(4, P.minBuys - 2) : P.minBuys;
    const minRunUp = behindPace ? P.minRunUp * 0.6 : P.minRunUp;
    const minNetFlow = behindPace ? P.minNetFlowSol * 0.5 : P.minNetFlowSol;

    interface Cand { mint: string; score: number; sizeLamports: bigint }
    const cands: Cand[] = [];
    for (const [mint, c] of coins) {
      if (c.born === null || c.complete || c.creatorSold) continue;
      if (c.firstPrice <= 0 || c.price <= 0) continue;
      if (state.positions.has(mint) || held.has(mint)) continue;
      if ((cooledUntil.get(mint) ?? -1) > slot) continue;
      const age = slot - c.born;
      if (age < P.minAgeSlots || age > P.maxAgeSlots) continue;
      if (slot - c.lastTradeSlot > 160) continue; // wave must still be live
      const curve = state.curves.get(mint);
      if (!curve || curve.complete) continue;
      const realSol = Number(curve.real_quote_reserves) / SOL;
      if (realSol < minRealSol || realSol > P.maxRealSol) continue;
      const runUp = c.price / c.firstPrice - 1;
      if (runUp < minRunUp || runUp > P.maxRunUp) continue;
      const ago = priceAgo(c, slot, P.recentBackSlots);
      if (ago <= 0) continue;
      const recent = c.price / ago - 1;
      if (recent < P.minRecent || recent > P.maxRecent) continue;
      if (c.buys < minBuys || c.buyers.size < P.minBuyers) continue;
      if (c.buys / Math.max(1, c.buys + c.sells) < P.minBuyShare) continue;
      const flow = netFlow(c, slot);
      if (flow < minNetFlow) continue;
      if (recentSellShare(c, slot) > P.maxRecentSellShare) continue;
      // Rank by flow strength and fresh momentum, discounted for lateness
      // and rewarded for breadth of distinct buyers.
      const breadth = Math.min(2, 0.7 + c.buyers.size / 12);
      const score = flow * (1 + recent) * breadth * (1 - age / (P.maxAgeSlots * 2.2));
      const capUse = (state.maxBuyLamports(mint) * 94n) / 100n;
      let size = BigInt(Math.floor(P.sizeSol * SOL));
      if (size > capUse) size = capUse;
      if (size < BigInt(Math.floor(P.minTicketSol * SOL))) continue;
      cands.push({ mint, score, sizeLamports: size });
    }
    cands.sort((a, b) => b.score - a.score || (a.mint < b.mint ? -1 : 1));

    let cashLeft = freeCash;
    for (const cand of cands.slice(0, room)) {
      const sizeSol = Number(cand.sizeLamports) / SOL;
      if (sizeSol + 0.01 > cashLeft) continue;
      orders.push({ side: 'buy', mint: cand.mint, quote_lamports: cand.sizeLamports, max_slippage_bps: P.buySlippageBps });
      held.set(cand.mint, { entrySlot: slot, peakRatio: 1, selling: false });
      entriesSent++;
      cashLeft -= sizeSol;
      if (entriesSent >= P.maxEntries) break;
    }
    return orders;
  },
});
