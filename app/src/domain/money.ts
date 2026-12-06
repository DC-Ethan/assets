import type { Cur } from "./types.ts";

export function num(raw: unknown): number {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : 0;
  if (raw == null) return 0;
  const t = String(raw)
    .trim()
    .replace(/[%％,\s，]/g, "");
  if (!t) return 0;
  const n = Number(t);
  return Number.isFinite(n) ? n : 0;
}

export function filled(raw: string | undefined | null): boolean {
  return (raw ?? "").trim() !== "";
}

export function rateOf(raw: string): number | null {
  if (!filled(raw)) return null;
  const n = num(raw);
  return n > 0 ? n : null;
}

/** Convert an amount between USD and CNY. Null when the rate is missing. */
export function fx(amount: number, from: Cur, to: Cur, rate: number | null): number | null {
  if (!Number.isFinite(amount)) return null;
  if (from === to) return amount;
  if (rate == null || !Number.isFinite(rate) || rate <= 0) return null;
  return from === "USD" && to === "CNY" ? amount * rate : amount / rate;
}

export function money(amount: number, cur: Cur): string {
  return new Intl.NumberFormat("zh-CN", {
    style: "currency",
    currency: cur,
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

export function pct(share: number): string {
  return `${(share * 100).toFixed(1)}%`;
}

/** A return rate. `0.021` becomes `+2.10%`. Null stays as an em dash. */
export function signedPct(rate: number | null): string {
  if (rate == null || !Number.isFinite(rate)) return "—";
  const value = rate * 100;
  return `${value > 0 ? "+" : ""}${value.toFixed(2)}%`;
}

export function qtyText(raw: string): string {
  if (!raw.trim()) return "—";
  const value = Number(raw.replace(/,/g, ""));
  if (!Number.isFinite(value)) return raw;
  return new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 8 }).format(value);
}

export function trimPrice(value: number): string {
  const abs = Math.abs(value);
  const digits = abs >= 100 ? 2 : abs >= 1 ? 4 : 8;
  const text = value.toFixed(digits);
  return digits === 2 ? text : text.replace(/0+$/, "").replace(/\.$/, "");
}

export function trimRate(value: number): string {
  return value.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
}

export function localDate(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Local wall clock, minute precision, no timezone. */
export function localStamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${localDate(d)}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function formatWhen(iso: string | undefined): string {
  if (!iso) return "尚未更新";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "尚未更新";
  return new Intl.DateTimeFormat("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
}

export function otherCur(cur: Cur): Cur {
  return cur === "USD" ? "CNY" : "USD";
}

export function curLabel(cur: Cur): string {
  return cur === "USD" ? "美元" : "人民币";
}

const STALE_MS = 8 * 60 * 60 * 1000;

export function priceIsStale(lastFetchAt: string | undefined, now = Date.now()): boolean {
  if (!lastFetchAt) return true;
  const t = Date.parse(lastFetchAt);
  return !Number.isFinite(t) || now - t >= STALE_MS;
}
