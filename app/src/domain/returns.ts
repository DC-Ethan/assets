import { formatDec, mulDec, parseDec } from "./decimal.ts";
import { filled, fx, localStamp, num, rateOf } from "./money.ts";
import type { Cur, Hold, Plan, Section, SnapshotItem, YearSnapshot } from "./types.ts";

/**
 * 收益口径
 *
 * 先在资产原币里算市值和成本，再按「当前汇率」把金额换成显示币种。
 * 收益金额和成本用同一个汇率，所以收益率不包含汇率本身的涨跌，只是把原币收益换成显示币种后的金额。
 *
 * 市值
 * - 美股、比特币、现金、其他，以及仍留在账本里的旧保险持仓：数量 × 现价。现价空着则该项未完成，不按 0。
 * - 双币、稳定币：本金 + 已填写的实际收益。实际收益没填时，若旧账本有单价，仍用数量 × 单价，避免迁移改掉市值；否则市值等于本金。
 * - 港险保单（policies）不进市值，也不进这四项收益。保费是缴费安排，不是可计价持仓。
 *
 * 成本
 * - 填了 costBasis 就用这笔原币总额。
 * - 否则用 数量 × costPx（美股的成本价）。
 * - 双币、稳定币在上面都空着时，成本 = 本金。
 * - 从 v2 迁过来的现金，会把当时面额写入 costBasis，所以默认收益是 0。之后可以改成本（例如汇入时的成本）。
 * - 成本仍然空着时，收益留空，不显示成 0。
 *
 * 总收益金额 = 市值 − 成本。
 * 总收益率 = 总收益金额 / 成本。成本 ≤ 0 时不计算收益率。
 *
 * 年初快照
 * 本地日历年第一次打开时，记下当时每项的原币市值、成本和数量。
 * 这一年已经有快照就不再自动覆盖，包括用户改过的年初值。
 * 快照是「这一年第一次打开时」的数，不是交易所 1 月 1 日的收盘。
 * 如果第一次打开不是元旦，当年收益只覆盖打开之后的变化，可以把年初值改成自己的数字。
 *
 * 当年收益金额 = 当前（市值 − 成本）− 年初（市值 − 成本）。
 * 今年新增的、快照里没有的，年初收益和年初市值按 0。
 * 当年收益率 = 当年收益金额 / 年初市值。
 * 年初市值为 0 时，分母改为 max(当前成本 − 年初成本, 0)，也就是今年新增的成本。
 * 分母仍为 0 则当年收益率留空。
 *
 * 年化（只在详情里，且必须同时满足：成本 > 0、总收益率 > -100%、变更记录最早日期距今至少 30 天）
 * 年化收益率 = (1 + 总收益率) ^ (365 / 持有天数) − 1。
 * 不足 30 天不年化：几天的涨跌如果按 365 次方，数字会失真。没有变更记录也不显示，也不拿名义年化来充数。
 *
 * 双币、稳定币上填写的「年化收益率」是名义年化，原样展示，不由上面的公式反推，也不拿来估算实际收益。
 *
 * 情景推演（配置页，沿用旧口径，见 summary.project）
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
  return Number(formatDec(mulDec(left, right)));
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

export function nativeMarket(hold: Hold): number | null {
  const stated = statedProfit(hold);
  if (stated != null && (hold.section === "dual" || hold.section === "stable")) {
    return num(principalOf(hold)) + stated;
  }
  if (!filled(hold.px)) {
    if ((hold.section === "dual" || hold.section === "stable") && filled(principalOf(hold))) return num(principalOf(hold));
    const present = hold.name.trim() !== "" || hold.qty.trim() !== "" || (hold.ticker ?? "").trim() !== "";
    return present ? null : null;
  }
  const value = product(hold.qty, hold.px);
  return value;
}

export function nativeCost(hold: Hold): number | null {
  if (filled(hold.costBasis)) return num(hold.costBasis);
  if (filled(hold.costPx) && filled(hold.qty)) return product(hold.qty, hold.costPx!);
  if (hold.section === "dual" || hold.section === "stable") {
    const principal = principalOf(hold);
    if (filled(principal)) return num(principal);
  }
  return null;
}

export function nativeFigures(hold: Hold): NativeFigures {
  const market = nativeMarket(hold);
  const cost = nativeCost(hold);
  if (market == null || cost == null) return { market, cost, pnl: null, rate: null };
  const pnl = market - cost;
  const rate = cost > 0 ? pnl / cost : null;
  return { market, cost, pnl, rate };
}

export interface AssetReturn {
  id: string;
  pnl: number | null;
  rate: number | null;
  ytd: number | null;
  ytdRate: number | null;
  /** Annualized total return, or null when the formula does not apply. */
  annualized: number | null;
  holdingDays: number | null;
  market: number | null;
  cost: number | null;
  pending: boolean;
}

export interface ReturnReport {
  pnl: number | null;
  rate: number | null;
  ytd: number | null;
  ytdRate: number | null;
  assets: AssetReturn[];
  /** True when at least one included asset is missing a price or a cost. */
  incomplete: boolean;
}

function snapshotOf(plan: Plan, year: number): YearSnapshot | undefined {
  return (plan.snapshots ?? []).find((row) => row.year === year);
}

function itemOf(snapshot: YearSnapshot | undefined, id: string): SnapshotItem | undefined {
  return snapshot?.items.find((item) => item.id === id);
}

function daysBetween(isoDate: string, now: Date): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!match) return null;
  const start = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diff = Math.round((today.getTime() - start.getTime()) / 86_400_000);
  if (!Number.isFinite(diff)) return null;
  return Math.max(1, diff);
}

/**
 * (1 + totalReturnRate) ^ (365 / holdingDays) − 1.
 * Blank when cost is not positive, the rate is at or below -100%, or there is no ledger date.
 */
export function annualizedReturn(rate: number | null, holdingDays: number | null): number | null {
  if (rate == null || holdingDays == null || holdingDays < 30) return null;
  if (rate <= -1) return null;
  return (1 + rate) ** (365 / holdingDays) - 1;
}

function earliestAt(plan: Plan, holdingId: string): string {
  let best = "";
  for (const entry of plan.log ?? []) {
    if (entry.holdingId !== holdingId) continue;
    if (!best || entry.at < best) best = entry.at;
  }
  return best;
}

function toDisp(amount: number | null, cur: Cur, disp: Cur, rate: number | null): number | null {
  if (amount == null) return null;
  return fx(amount, cur, disp, rate);
}

export function assetReturn(plan: Plan, hold: Hold, now = new Date()): AssetReturn {
  const fxRate = rateOf(plan.rate);
  const figures = nativeFigures(hold);
  const pending = hold.inc !== false && figures.market == null && (hold.name.trim() !== "" || hold.qty.trim() !== "" || filled(hold.px));
  const year = now.getFullYear();
  const item = itemOf(snapshotOf(plan, year), hold.id);
  const startMarket = item && filled(item.nativeValue) ? num(item.nativeValue) : item ? null : 0;
  const startCost = item && filled(item.costBasis) ? num(item.costBasis) : item ? null : 0;
  let ytdNative: number | null = null;
  if (figures.pnl != null) {
    const startPnl = startMarket == null || startCost == null ? null : startMarket - startCost;
    ytdNative = startPnl == null ? null : figures.pnl - startPnl;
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
  const holdingDays = daysBetween(earliestAt(plan, hold.id), now);
  return {
    id: hold.id,
    pnl: toDisp(figures.pnl, hold.cur, plan.disp, fxRate),
    rate: figures.rate,
    ytd,
    ytdRate,
    annualized: annualizedReturn(figures.rate, holdingDays),
    holdingDays,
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
  let startMarket = 0;
  let addedCost = 0;
  let pnlRows = 0;
  let ytdRows = 0;
  const year = now.getFullYear();
  const snapshot = snapshotOf(plan, year);
  const fxRate = rateOf(plan.rate);
  for (const hold of plan.holds.filter(included)) {
    const row = assets.find((item) => item.id === hold.id)!;
    if (row.pnl != null && row.cost != null) {
      pnl += row.pnl;
      cost += row.cost;
      pnlRows += 1;
    }
    if (row.ytd != null) {
      ytd += row.ytd;
      ytdRows += 1;
      const item = itemOf(snapshot, hold.id);
      const startNative = item && filled(item.nativeValue) ? num(item.nativeValue) : item ? null : 0;
      const start = toDisp(startNative, hold.cur, plan.disp, fxRate);
      if (start != null) startMarket += start;
      const startCostNative = item && filled(item.costBasis) ? num(item.costBasis) : item ? null : 0;
      const costNow = nativeCost(hold);
      if (costNow != null && startCostNative != null) {
        const added = toDisp(Math.max(0, costNow - startCostNative), hold.cur, plan.disp, fxRate);
        if (added != null) addedCost += added;
      }
    }
  }
  const rate = pnlRows > 0 && cost > 0 ? pnl / cost : null;
  let ytdRate: number | null = null;
  if (ytdRows > 0) {
    if (startMarket > 0) ytdRate = ytd / startMarket;
    else if (addedCost > 0) ytdRate = ytd / addedCost;
  }
  return {
    pnl: pnlRows > 0 ? pnl : null,
    rate,
    ytd: ytdRows > 0 ? ytd : null,
    ytdRate,
    assets,
    incomplete: assets.some((row) => row.pending || row.pnl == null),
  };
}

export function captureSnapshot(plan: Plan, now = new Date()): YearSnapshot {
  const items: SnapshotItem[] = plan.holds.map((hold) => {
    const market = nativeMarket(hold);
    const cost = nativeCost(hold);
    return {
      id: hold.id,
      nativeValue: market == null ? "" : String(market),
      costBasis: cost == null ? "" : String(cost),
      qty: hold.qty,
    };
  });
  return { year: now.getFullYear(), takenAt: localStamp(now), manual: false, items };
}

/** First open of this calendar year records a snapshot. An existing year is left untouched. */
export function ensureYearSnapshot(plan: Plan, now = new Date()): Plan {
  const year = now.getFullYear();
  const snapshots = plan.snapshots ?? [];
  if (snapshots.some((row) => row.year === year)) return { ...plan, snapshots };
  if (plan.holds.length === 0) return { ...plan, snapshots };
  return { ...plan, snapshots: [...snapshots, captureSnapshot(plan, now)] };
}

export function upsertSnapshotItem(plan: Plan, year: number, id: string, patch: { nativeValue?: string; costBasis?: string }, now = new Date()): Plan {
  const snapshots = [...(plan.snapshots ?? [])];
  let snapshot = snapshots.find((row) => row.year === year);
  if (!snapshot) {
    snapshot = { year, takenAt: localStamp(now), manual: true, items: [] };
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
  const next: YearSnapshot = { ...snapshot, manual: true, items };
  return { ...plan, snapshots: snapshots.map((row) => (row.year === year ? next : row)) };
}

export interface TrendPoint {
  label: string;
  /** Display-currency total. Null when that point could not be priced. */
  value: number | null;
}

/** One bar per saved year-start snapshot, plus today. */
export function trendPoints(plan: Plan, todayValue: number | null, now = new Date()): TrendPoint[] {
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
    points.push({ label: `${snapshot.year} 年初`, value: gap && sum === 0 ? null : sum });
  }
  points.push({ label: "今天", value: todayValue });
  if (points.length === 1) points.unshift({ label: `${now.getFullYear()} 年初`, value: todayValue });
  return points;
}
