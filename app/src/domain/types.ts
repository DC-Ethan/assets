export const APP_ID = "asset-plan";
/** JSON and on-device document version. Version 1 files have no change log. */
export const SCHEMA_VERSION = 2;

export const STORAGE_DOC_KEY = "asset-plan.v1";
export const STORAGE_META_KEY = "asset-plan.meta.v1";
export const IDB_NAME = "asset-plan";
export const IDB_STORE = "kv";
export const IDB_VERSION = 1;

export type Cur = "USD" | "CNY";
export type PriceMode = "manual" | "auto";
export type PriceSource = "equity" | "bitcoin" | "gold-cny-g";
export type TargetMode = "amt" | "pct";

/**
 * One change to a single holding.
 * Canonical JSON keys, in this order: id, holdingId, at, direction, qty,
 * price, counter, note, balance, origin. `pairId` is added only for 换汇/出金.
 */
export interface LedgerEntry {
  id: string;
  holdingId: string;
  /** Local wall time `YYYY-MM-DDTHH:mm`, no timezone suffix. */
  at: string;
  /** `in` = 增加/买入, `out` = 减少/卖出. */
  direction: "in" | "out";
  /** Positive quantity delta, decimal string. */
  qty: string;
  /** Unit price or FX rate. Empty string when unused. */
  price: string;
  /** Other side's amount. Empty string when unused. */
  counter: string;
  /** Free text. Never filled in by the app. */
  note: string;
  /** This holding's quantity after the change. */
  balance: string;
  /** `opening` is the labelled 期初 row created on upgrade. */
  origin: "opening" | "adjust" | "edit" | "transfer";
  /** Shared by the two separate lines of one 换汇/出金. */
  pairId?: string;
}

export const LEDGER_FIELDS = [
  "id",
  "holdingId",
  "at",
  "direction",
  "qty",
  "price",
  "counter",
  "note",
  "balance",
  "origin",
] as const;

export interface Hold {
  id: string;
  name: string;
  cat: string;
  cur: Cur;
  qty: string;
  px: string;
  inc: boolean;
  note: string;
  priceMode: PriceMode;
  priceSource?: PriceSource;
  ticker?: string;
  lastPriceAt?: string;
  priceError?: string;
  priceStale?: boolean;
  quoteVia?: string;
  extra?: Record<string, unknown>;
}

export interface Cat {
  id: string;
  name: string;
  cur: Cur;
  amt: string;
  pct: string;
  cap: boolean;
  note: string;
  vooPool?: boolean;
  extra?: Record<string, unknown>;
}

export interface Plan {
  rate: string;
  rateAuto: boolean;
  mode: TargetMode;
  disp: Cur;
  contrib: string;
  ret: string;
  years: string;
  holds: Hold[];
  cats: Cat[];
  log: LedgerEntry[];
  rateSource?: string;
  rateAsOf?: string;
  rateError?: string;
  lastFetchAt?: string;
  lastAttemptAt?: string;
  extra?: Record<string, unknown>;
}

export interface Doc {
  app: typeof APP_ID;
  version: number;
  asOf: string;
  exportedAt?: string;
  plan: Plan;
}

export interface Envelope {
  doc: Doc;
  savedAt: number;
}

export interface Meta {
  priceCacheUrl?: string;
  lastExportAt?: string;
  snoozeUntil?: string;
  bgSync?: string;
}

export interface ImportResult {
  doc: Doc;
  warnings: string[];
}
