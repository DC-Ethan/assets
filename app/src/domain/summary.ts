import { countsInTotal } from "./count.ts";
import { bookBtcUsd } from "./dual.ts";
import { cents, filled, fx, num, otherCur, rateOf } from "./money.ts";
import { nativeMarket } from "./returns.ts";
import type { Cat, Cur, Hold, Plan, Section } from "./types.ts";

export interface ValueRow {
  counted: boolean;
  native: number;
  disp: number | null;
  pending: boolean;
  fxGap: boolean;
}

export interface Bucket {
  value: number;
  pending: boolean;
  fxGap: boolean;
}

export interface CatSummary {
  id: string;
  name: string;
  current: number | null;
  target: number | null;
  hasTarget: boolean;
  gap: number | null;
  share: number | null;
  cap: boolean;
  vooPool: boolean;
  action: "incomplete" | "aligned" | "cap-trim" | "cap-ok" | "trim" | "topup" | "no-target";
  actionAmount: number | null;
}

export interface Summary {
  disp: Cur;
  other: Cur;
  rate: number | null;
  total: number | null;
  totalOther: number | null;
  known: number;
  pendingCount: number;
  fxGapCount: number;
  cryptoValue: number | null;
  cryptoShare: number | null;
  cashValue: number | null;
  cashShare: number | null;
  largest: { name: string; gap: number; cap: boolean } | null;
  vooDeployable: number | null;
  vooPoolValue: number | null;
  vooSurplus: number | null;
  hasVooPool: boolean;
  categories: CatSummary[];
  slices: { name: string; value: number; share: number }[];
  includedCount: number;
}

export function holdingValue(hold: { name: string; qty: string; px: string; inc: boolean; cur: Cur; section?: Hold["section"]; costPx?: string; costBasis?: string; dual?: Hold["dual"]; stable?: Hold["stable"]; ticker?: string }, disp: Cur, rate: number | null, btcUsd: number | null = null): ValueRow {
  const market = nativeMarket(hold as Hold);
  const present = hold.name.trim() !== "" || hold.qty.trim() !== "" || hold.px.trim() !== "" || (hold.ticker ?? "").trim() !== "";
  const native = market ?? 0;
  if (!present || hold.inc === false) return { counted: false, native, disp: null, pending: false, fxGap: false };
  if (market == null) return { counted: true, native: 0, disp: null, pending: true, fxGap: false };
  const converted = fx(market, hold.cur, disp, rate, btcUsd);
  if (converted == null) return { counted: true, native: market, disp: null, pending: false, fxGap: true };
  return { counted: true, native: market, disp: cents(converted), pending: false, fxGap: false };
}

function emptyBucket(): Bucket {
  return { value: 0, pending: false, fxGap: false };
}

function addBucket(bucket: Bucket, row: ValueRow): void {
  if (row.pending) bucket.pending = true;
  else if (row.fxGap) bucket.fxGap = true;
  else if (row.disp != null) bucket.value = cents(bucket.value + row.disp);
}

function bucketValue(bucket: Bucket): number | null {
  return bucket.pending || bucket.fxGap ? null : bucket.value;
}

function legacyVooName(name: string): boolean {
  return /SGOV|VOO|美股指数|美国指数|标普|美指/.test(name);
}

export function inVooPool(cat: Cat): boolean {
  return cat.vooPool === true || (cat.vooPool !== false && legacyVooName(cat.name));
}

function isCryptoHold(hold: { cat: string; section?: Section }): boolean {
  if (hold.section === "btc" || hold.section === "dual" || hold.section === "stable") return true;
  if (hold.section && hold.section !== "other") return false;
  return hold.cat.includes("加密");
}

function isCashHold(hold: { cat: string; section?: Section }): boolean {
  if (hold.section === "cash") return true;
  if (hold.section && hold.section !== "other") return false;
  return hold.cat.includes("现金") && !hold.cat.includes("等价");
}

function hasTarget(cat: Cat, mode: Plan["mode"]): boolean {
  return filled(mode === "pct" ? cat.pct : cat.amt);
}

function targetAmount(cat: Cat, mode: Plan["mode"], total: number | null, disp: Cur, rate: number | null): number | null {
  if (!hasTarget(cat, mode)) return null;
  if (mode === "pct") return total == null ? null : (total * num(cat.pct)) / 100;
  return fx(num(cat.amt), cat.cur, disp, rate);
}

function actionOf(cap: boolean, gap: number | null, targeted: boolean): { action: CatSummary["action"]; amount: number | null } {
  if (!targeted) return { action: "no-target", amount: null };
  if (gap == null) return { action: "incomplete", amount: null };
  if (Math.abs(gap) <= 0.01) return { action: "aligned", amount: null };
  if (cap) return gap > 0.01 ? { action: "cap-trim", amount: gap } : { action: "cap-ok", amount: null };
  return gap > 0.01 ? { action: "trim", amount: gap } : { action: "topup", amount: -gap };
}

export function summarize(plan: Plan): Summary {
  const disp = plan.disp;
  const other = otherCur(disp);
  const rate = rateOf(plan.rate);
  const btcUsd = bookBtcUsd(plan.holds);
  const vooNames = new Set(plan.cats.filter(inVooPool).map((cat) => cat.name));
  let known = 0;
  let pendingCount = 0;
  let fxGapCount = 0;
  let includedCount = 0;
  const byCat = new Map<string, Bucket>();
  const crypto = emptyBucket();
  const cash = emptyBucket();
  const voo = emptyBucket();

  for (const hold of plan.holds) {
    if (!countsInTotal(hold, plan.omit)) continue;
    const row = holdingValue(hold, disp, rate, btcUsd);
    if (!row.counted) continue;
    includedCount += 1;
    if (row.pending) pendingCount += 1;
    else if (row.fxGap) fxGapCount += 1;
    else if (row.disp != null) known += row.disp;
    const key = hold.cat.trim() || "未分类";
    const bucket = byCat.get(key) ?? emptyBucket();
    addBucket(bucket, row);
    byCat.set(key, bucket);
    if (isCryptoHold(hold)) addBucket(crypto, row);
    if (isCashHold(hold)) addBucket(cash, row);
    if (vooNames.has(hold.cat)) addBucket(voo, row);
  }

  const total = pendingCount === 0 && fxGapCount === 0 ? known : null;
  const shareOf = (value: number | null) => (value == null || total == null || total === 0 ? null : value / total);
  const named = new Set(plan.cats.map((cat) => cat.name));
  const categories: CatSummary[] = plan.cats.map((cat) => {
    const current = bucketValue(byCat.get(cat.name) ?? emptyBucket());
    const target = targetAmount(cat, plan.mode, total, disp, rate);
    const gap = current == null || target == null ? null : current - target;
    const targeted = hasTarget(cat, plan.mode);
    const action = actionOf(cat.cap, gap, targeted);
    return {
      id: cat.id,
      name: cat.name || "未命名类别",
      current,
      target,
      hasTarget: targeted,
      gap,
      share: shareOf(current),
      cap: cat.cap,
      vooPool: inVooPool(cat),
      action: action.action,
      actionAmount: action.amount,
    };
  });

  for (const [name, bucket] of byCat) {
    if (named.has(name)) continue;
    const current = bucketValue(bucket);
    categories.push({
      id: `ungrouped-${name}`,
      name,
      current,
      target: null,
      hasTarget: false,
      gap: null,
      share: shareOf(current),
      cap: false,
      vooPool: false,
      action: "no-target",
      actionAmount: null,
    });
  }

  let largest: Summary["largest"] = null;
  for (const cat of categories) {
    if (cat.gap == null || !cat.hasTarget) continue;
    if (!largest || Math.abs(cat.gap) > Math.abs(largest.gap)) largest = { name: cat.name, gap: cat.gap, cap: cat.cap };
  }

  let vooSurplus = 0;
  let surplusIncomplete = false;
  for (const cat of categories) {
    if (!cat.cap || cat.vooPool || !cat.hasTarget) continue;
    if (cat.gap == null) surplusIncomplete = true;
    else if (cat.gap > 0.01) vooSurplus += cat.gap;
  }
  const hasVooPool = vooNames.size > 0;
  const vooPoolValue = hasVooPool ? bucketValue(voo) : 0;
  const vooDeployable = vooPoolValue == null || surplusIncomplete ? null : vooPoolValue + vooSurplus;

  const slicesRaw = [...byCat.entries()]
    .map(([name, bucket]) => ({ name, value: bucketValue(bucket) }))
    .filter((row): row is { name: string; value: number } => row.value != null && row.value > 0);
  const sliceTotal = slicesRaw.reduce((sum, row) => sum + row.value, 0);
  const slices = slicesRaw
    .sort((a, b) => b.value - a.value)
    .map((row) => ({ name: row.name, value: row.value, share: sliceTotal > 0 ? row.value / sliceTotal : 0 }));

  return {
    disp,
    other,
    rate,
    total,
    totalOther: total == null ? null : fx(total, disp, other, rate),
    known,
    pendingCount,
    fxGapCount,
    cryptoValue: bucketValue(crypto),
    cryptoShare: shareOf(bucketValue(crypto)),
    cashValue: bucketValue(cash),
    cashShare: shareOf(bucketValue(cash)),
    largest,
    vooDeployable,
    vooPoolValue,
    vooSurplus: surplusIncomplete ? null : vooSurplus,
    hasVooPool,
    categories,
    slices,
    includedCount,
  };
}

/** End-of-month contribution, annual rate converted to monthly compound. */
export function project(start: number, monthly: number, annualPct: number, years: number): number {
  const months = years * 12;
  const monthlyRate = (1 + annualPct / 100) ** (1 / 12) - 1;
  return (
    start * (1 + monthlyRate) ** months +
    (Math.abs(monthlyRate) < 1e-12 ? monthly * months : (monthly * ((1 + monthlyRate) ** months - 1)) / monthlyRate)
  );
}

export const HORIZONS = [5, 10, 20, 30] as const;
