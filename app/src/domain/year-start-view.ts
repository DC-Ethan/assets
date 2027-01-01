import { isSettledDual, bookBtcUsd } from "./dual.ts";
import { cents, filled, fx, num, rateOf } from "./money.ts";
import type { Cur, Hold, Plan, SnapshotItem, YearSnapshot } from "./types.ts";

/**
 * Year-start form layout.
 * 美股 and 其他 stay one row per holding. 加密 and 现金 merge each small book into one display total.
 * Settled dual archives are left out: they no longer count, and the proceeds sit on the bitcoin or stablecoin row.
 *
 * Merged totals use the same conversion as returns and the portfolio summary:
 * each holding stays in its own currency, then converts to the display currency
 * with the current FX rate and bitcoin price, rounds to cents, and adds.
 * Different native currencies are never added together.
 */

export type YearStartGroupId = "us" | "crypto" | "cash" | "other";

export interface YearStartHoldRow {
  kind: "hold";
  hold: Hold;
  nativeValue: string;
  costBasis: string;
}

export interface YearStartTotalRow {
  kind: "total";
  id: string;
  label: string;
  market: number | null;
  cost: number | null;
  marketGap: boolean;
  costGap: boolean;
  cur: Cur;
}

export interface YearStartSection {
  id: string;
  label: string;
  row: YearStartTotalRow;
}

export interface YearStartGroup {
  id: YearStartGroupId;
  label: string;
  holds: YearStartHoldRow[];
  sections: YearStartSection[];
}

const GROUP_LABEL: Record<YearStartGroupId, string> = {
  us: "美股",
  crypto: "加密",
  cash: "现金",
  other: "其他",
};

function snapshotOf(plan: Plan, year: number): YearSnapshot | undefined {
  return (plan.snapshots ?? []).find((row) => row.year === year);
}

function itemOf(snapshot: YearSnapshot | undefined, id: string): SnapshotItem | undefined {
  return snapshot?.items.find((item) => item.id === id);
}

function listed(hold: Hold): boolean {
  return !isSettledDual(hold);
}

function groupIdOf(hold: Hold): YearStartGroupId {
  if (hold.section === "us") return "us";
  if (hold.section === "btc" || hold.section === "dual" || hold.section === "stable") return "crypto";
  if (hold.section === "cash") return "cash";
  return "other";
}

function holdRow(hold: Hold, snapshot: YearSnapshot | undefined): YearStartHoldRow {
  const item = itemOf(snapshot, hold.id);
  return {
    kind: "hold",
    hold,
    nativeValue: item?.nativeValue ?? "",
    costBasis: item?.costBasis ?? "",
  };
}

function nativeAmount(raw: string, cur: Cur): number {
  const value = num(raw);
  return cur === "BTC" ? value : cents(value);
}

function sumDisplay(holds: Hold[], snapshot: YearSnapshot | undefined, field: "nativeValue" | "costBasis", plan: Plan): { value: number | null; gap: boolean } {
  const rate = rateOf(plan.rate);
  const btcUsd = bookBtcUsd(plan.holds);
  let sum = 0;
  let any = false;
  for (const hold of holds) {
    const raw = itemOf(snapshot, hold.id)?.[field] ?? "";
    if (!filled(raw)) continue;
    const converted = fx(nativeAmount(raw, hold.cur), hold.cur, plan.disp, rate, btcUsd);
    if (converted == null) return { value: null, gap: true };
    sum = cents(sum + converted);
    any = true;
  }
  return { value: any ? sum : null, gap: false };
}

function totalRow(id: string, label: string, holds: Hold[], snapshot: YearSnapshot | undefined, plan: Plan): YearStartTotalRow {
  const market = sumDisplay(holds, snapshot, "nativeValue", plan);
  const cost = sumDisplay(holds, snapshot, "costBasis", plan);
  return {
    kind: "total",
    id,
    label,
    market: market.value,
    cost: cost.value,
    marketGap: market.gap,
    costGap: cost.gap,
    cur: plan.disp,
  };
}

function cryptoSections(holds: Hold[], snapshot: YearSnapshot | undefined, plan: Plan): YearStartSection[] {
  const books: { id: "btc" | "dual" | "stable"; label: string }[] = [
    { id: "btc", label: "比特币" },
    { id: "dual", label: "双币" },
    { id: "stable", label: "稳定币" },
  ];
  return books.flatMap((book) => {
    const rows = holds.filter((hold) => hold.section === book.id);
    if (rows.length === 0) return [];
    return [{ id: book.id, label: book.label, row: totalRow(book.id, book.label, rows, snapshot, plan) }];
  });
}

function cashSections(holds: Hold[], snapshot: YearSnapshot | undefined, plan: Plan): { sections: YearStartSection[]; leftover: YearStartHoldRow[] } {
  const books: { id: "USD" | "CNY"; label: string }[] = [
    { id: "USD", label: "美元" },
    { id: "CNY", label: "人民币" },
  ];
  const sections = books.flatMap((book) => {
    const rows = holds.filter((hold) => hold.cur === book.id);
    if (rows.length === 0) return [];
    return [{ id: book.id, label: book.label, row: totalRow(book.id, book.label, rows, snapshot, plan) }];
  });
  const leftover = holds.filter((hold) => hold.cur !== "USD" && hold.cur !== "CNY").map((hold) => holdRow(hold, snapshot));
  return { sections, leftover };
}

export function yearStartGroups(plan: Plan, year: number): YearStartGroup[] {
  const snapshot = snapshotOf(plan, year);
  const holds = plan.holds.filter(listed);
  const groups: YearStartGroup[] = [];
  for (const id of ["us", "crypto", "cash", "other"] as const) {
    const rows = holds.filter((hold) => groupIdOf(hold) === id);
    if (rows.length === 0) continue;
    if (id === "crypto") {
      groups.push({ id, label: GROUP_LABEL[id], holds: [], sections: cryptoSections(rows, snapshot, plan) });
      continue;
    }
    if (id === "cash") {
      const cash = cashSections(rows, snapshot, plan);
      groups.push({ id, label: GROUP_LABEL[id], holds: cash.leftover, sections: cash.sections });
      continue;
    }
    groups.push({
      id,
      label: GROUP_LABEL[id],
      holds: rows.map((hold) => holdRow(hold, snapshot)),
      sections: [],
    });
  }
  return groups;
}

export function yearStartHoldLabel(hold: Hold): string {
  if (hold.section === "us") return hold.ticker || hold.name || "未命名";
  return hold.name || hold.ticker || "未命名";
}
