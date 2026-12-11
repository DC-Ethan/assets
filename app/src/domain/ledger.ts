import { quoteCost, type CostQuote } from "./cost.ts";
import { addDec, formatDec, mulDec, parseDec } from "./decimal.ts";
import { localDate, localStamp } from "./money.ts";
import type { Hold, LedgerEntry, Plan } from "./types.ts";

export function openingId(holdingId: string): string {
  return `opening-${holdingId}`;
}

export function isLocalStamp(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$/.test(value);
}

function openingAt(asOf: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(asOf) ? `${asOf}T00:00` : `${localDate()}T00:00`;
}

/**
 * One labelled 期初 row per holding that already has a non-zero quantity.
 * The note stays empty. Blank or zero quantities get no row.
 */
export function openingLog(holds: Hold[], asOf: string): LedgerEntry[] {
  const at = openingAt(asOf);
  const rows: LedgerEntry[] = [];
  for (const hold of holds) {
    const parsed = parseDec(hold.qty);
    if (parsed == null || parsed === 0n) continue;
    const negative = parsed < 0n;
    rows.push({
      id: openingId(hold.id),
      holdingId: hold.id,
      at,
      direction: negative ? "out" : "in",
      qty: formatDec(negative ? -parsed : parsed),
      price: "",
      counter: "",
      note: "",
      balance: hold.qty,
      origin: "opening",
    });
  }
  return rows;
}

export function orderEntry(entry: LedgerEntry): LedgerEntry {
  const ordered: LedgerEntry = {
    id: entry.id,
    holdingId: entry.holdingId,
    at: entry.at,
    direction: entry.direction,
    qty: entry.qty,
    price: entry.price,
    counter: entry.counter,
    note: entry.note,
    balance: entry.balance,
    origin: entry.origin,
  };
  if (entry.pairId) ordered.pairId = entry.pairId;
  return ordered;
}

export function categoryValues(holds: Hold[], catName: string): { cur: Hold["cur"]; value: number; pending: number; qty: number }[] {
  const buckets = new Map<Hold["cur"], { value: number; pending: number; qty: number }>();
  for (const hold of holds) {
    if (hold.cat !== catName) continue;
    const bucket = buckets.get(hold.cur) ?? { value: 0, pending: 0, qty: 0 };
    const qty = parseDec(hold.qty);
    if (qty != null) bucket.qty += Number(formatDec(qty));
    if (!hold.px.trim() || parseDec(hold.px) == null) bucket.pending += 1;
    else if (qty != null) bucket.value += Number(formatDec(mulDec(qty, parseDec(hold.px)!)));
    buckets.set(hold.cur, bucket);
  }
  return [...buckets.entries()].map(([cur, bucket]) => ({ cur, ...bucket }));
}

export interface AdjustInput {
  direction: "in" | "out";
  qty: string;
  price: string;
  note: string;
  at: string;
}

export interface LedgerResult {
  plan: Plan;
  error?: string;
}

function findHold(plan: Plan, id: string): Hold | undefined {
  return plan.holds.find((hold) => hold.id === id);
}

function paintHold(hold: Hold, qty: string, quote: CostQuote): Hold {
  const next: Hold = { ...hold, qty };
  if (hold.costPx != null || quote.costPx !== "") next.costPx = quote.costPx;
  if (hold.costBasis != null || quote.costBasis !== "") next.costBasis = quote.costBasis;
  return next;
}

function withHoldQty(plan: Plan, id: string, qty: string, quote?: CostQuote): Plan {
  return {
    ...plan,
    holds: plan.holds.map((hold) => (hold.id === id ? (quote ? paintHold(hold, qty, quote) : { ...hold, qty }) : hold)),
  };
}

function counterFor(qty: string, price: string): string {
  const q = parseDec(qty);
  const p = parseDec(price);
  if (q == null || p == null || p === 0n) return "";
  return formatDec(mulDec(q, p));
}

function nextBalance(current: string, direction: "in" | "out", delta: string): string | null {
  const base = parseDec(current) ?? 0n;
  const change = parseDec(delta);
  if (change == null || change <= 0n) return null;
  const signed = direction === "in" ? change : -change;
  return formatDec(addDec(base, signed));
}

export function adjustHolding(plan: Plan, holdingId: string, input: AdjustInput, entryId: string): LedgerResult {
  const hold = findHold(plan, holdingId);
  if (!hold) return { plan, error: "找不到这只持仓" };
  if (!isLocalStamp(input.at)) return { plan, error: "日期无法识别" };
  const balance = nextBalance(hold.qty, input.direction, input.qty);
  if (balance == null) return { plan, error: "数量要填一个大于 0 的数字" };
  const price = input.price.trim();
  const entry: LedgerEntry = orderEntry({
    id: entryId,
    holdingId,
    at: input.at.slice(0, 16),
    direction: input.direction,
    qty: formatDec(parseDec(input.qty)!),
    price,
    counter: price ? counterFor(input.qty, price) : "",
    note: input.note,
    balance,
    origin: "adjust",
  });
  const quote = quoteCost(hold, { kind: "trade", direction: input.direction, delta: input.qty, price });
  return { plan: { ...withHoldQty(plan, holdingId, balance, quote), log: [...plan.log, entry] } };
}

/** A direct quantity edit. The note is left empty. No row when the number did not change. */
export function logQtyEdit(plan: Plan, holdingId: string, from: string, to: string, entryId: string, at = localStamp()): LedgerResult {
  const before = parseDec(from) ?? (from.trim() === "" ? 0n : null);
  const after = parseDec(to) ?? (to.trim() === "" ? 0n : null);
  if (before == null || after == null || before === after) return { plan };
  const delta = after - before;
  const direction = delta > 0n ? "in" : "out";
  const qtyText = formatDec(after);
  const entry: LedgerEntry = orderEntry({
    id: entryId,
    holdingId,
    at: at.slice(0, 16),
    direction,
    qty: formatDec(delta > 0n ? delta : -delta),
    price: "",
    counter: "",
    note: "",
    balance: qtyText,
    origin: "edit",
  });
  const hold = findHold(plan, holdingId);
  if (!hold) return { plan: { ...plan, log: [...plan.log, entry] } };
  const quote = quoteCost({ ...hold, qty: formatDec(before) }, { kind: "scale", toQty: qtyText });
  const holds = plan.holds.map((item) => (item.id === holdingId ? paintHold(item, qtyText, quote) : item));
  return { plan: { ...plan, holds, log: [...plan.log, entry] } };
}

export interface TransferInput {
  fromId: string;
  toId: string;
  outQty: string;
  inQty: string;
  rate: string;
  noteFrom: string;
  noteTo: string;
  at: string;
}

export function transferHoldings(plan: Plan, input: TransferInput, ids: { outId: string; inId: string; pairId: string }): LedgerResult {
  if (input.fromId === input.toId) return { plan, error: "转出和转入要选两只不同的持仓" };
  const from = findHold(plan, input.fromId);
  const to = findHold(plan, input.toId);
  if (!from || !to) return { plan, error: "找不到持仓" };
  if (!isLocalStamp(input.at)) return { plan, error: "日期无法识别" };
  const outBalance = nextBalance(from.qty, "out", input.outQty);
  const inBalance = nextBalance(to.qty, "in", input.inQty);
  if (outBalance == null || inBalance == null) return { plan, error: "两边的数量都要大于 0" };
  const at = input.at.slice(0, 16);
  const rate = input.rate.trim();
  const outEntry: LedgerEntry = orderEntry({
    id: ids.outId,
    holdingId: from.id,
    at,
    direction: "out",
    qty: formatDec(parseDec(input.outQty)!),
    price: rate,
    counter: formatDec(parseDec(input.inQty)!),
    note: input.noteFrom,
    balance: outBalance,
    origin: "transfer",
    pairId: ids.pairId,
  });
  const inEntry: LedgerEntry = orderEntry({
    id: ids.inId,
    holdingId: to.id,
    at,
    direction: "in",
    qty: formatDec(parseDec(input.inQty)!),
    price: rate,
    counter: formatDec(parseDec(input.outQty)!),
    note: input.noteTo,
    balance: inBalance,
    origin: "transfer",
    pairId: ids.pairId,
  });
  const outQuote = quoteCost(from, { kind: "scale", toQty: outBalance });
  const inQuote = quoteCost(to, { kind: "scale", toQty: inBalance });
  const holds = plan.holds.map((hold) => {
    if (hold.id === from.id) return paintHold(hold, outBalance, outQuote);
    if (hold.id === to.id) return paintHold(hold, inBalance, inQuote);
    return hold;
  });
  return { plan: { ...plan, holds, log: [...plan.log, outEntry, inEntry] } };
}

export function editLedgerEntry(plan: Plan, entryId: string, patch: { note?: string; at?: string }): LedgerResult {
  const current = plan.log.find((entry) => entry.id === entryId);
  if (!current) return { plan, error: "找不到这条记录" };
  if (patch.at !== undefined && !isLocalStamp(patch.at)) return { plan, error: "日期无法识别" };
  const log = plan.log.map((entry) => {
    if (entry.id !== entryId) return entry;
    return orderEntry({
      ...entry,
      note: patch.note !== undefined ? patch.note : entry.note,
      at: patch.at !== undefined ? patch.at.slice(0, 16) : entry.at,
    });
  });
  return { plan: { ...plan, log } };
}

function isLatestEntry(plan: Plan, entry: LedgerEntry): boolean {
  const index = plan.log.findIndex((row) => row.id === entry.id);
  for (let i = 0; i < plan.log.length; i += 1) {
    const row = plan.log[i];
    if (!row || row.holdingId !== entry.holdingId || row.id === entry.id) continue;
    if (row.at > entry.at) return false;
    if (row.at === entry.at && i > index) return false;
  }
  return true;
}

export function deleteLedgerEntry(plan: Plan, entryId: string, revert: boolean): LedgerResult {
  const entry = plan.log.find((row) => row.id === entryId);
  if (!entry) return { plan, error: "找不到这条记录" };
  const log = plan.log.filter((row) => row.id !== entryId);
  if (!revert) return { plan: { ...plan, log } };
  const hold = findHold(plan, entry.holdingId);
  if (!hold) return { plan, error: "持仓已经不在了，不能回滚数量" };
  const reverse = entry.direction === "in" ? "out" : "in";
  const balance = nextBalance(hold.qty, reverse, entry.qty);
  if (balance == null) return { plan, error: "这条记录的数量无法回滚" };
  const quote = quoteCost(hold, { kind: "revert", entry, latest: isLatestEntry(plan, entry) });
  return { plan: { ...withHoldQty({ ...plan, log }, hold.id, balance, quote) } };
}

export function entriesForHolding(plan: Plan, holdingId: string): LedgerEntry[] {
  return [...plan.log.filter((entry) => entry.holdingId === holdingId)].sort(newestFirst);
}

export function entriesForCategory(plan: Plan, catName: string): LedgerEntry[] {
  const ids = new Set(plan.holds.filter((hold) => hold.cat === catName).map((hold) => hold.id));
  return [...plan.log.filter((entry) => ids.has(entry.holdingId))].sort(newestFirst);
}

function newestFirst(a: LedgerEntry, b: LedgerEntry): number {
  if (a.at !== b.at) return a.at < b.at ? 1 : -1;
  return a.id < b.id ? 1 : -1;
}

export function suggestCounter(qty: string, rate: string): string {
  return counterFor(qty, rate);
}
