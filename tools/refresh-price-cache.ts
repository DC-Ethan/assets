import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PUBLIC_EQUITIES } from "../app/src/domain/universe.ts";

const targets = [path.resolve("app/public/price-cache.json"), path.resolve("price-cache.json")];

async function main(): Promise<void> {
  const previous = readFileSync(targets[0], "utf8");
  try {
    const file = await collect();
    const body = `${JSON.stringify(file, null, 2)}\n`;
    for (const target of targets) {
      writeFileSync(target, body);
      console.log(`wrote ${target}`);
    }
  } catch (error) {
    writeFileSync(targets[0], previous);
    console.warn(`price cache refresh skipped: ${error instanceof Error ? error.message : "unknown"}`);
  }
}

async function collect() {
  const errors: { name: string; message: string }[] = [];
  const quotes: Record<string, { price: number; source: string; asOf: string; currency?: string; unit?: string }> = {};
  const now = new Date().toISOString();
  async function json(url: string): Promise<unknown> {
    const response = await fetch(url, { signal: AbortSignal.timeout(12_000) });
    if (!response.ok) throw new Error(String(response.status));
    return response.json();
  }
  async function text(url: string): Promise<string> {
    const response = await fetch(url, { signal: AbortSignal.timeout(12_000) });
    if (!response.ok) throw new Error(String(response.status));
    return response.text();
  }
  try {
    const payload = (await json("https://open.er-api.com/v6/latest/USD")) as { rates?: { CNY?: number }; time_last_update_utc?: string };
    const price = Number(payload.rates?.CNY);
    if (price > 0) quotes["USD/CNY"] = { price, source: "open.er-api.com", asOf: payload.time_last_update_utc || now };
  } catch (error) {
    errors.push({ name: "USD/CNY", message: error instanceof Error ? error.message : "failed" });
  }
  const symbols = [...PUBLIC_EQUITIES];
  for (let i = 0; i < symbols.length; i += 20) {
    const batch = symbols.slice(i, i + 20);
    try {
      const payload = await json(`https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?symbols=${batch.map(encodeURIComponent).join("%7C")}&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=0&output=json`);
      const list = (payload as { FormattedQuoteResult?: { FormattedQuote?: { symbol?: string; code?: number; last?: string; last_time?: string }[] } }).FormattedQuoteResult?.FormattedQuote ?? [];
      for (const symbol of batch) {
        const row = list.find((item) => String(item.symbol ?? "").toUpperCase() === symbol && item.code === 0);
        const price = Number(String(row?.last ?? "").replace(/,/g, ""));
        if (price > 0) quotes[symbol] = { price, source: "cnbc", currency: "USD", asOf: row?.last_time || now };
        else errors.push({ name: symbol, message: "no last price" });
      }
    } catch (error) {
      for (const symbol of batch) if (!quotes[symbol]) errors.push({ name: symbol, message: error instanceof Error ? error.message : "failed" });
    }
  }
  const missing = symbols.filter((symbol) => !quotes[symbol]);
  if (missing.length) {
    try {
      const body = await text(`https://qt.gtimg.cn/q=${missing.map((symbol) => `us${symbol}`).join(",")}`);
      for (const symbol of missing) {
        const match = body.match(new RegExp(`v_us${symbol.replace(".", "\\.")}="([^"]*)"`, "i"));
        const price = Number(match?.[1].split("~")[3]);
        if (price > 0) {
          quotes[symbol] = { price, source: "gtimg", currency: "USD", asOf: now };
          const index = errors.findIndex((item) => item.name === symbol);
          if (index >= 0) errors.splice(index, 1);
        }
      }
    } catch (error) {
      errors.push({ name: "equity-backup", message: error instanceof Error ? error.message : "failed" });
    }
  }
  try {
    const payload = (await json("https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd")) as { bitcoin?: { usd?: number } };
    const price = Number(payload.bitcoin?.usd);
    if (price > 0) quotes.BTC = { price, source: "coingecko", currency: "USD", asOf: now };
  } catch (error) {
    errors.push({ name: "BTC", message: error instanceof Error ? error.message : "failed" });
  }
  try {
    const payload = (await json("https://www.sge.com.cn/graph/quotations")) as { data?: number[] };
    const data = payload.data ?? [];
    let price = 0;
    for (let i = data.length - 1; i >= 0; i -= 1) if (Number(data[i]) > 0) { price = Number(data[i]); break; }
    if (price > 0) quotes.AU9999 = { price, source: "sge", currency: "CNY", unit: "g", asOf: now };
  } catch (error) {
    errors.push({ name: "AU9999", message: error instanceof Error ? error.message : "failed" });
  }
  if (!quotes.AU9999 && quotes["USD/CNY"]) {
    try {
      const body = await text("https://qt.gtimg.cn/q=hf_XAU");
      const match = body.match(/v_hf_XAU="([^"]*)"/);
      const usd = Number(match?.[1].split(",")[0]);
      if (usd > 0) quotes.AU9999 = { price: (usd / 31.1034768) * quotes["USD/CNY"].price, source: "xau-cny", currency: "CNY", unit: "g", asOf: now };
    } catch (error) {
      errors.push({ name: "AU9999", message: error instanceof Error ? error.message : "failed" });
    }
  }
  if (Object.keys(quotes).length === 0) throw new Error("no public quotes");
  return {
    app: "asset-plan-prices" as const,
    note: "Public market quotes only. No quantities, no account balances, no holdings.",
    fetchedAt: now,
    quotes,
    errors,
  };
}

void main();
