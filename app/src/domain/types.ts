export const APP_ID = "asset-plan";
/** JSON and on-device document version. v1 has no log. v2 adds plan.log[]. v3 groups assets and adds cost, snapshots, policies. */
export const SCHEMA_VERSION = 3;

export const STORAGE_DOC_KEY = "asset-plan.v1";
export const STORAGE_META_KEY = "asset-plan.meta.v1";
/** One local copy of the pre-v3 envelope. Written once, before the first migration. */
export const STORAGE_BACKUP_KEY = "asset-plan.backup.pre-v3";
export const IDB_BACKUP_KEY = "backup-pre-v3";
/** Local book from immediately before the latest sync overwrite. Never uploaded. */
export const STORAGE_SYNC_BACKUP_KEY = "asset-plan.backup.pre-sync";
export const IDB_SYNC_BACKUP_KEY = "backup-pre-sync";
/** Remote book that sync was about to replace. Never uploaded. */
export const STORAGE_SYNC_REMOTE_BACKUP_KEY = "asset-plan.backup.pre-sync-remote";
export const IDB_SYNC_REMOTE_BACKUP_KEY = "backup-pre-sync-remote";
/** Local book from immediately before the first dual-currency settlement. Never uploaded. */
export const STORAGE_DUAL_BACKUP_KEY = "asset-plan.backup.pre-dual-settle";
export const IDB_DUAL_BACKUP_KEY = "backup-pre-dual-settle";
/** Local book from immediately before proceeds names and platforms are rewritten. Never uploaded. */
export const STORAGE_PROCEEDS_BACKUP_KEY = "asset-plan.backup.pre-proceeds-label";
export const IDB_PROCEEDS_BACKUP_KEY = "backup-pre-proceeds-label";
/** Local book from immediately before the one-shot 2027-01-01 year-start fill. Never uploaded. */
export const STORAGE_YEAR_START_BACKUP_KEY = "asset-plan.backup.pre-2027-year-start";
export const IDB_YEAR_START_BACKUP_KEY = "backup-pre-2027-year-start";
export const IDB_NAME = "asset-plan";
export const IDB_STORE = "kv";
export const IDB_VERSION = 1;

/** Book currency. `BTC` is only the principal currency of a dual done in bitcoin. */
export type Cur = "USD" | "CNY" | "BTC";
export type PriceMode = "manual" | "auto";
export type PriceSource = "equity" | "bitcoin" | "gold-cny-g";
export type TargetMode = "amt" | "pct";

/** Book a holding belongs to. Legacy rows without this field are classified on migrate. */
export type Section = "us" | "btc" | "dual" | "stable" | "cash" | "insurance" | "other";

export const SECTIONS: readonly Section[] = ["us", "btc", "dual", "stable", "cash", "insurance", "other"];

/** Big books on the main navigation. 港险 is not here; policies stay outside the total. */
export type AssetGroup = "us" | "crypto" | "cash" | "other";

/** Small books under 加密. 美股、现金、其他 have no further split. */
export type AssetSection = "btc" | "dual" | "stable";

/**
 * Books left out of the portfolio total.
 * A stored `true` means 不计入总资产. Missing keys stay included, so old books do not change.
 * Turning a group off drops every section under it. A section flag only drops that section.
 * `cash` drops one currency inside 现金. It does nothing while the cash group itself is off.
 */
export interface TotalOmit {
  groups?: Partial<Record<AssetGroup, true>>;
  sections?: Partial<Record<AssetSection, true>>;
  cash?: Partial<Record<"USD" | "CNY", true>>;
}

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
  /** Positive quantity delta, decimal string. Fractional shares are allowed. */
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

/**
 * Bitcoin price used only to settle a dual at 16:00 Hong Kong time on the expiry date.
 * Not a holding-period mark. Empty until a quote or a hand entry.
 */
export interface DualFix {
  /** `YYYY-MM-DDTHH:mm:ss+08:00` — 16:00 on the expiry date. */
  at: string;
  /** BTC-USD at that minute, decimal string. */
  price: string;
  /** Where `price` came from. `手填` is kept and not replaced by a later quote. */
  via: string;
}

/**
 * Completed settlement. The proceeds live on a separate holding (`holdingId`).
 * The dual itself stays as the archive and is left out of totals.
 */
export interface DualSettlement {
  at: string;
  price: string;
  via: string;
  exercised: boolean;
  section: "btc" | "stable";
  /** Unit of `qty`. `BTC` is a bitcoin quantity; USD and CNY are fiat amounts. */
  cur: "USD" | "CNY" | "BTC";
  /** Full classified amount: principal plus profit, in `cur`. */
  qty: string;
  /** Principal portion. For a bitcoin proceeds row this equals the bitcoin principal. */
  principal: string;
  /** Profit portion in the same unit as `principal`. */
  profit: string;
  /** Cost written onto the proceeds row. Empty when a USD cost would have to be invented. */
  costBasis: string;
  holdingId: string;
}

/** 双币理财. Principal is also stored on the holding qty so the ledger can adjust it. */
export interface DualTerms {
  /** Empty until the user chooses. Migration does not invent 低买 or 高卖. */
  direction: "low-buy" | "high-sell" | "";
  /** 标的 */
  underlying: string;
  /** 本金, decimal string, in the holding currency. */
  principal: string;
  /** 行权价 */
  strike: string;
  /** 行权日期 `YYYY-MM-DD`. */
  expiry: string;
  /** 名义年化收益率, percent number as text. "12" means 12%. Not computed by the app. */
  apr: string;
  /** 实际收益率（percent）或实际收益金额, depending on actualKind. */
  actual: string;
  actualKind: "rate" | "amount" | "";
  /** 所在平台 */
  platform: string;
  /** Latest public price of the underlying, same unit as `strike`. Empty until a quote or a manual fill. Not a holding quantity. */
  spot: string;
  /** 16:00 quote, or a price the user typed because the quote was missing. */
  fix?: DualFix;
  /** Set only after a completed settlement. Absent while the dual is still open or blocked. */
  settlement?: DualSettlement;
}

/** 稳定币理财. Principal is also stored on the holding qty. */
export interface StableTerms {
  /** 参与平台或协议 */
  platform: string;
  /** 链 */
  chain: string;
  /** 本金 */
  principal: string;
  /** 名义年化收益率, percent as text. */
  apr: string;
  /** 实际收益金额, same currency as the holding. Empty means unknown, not zero. */
  actualAmount: string;
  /** 周期, free text such as "30 天". */
  period: string;
  /** 风险点备注 */
  risk: string;
}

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
  /** Set by migration or the editor. Missing means "classify on read". */
  section?: Section;
  /**
   * Per-unit cost in `cur`. Empty when unknown.
   * Share-like books (US stocks, bitcoin, gold, other) keep this as the displayed cost price.
   * Quantity changes recompute it; imports do not.
   */
  costPx?: string;
  /**
   * Total cost basis in `cur`.
   * Empty means: use qty × costPx when costPx is set; otherwise unknown.
   * Cash migrated from v2 gets the face amount written here so return starts at 0.
   * When this is filled it wins over costPx, so quantity changes update it too.
   */
  costBasis?: string;
  /** Broker name for a US stock. */
  platform?: string;
  /** Cumulative dividends after tax, in `cur`. Blank counts as 0. */
  dividends?: string;
  /** Old premium row parked on upgrade so it is not double-counted until the user decides. */
  legacyPremium?: boolean;
  dual?: DualTerms;
  stable?: StableTerms;
  /** Set on the stablecoin or bitcoin row created when a dual settles. */
  settledFrom?: string;
  /**
   * True when the user archived this holding by hand.
   * Missing on old books, which means the holding was not manually archived.
   * Quantity 0 still archives on its own after a finished edit.
   */
  manualArchive?: boolean;
  extra?: Record<string, unknown>;
}

/** One HK policy. Premium totals are not part of market-value assets. */
export interface Policy {
  id: string;
  /** 持有人 */
  holder: string;
  /** 受保人 */
  insured: string;
  /** 受益人 */
  beneficiary: string;
  /** 保单名称 */
  name: string;
  /** 保单类型 */
  type: string;
  /** 保额或基本金额 */
  coverage: string;
  cur: Cur;
  /** 年缴保费 */
  annualPremium: string;
  /** 缴费年期, whole years. */
  termYears: string;
  /** 保单生效日 `YYYY-MM-DD`. */
  effective: string;
  /** When non-empty, replaces the automatic paid total. */
  paidOverride: string;
  /** When non-empty, replaces the automatic unpaid total. */
  unpaidOverride: string;
  note: string;
}

/** Values captured the first time the app is opened in a calendar year, or edited by hand. */
export interface SnapshotItem {
  id: string;
  /** Market value in the asset currency. Empty when it was unknown. */
  nativeValue: string;
  /** Cost basis in the asset currency. Empty when it was unknown. */
  costBasis: string;
  qty: string;
}

export interface YearSnapshot {
  year: number;
  /** Local stamp `YYYY-MM-DDTHH:mm`. */
  takenAt: string;
  /** True after a manual edit. Auto-capture never overwrites an existing year. */
  manual: boolean;
  items: SnapshotItem[];
  /**
   * Optional 1 January portfolio total in the display currency.
   * Used only when no item has a market value. Not added on top of per-asset figures.
   */
  totalDisp?: string;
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
  /** Absent on v1/v2 documents until migration. */
  policies?: Policy[];
  snapshots?: YearSnapshot[];
  /** Absent on older books. Missing means every group and section still counts. */
  omit?: TotalOmit;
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
  /** Last user-data edit. Price refreshes keep the previous value. */
  editedAt?: number;
}

export interface Meta {
  priceCacheUrl?: string;
  lastExportAt?: string;
  snoozeUntil?: string;
  bgSync?: string;
  /** When true, totals and return figures render as ****. Stored only on this device. */
  maskMoney?: boolean;
  /** GitHub login that owns the private sync repo. Not a secret. */
  syncOwner?: string;
  /** Private repo name. Not a secret. Defaults to assets-sync in the sync client. */
  syncRepo?: string;
  /** Fine-grained token. This browser only. Never render it and never upload it. */
  syncToken?: string;
  /** Sync password. This browser only. Never render it and never upload it. */
  syncPassword?: string;
  /** Blob sha of the private-repo file last aligned with this device. */
  syncBaseSha?: string;
  /** Content hash of the book at that alignment. */
  syncBaseHash?: string;
  /** User-data hash at that alignment. Price-only refreshes do not change it. */
  syncBaseUserHash?: string;
  syncBaseOwner?: string;
  syncBaseRepo?: string;
}

export interface ImportResult {
  doc: Doc;
  warnings: string[];
}

export interface MergeChange {
  key: string;
  label: string;
  add: number;
  update: number;
}

export interface MergePreview {
  changes: MergeChange[];
  warnings: string[];
  /** Human readable lines for the confirm dialog. */
  lines: string[];
}
