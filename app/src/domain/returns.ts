import { formatDec, mulDec, parseDec } from "./decimal.ts";
import { cents, daysThisYear, filled, fx, num, rateOf } from "./money.ts";
import type { Cur, Hold, Plan, Section, SnapshotItem, YearSnapshot } from "./types.ts";

/**
 * 收益口径。金额一律先四舍五入到分，再相加，避免 9533.699999 这类二进制余数。
 *
 * 先在资产原币里算市值和成本，再按当前汇率把金额换成显示币种。
 * 收益金额和成本用同一个汇率，所以收益率不包含汇率本身的涨跌。
 *
 * 市值
 * - 美股、比特币、现金、其他：数量 × 现价。现价空着则该项未完成，不按 0。
 * - 美股收益 = 市值 − 成本 + 累计股息（税后）。股息留空按 0。
 * - 稳定币：本金 + 已填写的实际收益。没填实际收益时，市值等于本金。
 * - 双币：看方向和标的现价，不猜方向。
 *   低买：现价 < 行权价时，市值 = 本金 ÷ 行权价 × 现价 + 已知收益；现价 ≥ 行权价时，市值 = 本金 + 已知收益。
 *   高卖把比较方向反过来：现价 > 行权价时用「本金 ÷ 行权价 × 现价」，否则用本金。
 *   已知收益只在填写了实际收益时加上。方向、行权价或标的现价缺了，市值留空。
 * - 港险保单不进市值。标成旧项的「港险已缴保费」在用户确认保留之前也不计入。
 *
 * 成本
 * - 填了 costBasis 用它；否则数量 × costPx。
 * - 双币、稳定币在这两项都空时，成本 = 本金。
 * - 从 v2 迁来的现金把面额写成成本，收益从 0 起算。
 * - 成本空着时，总收益留空，不显示成 0。
 *
 * 四项
 * - 总收益额 = 市值 − 成本（美股再加累计股息）。
 * - 总收益率 = 总收益额 / 成本。成本 ≤ 0 不算。
 * - 当年收益额（内部）= 当前（市值 − 成本）− 年初（市值 − 成本）。没有今年 1 月 1 日的快照时留空，不用打开当天的数冒充年初。
 * - 当年年化收益金额 = 当年收益额 ÷ 今年已过天数 × 365。今年已过天数含今天，1 月 1 日按 1 天。
 *   这是按方向市值算出来的，可能行权的低买会是亏损。
 *   双币、稳定币另有「名义年化」= 本金 × 年化率，只标在该项上，不加进总览合计。
 * - 当年收益率 = 当年收益额 / 年初市值。年初市值为 0 时，分母改为今年新增成本。分母仍为 0 则留空。
 * - 也可以只填一个年初总资产（显示币种）。逐项市值都空着时，合计用这个总额；一旦某项填了市值，就按逐项算，不再把总额叠上去。
 *
 * 情景推演（配置页）
 * 月利率 = (1 + 年化收益率 / 100) ^ (1 / 12) − 1
 * 期末 = 起始 × (1 + 月利率) ^ 月数 + 每月投入 × ((1 + 月利率) ^ 月数 − 1) / 月利率
 */

const SECTION_LABEL: Record<Section, string> = {
  us: "美股",
  btc: "比特币",
  dual: "双币",
  stable: "稳定币",
  cash: "现金",
  insurance: "港险",
  other: "其他",
};

export function sectionLabel(section: Section): string {
  return SECTION_LABEL[section];
}

export interface NativeFigures {
  /** Null when the market value cannot be priced yet. */
  market: number | null;
  /** Null when cost was never recorded. */
  cost: number | null;
  pnl: number | null;
  /** pnl / cost. Null when cost is missing or not positive. */
  rate: number | null;
}

function product(a: string, b: string): number | null {
  const left = parseDec(a);
  const right = parseDec(b);
  if (left == null || right == null) return null;
  return cents(Number(formatDec(mulDec(left, right))));
}

export function principalOf(hold: Hold): string {
  if (hold.section === "dual") return hold.dual?.principal || hold.qty;
  if (hold.section === "stable") return hold.stable?.principal || hold.qty;
  return hold.qty;
}

/** Actual profit already entered by hand. Null when the field is blank (unknown, not zero). */
export function statedProfit(hold: Hold): number | null {
  if (hold.section === "dual" && hold.dual) {
    if (!filled(hold.dual.actual) || !hold.dual.actualKind) return null;
    const principal = num(principalOf(hold));
    if (hold.dual.actualKind === "amount") return num(hold.dual.actual);
    return (principal * num(hold.dual.actual)) / 100;
  }
  if (hold.section === "stable" && hold.stable) {
    if (!filled(hold.stable.actualAmount)) return null;
    return num(hold.stable.actualAmount);
  }
  return null;
}

export interface DualSettlement {
  /** Why the formula cannot run. `null` when a value is available. */
  pending: "direction" | "spot" | "strike" | null;
  /** Principal / strike, in the underlying. */
  coinQty: number | null;
  /** Principal plus any filled profit, in the holding currency. */
  cashBack: number | null;
  /** Which branch today's spot selects. */
  applied: "coin" | "cash" | null;
  market: number | null;
}

export function isBtcName(underlying: string): boolean {
  return /^(btc|bitcoin|xbt|比特币)$/i.test(underlying.trim());
}

/** Low-buy converts when spot is below the strike. High-sell converts when spot is above it. */
export function dualSettlement(hold: Hold): DualSettlement | null {
  if (hold.section !== "dual" || !hold.dual) return null;
  const dual = hold.dual;
  const empty: DualSettlement = { pending: "direction", coinQty: null, cashBack: null, applied: null, market: null };
  if (!dual.direction) return empty;
  const principal = num(principalOf(hold));
  const strike = num(dual.strike);
  const spot = num(dual.spot);
  if (!(strike > 0)) return { ...empty, pending: "strike" };
  const profit = statedProfit(hold) ?? 0;
  const coinQty = principal / strike;
  const cashBack = cents(principal + profit);
  if (!(spot > 0)) return { pending: "spot", coinQty, cashBack, applied: null, market: null };
  const converted = cents(coinQty * spot + profit);
  const convert = dual.direction === "low-buy" ? spot < strike : spot > strike;
  return {
    pending: null,
    coinQty,
    cashBack,
    applied: convert ? "coin" : "cash",
    market: convert ? converted : cashBack,
  };
}

export function nativeMarket(hold: Hold): number | null {
  if (hold.section === "dual") {
    const settlement = dualSettlement(hold);
    return settlement?.market ?? null;
  }
  if (hold.section === "stable") {
    const stated = statedProfit(hold);
    const principal = num(principalOf(hold));
    if (stated != null) return cents(principal + stated);
    if (filled(principalOf(hold))) return cents(principal);
    return null;
  }
  if (!filled(hold.px)) return null;
  return product(hold.qty, hold.px);
}

export function nativeCost(hold: Hold): number | null {
  if (filled(hold.costBasis)) return cents(num(hold.costBasis));
  if (filled(hold.costPx) && filled(hold.qty)) return product(hold.qty, hold.costPx!);
  if (hold.section === "dual" || hold.section === "stable") {
    const principal = principalOf(hold);
    if (filled(principal)) return cents(num(principal));
  }
  return null;
}

function dividendOf(hold: Hold): number {
  if (!filled(hold.dividends)) return 0;
  return cents(num(hold.dividends));
}

export function nativeFigures(hold: Hold): NativeFigures {
  const market = nativeMarket(hold);
  const cost = nativeCost(hold);
  if (market == null || cost == null) return { market, cost, pnl: null, rate: null };
  const pnl = cents(market - cost + dividendOf(hold));
  const rate = cost > 0 ? pnl / cost : null;
  return { market, cost, pnl, rate };
}

/** 本金 × 年化率. Null when this is not a dual/stable row or the rate is blank. */
export function nominalAnnualNative(hold: Hold): number | null {
  if (hold.section !== "dual" && hold.section !== "stable") return null;
  const apr = hold.section === "dual" ? hold.dual?.apr : hold.stable?.apr;
  if (!filled(apr)) return null;
  const principal = num(principalOf(hold));
  if (!(principal > 0)) return null;
  return cents((principal * num(apr)) / 100);
}

export interface AssetReturn {
  id: string;
  pnl: number | null;
  rate: number | null;
  /** Year-to-date profit in display currency. Null without a 1 January snapshot. */
  ytd: number | null;
  ytdRate: number | null;
  /** Mark-to-market 当年年化收益金额. Never the nominal APR amount. */
  yearAnnual: number | null;
  /** 本金 × 年化率, display currency. Separate from yearAnnual. */
  nominalAnnual: number | null;
  market: number | null;
  cost: number | null;
  pending: boolean;
}

export interface ReturnReport {
  pnl: number | null;
  rate: number | null;
  ytd: number | null;
  ytdRate: number | null;
  yearAnnual: number | null;
  assets: AssetReturn[];
  /** True when at least one included asset is missing a price or a cost. */
  incomplete: boolean;
  /** False until this calendar year has a snapshot dated 1 January. */
  hasYearStart: boolean;
}

function snapshotOf(plan: Plan, year: number): YearSnapshot | undefined {
  return (plan.snapshots ?? []).find((row) => row.year === year);
}

function itemOf(snapshot: YearSnapshot | undefined, id: string): SnapshotItem | undefined {
  return snapshot?.items.find((item) => item.id === id);
}

/**
 * (1 + totalReturnRate) ^ (365 / holdingDays) − 1.
 * Not the year-to-date figure on the overview. Blank under 30 days.
 */
export function annualizedReturn(rate: number | null, holdingDays: number | null): number | null {
  if (rate == null || holdingDays == null || holdingDays < 30) return null;
  if (rate <= -1) return null;
  return (1 + rate) ** (365 / holdingDays) - 1;
}

function toDisp(amount: number | null, cur: Cur, disp: Cur, rate: number | null): number | null {
  if (amount == null) return null;
  const converted = fx(amount, cur, disp, rate);
  return converted == null ? null : cents(converted);
}

/** A snapshot counts as year-start only when it is dated 1 January. Other dates are not used. */
export function hasJan1Snapshot(plan: Plan, now = new Date()): boolean {
  const year = now.getFullYear();
  const snapshot = snapshotOf(plan, year);
  return !!snapshot && snapshot.takenAt.startsWith(`${year}-01-01`);
}

export function assetReturn(plan: Plan, hold: Hold, now = new Date()): AssetReturn {
  const fxRate = rateOf(plan.rate);
  const figures = nativeFigures(hold);
  const pending = hold.inc !== false && figures.market == null && (hold.name.trim() !== "" || hold.qty.trim() !== "" || filled(hold.px) || hold.section === "dual");
  const year = now.getFullYear();
  const yearStart = hasJan1Snapshot(plan, now) ? snapshotOf(plan, year) : undefined;
  const item = itemOf(yearStart, hold.id);
  const startMarket = !yearStart ? null : item && filled(item.nativeValue) ? cents(num(item.nativeValue)) : item ? null : 0;
  const startCost = !yearStart ? null : item && filled(item.costBasis) ? cents(num(item.costBasis)) : item ? null : 0;
  let ytdNative: number | null = null;
  if (yearStart && figures.pnl != null) {
    if (startMarket == null || startCost == null) ytdNative = null;
    else ytdNative = cents(figures.pnl - (startMarket - startCost));
  }
  const startMarketDisp = toDisp(startMarket, hold.cur, plan.disp, fxRate);
  const ytd = toDisp(ytdNative, hold.cur, plan.disp, fxRate);
  let ytdRate: number | null = null;
  if (ytd != null) {
    if (startMarketDisp != null && startMarketDisp > 0) ytdRate = ytd / startMarketDisp;
    else {
      const added = figures.cost != null && startCost != null ? figures.cost - startCost : figures.cost;
      const addedDisp = toDisp(added, hold.cur, plan.disp, fxRate);
      ytdRate = addedDisp != null && addedDisp > 0 ? ytd / addedDisp : null;
    }
  }
  const lumpOnly = !!yearStart && filled(yearStart.totalDisp) && !yearStart.items.some((row) => filled(row.nativeValue));
  const ytdForAnnual = lumpOnly ? null : ytd;
  const yearAnnual = ytdForAnnual == null ? null : cents((ytdForAnnual / daysThisYear(now)) * 365);
  const nominalNative = nominalAnnualNative(hold);
  return {
    id: hold.id,
    pnl: toDisp(figures.pnl, hold.cur, plan.disp, fxRate),
    rate: figures.rate,
    ytd: lumpOnly ? null : ytd,
    ytdRate: lumpOnly ? null : ytdRate,
    yearAnnual,
    nominalAnnual: nominalNative == null ? null : toDisp(nominalNative, hold.cur, plan.disp, fxRate),
    market: toDisp(figures.market, hold.cur, plan.disp, fxRate),
    cost: toDisp(figures.cost, hold.cur, plan.disp, fxRate),
    pending,
  };
}

function included(hold: Hold): boolean {
  return hold.inc !== false && (hold.name.trim() !== "" || hold.qty.trim() !== "" || filled(hold.px) || filled(hold.costBasis) || filled(hold.costPx));
}

export function portfolioReturns(plan: Plan, now = new Date()): ReturnReport {
  const assets = plan.holds.filter(included).map((hold) => assetReturn(plan, hold, now));
  let pnl = 0;
  let cost = 0;
  let ytd = 0;
  let yearAnnual = 0;
  let startMarket = 0;
  let addedCost = 0;
  let pnlRows = 0;
  let ytdRows = 0;
  let annualRows = 0;
  const year = now.getFullYear();
  const snapshot = hasJan1Snapshot(plan, now) ? snapshotOf(plan, year) : undefined;
  const fxRate = rateOf(plan.rate);
  for (const hold of plan.holds.filter(included)) {
    const row = assets.find((item) => item.id === hold.id)!;
    if (row.pnl != null && row.cost != null) {
      pnl = cents(pnl + row.pnl);
      cost = cents(cost + row.cost);
      pnlRows += 1;
    }
    if (row.yearAnnual != null) {
      yearAnnual = cents(yearAnnual + row.yearAnnual);
      annualRows += 1;
    }
    if (row.ytd != null) {
      ytd = cents(ytd + row.ytd);
      ytdRows += 1;
      const item = itemOf(snapshot, hold.id);
      const startNative = item && filled(item.nativeValue) ? cents(num(item.nativeValue)) : item ? null : 0;
      const start = toDisp(startNative, hold.cur, plan.disp, fxRate);
      if (start != null) startMarket = cents(startMarket + start);
      const startCostNative = item && filled(item.costBasis) ? cents(num(item.costBasis)) : item ? null : 0;
      const costNow = nativeCost(hold);
      if (costNow != null && startCostNative != null) {
        const added = toDisp(Math.max(0, costNow - startCostNative), hold.cur, plan.disp, fxRate);
        if (added != null) addedCost = cents(addedCost + added);
      }
    }
  }
  const rate = pnlRows > 0 && cost > 0 ? pnl / cost : null;
  let ytdRate: number | null = null;
  let ytdTotal = ytdRows > 0 ? ytd : null;
  let annualTotal = annualRows > 0 ? yearAnnual : null;
  const lumpOnly = !!snapshot && filled(snapshot.totalDisp) && !snapshot.items.some((row) => filled(row.nativeValue));
  if (lumpOnly && snapshot) {
    let today = 0;
    let anyMarket = false;
    for (const row of assets) {
      if (row.market == null) continue;
      today = cents(today + row.market);
      anyMarket = true;
    }
    if (anyMarket) {
      const start = cents(num(snapshot.totalDisp));
      ytdTotal = cents(today - start);
      ytdRate = start > 0 ? ytdTotal / start : null;
      annualTotal = cents((ytdTotal / daysThisYear(now)) * 365);
    }
  } else if (ytdRows > 0) {
    if (startMarket > 0) ytdRate = ytd / startMarket;
    else if (addedCost > 0) ytdRate = ytd / addedCost;
  }
  return {
    pnl: pnlRows > 0 ? pnl : null,
    rate,
    ytd: ytdTotal,
    ytdRate,
    yearAnnual: annualTotal,
    assets,
    incomplete: assets.some((row) => row.pending || row.pnl == null),
    hasYearStart: hasJan1Snapshot(plan, now),
  };
}

/**
 * Saving a year-start figure dates the snapshot 1 January.
 * Opening the app never writes today's market value into that snapshot.
 */
export function upsertSnapshotItem(plan: Plan, year: number, id: string, patch: { nativeValue?: string; costBasis?: string }): Plan {
  const snapshots = [...(plan.snapshots ?? [])];
  let snapshot = snapshots.find((row) => row.year === year);
  if (!snapshot) {
    snapshot = { year, takenAt: `${year}-01-01T00:00`, manual: true, items: [] };
    snapshots.push(snapshot);
  }
  const items = snapshot.items.filter((item) => item.id !== id);
  const current = snapshot.items.find((item) => item.id === id);
  const hold = plan.holds.find((item) => item.id === id);
  items.push({
    id,
    nativeValue: patch.nativeValue !== undefined ? patch.nativeValue : (current?.nativeValue ?? ""),
    costBasis: patch.costBasis !== undefined ? patch.costBasis : (current?.costBasis ?? ""),
    qty: current?.qty ?? hold?.qty ?? "",
  });
  const next: YearSnapshot = { ...snapshot, takenAt: `${year}-01-01T00:00`, manual: true, items };
  return { ...plan, snapshots: snapshots.map((row) => (row.year === year ? next : row)) };
}

/** A single 1 January portfolio total in display currency. Per-asset values, once filled, take over. */
export function setYearStartTotal(plan: Plan, year: number, totalDisp: string): Plan {
  const snapshots = [...(plan.snapshots ?? [])];
  const current = snapshots.find((row) => row.year === year);
  const next: YearSnapshot = {
    year,
    takenAt: `${year}-01-01T00:00`,
    manual: true,
    items: current?.items ?? [],
    totalDisp,
  };
  const rest = snapshots.filter((row) => row.year !== year);
  return { ...plan, snapshots: [...rest, next] };
}

export interface TrendPoint {
  label: string;
  /** Display-currency total. Null when that point could not be priced. */
  value: number | null;
}

/** One bar per saved year-start snapshot, plus today. */
export function trendPoints(plan: Plan, todayValue: number | null): TrendPoint[] {
  const fxRate = rateOf(plan.rate);
  const points: TrendPoint[] = [];
  const years = [...(plan.snapshots ?? [])].sort((a, b) => a.year - b.year);
  for (const snapshot of years) {
    let sum = 0;
    let gap = false;
    if (snapshot.items.length === 0) gap = true;
    for (const item of snapshot.items) {
      if (!filled(item.nativeValue)) {
        gap = true;
        continue;
      }
      const hold = plan.holds.find((row) => row.id === item.id);
      const cur = hold?.cur ?? plan.disp;
      const converted = fx(num(item.nativeValue), cur, plan.disp, fxRate);
      if (converted == null) gap = true;
      else sum += converted;
    }
    if (!snapshot.takenAt.startsWith(`${snapshot.year}-01-01`)) continue;
    points.push({ label: `${snapshot.year} 年初`, value: gap && sum === 0 ? null : cents(sum) });
  }
  points.push({ label: "今天", value: todayValue == null ? null : cents(todayValue) });
  return points;
}
