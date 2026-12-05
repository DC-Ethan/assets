import { formatDec, parseDec } from "./decimal.ts";
import { isLocalStamp, orderEntry } from "./ledger.ts";
import { localDate, localStamp } from "./money.ts";
import { holdingValue } from "./summary.ts";
import {
  APP_ID,
  SCHEMA_VERSION,
  type Cat,
  type Cur,
  type Doc,
  type Hold,
  type ImportResult,
  type LedgerEntry,
  type Plan,
  type PriceSource,
} from "./types.ts";

export class BackupError extends Error {}

const HOLD_KEYS = new Set([
  "id",
  "name",
  "cat",
  "cur",
  "qty",
  "px",
  "inc",
  "note",
  "priceMode",
  "priceSource",
  "ticker",
  "lastPriceAt",
  "priceError",
  "priceStale",
  "quoteVia",
]);
const CAT_KEYS = new Set(["id", "name", "cur", "amt", "pct", "cap", "note", "vooPool"]);
const PLAN_KEYS = new Set([
  "rate",
  "rateAuto",
  "rateSource",
  "rateAsOf",
  "rateError",
  "mode",
  "disp",
  "contrib",
  "ret",
  "years",
  "holds",
  "cats",
  "log",
  "lastFetchAt",
  "lastAttemptAt",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function leftover(source: Record<string, unknown>, known: Set<string>): Record<string, unknown> | undefined {
  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) if (!known.has(key)) extra[key] = value;
  return Object.keys(extra).length ? extra : undefined;
}

function text(value: unknown): string {
  return value == null ? "" : String(value);
}

function currency(value: unknown, fallback: Cur, warnings: string[], label: string): Cur {
  if (value === "USD" || value === "CNY") return value;
  if (value != null && value !== "") warnings.push(`${label}的币种无法识别，已按${fallback === "USD" ? "美元" : "人民币"}。`);
  return fallback;
}

function priceSource(value: unknown): PriceSource | undefined {
  if (value === "equity" || value === "bitcoin" || value === "gold-cny-g") return value;
  return undefined;
}

function readHold(value: unknown, index: number, warnings: string[]): Hold {
  if (!isRecord(value)) throw new BackupError(`第 ${index + 1} 条持仓不是对象`);
  const label = `持仓「${text(value.name) || index + 1}」`;
  const hold: Hold = {
    id: text(value.id) || `h-import-${index + 1}`,
    name: text(value.name),
    cat: text(value.cat),
    cur: currency(value.cur, "USD", warnings, label),
    qty: text(value.qty),
    px: text(value.px),
    inc: value.inc === undefined ? true : !!value.inc,
    note: text(value.note),
    priceMode: value.priceMode === "auto" ? "auto" : "manual",
  };
  const source = priceSource(value.priceSource);
  if (source) hold.priceSource = source;
  if (value.ticker != null) hold.ticker = text(value.ticker);
  if (typeof value.lastPriceAt === "string") hold.lastPriceAt = value.lastPriceAt;
  if (typeof value.priceError === "string") hold.priceError = value.priceError;
  if (typeof value.priceStale === "boolean") hold.priceStale = value.priceStale;
  if (typeof value.quoteVia === "string") hold.quoteVia = value.quoteVia;
  hold.extra = leftover(value, HOLD_KEYS);
  return hold;
}

function readCat(value: unknown, index: number, warnings: string[]): Cat {
  if (!isRecord(value)) throw new BackupError(`第 ${index + 1} 个类别不是对象`);
  const cat: Cat = {
    id: text(value.id) || `c-import-${index + 1}`,
    name: text(value.name),
    cur: currency(value.cur, "CNY", warnings, `类别「${text(value.name) || index + 1}」`),
    amt: text(value.amt),
    pct: text(value.pct),
    cap: !!value.cap,
    note: text(value.note),
  };
  if (typeof value.vooPool === "boolean") cat.vooPool = value.vooPool;
  cat.extra = leftover(value, CAT_KEYS);
  return cat;
}

function directionOf(value: unknown): "in" | "out" | null {
  if (value === "in" || value === "increase" || value === "增加" || value === "买入") return "in";
  if (value === "out" || value === "decrease" || value === "减少" || value === "卖出") return "out";
  return null;
}

function originOf(value: unknown): LedgerEntry["origin"] {
  if (value === "opening" || value === "adjust" || value === "edit" || value === "transfer") return value;
  return "adjust";
}

function readEntry(value: unknown, index: number, warnings: string[], now: Date): LedgerEntry | null {
  if (!isRecord(value)) {
    warnings.push(`第 ${index + 1} 条变更记录不是对象，已跳过。`);
    return null;
  }
  const direction = directionOf(value.direction);
  const qty = parseDec(text(value.qty));
  if (!direction || qty == null || qty <= 0n) {
    warnings.push(`第 ${index + 1} 条变更记录缺少方向或数量，已跳过。`);
    return null;
  }
  let at = text(value.at);
  if (!isLocalStamp(at)) {
    warnings.push(`第 ${index + 1} 条变更记录的时间无法识别，已改成导入时刻。`);
    at = localStamp(now);
  }
  const entry: LedgerEntry = {
    id: text(value.id) || `log-import-${index + 1}`,
    holdingId: text(value.holdingId),
    at: at.slice(0, 16),
    direction,
    qty: formatDec(qty),
    price: text(value.price),
    counter: text(value.counter),
    note: text(value.note),
    balance: text(value.balance),
    origin: originOf(value.origin),
  };
  if (typeof value.pairId === "string" && value.pairId) entry.pairId = value.pairId;
  if (!entry.holdingId) {
    warnings.push(`第 ${index + 1} 条变更记录没有 holdingId，已跳过。`);
    return null;
  }
  return orderEntry(entry);
}

function readLog(value: unknown, warnings: string[], now: Date): LedgerEntry[] {
  if (value == null) return [];
  if (!Array.isArray(value)) {
    warnings.push("变更记录不是数组，已忽略。");
    return [];
  }
  return value.flatMap((entry, index) => {
    const row = readEntry(entry, index, warnings, now);
    return row ? [row] : [];
  });
}

export function parseBackup(raw: unknown, now = new Date()): ImportResult {
  if (!isRecord(raw)) throw new BackupError("无法识别的备份文件");
  const warnings: string[] = [];
  let source: Record<string, unknown> | null = null;
  if (isRecord(raw.plan) && (Array.isArray(raw.plan.holds) || Array.isArray(raw.plan.cats))) source = raw.plan;
  else if (Array.isArray(raw.holds) && Array.isArray(raw.cats)) source = raw;
  if (!source || !Array.isArray(source.holds) || !Array.isArray(source.cats)) throw new BackupError("无法识别的备份文件");

  if ("app" in raw) {
    if (raw.app !== APP_ID) warnings.push("文件的 app 不是 asset-plan，仍尝试读取持仓。");
  } else warnings.push("文件没有 app 字段，仍按资产规划备份读取。");
  if (typeof raw.version === "number" && raw.version > SCHEMA_VERSION) warnings.push("备份版本较新，已尽量读取。");

  const plan: Plan = {
    rate: text(source.rate),
    rateAuto: source.rateAuto === undefined ? true : !!source.rateAuto,
    mode: source.mode === "amt" ? "amt" : "pct",
    disp: source.disp === "USD" ? "USD" : "CNY",
    contrib: text(source.contrib),
    ret: text(source.ret),
    years: text(source.years) || "10",
    holds: source.holds.map((hold, index) => readHold(hold, index, warnings)),
    cats: source.cats.map((cat, index) => readCat(cat, index, warnings)),
    log: readLog(source.log, warnings, now),
  };
  if (typeof source.rateSource === "string") plan.rateSource = source.rateSource;
  if (typeof source.rateAsOf === "string") plan.rateAsOf = source.rateAsOf;
  if (typeof source.rateError === "string") plan.rateError = source.rateError;
  if (typeof source.lastFetchAt === "string") plan.lastFetchAt = source.lastFetchAt;
  if (typeof source.lastAttemptAt === "string") plan.lastAttemptAt = source.lastAttemptAt;
  plan.extra = leftover(source, PLAN_KEYS);
  if (plan.holds.some((hold) => hold.priceMode === "manual")) warnings.push("未标明自动计价的持仓保持手动，刷新不会覆盖单价。");
  if (source.log == null) warnings.push("这份备份没有变更记录，导入后记录为空，不会补写期初。");

  let asOf = typeof raw.asOf === "string" ? raw.asOf : localDate(now);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) {
    warnings.push("账面日期无法识别，已改成今天。");
    asOf = localDate(now);
  }
  const doc: Doc = { app: APP_ID, version: SCHEMA_VERSION, asOf, plan };
  if (typeof raw.exportedAt === "string") doc.exportedAt = raw.exportedAt;
  return { doc, warnings };
}

export function parseBackupText(text: string, now = new Date()): ImportResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new BackupError("无法识别的备份文件");
  }
  return parseBackup(raw, now);
}

function publish<T extends object>(value: T, skip: string[] = []): Record<string, unknown> {
  const extra = "extra" in value && value.extra && typeof value.extra === "object" ? (value.extra as Record<string, unknown>) : {};
  const out: Record<string, unknown> = { ...extra };
  for (const [key, item] of Object.entries(value)) {
    if (key === "extra" || skip.includes(key) || item === undefined) continue;
    out[key] = item;
  }
  return out;
}

export function exportDoc(doc: Doc, now = new Date()): string {
  const plan = {
    ...publish(doc.plan, ["holds", "cats", "log"]),
    holds: doc.plan.holds.map((hold) => publish(hold)),
    cats: doc.plan.cats.map((cat) => publish(cat)),
    log: doc.plan.log.map((entry) => orderEntry(entry)),
  };
  return JSON.stringify({ app: APP_ID, version: SCHEMA_VERSION, asOf: doc.asOf, exportedAt: localDate(now), plan }, null, 2);
}

function csvCell(value: string): string {
  let cell = value;
  if (/^[=+\-@\t\r]/.test(cell)) cell = `'${cell}`;
  return /[",\n\r]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
}

export function exportCsv(doc: Doc): string {
  const header = ["名称", "类别", "币种", "数量", "单价", "市值", "显示币种", "显示币种市值", "计入总资产", "计价", "代码", "来源", "备注"];
  const rate = doc.plan.rate.trim() ? Number(doc.plan.rate.replace(/,/g, "")) : null;
  const fxRate = rate != null && Number.isFinite(rate) && rate > 0 ? rate : null;
  const lines = [header.join(",")];
  for (const hold of doc.plan.holds) {
    const value = holdingValue(hold, doc.plan.disp, fxRate);
    const native = hold.px.trim() === "" ? "" : String(value.native);
    const disp = value.counted && value.disp != null ? new Intl.NumberFormat("zh-CN", { style: "currency", currency: doc.plan.disp, currencyDisplay: "narrowSymbol", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value.disp) : "";
    lines.push(
      [hold.name, hold.cat, hold.cur, hold.qty, hold.px, native, doc.plan.disp, disp, hold.inc ? "是" : "否", hold.priceMode === "auto" ? "自动" : "手动", hold.ticker ?? "", hold.quoteVia ?? "", hold.note]
        .map(csvCell)
        .join(","),
    );
  }
  return `\uFEFF${lines.join("\r\n")}`;
}

export function isEnvelope(value: unknown): value is { doc: Doc; savedAt: number } {
  if (!isRecord(value)) return false;
  const doc = value.doc;
  return isRecord(doc) && doc.app === APP_ID && Array.isArray((doc.plan as Plan | undefined)?.holds) && Array.isArray((doc.plan as Plan | undefined)?.cats) && typeof value.savedAt === "number";
}
