import { readOmit } from "./count.ts";
import { formatDec, parseDec } from "./decimal.ts";
import { isLocalStamp, orderEntry } from "./ledger.ts";
import { localDate, localStamp } from "./money.ts";
import { migrateDoc, upgradeHold } from "./plan.ts";
import { bookBtcUsd } from "./dual.ts";
import { nativeFigures } from "./returns.ts";
import { holdingValue } from "./summary.ts";
import { canonicalTicker } from "./universe.ts";
import {
  APP_ID,
  SCHEMA_VERSION,
  SECTIONS,
  type Cat,
  type Cur,
  type Doc,
  type DualFix,
  type DualSettlement,
  type DualTerms,
  type Hold,
  type ImportResult,
  type LedgerEntry,
  type MergePreview,
  type Plan,
  type Policy,
  type PriceSource,
  type Section,
  type SnapshotItem,
  type StableTerms,
  type YearSnapshot,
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
  "section",
  "costPx",
  "costBasis",
  "dual",
  "stable",
  "platform",
  "dividends",
  "legacyPremium",
  "settledFrom",
  "manualArchive",
]);
const CAT_KEYS = new Set(["id", "name", "cur", "amt", "pct", "cap", "note", "vooPool"]);
const POLICY_KEYS = new Set(["id", "holder", "insured", "beneficiary", "name", "type", "coverage", "cur", "annualPremium", "termYears", "effective", "paidOverride", "unpaidOverride", "note"]);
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
  "policies",
  "snapshots",
  "omit",
  "lastFetchAt",
  "lastAttemptAt",
]);

const MERGE_BOOKS = [
  ["usStocks", "us", "美股"],
  ["btc", "btc", "比特币"],
  ["dual", "dual", "双币"],
  ["stable", "stable", "稳定币"],
  ["cash", "cash", "现金"],
  ["insurance", "insurance", "港险"],
  ["other", "other", "其他"],
] as const;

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
  if (value === "USD" || value === "CNY" || value === "BTC") return value;
  if (value != null && value !== "") warnings.push(`${label}的币种无法识别，已按${fallback === "USD" ? "美元" : "人民币"}。`);
  return fallback;
}

function priceSource(value: unknown): PriceSource | undefined {
  if (value === "equity" || value === "bitcoin" || value === "gold-cny-g") return value;
  return undefined;
}

function sectionOf(value: unknown): Section | undefined {
  return typeof value === "string" && (SECTIONS as readonly string[]).includes(value) ? (value as Section) : undefined;
}

function readFix(value: unknown): DualFix | undefined {
  if (!isRecord(value)) return undefined;
  const at = text(value.at);
  const price = text(value.price);
  if (!at || !price) return undefined;
  return { at, price, via: text(value.via) };
}

function readSettlement(value: unknown): DualSettlement | undefined {
  if (!isRecord(value)) return undefined;
  const section = value.section === "btc" || value.section === "stable" ? value.section : null;
  const cur = value.cur === "USD" || value.cur === "CNY" || value.cur === "BTC" ? value.cur : null;
  if (!section || !cur || typeof value.exercised !== "boolean") return undefined;
  const at = text(value.at);
  const price = text(value.price);
  const qty = text(value.qty);
  const holdingId = text(value.holdingId);
  if (!at || !price || !qty || !holdingId) return undefined;
  return {
    at,
    price,
    via: text(value.via),
    exercised: value.exercised,
    section,
    cur,
    qty,
    principal: text(value.principal),
    profit: text(value.profit),
    costBasis: text(value.costBasis),
    holdingId,
  };
}

function readDual(value: unknown): DualTerms | undefined {
  if (!isRecord(value)) return undefined;
  const direction = value.direction === "high-sell" || value.direction === "高卖" ? "high-sell" : value.direction === "low-buy" || value.direction === "低买" ? "low-buy" : "";
  const actualKind = value.actualKind === "rate" || value.actualKind === "amount" ? value.actualKind : "";
  const dual: DualTerms = {
    direction,
    underlying: text(value.underlying),
    principal: text(value.principal),
    strike: text(value.strike),
    expiry: text(value.expiry),
    apr: text(value.apr),
    actual: text(value.actual),
    actualKind,
    platform: text(value.platform),
    spot: text(value.spot),
  };
  const fix = readFix(value.fix);
  if (fix) dual.fix = fix;
  const settlement = readSettlement(value.settlement);
  if (settlement) dual.settlement = settlement;
  return dual;
}

function readStable(value: unknown): StableTerms | undefined {
  if (!isRecord(value)) return undefined;
  return {
    platform: text(value.platform),
    chain: text(value.chain),
    principal: text(value.principal),
    apr: text(value.apr),
    actualAmount: text(value.actualAmount),
    period: text(value.period),
    risk: text(value.risk),
  };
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
  const section = sectionOf(value.section);
  if (section) hold.section = section;
  if (value.costPx != null) hold.costPx = text(value.costPx);
  if (value.costBasis != null) hold.costBasis = text(value.costBasis);
  const dual = readDual(value.dual);
  if (dual) hold.dual = dual;
  const stable = readStable(value.stable);
  if (stable) hold.stable = stable;
  if (value.platform != null && hold.section !== "dual") hold.platform = text(value.platform);
  if (value.dividends != null) hold.dividends = text(value.dividends);
  if (value.legacyPremium === true) hold.legacyPremium = true;
  if (typeof value.settledFrom === "string" && value.settledFrom) hold.settledFrom = value.settledFrom;
  if (value.manualArchive === true) hold.manualArchive = true;
  if (hold.cur === "BTC" && hold.section !== "dual") {
    warnings.push(`${label}的比特币币种只用于双币，已按美元。`);
    hold.cur = "USD";
  }
  hold.extra = leftover(value, HOLD_KEYS);
  return hold;
}

function readPolicy(value: unknown, index: number, warnings: string[]): Policy {
  if (!isRecord(value)) throw new BackupError(`第 ${index + 1} 张保单不是对象`);
  const policy: Policy = {
    id: text(value.id) || `p-import-${index + 1}`,
    holder: text(value.holder),
    insured: text(value.insured),
    beneficiary: text(value.beneficiary),
    name: text(value.name),
    type: text(value.type),
    coverage: text(value.coverage),
    cur: currency(value.cur, "USD", warnings, `保单「${text(value.name) || index + 1}」`),
    annualPremium: text(value.annualPremium),
    termYears: text(value.termYears),
    effective: text(value.effective),
    paidOverride: text(value.paidOverride),
    unpaidOverride: text(value.unpaidOverride),
    note: text(value.note),
  };
  const extra = leftover(value, POLICY_KEYS);
  if (extra) warnings.push(`保单「${policy.name || policy.id}」有未识别字段，已忽略。`);
  return policy;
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
    policies: Array.isArray(source.policies) ? source.policies.map((policy, index) => readPolicy(policy, index, warnings)) : [],
    snapshots: readSnapshots(source.snapshots, warnings),
  };
  if (typeof source.rateSource === "string") plan.rateSource = source.rateSource;
  if (typeof source.rateAsOf === "string") plan.rateAsOf = source.rateAsOf;
  if (typeof source.rateError === "string") plan.rateError = source.rateError;
  if (typeof source.lastFetchAt === "string") plan.lastFetchAt = source.lastFetchAt;
  if (typeof source.lastAttemptAt === "string") plan.lastAttemptAt = source.lastAttemptAt;
  const omit = readOmit(source.omit);
  if (omit) plan.omit = omit;
  plan.extra = leftover(source, PLAN_KEYS);
  if (plan.holds.some((hold) => hold.priceMode === "manual")) warnings.push("未标明自动计价的持仓保持手动，刷新不会覆盖单价。");
  if (source.log == null) warnings.push("这份备份没有变更记录，导入后记录为空，不会补写期初。");

  let asOf = typeof raw.asOf === "string" ? raw.asOf : localDate(now);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) {
    warnings.push("账面日期无法识别，已改成今天。");
    asOf = localDate(now);
  }
  const doc: Doc = migrateDoc({ app: APP_ID, version: SCHEMA_VERSION, asOf, plan });
  if (typeof raw.exportedAt === "string") doc.exportedAt = raw.exportedAt;
  return { doc, warnings };
}

function readSnapshots(value: unknown, warnings: string[]): YearSnapshot[] {
  if (value == null) return [];
  if (!Array.isArray(value)) {
    warnings.push("年初快照不是数组，已忽略。");
    return [];
  }
  const rows: YearSnapshot[] = [];
  for (const item of value) {
    if (!isRecord(item) || typeof item.year !== "number") {
      warnings.push("有一条年初快照无法识别，已跳过。");
      continue;
    }
    const items: SnapshotItem[] = [];
    if (Array.isArray(item.items)) {
      for (const row of item.items) {
        if (!isRecord(row) || !text(row.id)) continue;
        items.push({ id: text(row.id), nativeValue: text(row.nativeValue), costBasis: text(row.costBasis), qty: text(row.qty) });
      }
    }
    const row: YearSnapshot = { year: item.year, takenAt: text(item.takenAt), manual: !!item.manual, items };
    const totalDisp = text(item.totalDisp).trim();
    if (totalDisp) row.totalDisp = totalDisp;
    rows.push(row);
  }
  return rows;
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
    policies: doc.plan.policies ?? [],
    snapshots: doc.plan.snapshots ?? [],
  };
  return JSON.stringify({ app: APP_ID, version: SCHEMA_VERSION, asOf: doc.asOf, exportedAt: localDate(now), plan }, null, 2);
}

function csvCell(value: string): string {
  let cell = value;
  if (/^[=+\-@\t\r]/.test(cell)) cell = `'${cell}`;
  return /[",\n\r]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
}

export function exportCsv(doc: Doc): string {
  const header = ["名称", "类别", "币种", "数量", "单价", "市值", "成本", "累计股息", "收益", "显示币种", "显示币种市值", "计入总资产", "计价", "代码", "平台", "来源", "备注"];
  const rate = doc.plan.rate.trim() ? Number(doc.plan.rate.replace(/,/g, "")) : null;
  const fxRate = rate != null && Number.isFinite(rate) && rate > 0 ? rate : null;
  const lines = [header.join(",")];
  for (const hold of doc.plan.holds) {
    const value = holdingValue(hold, doc.plan.disp, fxRate, bookBtcUsd(doc.plan.holds));
    const figures = nativeFigures(hold);
    const native = figures.market == null ? "" : String(figures.market);
    const disp = value.counted && value.disp != null ? new Intl.NumberFormat("zh-CN", { style: "currency", currency: doc.plan.disp, currencyDisplay: "narrowSymbol", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value.disp) : "";
    lines.push(
      [
        hold.name,
        hold.cat,
        hold.cur,
        hold.qty,
        hold.px,
        native,
        figures.cost == null ? "" : String(figures.cost),
        hold.dividends ?? "",
        figures.pnl == null ? "" : String(figures.pnl),
        doc.plan.disp,
        disp,
        hold.inc ? "是" : "否",
        hold.priceMode === "auto" ? "自动" : "手动",
        hold.ticker ?? "",
        hold.platform ?? "",
        hold.quoteVia ?? "",
        hold.note,
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return `\uFEFF${lines.join("\r\n")}`;
}

function isFullBackup(raw: unknown): boolean {
  if (!isRecord(raw)) return false;
  if (isRecord(raw.plan) && Array.isArray(raw.plan.holds) && Array.isArray(raw.plan.cats)) return true;
  return Array.isArray(raw.holds) && Array.isArray(raw.cats);
}

function mergeRoot(raw: unknown): Record<string, unknown> | null {
  if (!isRecord(raw)) return null;
  if (isRecord(raw.plan)) return raw.plan;
  return raw;
}

function mergeById<T extends { id: string }>(current: T[], incoming: T[]): { rows: T[]; add: number; update: number } {
  const rows = [...current];
  let add = 0;
  let update = 0;
  for (const item of incoming) {
    const index = rows.findIndex((row) => row.id === item.id);
    if (index >= 0) {
      rows[index] = item;
      update += 1;
    } else {
      rows.push(item);
      add += 1;
    }
  }
  return { rows, add, update };
}

/**
 * Merge a partial JSON file into the current book.
 * Only arrays that are present are touched. Matching ids are replaced. Other ids and other sections stay.
 * A full backup (plan.holds and plan.cats) is refused here so it cannot be applied as a partial merge.
 */
export function mergeBackup(current: Plan, raw: unknown): { plan: Plan; preview: MergePreview } {
  if (!isRecord(raw)) throw new BackupError("无法识别的合并文件");
  if (isFullBackup(raw)) throw new BackupError("这是完整备份。请改用「导入 JSON」。合并导入只接受部分板块，例如 usStocks 和 insurance。");
  const root = mergeRoot(raw);
  if (!root) throw new BackupError("无法识别的合并文件");
  const warnings: string[] = [];
  let holds = [...current.holds];
  let policies = [...(current.policies ?? [])];
  let cats = [...current.cats];
  let log = [...(current.log ?? [])];
  let snapshots = [...(current.snapshots ?? [])];
  const changes: MergePreview["changes"] = [];

  for (const [key, section, label] of MERGE_BOOKS) {
    if (!Array.isArray(root[key])) continue;
    if (key === "insurance") {
      const incoming = root[key].map((row, index) => readPolicy(row, index, warnings));
      const merged = mergeById(policies, incoming);
      policies = merged.rows;
      changes.push({ key, label, add: merged.add, update: merged.update });
      continue;
    }
    const incoming = root[key].map((row, index) => {
      const hold = readHold(row, index, warnings);
      hold.section = section;
      return upgradeHold(hold, section === "cash" && !hold.costBasis && !hold.costPx);
    });
    const merged = mergeById(holds, incoming);
    holds = merged.rows;
    changes.push({ key, label, add: merged.add, update: merged.update });
  }

  if (Array.isArray(root.cats)) {
    const incoming = root.cats.map((row, index) => readCat(row, index, warnings));
    const merged = mergeById(cats, incoming);
    cats = merged.rows;
    changes.push({ key: "cats", label: "类别", add: merged.add, update: merged.update });
  }
  if (Array.isArray(root.log)) {
    const incoming = readLog(root.log, warnings, new Date());
    const merged = mergeById(log, incoming);
    log = merged.rows;
    changes.push({ key: "log", label: "变更记录", add: merged.add, update: merged.update });
  }
  if (Array.isArray(root.snapshots)) {
    const incoming = readSnapshots(root.snapshots, warnings);
    const byYear = new Map(snapshots.map((row) => [row.year, row]));
    let add = 0;
    let update = 0;
    for (const row of incoming) {
      if (byYear.has(row.year)) update += 1;
      else add += 1;
      const existing = byYear.get(row.year);
      if (!existing) byYear.set(row.year, row);
      else {
        const items = mergeById(existing.items, row.items.map((item) => ({ ...item })));
        byYear.set(row.year, { ...existing, manual: existing.manual || row.manual, items: items.rows });
      }
    }
    snapshots = [...byYear.values()];
    changes.push({ key: "snapshots", label: "年初快照", add, update });
  }

  if (Array.isArray(root.usStocks)) {
    const incomingIds = new Set(root.usStocks.filter(isRecord).map((row) => text(row.id)));
    const byTicker = new Map<string, { id: string }[]>();
    for (const hold of holds) {
      if (hold.section !== "us") continue;
      const ticker = canonicalTicker((hold.ticker ?? "").trim().toUpperCase());
      if (!ticker) continue;
      const list = byTicker.get(ticker) ?? [];
      list.push(hold);
      byTicker.set(ticker, list);
    }
    for (const [ticker, rows] of byTicker) {
      if (rows.length < 2 || !rows.some((row) => incomingIds.has(row.id))) continue;
      warnings.push(`美股 ${ticker} 有 ${rows.length} 条不同 id，可能是重复持仓。`);
    }
  }

  if (changes.length === 0) throw new BackupError("文件里没有可合并的板块。需要 usStocks、btc、dual、stable、cash、insurance 或 other 之一。");
  const lines = changes.map((change) => `${change.label}：新增 ${change.add}，更新 ${change.update}`);
  lines.push("文件里没有的板块保持不变，不会被清空。");
  if (warnings.length) lines.push(...warnings);
  return {
    plan: { ...current, holds, policies, cats, log, snapshots },
    preview: { changes, warnings, lines },
  };
}

export function isEnvelope(value: unknown): value is { doc: Doc; savedAt: number; editedAt?: number } {
  if (!isRecord(value)) return false;
  const doc = value.doc;
  if (!(isRecord(doc) && doc.app === APP_ID && Array.isArray((doc.plan as Plan | undefined)?.holds) && Array.isArray((doc.plan as Plan | undefined)?.cats) && typeof value.savedAt === "number")) return false;
  return value.editedAt === undefined || typeof value.editedAt === "number";
}
