import { cmpDec, divDec, formatDec, mulDec, parseDec, roundDec } from "./decimal.ts";
import { cents, filled, num, trimPrice } from "./money.ts";
import type { Cur, DualFix, DualSettlement, DualTerms, Hold, Plan, StableTerms } from "./types.ts";

/**
 * 双币到期结算。
 *
 * 持有期间的市值仍是本金 + 实际收益额，不用方向，也不用标的现价。
 * 实际收益额 = 本金 × 实际收益率。法币按分四舍五入，比特币数量保留 8 位小数。
 *
 * 到期判断只用行权日香港时间 16:00 的比特币价格和预计行权价：
 * - 本金是美元或人民币（稳定币双币）：实际价格 > 行权价则不行权，否则行权。相等算行权。
 * - 本金是比特币：相反。实际价格 > 行权价则行权，否则不行权。相等算不行权。
 *
 * 稳定币双币未行权：本金加收益留在原币种，归入稳定币。
 * 稳定币双币行权：本金加收益按行权价换成比特币，归入比特币。
 * 比特币双币未行权：本金加收益留在比特币，归入比特币。
 * 比特币双币行权：本金加收益按行权价换成美元，归入稳定币。
 * 归入的那一笔不沿用双币的名称：比特币叫「比特币」，稳定币叫「USDC」。
 * 存放平台默认「交易所活期理财」。已经改过的名称或平台会保留。
 *
 * 缺实际收益率、行权价、本金，或没有 16:00 价格时，不结算，也不补一个数。
 * 手填价格只在数字完整时采用。输入过程中的前缀不会结算，也不会改已经归档的归类。
 * 改完完整的 16:00 价格后，按原来的行权规则重算，归入行在稳定币和比特币之间改，不另记一笔。
 * 归档后的双币不再计入进行中的双币；金额只在归入的那一笔记上。
 */

const BTC_PLACES = 8;
const HKT_SUFFIX = "+08:00";
const PROCEEDS_PLATFORM = "交易所活期理财";
const LEGACY_PROCEEDS_NAME = "双币结算";

export type DualKind = "stable" | "btc";
export type DualBlockReason = "actual" | "price" | "strike" | "principal";

export interface SettlementQuote {
  expiry: string;
  at: string;
  price: string;
  via: string;
}

export interface SpotQuote {
  price: number;
  via: string;
  asOf: string | null;
}

/** `YYYY-MM-DDTHH:mm:ss+08:00` for 16:00 on that Hong Kong calendar date. Empty when the date is not real. */
export function settlementStamp(expiry: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(expiry.trim());
  if (!match) return "";
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return "";
  return `${match[1]}-${match[2]}-${match[3]}T16:00:00${HKT_SUFFIX}`;
}

export function settlementInstant(expiry: string): number | null {
  const stamp = settlementStamp(expiry);
  if (!stamp) return null;
  const ms = Date.parse(stamp);
  return Number.isFinite(ms) ? ms : null;
}

/** True once 16:00 Hong Kong time on the expiry date has been reached. */
export function isDue(expiry: string, now: Date): boolean {
  const ms = settlementInstant(expiry);
  if (ms == null) return false;
  return now.getTime() >= ms;
}

/** Principal currency chooses the rule. Anything other than bitcoin follows the stablecoin rule. */
export function dualKind(cur: Cur): DualKind {
  return cur === "BTC" ? "btc" : "stable";
}

export function isSettledDual(hold: Pick<Hold, "section" | "dual">): boolean {
  if (hold.section !== "dual" || !hold.dual?.settlement) return false;
  const stamp = settlementStamp(hold.dual.expiry);
  if (!stamp || hold.dual.settlement.at !== stamp) return false;
  return usableStoredPrice(hold.dual.settlement.price, hold.dual.settlement.via, hold.dual.strike);
}

/**
 * Price above the strike exercises a bitcoin dual and skips a stablecoin dual.
 * Equal prices exercise only the stablecoin dual.
 */
export function willExercise(kind: DualKind, price: bigint, strike: bigint): boolean {
  const cmp = cmpDec(price, strike);
  if (kind === "stable") return cmp <= 0;
  return cmp > 0;
}

export function needsSettlementQuote(hold: Hold, now: Date): boolean {
  if (hold.section !== "dual" || !hold.dual) return false;
  if (!isDue(hold.dual.expiry, now)) return false;
  const stamp = settlementStamp(hold.dual.expiry);
  const fix = hold.dual.fix;
  if (fix && fix.at === stamp && usableStoredPrice(fix.price, fix.via, hold.dual.strike)) return false;
  const settlement = hold.dual.settlement;
  if (settlement && settlement.at === stamp && usableStoredPrice(settlement.price, settlement.via, hold.dual.strike)) return false;
  return true;
}

export function bookBtcUsd(holds: readonly { section?: Hold["section"]; px: string; priceSource?: Hold["priceSource"] }[]): number | null {
  for (const hold of holds) {
    if (hold.section !== "btc" && hold.priceSource !== "bitcoin") continue;
    const price = num(hold.px);
    if (price > 0) return price;
  }
  return null;
}

export function hasSettlement(plan: Plan): boolean {
  return plan.holds.some((hold) => isSettledDual(hold) || !!hold.settledFrom);
}

export function settlementAppeared(before: Plan, after: Plan): boolean {
  return !hasSettlement(before) && hasSettlement(after);
}

interface Parts {
  principal: bigint;
  profit: bigint;
  total: bigint;
}

function cleanDecimal(raw: string): string {
  return String(raw ?? "")
    .trim()
    .replace(/[%％,\s，]/g, "");
}

function positive(raw: string): bigint | null {
  const parsed = parseDec(cleanDecimal(raw));
  if (parsed == null || parsed <= 0n) return null;
  return parsed;
}

/** A finished decimal, not a prefix such as `9` or `49344.`. */
function finishedDecimal(raw: string): boolean {
  return /^\d+(?:\.\d+)?$/.test(cleanDecimal(raw));
}

/**
 * Hand-typed 16:00 prices are used only after the number is complete.
 * A prefix typed on the way to the full print is ignored, even if it is already
 * greater than zero. When the strike is known, the typed price also has to sit
 * in a wide band around that strike so a one-digit prefix cannot settle.
 * Quotes from Coinbase or Bitstamp do not use this band.
 */
export function handPriceReady(price: string, strike: string): boolean {
  if (!finishedDecimal(price) || !positive(price)) return false;
  const mark = positive(price);
  const hurdle = positive(strike);
  if (!mark) return false;
  if (!hurdle) return true;
  const low = hurdle / 5n;
  const high = hurdle * 5n;
  return mark >= low && mark <= high;
}

function usableStoredPrice(price: string, via: string, strike: string): boolean {
  if ((via || "手填") === "手填") return handPriceReady(price, strike);
  return !!positive(price);
}

function fiatText(amount: number): string {
  return amount.toFixed(2).replace(/\.00$/, "").replace(/(\.\d)0$/, "$1");
}

function fiatParts(principalRaw: string, rateRaw: string): { principal: number; profit: number; total: number } | null {
  if (!filled(principalRaw)) return null;
  const principal = cents(num(principalRaw));
  if (!filled(rateRaw)) return { principal, profit: 0, total: principal };
  const profit = cents((principal * num(rateRaw)) / 100);
  return { principal, profit, total: cents(principal + profit) };
}

/** Bitcoin principal and profit, rounded to 8 decimal places. Blank rate yields zero profit. */
export function btcParts(principalRaw: string, rateRaw: string): Parts | null {
  const parsed = parseDec(cleanDecimal(principalRaw));
  if (parsed == null) return null;
  const principal = roundDec(parsed, BTC_PLACES);
  if (!filled(rateRaw)) return { principal, profit: 0n, total: principal };
  const rate = parseDec(cleanDecimal(rateRaw));
  if (rate == null) return null;
  const hundred = parseDec("100");
  if (hundred == null) return null;
  const scaled = divDec(mulDec(principal, rate), hundred);
  if (scaled == null) return null;
  const profit = roundDec(scaled, BTC_PLACES);
  return { principal, profit, total: roundDec(principal + profit, BTC_PLACES) };
}

function fiatFromBtc(qty: bigint, strikeRaw: string): number | null {
  const strike = positive(strikeRaw);
  if (strike == null) return null;
  const raw = mulDec(qty, strike);
  return Number(formatDec(roundDec(raw, 2)));
}

function btcFromFiat(total: number, strikeRaw: string): string | null {
  const amount = parseDec(cents(total).toFixed(2));
  const strike = positive(strikeRaw);
  if (amount == null || strike == null) return null;
  const qty = divDec(amount, strike);
  if (qty == null) return null;
  return formatDec(roundDec(qty, BTC_PLACES));
}

interface ResolvedPrice {
  at: string;
  price: string;
  via: string;
}

function storedPrice(dual: DualTerms, stamp: string): ResolvedPrice | null {
  const fix = dual.fix;
  if (fix && fix.at === stamp && usableStoredPrice(fix.price, fix.via, dual.strike)) return { at: stamp, price: cleanDecimal(fix.price), via: fix.via || "手填" };
  const settlement = dual.settlement;
  if (settlement && settlement.at === stamp && usableStoredPrice(settlement.price, settlement.via, dual.strike)) {
    return { at: stamp, price: cleanDecimal(settlement.price), via: settlement.via };
  }
  return null;
}

function quotePrice(quote: SettlementQuote | undefined, stamp: string): ResolvedPrice | null {
  if (!quote || quote.at !== stamp || !positive(quote.price)) return null;
  return { at: stamp, price: cleanDecimal(quote.price), via: quote.via };
}

interface ProceedsSpec {
  holdingId: string;
  section: "btc" | "stable";
  cur: Cur;
  holdingQty: string;
  costBasis: string;
  stable?: StableTerms;
  settlement: DualSettlement;
  fix: DualFix;
}

function stableTerms(principal: string, profit: string): StableTerms {
  return { platform: PROCEEDS_PLATFORM, chain: "", principal, apr: "", actualAmount: profit, period: "", risk: "" };
}

function proceedsName(section: "btc" | "stable"): string {
  return section === "btc" ? "比特币" : "USDC";
}

/**
 * Empty, the parent dual's name, 「双币结算」, or the other section's own default
 * still count as unset. Any other text was typed by hand and is kept.
 */
function nameNeedsDefault(current: string, dual: Hold, section: "btc" | "stable"): boolean {
  const name = current.trim();
  if (!name || name === dual.name.trim() || name === LEGACY_PROCEEDS_NAME) return true;
  if (name === "比特币" || name === "USDC") return name !== proceedsName(section);
  return false;
}

function visiblePlatform(hold: Hold): string {
  if (hold.section === "stable") return hold.stable?.platform ?? "";
  return hold.platform ?? "";
}

/** Empty, or still equal to the parent dual's platform, still counts as unset. */
function platformNeedsDefault(current: string, dual: Hold): boolean {
  const platform = current.trim();
  const parent = dual.dual?.platform.trim() ?? "";
  return !platform || platform === parent;
}

/**
 * Put the canonical name and default platform on a proceeds row.
 * A name or platform the user has since changed is left as they wrote it.
 * `previous` is the stored row when a rewrite has already replaced fields.
 */
function applyProceedsLabels(hold: Hold, section: "btc" | "stable", dual: Hold, previous: Hold = hold): Hold {
  let next = hold;
  if (nameNeedsDefault(previous.name, dual, section)) {
    const name = proceedsName(section);
    if (next.name !== name) next = { ...next, name };
  }
  const currentPlatform = visiblePlatform(previous);
  const platform = platformNeedsDefault(currentPlatform, dual) ? PROCEEDS_PLATFORM : currentPlatform;
  if (section === "btc") {
    if ((next.platform ?? "") !== platform) next = { ...next, platform };
  } else {
    const stable = next.stable ?? { platform: "", chain: "", principal: next.qty, apr: "", actualAmount: "", period: "", risk: "" };
    if (next.stable == null || stable.platform !== platform) next = { ...next, stable: { ...stable, platform } };
  }
  return next;
}

function decide(hold: Hold, quote: SettlementQuote | undefined, now: Date): { phase: "keep" } | { phase: "clear" } | { phase: "block"; fix?: DualFix; reasons: DualBlockReason[] } | { phase: "settle"; spec: ProceedsSpec } {
  const dual = hold.dual;
  if (!dual) return { phase: "keep" };
  const stamp = settlementStamp(dual.expiry);
  if (!stamp || !isDue(dual.expiry, now)) {
    if (dual.settlement || dual.fix) return { phase: "clear" };
    return { phase: "keep" };
  }
  const price = storedPrice(dual, stamp) ?? quotePrice(quote, stamp);
  const reasons: DualBlockReason[] = [];
  if (!filled(dual.actual) || parseDec(cleanDecimal(dual.actual)) == null) reasons.push("actual");
  if (!price) reasons.push("price");
  if (!positive(dual.strike)) reasons.push("strike");
  const kind = dualKind(hold.cur);
  const parts = kind === "btc" ? btcParts(dual.principal || hold.qty, dual.actual) : null;
  const fiat = kind === "stable" ? fiatParts(dual.principal || hold.qty, dual.actual) : null;
  if (kind === "btc" ? parts == null : fiat == null) reasons.push("principal");
  if (reasons.length > 0 || !price) {
    return { phase: "block", fix: price ? { at: price.at, price: price.price, via: price.via } : undefined, reasons };
  }
  const strike = positive(dual.strike);
  const mark = positive(price.price);
  if (!strike || !mark) return { phase: "block", fix: { at: price.at, price: price.price, via: price.via }, reasons: ["strike"] };
  const exercised = willExercise(kind, mark, strike);
  const holdingId = hold.dual?.settlement?.holdingId || `settle-${hold.id}`;
  let settlement: DualSettlement;
  let holdingQty = "";
  let costBasis = "";
  let stable: StableTerms | undefined;
  let section: "btc" | "stable";
  let cur: Cur;
  if (kind === "stable" && fiat) {
    if (!exercised) {
      section = "stable";
      cur = hold.cur === "CNY" ? "CNY" : "USD";
      holdingQty = fiatText(fiat.principal);
      costBasis = holdingQty;
      stable = stableTerms(holdingQty, fiatText(fiat.profit));
      settlement = {
        at: price.at,
        price: price.price,
        via: price.via,
        exercised: false,
        section,
        cur,
        qty: fiatText(fiat.total),
        principal: holdingQty,
        profit: fiatText(fiat.profit),
        costBasis,
        holdingId,
      };
    } else {
      const qty = btcFromFiat(fiat.total, dual.strike);
      if (!qty) return { phase: "block", fix: { at: price.at, price: price.price, via: price.via }, reasons: ["strike"] };
      section = "btc";
      cur = "BTC";
      holdingQty = qty;
      costBasis = fiatText(fiat.principal);
      settlement = {
        at: price.at,
        price: price.price,
        via: price.via,
        exercised: true,
        section,
        cur,
        qty,
        principal: fiatText(fiat.principal),
        profit: fiatText(fiat.profit),
        costBasis,
        holdingId,
      };
    }
  } else if (parts) {
    if (!exercised) {
      section = "btc";
      cur = "BTC";
      holdingQty = formatDec(parts.total);
      costBasis = "";
      settlement = {
        at: price.at,
        price: price.price,
        via: price.via,
        exercised: false,
        section,
        cur,
        qty: holdingQty,
        principal: formatDec(parts.principal),
        profit: formatDec(parts.profit),
        costBasis,
        holdingId,
      };
    } else {
      const totalUsd = fiatFromBtc(parts.total, dual.strike);
      const principalUsd = fiatFromBtc(parts.principal, dual.strike);
      if (totalUsd == null || principalUsd == null) return { phase: "block", fix: { at: price.at, price: price.price, via: price.via }, reasons: ["strike"] };
      const profitUsd = cents(totalUsd - principalUsd);
      section = "stable";
      cur = "USD";
      holdingQty = fiatText(principalUsd);
      costBasis = holdingQty;
      stable = stableTerms(holdingQty, fiatText(profitUsd));
      settlement = {
        at: price.at,
        price: price.price,
        via: price.via,
        exercised: true,
        section,
        cur,
        qty: fiatText(totalUsd),
        principal: holdingQty,
        profit: fiatText(profitUsd),
        costBasis,
        holdingId,
      };
    }
  } else {
    return { phase: "block", reasons: ["principal"] };
  }
  return {
    phase: "settle",
    spec: {
      holdingId,
      section,
      cur,
      holdingQty,
      costBasis,
      stable,
      settlement,
      fix: { at: price.at, price: price.price, via: price.via },
    },
  };
}

function sameSettlement(a: DualSettlement, b: DualSettlement): boolean {
  return (
    a.at === b.at &&
    a.price === b.price &&
    a.via === b.via &&
    a.exercised === b.exercised &&
    a.section === b.section &&
    a.cur === b.cur &&
    a.qty === b.qty &&
    a.principal === b.principal &&
    a.profit === b.profit &&
    a.costBasis === b.costBasis &&
    a.holdingId === b.holdingId
  );
}

function spotFill(spot: SpotQuote | null, holds: readonly Hold[]): { px: string; via: string; at?: string } | null {
  if (spot && Number.isFinite(spot.price) && spot.price > 0) {
    return { px: trimPrice(spot.price), via: spot.via, at: spot.asOf ?? undefined };
  }
  for (const hold of holds) {
    if (hold.settledFrom) continue;
    if (hold.section !== "btc" && hold.priceSource !== "bitcoin") continue;
    if (num(hold.px) > 0) return { px: hold.px.trim(), via: hold.quoteVia || "", at: hold.lastPriceAt };
  }
  return null;
}

function blankProceeds(spec: ProceedsSpec, dual: Hold, fill: { px: string; via: string; at?: string } | null): Hold {
  const inc = dual.inc !== false;
  const base: Hold = {
    id: spec.holdingId,
    name: proceedsName(spec.section),
    cat: dual.cat || "加密",
    cur: spec.section === "btc" ? "USD" : spec.cur === "CNY" ? "CNY" : "USD",
    qty: spec.holdingQty,
    px: spec.section === "stable" ? "1" : (fill?.px ?? ""),
    inc,
    note: "",
    priceMode: spec.section === "btc" ? "auto" : "manual",
    section: spec.section,
    costPx: "",
    costBasis: spec.costBasis,
    settledFrom: dual.id,
  };
  if (spec.section === "btc") {
    base.platform = PROCEEDS_PLATFORM;
    base.priceSource = "bitcoin";
    if (fill) {
      base.quoteVia = fill.via;
      base.lastPriceAt = fill.at;
      base.priceError = "";
      base.priceStale = false;
    }
  } else if (spec.stable) {
    base.stable = { ...spec.stable, platform: PROCEEDS_PLATFORM };
  }
  return base;
}

function withInc(hold: Hold, inc: boolean): Hold {
  if (hold.inc === inc) return hold;
  return { ...hold, inc };
}

function rewriteProceeds(existing: Hold, spec: ProceedsSpec, dual: Hold, fill: { px: string; via: string; at?: string } | null): Hold {
  const inc = dual.inc !== false;
  const next: Hold = {
    ...existing,
    id: spec.holdingId,
    section: spec.section,
    cur: spec.section === "btc" ? "USD" : spec.cur === "CNY" ? "CNY" : "USD",
    qty: spec.holdingQty,
    costBasis: spec.costBasis,
    costPx: "",
    inc,
    settledFrom: dual.id,
    priceMode: spec.section === "btc" ? "auto" : "manual",
  };
  if (spec.section === "btc") {
    next.priceSource = "bitcoin";
    delete next.stable;
    const carriedStablePx = existing.section === "stable" || next.px.trim() === "1";
    if ((!next.px.trim() || carriedStablePx) && fill) {
      next.px = fill.px;
      next.quoteVia = fill.via;
      next.lastPriceAt = fill.at;
      next.priceError = "";
      next.priceStale = false;
    } else if (carriedStablePx) {
      next.px = "";
    }
  } else {
    next.px = "1";
    next.stable = spec.stable;
    delete next.priceSource;
    delete next.platform;
    next.priceError = "";
    next.priceStale = false;
  }
  if (!next.cat.trim()) next.cat = dual.cat || "加密";
  return applyProceedsLabels(next, spec.section, dual, existing);
}

function dualWithoutSettlement(dual: DualTerms, fix: DualFix | undefined): DualTerms {
  const next: DualTerms = { ...dual };
  delete next.settlement;
  if (fix) next.fix = fix;
  else delete next.fix;
  return next;
}

/**
 * Archive due duals and classify the proceeds.
 * Returns the same plan when nothing changes, so a save is not forced.
 * A later edit of principal, rate, strike, currency, or the 16:00 price recomputes the proceeds.
 * A quantity change on the proceeds row is kept while those inputs stay the same.
 * A name or platform the user changed on the proceeds row is kept.
 * A proceeds name that is still blank, still the parent dual's name, or still「双币结算」is replaced.
 * A proceeds platform that is still blank, or still the parent dual's platform, becomes「交易所活期理财」.
 */
export function applyDualSettlement(plan: Plan, quotes: readonly SettlementQuote[] = [], now = new Date(), spot: SpotQuote | null = null): Plan {
  const byExpiry = new Map(quotes.map((quote) => [quote.expiry, quote]));
  const fill = spotFill(spot, plan.holds);
  let changed = false;
  const next: Hold[] = [];
  const placed = new Set<string>();

  const pushProceeds = (dual: Hold, spec: ProceedsSpec, existing: Hold | undefined, unchanged: boolean) => {
    placed.add(spec.holdingId);
    if (!existing) {
      next.push(blankProceeds(spec, dual, fill));
      changed = true;
      return;
    }
    const inc = dual.inc !== false;
    // Same 16:00 price and terms: keep a later 调仓 on the proceeds row.
    if (unchanged) {
      let kept = withInc(existing, inc);
      if (kept !== existing) changed = true;
      if (spec.section === "btc" && !kept.px.trim() && fill) {
        kept = { ...kept, px: fill.px, quoteVia: fill.via, lastPriceAt: fill.at, priceError: "", priceStale: false };
        changed = true;
      }
      const labeled = applyProceedsLabels(kept, spec.section, dual);
      if (labeled !== kept) {
        kept = labeled;
        changed = true;
      }
      next.push(kept);
      return;
    }
    const rewritten = rewriteProceeds(existing, spec, dual, fill);
    if (rewritten.id !== existing.id) placed.add(existing.id);
    next.push(rewritten);
    changed = true;
  };

  for (const hold of plan.holds) {
    if (hold.settledFrom) continue;
    if (hold.section !== "dual" || !hold.dual) {
      next.push(hold);
      continue;
    }
    const decision = decide(hold, byExpiry.get(hold.dual.expiry), now);
    if (decision.phase === "keep") {
      next.push(hold);
      continue;
    }
    if (decision.phase === "clear" || decision.phase === "block") {
      const fix = decision.phase === "block" ? decision.fix : undefined;
      const stripped = dualWithoutSettlement(hold.dual, fix);
      const same = JSON.stringify(stripped) === JSON.stringify(hold.dual);
      if (same) next.push(hold);
      else {
        next.push({ ...hold, dual: stripped });
        changed = true;
      }
      continue;
    }
    const spec = decision.spec;
    const existingProceeds = plan.holds.find((row) => row.id === spec.holdingId || row.settledFrom === hold.id);
    const stored = hold.dual.settlement;
    const dualNext: DualTerms = { ...hold.dual, fix: spec.fix, settlement: spec.settlement };
    const unchanged = !!stored && sameSettlement(stored, spec.settlement) && hold.dual.fix?.price === spec.fix.price && hold.dual.fix?.at === spec.fix.at && hold.dual.fix?.via === spec.fix.via;
    if (unchanged) next.push(hold);
    else {
      next.push({ ...hold, dual: dualNext });
      changed = true;
    }
    pushProceeds(unchanged ? hold : { ...hold, dual: dualNext }, spec, existingProceeds, unchanged);
  }

  for (const hold of plan.holds) {
    if (!hold.settledFrom) continue;
    if (placed.has(hold.id)) continue;
    changed = true;
  }

  if (!changed) return plan;
  const ids = new Set(next.map((hold) => hold.id));
  const removed = plan.holds.filter((hold) => !ids.has(hold.id)).map((hold) => hold.id);
  const drop = new Set(removed);
  const log = drop.size > 0 ? plan.log.filter((entry) => !drop.has(entry.holdingId)) : plan.log;
  return { ...plan, holds: next, log };
}

/** True when an already-settled proceeds row changed its name or platform. A brand-new proceeds row does not count. */
export function proceedsLabelsChanged(before: Plan, after: Plan): boolean {
  if (before === after) return false;
  const prior = new Map<string, Hold>();
  for (const hold of before.holds) if (hold.settledFrom) prior.set(hold.settledFrom, hold);
  for (const hold of after.holds) {
    if (!hold.settledFrom) continue;
    const old = prior.get(hold.settledFrom);
    if (!old) continue;
    if (old.name !== hold.name) return true;
    if ((old.platform ?? "") !== (hold.platform ?? "")) return true;
    if ((old.stable?.platform ?? "") !== (hold.stable?.platform ?? "")) return true;
  }
  return false;
}

export interface DualView {
  phase: "open" | "blocked" | "settled";
  reasons: DualBlockReason[];
  settlement?: DualSettlement;
}

export function dualView(hold: Hold, now = new Date()): DualView {
  if (hold.section !== "dual" || !hold.dual) return { phase: "open", reasons: [] };
  if (isSettledDual(hold) && hold.dual.settlement) {
    return { phase: "settled", reasons: [], settlement: hold.dual.settlement };
  }
  if (!isDue(hold.dual.expiry, now)) return { phase: "open", reasons: [] };
  const reasons: DualBlockReason[] = [];
  if (!filled(hold.dual.actual) || parseDec(cleanDecimal(hold.dual.actual)) == null) reasons.push("actual");
  const stamp = settlementStamp(hold.dual.expiry);
  if (!storedPrice(hold.dual, stamp)) reasons.push("price");
  if (!positive(hold.dual.strike)) reasons.push("strike");
  const kind = dualKind(hold.cur);
  if (kind === "btc") {
    if (!btcParts(hold.dual.principal || hold.qty, filled(hold.dual.actual) ? hold.dual.actual : "0")) reasons.push("principal");
  } else if (!fiatParts(hold.dual.principal || hold.qty, hold.dual.actual)) reasons.push("principal");
  return { phase: "blocked", reasons };
}

export const BLOCK_LABEL: Record<DualBlockReason, string> = {
  actual: "缺实际收益率",
  price: "缺行权日 16:00 比特币价格",
  strike: "缺行权价",
  principal: "缺本金",
};
