import { addDec, divDec, formatDec, mulDec, parseDec } from "./decimal.ts";
import { filled, money } from "./money.ts";
import type { Cur, Hold, LedgerEntry, Section } from "./types.ts";

/**
 * 加权平均成本。
 *
 * 加仓且填了成交单价：
 *   新成本价 = (原数量 × 原成本价 + 新增数量 × 成交单价) / 合计数量。
 *   原数量为 0（新建或清仓后再买入）时，新成本价就是这次成交单价，不沿用清仓前的数字做加权。
 * 减仓：单位成本不变，总成本按剩余数量同比减少。数量变成 0 时总成本归零，单位成本留着，避免除以 0。
 * 没填单价（直接改数量、换汇/出金、减仓时附带的汇率）：不改单位成本。原来没有成本价就保持空白。
 * 换汇流水上的 price 是汇率，不当成成交单价。
 * 只删除记录、或只改备注和日期：调用方不进来，成本不动。
 * 回滚最近一笔带成交单价的买入：把这笔的成本从总额里减回去。减出来会是负数，或这笔不是最近一次数量变动时，
 * 退回「单位成本不变、总成本同比」以免留下负数。
 *
 * 金额用 12 位定点数，避免 0.30000000000000004。导入不会调用这里，已保存的成本原样保留。
 */

export type CostStatus = "weighted" | "opened" | "preserved" | "unknown" | "closed";

export interface CostQuote {
  /** Value to store. Empty string when the field stays unused. */
  costPx: string;
  costBasis: string;
  unitBefore: string | null;
  unitAfter: string | null;
  totalBefore: string | null;
  totalAfter: string | null;
  status: CostStatus;
}

export type CostMove =
  | { kind: "trade"; direction: "in" | "out"; delta: string; price: string }
  | { kind: "scale"; toQty: string }
  | { kind: "revert"; entry: LedgerEntry; latest: boolean };

interface Resolved {
  total: bigint | null;
  unit: bigint | null;
  /** True when dual/stable cost is the principal because both cost fields are empty. */
  implicit: boolean;
}

function tracksUnit(section: Section | undefined): boolean {
  return section !== "cash" && section !== "dual" && section !== "stable";
}

function principalText(hold: Hold): string {
  if (hold.section === "dual") return hold.dual?.principal || hold.qty;
  if (hold.section === "stable") return hold.stable?.principal || hold.qty;
  return hold.qty;
}

function resolvedCost(hold: Hold, qty: bigint): Resolved {
  if (filled(hold.costBasis)) {
    const total = parseDec(hold.costBasis ?? "");
    if (total == null) return { total: null, unit: null, implicit: false };
    if (qty > 0n) return { total, unit: divDec(total, qty), implicit: false };
    const remembered = filled(hold.costPx) ? parseDec(hold.costPx ?? "") : null;
    return { total: 0n, unit: remembered, implicit: false };
  }
  if (filled(hold.costPx)) {
    const unit = parseDec(hold.costPx ?? "");
    if (unit == null) return { total: null, unit: null, implicit: false };
    return { total: qty === 0n ? 0n : mulDec(qty, unit), unit, implicit: false };
  }
  if ((hold.section === "dual" || hold.section === "stable") && qty > 0n) {
    const total = parseDec(principalText(hold));
    if (total == null) return { total: null, unit: null, implicit: false };
    return { total, unit: divDec(total, qty), implicit: true };
  }
  return { total: null, unit: null, implicit: false };
}

/** A filled, non-negative decimal. Blank, garbage, and negatives are "no trade price". Zero is a real price. */
function tradePrice(raw: string): bigint | null {
  const text = raw.trim();
  if (!text) return null;
  const value = parseDec(text);
  if (value == null || value < 0n) return null;
  return value;
}

function textOrNull(value: bigint | null): string | null {
  return value == null ? null : formatDec(value);
}

function persist(hold: Hold, unit: bigint | null, total: bigint): { costPx: string; costBasis: string } {
  const perUnit = tracksUnit(hold.section);
  const px = unit == null ? (hold.costPx ?? "") : formatDec(unit);
  return {
    costPx: unit == null ? (hold.costPx ?? "") : perUnit || filled(hold.costPx) ? px : (hold.costPx ?? ""),
    costBasis: !perUnit || filled(hold.costBasis) ? formatDec(total) : (hold.costBasis ?? ""),
  };
}

function quoteFrom(hold: Hold, known: Resolved, unit: bigint | null, total: bigint | null, status: CostStatus, newQty: bigint): CostQuote {
  const implicitSkip =
    known.implicit &&
    !filled(hold.costPx) &&
    !filled(hold.costBasis) &&
    total != null &&
    newQty > 0n &&
    total === newQty;
  const stored = total == null || implicitSkip ? { costPx: hold.costPx ?? "", costBasis: hold.costBasis ?? "" } : persist(hold, unit, total);
  return {
    ...stored,
    unitBefore: textOrNull(known.unit),
    unitAfter: textOrNull(unit),
    totalBefore: textOrNull(known.total),
    totalAfter: textOrNull(total),
    status,
  };
}

function unknown(hold: Hold, known: Resolved): CostQuote {
  return quoteFrom(hold, known, known.unit, known.total, "unknown", 0n);
}

function proportional(total: bigint, oldQty: bigint, newQty: bigint): bigint | null {
  if (oldQty === 0n) return null;
  return divDec(mulDec(total, newQty), oldQty);
}

/** Keep the unit cost. Scale the total with the quantity. */
function scaleTo(hold: Hold, known: Resolved, oldQty: bigint, newQty: bigint): CostQuote {
  if (known.unit == null && known.total == null) return unknown(hold, known);
  if (known.unit == null) {
    if (oldQty === 0n && newQty > 0n && known.total === 0n && !filled(hold.costPx)) {
      return {
        costPx: hold.costPx ?? "",
        costBasis: "",
        unitBefore: null,
        unitAfter: null,
        totalBefore: "0",
        totalAfter: null,
        status: "unknown",
      };
    }
    if (newQty === 0n) return quoteFrom(hold, known, null, 0n, "closed", newQty);
    const scaled = oldQty !== 0n && known.total != null ? proportional(known.total, oldQty, newQty) : null;
    if (scaled == null) return unknown(hold, known);
    const unit = divDec(scaled, newQty);
    return quoteFrom(hold, known, unit, scaled, "preserved", newQty);
  }
  if (newQty === 0n) return quoteFrom(hold, known, known.unit, 0n, "closed", newQty);
  const total =
    oldQty > 0n && known.total != null ? (proportional(known.total, oldQty, newQty) ?? mulDec(known.unit, newQty)) : mulDec(known.unit, newQty);
  return quoteFrom(hold, known, known.unit, total, "preserved", newQty);
}

function blendIn(hold: Hold, known: Resolved, oldQty: bigint, delta: bigint, price: bigint, newQty: bigint): CostQuote {
  if (oldQty !== 0n && known.total == null) return unknown(hold, known);
  const base = oldQty === 0n ? 0n : known.total!;
  const total = addDec(base, mulDec(delta, price));
  if (newQty === 0n) return quoteFrom(hold, known, price, 0n, "closed", newQty);
  const unit = divDec(total, newQty);
  if (unit == null) return unknown(hold, known);
  const status: CostStatus = oldQty === 0n ? "opened" : "weighted";
  return quoteFrom(hold, known, unit, total, status, newQty);
}

export function quoteCost(hold: Hold, move: CostMove): CostQuote {
  const oldQty = parseDec(hold.qty) ?? 0n;
  const known = resolvedCost(hold, oldQty);

  if (move.kind === "scale") {
    const newQty = parseDec(move.toQty);
    if (newQty == null) return unknown(hold, known);
    return scaleTo(hold, known, oldQty, newQty);
  }

  if (move.kind === "revert") {
    const delta = parseDec(move.entry.qty);
    if (delta == null || delta <= 0n) return unknown(hold, known);
    const puttingBack = move.entry.direction === "out";
    const newQty = addDec(oldQty, puttingBack ? delta : -delta);
    const pricedBuy = move.latest && move.entry.origin === "adjust" && move.entry.direction === "in" ? tradePrice(move.entry.price) : null;
    if (pricedBuy != null && known.total != null) {
      const removed = mulDec(delta, pricedBuy);
      const nextTotal = known.total - removed;
      if (nextTotal >= 0n && newQty > 0n) {
        const unit = divDec(nextTotal, newQty);
        if (unit != null) return quoteFrom(hold, known, unit, nextTotal, "weighted", newQty);
      }
      if (nextTotal >= 0n && newQty === 0n) return quoteFrom(hold, known, known.unit ?? pricedBuy, 0n, "closed", newQty);
    }
    return scaleTo(hold, known, oldQty, newQty);
  }

  const delta = parseDec(move.delta);
  if (delta == null || delta <= 0n) return unknown(hold, known);
  const signed = move.direction === "in" ? delta : -delta;
  const newQty = addDec(oldQty, signed);
  if (move.direction === "in") {
    const price = tradePrice(move.price);
    if (price != null) return blendIn(hold, known, oldQty, delta, price, newQty);
  }
  return scaleTo(hold, known, oldQty, newQty);
}

function showAmount(raw: string | null, cur: Cur): string | null {
  if (raw == null) return null;
  const value = Number(raw);
  if (!Number.isFinite(value)) return null;
  return money(value, cur);
}

/** One line for the adjust form. Null until the quantity parses as a positive number. */
export function previewCostSentence(hold: Hold, direction: "in" | "out", delta: string, price: string): string | null {
  const change = parseDec(delta);
  if (change == null || change <= 0n) return null;
  const quote = quoteCost(hold, { kind: "trade", direction, delta, price });
  const before = showAmount(quote.unitBefore, hold.cur);
  const after = showAmount(quote.unitAfter, hold.cur);
  const totalBefore = showAmount(quote.totalBefore, hold.cur);
  const totalAfter = showAmount(quote.totalAfter, hold.cur);
  if (quote.status === "unknown") return "原持仓没有成本价，这次不新编一个。";
  if (quote.status === "opened" && after) {
    if (before && before !== after) return `数量原先为 0，成本价改记为 ${after}`;
    return `成本价记为 ${after}`;
  }
  if (quote.status === "closed") {
    if (before) return `清仓后保留成本价 ${before}，总成本归零`;
    return "数量归零，总成本归零";
  }
  if (before && after && before !== after) {
    const totals = totalBefore && totalAfter ? `，总成本 ${totalBefore} → ${totalAfter}` : "";
    return `成本价 ${before} → ${after}${totals}`;
  }
  if (after && totalBefore && totalAfter && totalBefore !== totalAfter) return `成本价保持 ${after}，总成本 ${totalBefore} → ${totalAfter}`;
  if (after) return `成本价保持 ${after}`;
  return "成本价保持未填";
}
