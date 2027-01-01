import assert from "node:assert/strict";
import test from "node:test";
import { roundDec } from "../app/src/domain/decimal.ts";
import { applyDualSettlement, btcParts, dualView, handPriceReady, isDue, needsSettlementQuote, proceedsLabelsChanged, settlementAppeared, settlementStamp, willExercise } from "../app/src/domain/dual.ts";
import { parseDec } from "../app/src/domain/decimal.ts";
import { dualValue, nativeMarket } from "../app/src/domain/returns.ts";
import { summarize } from "../app/src/domain/summary.ts";
import type { Cur, DualTerms, Hold, Plan } from "../app/src/domain/types.ts";
import { exportDoc, parseBackupText } from "../app/src/domain/io.ts";
import { bookNeedsRefresh, parseBitstampMinuteOpen, parseCoinbaseMinuteOpen, refreshPrices } from "../app/src/prices.ts";
import { APP_ID, SCHEMA_VERSION, type Doc } from "../app/src/domain/types.ts";

const NOW = new Date("2026-06-01T04:00:00Z");
const PAST = "2020-06-01";
const FUTURE = "2099-01-01";

function terms(patch: Partial<DualTerms> = {}): DualTerms {
  return {
    direction: "",
    underlying: "BTC",
    principal: "1000",
    strike: "100",
    expiry: PAST,
    apr: "10",
    actual: "10",
    actualKind: "rate",
    platform: "示例交易所",
    spot: "",
    ...patch,
  };
}

function dual(id: string, cur: Cur, patch: Partial<DualTerms> = {}, qty = patch.principal ?? "1000"): Hold {
  const dualTerms = terms({ principal: qty, ...patch });
  return {
    id,
    name: id,
    cat: "加密",
    cur,
    qty,
    px: "1",
    inc: true,
    note: "",
    priceMode: "manual",
    section: "dual",
    costPx: "",
    costBasis: "",
    dual: dualTerms,
  };
}

function book(holds: Hold[], rate = "7"): Plan {
  return {
    rate,
    rateAuto: false,
    mode: "amt",
    disp: "USD",
    contrib: "",
    ret: "",
    years: "10",
    holds,
    cats: [],
    log: [],
    policies: [],
    snapshots: [],
  };
}

function quote(price: string, expiry = PAST) {
  return [{ expiry, at: settlementStamp(expiry), price, via: "测试行情" }];
}

function settled(plan: Plan) {
  return plan.holds.find((hold) => hold.section === "dual" && hold.dual?.settlement);
}

function proceeds(plan: Plan) {
  return plan.holds.find((hold) => hold.settledFrom);
}

test("round half away from zero at 8 places", () => {
  const parsed = parseDec("1.123456785");
  assert.ok(parsed != null);
  assert.equal(Number(roundDec(parsed, 8)) / 1e12, 1.12345679);
});

test("exercise rules: stablecoin exercises at or below the strike, bitcoin only above it", () => {
  const low = parseDec("99")!;
  const mid = parseDec("100")!;
  const high = parseDec("101")!;
  const strike = parseDec("100")!;
  assert.equal(willExercise("stable", high, strike), false);
  assert.equal(willExercise("stable", mid, strike), true);
  assert.equal(willExercise("stable", low, strike), true);
  assert.equal(willExercise("btc", high, strike), true);
  assert.equal(willExercise("btc", mid, strike), false);
  assert.equal(willExercise("btc", low, strike), false);
});

test("profit is principal times the actual rate", () => {
  const stable = dualValue(dual("示例稳定币双币", "USD", { principal: "1000", actual: "2.55" }, "1000"));
  assert.deepEqual(stable, { principal: 1000, profit: 25.5, market: 1025.5 });
  const bitcoin = btcParts("0.5", "2.5");
  assert.ok(bitcoin);
  assert.equal(Number(bitcoin.principal) / 1e12, 0.5);
  assert.equal(Number(bitcoin.profit) / 1e12, 0.0125);
  assert.equal(Number(bitcoin.total) / 1e12, 0.5125);
});

test("a stablecoin dual that finishes out of the money stays in stablecoin, once", () => {
  const plan = applyDualSettlement(book([dual("示例稳定未行权", "USD", { actual: "10", strike: "100" })]), quote("150"), NOW);
  const row = settled(plan);
  const moved = proceeds(plan);
  assert.equal(row?.dual?.settlement?.exercised, false);
  assert.equal(row?.dual?.settlement?.section, "stable");
  assert.equal(row?.dual?.settlement?.qty, "1100");
  assert.equal(moved?.section, "stable");
  assert.equal(moved?.qty, "1000");
  assert.equal(moved?.stable?.actualAmount, "100");
  assert.equal(nativeMarket(row!), null);
  assert.equal(nativeMarket(moved!), 1100);
  assert.equal(summarize(plan).total, 1100);
  assert.equal(plan.holds.filter((hold) => hold.section === "dual" && !hold.dual?.settlement).length, 0);
});

test("a stablecoin dual exercises when the 16:00 price is below or equal to the strike", () => {
  for (const price of ["90", "100"]) {
    const plan = applyDualSettlement(book([dual("示例稳定行权", "USD", { actual: "10", strike: "100" })]), quote(price), NOW, { price: 100, via: "测试现价", asOf: null });
    const moved = proceeds(plan);
    assert.equal(settled(plan)?.dual?.settlement?.exercised, true, price);
    assert.equal(moved?.section, "btc");
    assert.equal(moved?.qty, "11");
    assert.equal(moved?.costBasis, "1000");
    assert.equal(nativeMarket(moved!), 1100);
    assert.equal(summarize(plan).total, 1100);
  }
});

test("a bitcoin dual exercises only when the 16:00 price is above the strike", () => {
  const above = applyDualSettlement(book([dual("示例比特币行权", "BTC", { principal: "0.2", actual: "10", strike: "100" }, "0.2")]), quote("150"), NOW);
  const moved = proceeds(above);
  assert.equal(settled(above)?.dual?.settlement?.exercised, true);
  assert.equal(moved?.section, "stable");
  assert.equal(moved?.cur, "USD");
  assert.equal(moved?.qty, "20");
  assert.equal(moved?.stable?.actualAmount, "2");
  assert.equal(nativeMarket(moved!), 22);
  assert.equal(summarize(above).total, 22);

  for (const price of ["100", "80"]) {
    const plan = applyDualSettlement(book([dual("示例比特币未行权", "BTC", { principal: "0.2", actual: "10", strike: "100" }, "0.2")]), quote(price), NOW, { price: 40000, via: "测试现价", asOf: null });
    const row = proceeds(plan);
    assert.equal(settled(plan)?.dual?.settlement?.exercised, false, price);
    assert.equal(row?.section, "btc");
    assert.equal(row?.qty, "0.22");
    assert.equal(nativeMarket(settled(plan)!), null);
    assert.equal(summarize(plan).total, 8800);
  }
});

test("a yuan dual follows the stablecoin rule", () => {
  const plan = applyDualSettlement(book([dual("示例人民币双币", "CNY", { actual: "10", strike: "100" })], "1"), quote("150"), NOW);
  assert.equal(settled(plan)?.dual?.settlement?.exercised, false);
  assert.equal(proceeds(plan)?.cur, "CNY");
  assert.equal(summarize(plan).total, 1100);
});

test("an open dual is not archived and does not use the spot price", () => {
  const hold = dual("示例未到期", "USD", { expiry: FUTURE, actual: "10", spot: "1" });
  const source = book([hold]);
  assert.equal(isDue(FUTURE, NOW), false);
  const plan = applyDualSettlement(source, quote("1", FUTURE), NOW);
  assert.equal(plan, source);
  assert.equal(dualValue(plan.holds[0])?.market, 1100);
  assert.equal(dualView(plan.holds[0], NOW).phase, "open");
});

test("missing actual rate or 16:00 price does not invent a settlement", () => {
  const noRate = applyDualSettlement(book([dual("示例缺收益率", "USD", { actual: "" })]), quote("150"), NOW);
  assert.equal(proceeds(noRate), undefined);
  assert.equal(settled(noRate), undefined);
  assert.equal(dualView(noRate.holds[0], NOW).phase, "blocked");
  assert.deepEqual(dualView(noRate.holds[0], NOW).reasons, ["actual"]);
  assert.equal(noRate.holds[0].dual?.fix?.price, "150");
  assert.equal(summarize(noRate).total, 1000);

  const noPrice = applyDualSettlement(book([dual("示例缺价格", "USD", { actual: "10" })]), [], NOW);
  assert.equal(proceeds(noPrice), undefined);
  assert.equal(dualView(noPrice.holds[0], NOW).reasons.includes("price"), true);
  assert.equal(dualValue(noPrice.holds[0])?.market, 1100);
  assert.equal(summarize(noPrice).total, 1100);
  assert.equal(settlementAppeared(book([]), noPrice), false);
});

test("a typed 16:00 price settles, and a later edit of the rate recomputes without a new guess", () => {
  const stamp = settlementStamp(PAST);
  const hold = dual("示例手填价格", "USD", { actual: "10", strike: "100", fix: { at: stamp, price: "150", via: "手填" } });
  const plan = applyDualSettlement(book([hold]), [], NOW);
  assert.equal(settled(plan)?.dual?.settlement?.exercised, false);
  assert.equal(settled(plan)?.dual?.settlement?.via, "手填");
  assert.equal(proceeds(plan)?.stable?.actualAmount, "100");
  const edited = applyDualSettlement(
    {
      ...plan,
      holds: plan.holds.map((row) => (row.section === "dual" && row.dual ? { ...row, dual: { ...row.dual, actual: "20" } } : row)),
    },
    [],
    NOW,
  );
  assert.equal(proceeds(edited)?.qty, "1000");
  assert.equal(proceeds(edited)?.stable?.actualAmount, "200");
  assert.equal(summarize(edited).total, 1200);
});

test("an adjustment on the settled row is kept until the dual terms change", () => {
  const plan = applyDualSettlement(book([dual("示例调仓", "USD", { actual: "10" })]), quote("150"), NOW);
  const id = proceeds(plan)?.id;
  const tweaked = {
    ...plan,
    holds: plan.holds.map((row) => (row.id === id ? { ...row, qty: "999" } : row)),
  };
  const again = applyDualSettlement(tweaked, quote("150"), NOW);
  assert.equal(proceeds(again)?.qty, "999");
  assert.equal(again.holds.filter((row) => row.settledFrom).length, 1);
});

test("stablecoin proceeds are named USDC at 交易所活期理财, and bitcoin proceeds are named 比特币", () => {
  const stablePlan = applyDualSettlement(book([dual("示例双币-1", "USD", { actual: "10", strike: "100", platform: "示例交易所" })]), quote("150"), NOW);
  const stableRow = proceeds(stablePlan);
  assert.equal(stableRow?.name, "USDC");
  assert.notEqual(stableRow?.name, "示例双币-1");
  assert.equal(stableRow?.stable?.platform, "交易所活期理财");
  assert.notEqual(stableRow?.stable?.platform, "示例交易所");

  const btcPlan = applyDualSettlement(book([dual("示例双币-1", "USD", { actual: "10", strike: "100", platform: "示例交易所" })]), quote("90"), NOW, { price: 100, via: "测试现价", asOf: null });
  const btcRow = proceeds(btcPlan);
  assert.equal(btcRow?.section, "btc");
  assert.equal(btcRow?.name, "比特币");
  assert.equal(btcRow?.platform, "交易所活期理财");
  assert.equal(btcRow?.stable, undefined);

  const yuan = applyDualSettlement(book([dual("示例双币-1", "CNY", { actual: "10", strike: "100", platform: "示例交易所" })]), quote("150"), NOW);
  assert.equal(proceeds(yuan)?.name, "USDC");
  assert.equal(proceeds(yuan)?.stable?.platform, "交易所活期理财");
  assert.equal(proceeds(yuan)?.cur, "CNY");
});

test("a later edit of the proceeds name or platform is kept, including when the dual terms change", () => {
  const plan = applyDualSettlement(book([dual("示例双币-1", "USD", { actual: "10", strike: "100", platform: "示例交易所" })]), quote("150"), NOW);
  const id = proceeds(plan)?.id;
  const renamed = {
    ...plan,
    holds: plan.holds.map((row) =>
      row.id === id && row.stable
        ? { ...row, name: "示例自定义", stable: { ...row.stable, platform: "示例冷钱包" } }
        : row,
    ),
  };
  const again = applyDualSettlement(renamed, quote("150"), NOW);
  assert.equal(again, renamed);
  assert.equal(proceeds(again)?.name, "示例自定义");
  assert.equal(proceeds(again)?.stable?.platform, "示例冷钱包");

  const repriced = applyDualSettlement(
    {
      ...renamed,
      holds: renamed.holds.map((row) => (row.section === "dual" && row.dual ? { ...row, dual: { ...row.dual, actual: "20" } } : row)),
    },
    quote("150"),
    NOW,
  );
  assert.equal(proceeds(repriced)?.name, "示例自定义");
  assert.equal(proceeds(repriced)?.stable?.platform, "示例冷钱包");
  assert.equal(proceeds(repriced)?.stable?.actualAmount, "200");

  const flipped = applyDualSettlement(
    {
      ...renamed,
      holds: renamed.holds.map((row) => (row.section === "dual" && row.dual ? { ...row, dual: { ...row.dual, strike: "200" } } : row)),
    },
    quote("150"),
    NOW,
    { price: 100, via: "测试现价", asOf: null },
  );
  assert.equal(proceeds(flipped)?.section, "btc");
  assert.equal(proceeds(flipped)?.name, "示例自定义");
  assert.equal(proceeds(flipped)?.platform, "示例冷钱包");
});

test("an automatic coin name follows the section when exercise flips", () => {
  const plan = applyDualSettlement(book([dual("示例双币-1", "USD", { actual: "10", strike: "100", platform: "示例交易所" })]), quote("150"), NOW);
  assert.equal(proceeds(plan)?.name, "USDC");
  const flipped = applyDualSettlement(
    {
      ...plan,
      holds: plan.holds.map((row) => (row.section === "dual" && row.dual ? { ...row, dual: { ...row.dual, strike: "200" } } : row)),
    },
    quote("150"),
    NOW,
    { price: 100, via: "测试现价", asOf: null },
  );
  assert.equal(proceeds(flipped)?.section, "btc");
  assert.equal(proceeds(flipped)?.name, "比特币");
  assert.equal(proceeds(flipped)?.platform, "交易所活期理财");
});

test("an old proceeds row still named like the parent dual, or 双币结算, is renamed on the next pass", () => {
  const parent = dual("示例双币-1", "USD", { actual: "10", strike: "100", platform: "示例交易所" });
  const settledPlan = applyDualSettlement(book([parent]), quote("150"), NOW);
  const legacyNames = ["示例双币-1", "双币结算", ""];
  for (const name of legacyNames) {
    const legacy = {
      ...settledPlan,
      holds: settledPlan.holds.map((row) =>
        row.settledFrom && row.stable ? { ...row, name, stable: { ...row.stable, platform: "示例交易所" } } : row,
      ),
    };
    assert.equal(proceedsLabelsChanged(legacy, applyDualSettlement(legacy, quote("150"), NOW)), true);
    const upgraded = applyDualSettlement(legacy, quote("150"), NOW);
    assert.equal(proceeds(upgraded)?.name, "USDC");
    assert.equal(proceeds(upgraded)?.stable?.platform, "交易所活期理财");
    assert.equal(proceedsLabelsChanged(upgraded, applyDualSettlement(upgraded, quote("150"), NOW)), false);
  }

  const exercised = applyDualSettlement(book([dual("示例双币-1", "USD", { actual: "10", strike: "100", platform: "示例交易所" })]), quote("90"), NOW, { price: 100, via: "测试现价", asOf: null });
  const oldBtc = {
    ...exercised,
    holds: exercised.holds.map((row) => (row.settledFrom ? { ...row, name: "双币结算", platform: "" } : row)),
  };
  const upgradedBtc = applyDualSettlement(oldBtc, quote("90"), NOW, { price: 100, via: "测试现价", asOf: null });
  assert.equal(proceeds(upgradedBtc)?.name, "比特币");
  assert.equal(proceeds(upgradedBtc)?.platform, "交易所活期理财");

  const doc: Doc = { app: APP_ID, version: SCHEMA_VERSION, asOf: "2020-06-01", plan: upgradedBtc };
  const imported = parseBackupText(exportDoc(doc, new Date("2020-06-02T00:00:00Z")));
  const row = imported.doc.plan.holds.find((hold) => hold.settledFrom);
  assert.equal(row?.name, "比特币");
  assert.equal(row?.platform, "交易所活期理财");
});

test("minute parsers ignore a candle from any other minute", () => {
  const start = 1_700_000_000;
  assert.equal(parseCoinbaseMinuteOpen([[start + 60, 1, 9, 8, 7, 1], [start, 1, 5, 4.2, 3, 1]], start), 4.2);
  assert.equal(parseCoinbaseMinuteOpen([[start + 60, 1, 9, 8, 7, 1]], start), null);
  assert.equal(parseBitstampMinuteOpen({ data: { ohlc: [{ timestamp: String(start), open: "6.5" }, { timestamp: String(start + 60), open: "9" }] } }, start), 6.5);
  assert.equal(parseBitstampMinuteOpen({ data: { ohlc: [{ timestamp: String(start + 60), open: "9" }] } }, start), null);
});

test("settlement uses the 16:00 candle and not the live bitcoin price", async () => {
  const expiry = PAST;
  const start = Math.floor(Date.parse(settlementStamp(expiry)) / 1000);
  const doc: Doc = {
    app: "asset-plan",
    version: 3,
    asOf: "2020-06-02",
    plan: book([
      dual("示例取价", "USD", { expiry, actual: "10", strike: "100" }),
      { id: "btc", name: "示例比特币", cat: "加密", cur: "USD", qty: "1", px: "", inc: true, note: "", priceMode: "auto", priceSource: "bitcoin", section: "btc", costPx: "", costBasis: "" },
    ]),
  };
  const result = await refreshPrices(doc, {
    now: NOW.getTime(),
    fetchImpl: async (url) => {
      const href = String(url);
      if (href.includes("api.exchange.coinbase.com")) return Response.json([[start, 1, 3, 150.2, 2, 1]]);
      if (href.includes("coingecko")) return Response.json({ bitcoin: { usd: 999 } });
      return new Response("no", { status: 404 });
    },
  });
  assert.equal(result.dualFixes.length, 1);
  assert.equal(result.dualFixes[0]?.price, "150.20");
  assert.equal(result.bitcoin?.price, 999);
  const settledPlan = applyDualSettlement(result.doc.plan, result.dualFixes, NOW, result.bitcoin);
  assert.equal(settled(settledPlan)?.dual?.settlement?.price, "150.20");
  assert.equal(settled(settledPlan)?.dual?.settlement?.exercised, false);
  assert.notEqual(settled(settledPlan)?.dual?.settlement?.price, "999.00");
  assert.equal(proceeds(settledPlan)?.section, "stable");
  assert.equal(proceeds(settledPlan)?.name, "USDC");
});

test("after 16:00 a due dual asks for the settlement quote even when other prices are fresh", () => {
  const hold = dual("示例待取价", "USD", { actual: "10", strike: "100" });
  const plan = book([hold]);
  plan.lastFetchAt = NOW.toISOString();
  assert.equal(needsSettlementQuote(hold, NOW), true);
  assert.equal(bookNeedsRefresh(plan, NOW.getTime()), true);
});

test("a failed 16:00 quote leaves the dual pending and does not invent a price", async () => {
  const hold = dual("示例取价失败", "USD", { actual: "10", strike: "100" });
  const doc: Doc = { app: "asset-plan", version: 3, asOf: "2020-06-02", plan: book([hold]) };
  const result = await refreshPrices(doc, {
    now: NOW.getTime(),
    fetchImpl: async () => new Response("no", { status: 404 }),
  });
  assert.equal(result.dualFixes.length, 0);
  assert.equal(result.failed.some((item) => item.message.includes("16:00")), true);
  const plan = applyDualSettlement(result.doc.plan, result.dualFixes, NOW, result.bitcoin);
  assert.equal(proceeds(plan), undefined);
  assert.equal(settled(plan), undefined);
  assert.equal(dualView(plan.holds[0], NOW).phase, "blocked");
  assert.equal(dualView(plan.holds[0], NOW).reasons.includes("price"), true);
  assert.equal(summarize(plan).total, 1100);
});

test("an unfinished hand-typed 16:00 price does not settle or reclassify", () => {
  assert.equal(handPriceReady("9", "100"), false);
  assert.equal(handPriceReady("90", "100"), true);
  assert.equal(handPriceReady("150.", "100"), false);
  const stamp = settlementStamp(PAST);
  const pending = dual("示例未完成手填", "USD", { actual: "10", strike: "100", fix: { at: stamp, price: "9", via: "手填" } });
  const blocked = applyDualSettlement(book([pending]), [], NOW);
  assert.equal(proceeds(blocked), undefined);
  assert.equal(settled(blocked), undefined);
  assert.equal(dualView(blocked.holds[0], NOW).phase, "blocked");
  assert.equal(blocked.holds[0].dual?.fix, undefined);

  const settledPlan = applyDualSettlement(book([dual("示例已归档再改价", "USD", { actual: "10", strike: "100" })]), quote("150"), NOW);
  assert.equal(proceeds(settledPlan)?.section, "stable");
  const halfEdited = {
    ...settledPlan,
    holds: settledPlan.holds.map((row) =>
      row.section === "dual" && row.dual ? { ...row, dual: { ...row.dual, fix: { at: stamp, price: "9", via: "手填" } } } : row,
    ),
  };
  const kept = applyDualSettlement(halfEdited, [], NOW);
  assert.equal(settled(kept)?.dual?.settlement?.price, "150");
  assert.equal(settled(kept)?.dual?.settlement?.exercised, false);
  assert.equal(proceeds(kept)?.section, "stable");
  assert.equal(kept.holds.filter((row) => row.settledFrom).length, 1);
});

test("a complete hand-typed price reclassifies the same proceeds row and is not overwritten by a later quote", () => {
  const exercised = applyDualSettlement(book([dual("示例改价重归档", "USD", { actual: "10", strike: "100" })]), quote("90"), NOW, { price: 100, via: "测试现价", asOf: null });
  assert.equal(proceeds(exercised)?.section, "btc");
  const proceedsId = proceeds(exercised)?.id;
  const stamp = settlementStamp(PAST);
  const corrected = applyDualSettlement(
    {
      ...exercised,
      holds: exercised.holds.map((row) =>
        row.section === "dual" && row.dual ? { ...row, dual: { ...row.dual, fix: { at: stamp, price: "150", via: "手填" } } } : row,
      ),
    },
    quote("90"),
    NOW,
  );
  assert.equal(settled(corrected)?.dual?.settlement?.exercised, false);
  assert.equal(settled(corrected)?.dual?.settlement?.price, "150");
  assert.equal(settled(corrected)?.dual?.settlement?.via, "手填");
  assert.equal(proceeds(corrected)?.id, proceedsId);
  assert.equal(proceeds(corrected)?.section, "stable");
  assert.equal(proceeds(corrected)?.name, "USDC");
  assert.equal(proceeds(corrected)?.stable?.platform, "交易所活期理财");
  assert.equal(corrected.holds.filter((row) => row.settledFrom).length, 1);
  assert.equal(nativeMarket(settled(corrected)!), null);
  assert.equal(summarize(corrected).total, 1100);

  const again = applyDualSettlement(corrected, quote("90"), NOW, { price: 100, via: "测试现价", asOf: null });
  assert.equal(settled(again)?.dual?.settlement?.price, "150");
  assert.equal(proceeds(again)?.section, "stable");

  const flippedBack = applyDualSettlement(
    {
      ...corrected,
      holds: corrected.holds.map((row) =>
        row.section === "dual" && row.dual ? { ...row, dual: { ...row.dual, fix: { at: stamp, price: "90", via: "手填" } } } : row,
      ),
    },
    [],
    NOW,
    { price: 100, via: "测试现价", asOf: null },
  );
  assert.equal(settled(flippedBack)?.dual?.settlement?.exercised, true);
  assert.equal(proceeds(flippedBack)?.section, "btc");
  assert.equal(proceeds(flippedBack)?.name, "比特币");
  assert.equal(Number(proceeds(flippedBack)?.px), 100);
  assert.equal(flippedBack.holds.filter((row) => row.settledFrom).length, 1);
  assert.equal(summarize(flippedBack).total, 1100);
});

test("a dual wrongly settled on an unfinished price is corrected when the 16:00 quote arrives", () => {
  const stamp = settlementStamp(PAST);
  const wrong = applyDualSettlement(
    book([
      dual("示例错档", "USD", {
        actual: "10",
        strike: "100",
        fix: { at: stamp, price: "9", via: "手填" },
        settlement: {
          at: stamp,
          price: "9",
          via: "手填",
          exercised: true,
          section: "btc",
          cur: "BTC",
          qty: "11",
          principal: "1000",
          profit: "100",
          costBasis: "1000",
          holdingId: "settle-示例错档",
        },
      }),
      {
        id: "settle-示例错档",
        name: "比特币",
        cat: "加密",
        cur: "USD",
        qty: "11",
        px: "100",
        inc: true,
        note: "",
        priceMode: "auto",
        priceSource: "bitcoin",
        section: "btc",
        platform: "交易所活期理财",
        costPx: "",
        costBasis: "1000",
        settledFrom: "示例错档",
      },
    ]),
    quote("150"),
    NOW,
  );
  assert.equal(settled(wrong)?.dual?.settlement?.exercised, false);
  assert.equal(settled(wrong)?.dual?.settlement?.price, "150");
  assert.equal(proceeds(wrong)?.section, "stable");
  assert.equal(proceeds(wrong)?.name, "USDC");
  assert.equal(wrong.holds.filter((row) => row.settledFrom).length, 1);
  assert.equal(summarize(wrong).total, 1100);
});
