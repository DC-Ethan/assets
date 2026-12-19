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

/**
 * Convert an amount between USD, CNY, and a bitcoin quantity.
 * `btcUsd` is the USD price of one bitcoin. It is not used for USD ↔ CNY.
 * A missing rate or bitcoin price returns null instead of a guessed number.
 */
export function fx(amount: number, from: Cur, to: Cur, rate: number | null, btcUsd: number | null = null): number | null {
  if (!Number.isFinite(amount)) return null;
  if (from === to) return amount;
  const toUsd = (cur: Cur, value: number): number | null => {
    if (cur === "USD") return value;
    if (cur === "BTC") return btcUsd != null && Number.isFinite(btcUsd) && btcUsd > 0 ? value * btcUsd : null;
    if (rate == null || !Number.isFinite(rate) || rate <= 0) return null;
    return value / rate;
  };
  const usd = toUsd(from, amount);
  if (usd == null) return null;
  if (to === "USD") return usd;
  if (to === "BTC") return btcUsd != null && Number.isFinite(btcUsd) && btcUsd > 0 ? usd / btcUsd : null;
  if (rate == null || !Number.isFinite(rate) || rate <= 0) return null;
  return usd * rate;
}

export function money(amount: number, cur: Cur): string {
  if (cur === "BTC") {
    const text = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 8 }).format(amount);
    return `${text} BTC`;
  }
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
  if (cur === "BTC") return "比特币";
  return cur === "USD" ? "美元" : "人民币";
}

const STALE_MS = 8 * 60 * 60 * 1000;
/** Unlisted tickers are fetched live only after a day. Listed names come from the daily public file. */
export const EQUITY_LIVE_MS = 24 * 60 * 60 * 1000;
/** A once-a-day quote file is still usable the next morning. */
export const LISTED_CACHE_MS = 36 * 60 * 60 * 1000;

export function priceIsStale(lastFetchAt: string | undefined, now = Date.now()): boolean {
  if (!lastFetchAt) return true;
  const t = Date.parse(lastFetchAt);
  return !Number.isFinite(t) || now - t >= STALE_MS;
}

/**
 * Round a money amount to cents (2 decimal places), half up.
 * `9533.699999` becomes `9533.70`. A tiny epsilon absorbs binary dust before scaling.
 */
export function cents(amount: number): number {
  if (!Number.isFinite(amount)) return amount;
  const sign = amount < 0 ? -1 : 1;
  const scaled = Math.round((Math.abs(amount) + 1e-8) * 100);
  return (sign * scaled) / 100;
}

/** Day of year, 1 January = 1. Used as the divisor for the year-to-date annualization. */
export function daysThisYear(now = new Date()): number {
  const start = new Date(now.getFullYear(), 0, 1);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((today.getTime() - start.getTime()) / 86_400_000) + 1;
}
