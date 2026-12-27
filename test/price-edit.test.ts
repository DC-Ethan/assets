import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { migrateDoc } from "../app/src/domain/plan.ts";
import { patchHolding } from "../app/src/domain/plan.ts";
import type { Doc, Hold, Plan } from "../app/src/domain/types.ts";
import { bitcoinNeedsOpenRefresh, refreshPrices } from "../app/src/prices.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function fictionalBook(holds: Hold[]): Doc {
  const plan: Plan = {
    rate: "7",
    rateAuto: false,
    mode: "pct",
    disp: "USD",
    contrib: "",
    ret: "",
    years: "10",
    lastFetchAt: new Date().toISOString(),
    holds,
    cats: [],
    log: [],
  };
  return { app: "asset-plan", version: 3, asOf: "2020-01-01", plan };
}

function fictionalBtc(patch: Partial<Hold> = {}): Hold {
  return {
    id: "btc",
    name: "示例比特币",
    cat: "示例加密",
    cur: "USD",
    qty: "0.01",
    px: "40000",
    inc: true,
    note: "虚构",
    priceMode: "auto",
    priceSource: "bitcoin",
    section: "btc",
    ...patch,
  };
}

function fictionalEtf(patch: Partial<Hold> = {}): Hold {
  return {
    id: "etf",
    name: "示例ETF",
    cat: "示例美股",
    cur: "USD",
    qty: "1",
    px: "100",
    inc: true,
    note: "虚构",
    priceMode: "auto",
    priceSource: "equity",
    ticker: "DEMO_ETF",
    section: "us",
    ...patch,
  };
}

test("editing current price in details only changes the number and keeps auto pricing", () => {
  const plan = fictionalBook([fictionalBtc(), fictionalEtf()]).plan;
  const afterBtc = patchHolding(plan, "btc", { px: "41000" });
  const btc = afterBtc.holds.find((hold) => hold.id === "btc");
  assert.equal(btc?.px, "41000");
  assert.equal(btc?.priceMode, "auto");
  assert.equal(btc?.priceSource, "bitcoin");

  const afterEtf = patchHolding(afterBtc, "etf", { px: "111" });
  const etf = afterEtf.holds.find((hold) => hold.id === "etf");
  assert.equal(etf?.px, "111");
  assert.equal(etf?.priceMode, "auto");
  assert.equal(etf?.priceSource, "equity");
});

test("after a detail price edit, opening the page still refreshes fictional bitcoin", async () => {
  const edited = patchHolding(fictionalBook([fictionalBtc(), fictionalEtf()]).plan, "btc", { px: "41000" });
  const doc = fictionalBook(edited.holds);
  assert.equal(bitcoinNeedsOpenRefresh(doc.plan), true);
  const result = await refreshPrices(doc, {
    bitcoinOnly: true,
    fetchImpl: async (url) => {
      if (String(url).includes("coingecko.com")) return new Response(JSON.stringify({ bitcoin: { usd: 12345 } }), { status: 200 });
      return new Response("unexpected", { status: 500 });
    },
  });
  const btc = result.doc.plan.holds.find((hold) => hold.id === "btc");
  const etf = result.doc.plan.holds.find((hold) => hold.id === "etf");
  assert.equal(btc?.priceMode, "auto");
  assert.equal(btc?.px, "12345.00");
  assert.equal(etf?.px, "100");
});

test("turning auto update off keeps a fictional manual price through refresh", async () => {
  const manual = patchHolding(fictionalBook([fictionalBtc()]).plan, "btc", { priceMode: "manual", px: "41000" });
  const doc = fictionalBook(manual.holds);
  assert.equal(doc.plan.holds[0]?.priceMode, "manual");
  assert.equal(bitcoinNeedsOpenRefresh(doc.plan), false);
  let called = false;
  const result = await refreshPrices(doc, {
    bitcoinOnly: true,
    fetchImpl: async () => {
      called = true;
      return new Response(JSON.stringify({ bitcoin: { usd: 12345 } }), { status: 200 });
    },
  });
  assert.equal(called, false);
  assert.equal(result.doc.plan.holds[0]?.px, "41000");
  assert.equal(result.doc.plan.holds[0]?.priceMode, "manual");
});

test("existing fictional manual holdings are not migrated back to auto", () => {
  const stored: Doc = fictionalBook([
    fictionalBtc({ priceMode: "manual", px: "41000" }),
    fictionalEtf({ priceMode: "manual", px: "111" }),
  ]);
  const migrated = migrateDoc(structuredClone(stored));
  assert.equal(migrated.plan.holds.find((hold) => hold.id === "btc")?.priceMode, "manual");
  assert.equal(migrated.plan.holds.find((hold) => hold.id === "btc")?.px, "41000");
  assert.equal(migrated.plan.holds.find((hold) => hold.id === "etf")?.priceMode, "manual");
  assert.equal(migrated.plan.holds.find((hold) => hold.id === "etf")?.px, "111");
});

test("detail and holdings editors only switch pricing when the user asks", () => {
  const drawer = readFileSync(path.join(root, "app/src/ui/drawer.tsx"), "utf8");
  const holdings = readFileSync(path.join(root, "app/src/ui/holdings.tsx"), "utf8");
  assert.match(drawer, /label="现价"[\s\S]*patchHold\(hold\.id, \{ px: event\.target\.value \}\)/);
  assert.doesNotMatch(drawer, /px: event\.target\.value, priceMode: "manual"/);
  assert.match(drawer, /label="自动更新现价"/);
  assert.match(drawer, /priceMode: checked \? "auto" : "manual"/);
  assert.match(holdings, /label="单价"[\s\S]*patchHold\(holding\.id, \{ px: event\.target\.value \}\)/);
  assert.match(holdings, /label="计价方式"/);
  assert.match(holdings, /priceMode: mode/);
});
