import assert from "node:assert/strict";
import test from "node:test";
import { exportCsv } from "../app/src/domain/io.ts";
import { bitcoinNeedsOpenRefresh, bookNeedsRefresh, drifted, parseCnbc, parseTencentEquity } from "../app/src/prices.ts";
import { refreshPrices } from "../app/src/prices.ts";
import { project, summarize } from "../app/src/domain/summary.ts";
import type { Doc } from "../app/src/domain/types.ts";

test("summary ignores manual blanks and converts with the saved rate", () => {
  const summary = summarize({
    rate: "7",
    rateAuto: false,
    mode: "amt",
    disp: "USD",
    contrib: "",
    ret: "",
    years: "10",
    holds: [
      { id: "a", name: "示例", cat: "示例现金", cur: "USD", qty: "2", px: "3", inc: true, note: "", priceMode: "manual" },
      { id: "b", name: "示例人民币", cat: "示例人民币现金", cur: "CNY", qty: "70", px: "1", inc: true, note: "", priceMode: "manual" },
      { id: "c", name: "未定价", cat: "示例现金", cur: "USD", qty: "9", px: "", inc: true, note: "", priceMode: "manual" },
    ],
    cats: [],
    log: [],
  });
  assert.equal(summary.total, null);
  assert.equal(summary.pendingCount, 1);
  assert.equal(summary.known, 2 * 3 + 10);
});

test("projection compounds monthly and stays put without a rate", () => {
  assert.equal(project(100, 0, 0, 1), 100);
  assert.ok(project(100, 10, 12, 1) > 100);
});

test("csv escapes formula cells", () => {
  const doc: Doc = {
    app: "asset-plan",
    version: 2,
    asOf: "2020-01-01",
    plan: {
      rate: "7",
      rateAuto: true,
      mode: "pct",
      disp: "USD",
      contrib: "",
      ret: "",
      years: "10",
      holds: [{ id: "h", name: "=示例", cat: "类别", cur: "USD", qty: "1", px: "1", inc: true, note: "", priceMode: "manual" }],
      cats: [],
      log: [],
    },
  };
  assert.match(exportCsv(doc), /'=示例/);
});

test("a manual price is not replaced when refresh fails to find it", async () => {
  const doc: Doc = {
    app: "asset-plan",
    version: 2,
    asOf: "2020-01-01",
    plan: {
      rate: "7",
      rateAuto: false,
      mode: "amt",
      disp: "USD",
      contrib: "",
      ret: "",
      years: "10",
      holds: [{ id: "h", name: "示例", cat: "类别", cur: "USD", qty: "2", px: "3", inc: true, note: "", priceMode: "manual" }],
      cats: [],
      log: [{ id: "e", holdingId: "h", at: "2020-01-01T00:00", direction: "in", qty: "2", price: "", counter: "", note: "", balance: "2", origin: "opening" }],
    },
  };
  let called = false;
  const result = await refreshPrices(doc, {
    fetchImpl: async () => {
      called = true;
      return new Response("nope", { status: 500 });
    },
  });
  assert.equal(called, false);
  assert.equal(result.doc.plan.holds[0].px, "3");
  assert.equal(result.doc.plan.log.length, 1);
});

test("opening the page refreshes a fictional bitcoin price even when the last full update is recent", async () => {
  const recent = new Date().toISOString();
  const doc: Doc = {
    app: "asset-plan",
    version: 3,
    asOf: "2020-01-01",
    plan: {
      rate: "7",
      rateAuto: true,
      mode: "pct",
      disp: "USD",
      contrib: "",
      ret: "",
      years: "10",
      lastFetchAt: recent,
      holds: [
        { id: "btc", name: "示例比特币", cat: "示例比特币", cur: "USD", qty: "0.1", px: "10000", inc: true, note: "虚构", priceMode: "auto", priceSource: "bitcoin", section: "btc" },
        { id: "eq", name: "DEMO_ETF", cat: "演示", cur: "USD", qty: "1", px: "2", inc: true, note: "虚构", priceMode: "auto", priceSource: "equity", ticker: "DEMO_ETF", section: "us" },
      ],
      cats: [],
      log: [],
    },
  };
  assert.equal(bookNeedsRefresh(doc.plan), false);
  assert.equal(bitcoinNeedsOpenRefresh(doc.plan), true);
  const seen: string[] = [];
  const result = await refreshPrices(doc, {
    bitcoinOnly: true,
    fetchImpl: async (url) => {
      seen.push(String(url));
      if (String(url).includes("coingecko.com")) return new Response(JSON.stringify({ bitcoin: { usd: 12345 } }), { status: 200 });
      return new Response("unexpected", { status: 500 });
    },
  });
  assert.equal(result.doc.plan.holds[0]?.px, "12345.00");
  assert.equal(result.doc.plan.holds[1]?.px, "2");
  assert.equal(result.doc.plan.lastFetchAt, recent);
  assert.equal(result.doc.plan.rate, "7");
  assert.equal(seen.some((url) => url.includes("coingecko.com")), true);
  assert.equal(seen.some((url) => url.includes("er-api.com") || url.includes("gtimg") || url.includes("cnbc")), false);
});

test("quote parsers and the 50 percent guard stay strict", () => {
  const price = parseCnbc({ FormattedQuoteResult: { FormattedQuote: [{ symbol: "VOO", code: 0, last: "10.5", last_time: "t" }] } }, "voo");
  assert.equal(price?.price, 10.5);
  assert.equal(parseTencentEquity('v_usVOO="a~b~c~11.25~d"', "VOO"), 11.25);
  assert.equal(parseTencentEquity("nope", "bad ticker!"), null);
  assert.equal(drifted("10", 16), true);
  assert.equal(drifted("10", 14), false);
});
