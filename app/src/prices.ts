import { isDue, needsSettlementQuote, settlementInstant, settlementStamp, type SettlementQuote } from "./domain/dual.ts";
import { cents, EQUITY_LIVE_MS, LISTED_CACHE_MS, priceIsStale, trimPrice, trimRate } from "./domain/money.ts";
import type { Doc, Hold, Plan } from "./domain/types.ts";
import { canonicalTicker, isListedEquity } from "./domain/universe.ts";

const EIGHT_HOURS = 8 * 60 * 60 * 1000;
const TROY_OZ = 31.1034768;
const DRIFT = 0.5;
const TICKER = /^[A-Za-z0-9][A-Za-z0-9.-]{0,14}$/;
const CNBC = "https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol";
const GTIMG = "https://qt.gtimg.cn/q=";
const COINGECKO = "https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd";
const COINBASE = "https://api.coinbase.com/v2/prices/BTC-USD/spot";
const COINBASE_CANDLE = "https://api.exchange.coinbase.com/products/BTC-USD/candles";
const BITSTAMP_OHLC = "https://www.bitstamp.net/api/v2/ohlc/btcusd/";
const ERAPI = "https://open.er-api.com/v6/latest/USD";
const FRANKFURTER = "https://api.frankfurter.app/latest?from=USD&to=CNY";
const GOLD_API = "https://api.gold-api.com/price/XAU";
const SGE = "https://www.sge.com.cn/graph/quotations";
const SGE_DAILY = "https://www.sge.com.cn/graph/Dailyhq?instid=Au99.99";

export interface Quote {
  price: number;
  via: string;
  asOf: string | null;
  fromCache?: boolean;
}

export interface PriceCacheFile {
  app: "asset-plan-prices";
  note: string;
  fetchedAt: string;
  quotes: Record<string, { price: number; source?: string; asOf?: string; currency?: string; unit?: string }>;
  errors: { name: string; message: string }[];
}

type FetchImpl = (url: string, init?: RequestInit) => Promise<Response>;

export function normalizeTicker(raw: string | undefined): string | null {
  const text = (raw ?? "").trim().toUpperCase();
  return TICKER.test(text) ? text : null;
}

export function drifted(previous: string | number | undefined, next: number): boolean {
  const prev = Number(String(previous ?? "").replace(/,/g, ""));
  if (!Number.isFinite(prev) || prev <= 0 || !Number.isFinite(next) || next <= 0) return false;
  return Math.abs(next - prev) / prev > DRIFT;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function parseCnbc(payload: unknown, symbol: string): { price: number; asOf: string | null } | null {
  if (!payload || typeof payload !== "object") return null;
  const list = (payload as { FormattedQuoteResult?: { FormattedQuote?: unknown } }).FormattedQuoteResult?.FormattedQuote;
  if (!Array.isArray(list)) return null;
  const want = symbol.trim().toUpperCase();
  const row = list.find((item) => !!item && typeof item === "object" && String((item as { symbol?: unknown }).symbol ?? "").toUpperCase() === want) as
    | { code?: number; last?: unknown; last_time?: unknown }
    | undefined;
  if (!row || row.code !== 0) return null;
  const price = Number(String(row.last ?? "").replace(/,/g, ""));
  if (!Number.isFinite(price) || price <= 0) return null;
  return { price, asOf: typeof row.last_time === "string" ? row.last_time : null };
}

export function parseTencentEquity(body: string, symbol: string): number | null {
  const ticker = normalizeTicker(symbol);
  if (!ticker) return null;
  const match = body.match(new RegExp(`v_${escapeRegExp(`us${ticker}`)}="([^"]*)"`, "i"));
  if (!match) return null;
  const parts = match[1].split("~");
  if (parts.length < 4) return null;
  const price = Number(parts[3]);
  return Number.isFinite(price) && price > 0 ? price : null;
}

export function parseTencentGold(body: string): number | null {
  const match = body.match(/v_hf_XAU="([^"]*)"/);
  if (!match) return null;
  const price = Number(match[1].split(",")[0]);
  return Number.isFinite(price) && price > 0 ? price : null;
}

export function gramsFromUsdOz(usdPerOz: number, usdCny: number): number {
  return (usdPerOz / TROY_OZ) * usdCny;
}

function timeoutSignal(ms: number): AbortSignal {
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") return AbortSignal.timeout(ms);
  const controller = new AbortController();
  setTimeout(() => controller.abort(), ms);
  return controller.signal;
}

async function getText(fetchImpl: FetchImpl, url: string): Promise<string> {
  const response = await fetchImpl(url, { signal: timeoutSignal(12_000), cache: "no-store" });
  if (!response.ok) throw new Error(String(response.status));
  return response.text();
}

async function getJson(fetchImpl: FetchImpl, url: string): Promise<unknown> {
  const response = await fetchImpl(url, { signal: timeoutSignal(12_000), cache: "no-store" });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}

export function explainFetchError(error: unknown): string {
  if (error instanceof DOMException && error.name === "AbortError") return "超时";
  if (error instanceof Error) {
    if (error.name === "AbortError") return "超时";
    if (error.message === "Failed to fetch" || error.name === "TypeError") return "网络或跨域失败";
    if (/^\d{3}$/.test(error.message)) return `接口返回 ${error.message}`;
    return error.message;
  }
  return "没有返回价格";
}

function cacheQuote(file: PriceCacheFile | null, key: string, now: number, maxAge = EIGHT_HOURS): { price: number; asOf: string; source: string } | null {
  if (!file?.fetchedAt || !file.quotes) return null;
  const fetched = Date.parse(file.fetchedAt);
  if (!Number.isFinite(fetched) || now - fetched > maxAge) return null;
  const row = file.quotes[key];
  const price = Number(row?.price);
  if (!Number.isFinite(price) || price <= 0) return null;
  return { price, asOf: row.asOf || file.fetchedAt, source: row.source || "cache" };
}

function fromCache(files: PriceCacheFile[], key: string, via: string, now: number, maxAge = EIGHT_HOURS): Quote | null {
  for (const file of files) {
    const row = cacheQuote(file, key, now, maxAge);
    if (row) return { price: row.price, via, asOf: row.asOf, fromCache: true };
  }
  return null;
}

function acceptCache(quote: Quote | null, previous: string | undefined): Quote | null {
  if (!quote) return null;
  if (drifted(previous, quote.price)) throw new Error("缓存价格和上次相差超过 50%，已保留上次价格");
  return quote;
}

async function loadCache(fetchImpl: FetchImpl, url: string | null): Promise<PriceCacheFile | null> {
  if (!url) return null;
  try {
    return (await getJson(fetchImpl, url)) as PriceCacheFile;
  } catch {
    return null;
  }
}

export function priceCacheUrl(): string | null {
  try {
    if (typeof location === "undefined" || !location.href) return null;
    return new URL("./price-cache.json", location.href).toString();
  } catch {
    return null;
  }
}

/** SGE is readable from Node (the cache script), not from the page or the service worker. */
function canReadSge(): boolean {
  return typeof window === "undefined" && !("clients" in globalThis);
}

function holdName(hold: Hold): string {
  return hold.name.trim() || hold.ticker?.trim() || "未命名";
}

function applyQuote(hold: Hold, quote: Quote): void {
  hold.px = trimPrice(quote.price);
  hold.lastPriceAt = quote.asOf ?? undefined;
  hold.priceError = "";
  hold.priceStale = false;
  hold.quoteVia = quote.via;
}

function markStale(hold: Hold, message: string): void {
  hold.priceError = message;
  hold.priceStale = true;
}

async function fetchEquities(fetchImpl: FetchImpl, symbols: string[]): Promise<Map<string, Quote>> {
  const out = new Map<string, Quote>();
  const tickers = [...new Set(symbols.map((symbol) => normalizeTicker(symbol)).filter((symbol): symbol is string => !!symbol))];
  if (tickers.length === 0) return out;
  try {
    const payload = await getJson(fetchImpl, `${CNBC}?symbols=${tickers.map(encodeURIComponent).join("%7C")}&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=0&output=json`);
    for (const ticker of tickers) {
      const row = parseCnbc(payload, ticker);
      if (row) out.set(ticker, { price: row.price, via: "CNBC 行情", asOf: row.asOf ?? new Date().toISOString() });
    }
  } catch {
    /* try the backup source */
  }
  const missing = tickers.filter((ticker) => !out.has(ticker));
  if (missing.length) {
    try {
      const body = await getText(fetchImpl, `${GTIMG}${missing.map((ticker) => encodeURIComponent(`us${ticker}`)).join(",")}`);
      const asOf = new Date().toISOString();
      for (const ticker of missing) {
        const price = parseTencentEquity(body, ticker);
        if (price) out.set(ticker, { price, via: "腾讯行情", asOf });
      }
    } catch {
      /* leave missing tickers unresolved */
    }
  }
  return out;
}

async function fetchBitcoin(fetchImpl: FetchImpl): Promise<Quote> {
  try {
    const payload = (await getJson(fetchImpl, COINGECKO)) as { bitcoin?: { usd?: unknown } };
    const price = Number(payload?.bitcoin?.usd);
    if (Number.isFinite(price) && price > 0) return { price, via: "CoinGecko", asOf: new Date().toISOString() };
  } catch {
    /* backup */
  }
  const payload = (await getJson(fetchImpl, COINBASE)) as { data?: { amount?: unknown } };
  const price = Number(payload?.data?.amount);
  if (!Number.isFinite(price) || price <= 0) throw new Error("比特币接口没有返回价格");
  return { price, via: "Coinbase", asOf: new Date().toISOString() };
}

async function fetchRate(fetchImpl: FetchImpl): Promise<Quote> {
  try {
    const payload = (await getJson(fetchImpl, ERAPI)) as { rates?: { CNY?: unknown }; time_last_update_utc?: unknown };
    const price = Number(payload?.rates?.CNY);
    if (Number.isFinite(price) && price > 0) {
      return { price, via: "ExchangeRate-API", asOf: typeof payload.time_last_update_utc === "string" ? payload.time_last_update_utc : new Date().toISOString() };
    }
  } catch {
    /* backup */
  }
  const payload = (await getJson(fetchImpl, FRANKFURTER)) as { rates?: { CNY?: unknown }; date?: unknown };
  const price = Number(payload?.rates?.CNY);
  if (!Number.isFinite(price) || price <= 0) throw new Error("汇率接口没有返回数字");
  return { price, via: "欧洲央行（Frankfurter）", asOf: typeof payload.date === "string" ? payload.date : new Date().toISOString() };
}

function lastPositive(values: unknown): number | null {
  if (!Array.isArray(values)) return null;
  for (let i = values.length - 1; i >= 0; i -= 1) {
    const price = Number(values[i]);
    if (Number.isFinite(price) && price > 0) return price;
  }
  return null;
}

function sgeDailyClose(payload: unknown): number | null {
  const time = (payload as { time?: unknown } | null)?.time;
  if (!Array.isArray(time) || time.length === 0) return null;
  const row = time[time.length - 1];
  if (!Array.isArray(row) || row.length < 3) return null;
  const price = Number(row[2]);
  return Number.isFinite(price) && price > 0 ? price : null;
}

async function fetchGold(fetchImpl: FetchImpl, usdCny: number | null, caches: PriceCacheFile[], now: number, previous: string[]): Promise<Quote> {
  if (canReadSge()) {
    try {
      const data = (await getJson(fetchImpl, SGE)) as { data?: unknown };
      const live = lastPositive(data?.data);
      if (live) return { price: live, via: "上金所 Au99.99", asOf: new Date(now).toISOString() };
      const daily = sgeDailyClose(await getJson(fetchImpl, SGE_DAILY));
      if (daily) return { price: daily, via: "上金所 Au99.99 日线", asOf: new Date(now).toISOString() };
    } catch {
      /* cache or london fallback */
    }
  }
  let blocked = false;
  for (const file of caches) {
    const row = cacheQuote(file, "AU9999", now);
    if (!row) continue;
    if (previous.some((px) => drifted(px, row.price))) {
      blocked = true;
      continue;
    }
    const via = row.source === "sge" ? "价格缓存 · 上金所 Au99.99" : "价格缓存 · 国际金价折合（非上金所）";
    return { price: row.price, via, asOf: row.asOf, fromCache: true };
  }
  if (usdCny == null) {
    throw new Error(blocked ? "缓存价格和上次相差超过 50%，已保留上次价格" : "上金所无法从浏览器读取，也没有汇率可做国际金价折合");
  }
  let usd: number | null = null;
  let via = "";
  try {
    usd = parseTencentGold(await getText(fetchImpl, `${GTIMG}hf_XAU`));
    via = "腾讯伦敦金";
  } catch {
    usd = null;
  }
  if (usd == null) {
    try {
      const payload = (await getJson(fetchImpl, GOLD_API)) as { currency?: string; price?: unknown };
      const price = payload?.currency && payload.currency !== "USD" ? NaN : Number(payload?.price);
      if (Number.isFinite(price) && price > 0) {
        usd = price;
        via = "gold-api";
      }
    } catch {
      usd = null;
    }
  }
  if (usd == null) throw new Error(blocked ? "缓存价格和上次相差超过 50%，已保留上次价格" : "上金所和国际金价都没有返回数字");
  return { price: gramsFromUsdOz(usd, usdCny), via: `${via}折合人民币/克（非上金所）`, asOf: new Date(now).toISOString() };
}

export interface RefreshOutcome {
  doc: Doc;
  updated: string[];
  failed: { name: string; message: string }[];
  message: string;
  /** 16:00 Hong Kong prints for due duals that do not already have one. Never a live spot. */
  dualFixes: SettlementQuote[];
  /** Live bitcoin quote from this refresh, used only to price bitcoin rows. */
  bitcoin: Quote | null;
}

/**
 * Open of the 1-minute candle that starts at `startSec`.
 * Coinbase rows are `[time, low, high, open, close, volume]`. A nearby minute is not used.
 */
export function parseCoinbaseMinuteOpen(payload: unknown, startSec: number): number | null {
  if (!Array.isArray(payload)) return null;
  for (const row of payload) {
    if (!Array.isArray(row) || row.length < 4) continue;
    if (Number(row[0]) !== startSec) continue;
    const open = Number(row[3]);
    if (Number.isFinite(open) && open > 0) return open;
  }
  return null;
}

/** Bitstamp OHLC `open` at the exact unix second. A nearby minute is not used. */
export function parseBitstampMinuteOpen(payload: unknown, startSec: number): number | null {
  const list = (payload as { data?: { ohlc?: unknown } } | null)?.data?.ohlc;
  if (!Array.isArray(list)) return null;
  for (const row of list) {
    if (!row || typeof row !== "object") continue;
    const stamp = Number((row as { timestamp?: unknown }).timestamp);
    if (stamp !== startSec) continue;
    const open = Number((row as { open?: unknown }).open);
    if (Number.isFinite(open) && open > 0) return open;
  }
  return null;
}

async function fetchSettlementFix(fetchImpl: FetchImpl, expiry: string, now: number): Promise<SettlementQuote | null> {
  const stamp = settlementStamp(expiry);
  const ms = settlementInstant(expiry);
  if (!stamp || ms == null || now < ms) return null;
  const start = Math.floor(ms / 1000);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const payload = await getJson(fetchImpl, `${COINBASE_CANDLE}?granularity=60&start=${start}&end=${start + 60}`);
      const open = parseCoinbaseMinuteOpen(payload, start);
      if (open) return { expiry, at: stamp, price: cents(open).toFixed(2), via: "Coinbase Exchange BTC-USD 1 分钟开盘" };
    } catch {
      /* try the other public print */
    }
    try {
      const payload = await getJson(fetchImpl, `${BITSTAMP_OHLC}?step=60&limit=5&start=${start}`);
      const open = parseBitstampMinuteOpen(payload, start);
      if (open) return { expiry, at: stamp, price: cents(open).toFixed(2), via: "Bitstamp BTC/USD 1 分钟开盘" };
    } catch {
      /* retry once, then leave the dual unsettled */
    }
  }
  return null;
}

export async function refreshPrices(doc: Doc, opts: { fetchImpl?: FetchImpl; now?: number; cacheUrl?: string | null; bitcoinOnly?: boolean } = {}): Promise<RefreshOutcome> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const now = opts.now ?? Date.now();
  const bitcoinOnly = opts.bitcoinOnly === true;
  const plan: Plan = { ...doc.plan, holds: doc.plan.holds.map((hold) => ({ ...hold })), log: doc.plan.log.map((entry) => ({ ...entry })) };
  const updated: string[] = [];
  const failed: { name: string; message: string }[] = [];
  let any = false;
  const cacheUrls = [priceCacheUrl(), opts.cacheUrl ?? null].filter((url): url is string => !!url);
  const caches = (await Promise.all(cacheUrls.map((url) => loadCache(fetchImpl, url)))).filter((file): file is PriceCacheFile => !!file);

  if (!bitcoinOnly && plan.rateAuto !== false) {
    try {
      const quote = await fetchRate(fetchImpl);
      plan.rate = trimRate(quote.price);
      plan.rateSource = quote.via;
      plan.rateAsOf = quote.asOf ?? undefined;
      plan.rateError = "";
      updated.push("汇率");
      any = true;
    } catch (error) {
      const cached = fromCache(caches, "USD/CNY", "价格缓存 · 汇率", now);
      if (cached && drifted(plan.rate, cached.price)) {
        plan.rateError = "缓存汇率和上次相差超过 50%，已保留上次汇率";
        failed.push({ name: "汇率", message: plan.rateError });
      } else if (cached) {
        plan.rate = trimRate(cached.price);
        plan.rateSource = cached.via;
        plan.rateAsOf = cached.asOf ?? undefined;
        plan.rateError = "";
        updated.push("汇率");
        any = true;
      } else {
        plan.rateError = "汇率更新失败，仍使用上次的数字";
        failed.push({ name: "汇率", message: explainFetchError(error) });
      }
    }
  }

  const rate = plan.rate.trim() ? Number(plan.rate) : null;
  const usdCny = rate != null && Number.isFinite(rate) && rate > 0 ? rate : null;
  const autos = plan.holds.filter((hold) => hold.priceMode === "auto");
  const equityHolds = bitcoinOnly ? [] : autos.filter((hold) => hold.priceSource === "equity");
  const needLive: string[] = [];
  for (const hold of equityHolds) {
    const ticker = canonicalTicker(normalizeTicker(hold.ticker));
    if (!ticker) continue;
    const listed = isListedEquity(ticker);
    const cached = fromCache(caches, ticker, "价格缓存", now, listed ? LISTED_CACHE_MS : EIGHT_HOURS);
    if (listed && cached && !drifted(hold.px, cached.price)) continue;
    if (!listed) {
      const updated = Date.parse(hold.lastPriceAt ?? "");
      if (Number.isFinite(updated) && now - updated < EQUITY_LIVE_MS) continue;
    }
    needLive.push(ticker);
  }
  const equities = await fetchEquities(fetchImpl, needLive);

  let bitcoin: Quote | null = null;
  let bitcoinError = "";
  const dueDual = !bitcoinOnly && plan.holds.some((hold) => hold.section === "dual" && isDue(hold.dual?.expiry ?? "", new Date(now)));
  if (autos.some((hold) => hold.priceSource === "bitcoin") || dueDual) {
    try {
      bitcoin = await fetchBitcoin(fetchImpl);
    } catch (error) {
      bitcoin = fromCache(caches, "BTC", "价格缓存 · 比特币", now);
      if (!bitcoin) bitcoinError = explainFetchError(error);
    }
  }

  let gold: Quote | null = null;
  let goldError = "";
  if (!bitcoinOnly && autos.some((hold) => hold.priceSource === "gold-cny-g")) {
    try {
      gold = await fetchGold(
        fetchImpl,
        usdCny,
        caches,
        now,
        autos.filter((hold) => hold.priceSource === "gold-cny-g").map((hold) => hold.px),
      );
    } catch (error) {
      goldError = explainFetchError(error);
    }
  }

  for (const hold of plan.holds) {
    if (hold.priceMode !== "auto") continue;
    if (bitcoinOnly && hold.priceSource !== "bitcoin") continue;
    const name = holdName(hold);
    try {
      if (hold.priceSource === "equity") {
        const ticker = canonicalTicker(normalizeTicker(hold.ticker));
        if (!ticker) throw new Error("代码只能包含字母、数字、点和横线");
        const listed = isListedEquity(ticker);
        const freshUnlisted = !listed && hold.px.trim() !== "" && Number.isFinite(Date.parse(hold.lastPriceAt ?? "")) && now - Date.parse(hold.lastPriceAt ?? "") < EQUITY_LIVE_MS;
        if (freshUnlisted && !equities.has(ticker)) continue;
        const maxAge = listed ? LISTED_CACHE_MS : EIGHT_HOURS;
        const quote = equities.get(ticker) ?? acceptCache(fromCache(caches, ticker, "价格缓存", now, maxAge), hold.px);
        if (!quote) throw new Error("没有拿到行情，已保留上次价格");
        applyQuote(hold, quote);
      } else if (hold.priceSource === "bitcoin") {
        const quote = bitcoin?.fromCache ? acceptCache(bitcoin, hold.px) : bitcoin;
        if (!quote) throw new Error(bitcoinError || "没有拿到比特币价格，已保留上次价格");
        applyQuote(hold, quote);
      } else if (hold.priceSource === "gold-cny-g") {
        if (!gold) throw new Error(goldError || "没有拿到黄金价格，已保留上次价格");
        if (gold.fromCache && drifted(hold.px, gold.price)) throw new Error("缓存价格和上次相差超过 50%，已保留上次价格");
        applyQuote(hold, gold);
      } else throw new Error("请选择行情来源");
      updated.push(name);
      any = true;
    } catch (error) {
      const message = explainFetchError(error);
      markStale(hold, message);
      failed.push({ name, message });
    }
  }

  const dualFixes: SettlementQuote[] = [];
  const seenExpiry = new Set<string>();
  for (const hold of plan.holds) {
    if (!needsSettlementQuote(hold, new Date(now))) continue;
    const expiry = hold.dual?.expiry?.trim() ?? "";
    if (!expiry || seenExpiry.has(expiry)) continue;
    seenExpiry.add(expiry);
    const fix = await fetchSettlementFix(fetchImpl, expiry, now);
    if (fix) dualFixes.push(fix);
    else failed.push({ name: holdName(hold), message: "没有拿到行权日 16:00 比特币价格" });
  }

  if (!bitcoinOnly) plan.lastAttemptAt = new Date(now).toISOString();
  if (!bitcoinOnly && any) plan.lastFetchAt = new Date(now).toISOString();
  const parts: string[] = [];
  const priced = updated.filter((name) => name !== "汇率").length;
  if (updated.includes("汇率")) parts.push("汇率已更新");
  if (priced) parts.push(`已更新 ${priced} 项`);
  if (failed.length) parts.push(`${failed.length} 项失败`);
  let message = parts.join("，");
  if (message) {
    if (failed.length && !any) message = "没有拿到新价格，已保留原来的数字";
  } else message = autos.length === 0 && plan.rateAuto === false ? "没有需要自动更新的价格" : "没有拿到新价格，已保留原来的数字";
  return { doc: { ...doc, plan }, updated, failed, message, dualFixes, bitcoin };
}

/** Copy freshly fetched prices onto the latest document without dropping edits made meanwhile. */
export function mergePriceResult(current: Doc, refreshed: Doc): Doc {
  const incoming = new Map(refreshed.plan.holds.map((hold) => [hold.id, hold]));
  const holds = current.plan.holds.map((hold) => {
    const next = incoming.get(hold.id);
    if (!next || hold.priceMode !== "auto" || (hold.ticker ?? "") !== (next.ticker ?? "") || (hold.priceSource ?? "") !== (next.priceSource ?? "")) return hold;
    return { ...hold, px: next.px, lastPriceAt: next.lastPriceAt, priceError: next.priceError, priceStale: next.priceStale, quoteVia: next.quoteVia };
  });
  const followRate = current.plan.rateAuto !== false;
  return {
    ...current,
    plan: {
      ...current.plan,
      holds,
      log: current.plan.log,
      rate: followRate ? refreshed.plan.rate : current.plan.rate,
      rateSource: followRate ? refreshed.plan.rateSource : current.plan.rateSource,
      rateAsOf: followRate ? refreshed.plan.rateAsOf : current.plan.rateAsOf,
      rateError: followRate ? refreshed.plan.rateError : current.plan.rateError,
      lastFetchAt: refreshed.plan.lastFetchAt ?? current.plan.lastFetchAt,
      lastAttemptAt: refreshed.plan.lastAttemptAt ?? current.plan.lastAttemptAt,
    },
  };
}

/** Opening the page refreshes bitcoin even when the last full price update is still inside 8 hours. */
export function bitcoinNeedsOpenRefresh(plan: Plan): boolean {
  return plan.holds.some((hold) => hold.priceMode === "auto" && hold.priceSource === "bitcoin");
}

export function bookNeedsRefresh(plan: Plan, now = Date.now()): boolean {
  if (priceIsStale(plan.lastFetchAt, now)) return true;
  if (plan.holds.some((hold) => needsSettlementQuote(hold, new Date(now)))) return true;
  return plan.holds.some((hold) => {
    if (hold.priceMode !== "auto" || hold.priceSource !== "equity") return false;
    const ticker = canonicalTicker(normalizeTicker(hold.ticker));
    if (!ticker || isListedEquity(ticker)) return false;
    const updated = Date.parse(hold.lastPriceAt ?? "");
    return !Number.isFinite(updated) || now - updated >= EQUITY_LIVE_MS;
  });
}

export { priceIsStale };

let refreshChain: Promise<unknown> = Promise.resolve();

export async function withRefreshLock<T>(task: () => Promise<T>, read: (key: string) => Promise<unknown>, write: (key: string, value: unknown) => Promise<void>): Promise<{ ok: true; value: T } | { ok: false }> {
  const locks = globalThis.navigator?.locks;
  if (locks) {
    return locks.request("asset-plan-refresh", { ifAvailable: true }, async (lock) => (lock ? { ok: true as const, value: await task() } : { ok: false as const }));
  }
  const run = refreshChain.then(async () => {
    const now = Date.now();
    const current = await read("refreshLock");
    if (typeof current === "number" && now - current < 15_000) return { ok: false as const };
    await write("refreshLock", now);
    try {
      return { ok: true as const, value: await task() };
    } finally {
      await write("refreshLock", 0);
    }
  });
  refreshChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}
