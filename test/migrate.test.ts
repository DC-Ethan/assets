import assert from "node:assert/strict";
import test from "node:test";
import { mergeBackup, parseBackup } from "../app/src/domain/io.ts";
import { insuranceTotals, quotePolicy } from "../app/src/domain/insurance.ts";
import { migrateDoc } from "../app/src/domain/plan.ts";
import { cents } from "../app/src/domain/money.ts";
import { annualizedReturn, assetReturn, dualSettlement, hasJan1Snapshot, nativeFigures, portfolioReturns } from "../app/src/domain/returns.ts";
import type { Doc, Plan, Policy } from "../app/src/domain/types.ts";

/** Fictional v2 book. Every quantity is made up. */
const v2: Doc = {
  app: "asset-plan",
  version: 2,
  asOf: "2020-06-01",
  exportedAt: "2020-06-02",
  plan: {
    rate: "7.000",
    rateAuto: false,
    mode: "amt",
    disp: "USD",
    contrib: "100",
    ret: "5",
    years: "10",
    rateSource: "示例来源",
    rateAsOf: "2020-06-01",
    rateError: "",
    lastFetchAt: "2020-06-02T00:00:00.000Z",
    lastAttemptAt: "2020-06-02T00:00:00.000Z",
    holds: [
      { id: "btc", name: "示例比特币", cat: "示例加密", cur: "USD", qty: "0.01", px: "40000", inc: true, note: "虚构", priceMode: "auto", priceSource: "bitcoin" },
      { id: "dual", name: "示例双币", cat: "示例加密", cur: "USD", qty: "1000", px: "1", inc: true, note: "虚构产品", priceMode: "manual" },
      { id: "stable", name: "示例稳定币", cat: "示例加密", cur: "USD", qty: "2000", px: "1", inc: true, note: "", priceMode: "manual" },
      { id: "usd", name: "示例美元现金", cat: "示例现金", cur: "USD", qty: "1000", px: "1", inc: true, note: "", priceMode: "manual" },
      { id: "cny", name: "示例人民币现金", cat: "示例人民币现金", cur: "CNY", qty: "7000", px: "1", inc: true, note: "", priceMode: "manual" },
      { id: "voo", name: "示例标普", cat: "示例美股", cur: "USD", qty: "0.137", px: "400", inc: true, note: "碎股", priceMode: "auto", priceSource: "equity", ticker: "VOO" },
      { id: "prem", name: "示例港险已缴保费", cat: "示例港险", cur: "USD", qty: "8000", px: "1", inc: true, note: "旧账本", priceMode: "manual" },
      { id: "gold", name: "示例金条", cat: "示例黄金", cur: "CNY", qty: "10", px: "500", inc: true, note: "", priceMode: "auto", priceSource: "gold-cny-g" },
      { id: "ins", name: "示例保费", cat: "示例港险", cur: "USD", qty: "1", px: "2000", inc: false, note: "旧账本", priceMode: "manual" },
    ],
    cats: [
      { id: "c-us", name: "示例美股", cur: "USD", amt: "", pct: "40", cap: false, note: "目标", vooPool: true },
      { id: "c-cash", name: "示例现金", cur: "USD", amt: "", pct: "10", cap: true, note: "" },
    ],
    log: [
      { id: "e1", holdingId: "usd", at: "2020-06-01T15:30", direction: "out", qty: "500", price: "7", counter: "3500", note: "出金", balance: "1000", origin: "adjust" },
      { id: "e2", holdingId: "cny", at: "2020-06-01T15:30", direction: "in", qty: "3500", price: "7", counter: "500", note: "入金", balance: "7000", origin: "transfer", pairId: "pair-demo" },
    ],
  },
};

test("a fictional v2 book migrates to v3 without dropping holdings, logs, or settings", () => {
  const once = migrateDoc(structuredClone(v2));
  assert.equal(once.version, 3);
  assert.equal(once.plan.rate, "7.000");
  assert.equal(once.plan.rateAuto, false);
  assert.equal(once.plan.mode, "amt");
  assert.equal(once.plan.disp, "USD");
  assert.equal(once.plan.contrib, "100");
  assert.equal(once.plan.ret, "5");
  assert.equal(once.plan.rateSource, "示例来源");
  assert.equal(once.plan.lastFetchAt, v2.plan.lastFetchAt);
  assert.deepEqual(once.plan.log, v2.plan.log);
  assert.deepEqual(once.plan.cats, v2.plan.cats);
  assert.equal(once.plan.policies?.length, 0);
  for (const before of v2.plan.holds) {
    const after = once.plan.holds.find((hold) => hold.id === before.id);
    assert.ok(after, before.id);
    assert.equal(after.name, before.name);
    assert.equal(after.cat, before.cat);
    assert.equal(after.cur, before.cur);
    assert.equal(after.qty, before.qty);
    assert.equal(after.px, before.px);
    if (!after.legacyPremium) assert.equal(after.inc, before.inc);
    assert.equal(after.note, before.note);
    assert.equal(after.priceMode, before.priceMode);
    assert.equal(after.priceSource, before.priceSource);
    assert.equal(after.ticker, before.ticker);
  }
  const section = (id: string) => once.plan.holds.find((hold) => hold.id === id)?.section;
  assert.equal(section("btc"), "btc");
  assert.equal(section("dual"), "dual");
  assert.equal(section("stable"), "stable");
  assert.equal(section("usd"), "cash");
  assert.equal(section("cny"), "cash");
  assert.equal(section("voo"), "us");
  assert.equal(section("gold"), "other");
  assert.equal(section("ins"), "insurance");
  assert.equal(once.plan.holds.find((hold) => hold.id === "usd")?.costBasis, "1000");
  assert.equal(once.plan.holds.find((hold) => hold.id === "cny")?.costBasis, "7000");
  assert.equal(once.plan.holds.find((hold) => hold.id === "dual")?.dual?.direction, "");
  assert.equal(once.plan.holds.find((hold) => hold.id === "dual")?.dual?.principal, "1000");
  assert.equal(once.plan.holds.find((hold) => hold.id === "voo")?.qty, "0.137");
  const parked = once.plan.holds.find((hold) => hold.id === "prem");
  assert.equal(parked?.legacyPremium, true);
  assert.equal(parked?.inc, false);
  assert.equal(parked?.section, "insurance");
  const twice = migrateDoc(structuredClone(once));
  assert.equal(twice.plan.log.length, once.plan.log.length);
  assert.deepEqual(twice.plan.log, once.plan.log);
  assert.equal(twice.plan.holds.find((hold) => hold.id === "usd")?.costBasis, "1000");
});

test("importing the same fictional v2 file keeps the log and does not invent 期初 rows", () => {
  const result = parseBackup(v2, new Date("2020-06-03T00:00:00Z"));
  assert.equal(result.doc.version, 3);
  assert.equal(result.doc.plan.log.length, 2);
  assert.equal(result.doc.plan.log[0].note, "出金");
  assert.equal(result.doc.plan.log[1].pairId, "pair-demo");
  assert.equal(result.doc.plan.holds.find((hold) => hold.id === "voo")?.qty, "0.137");
});

test("merge import updates one book and leaves the others in place", () => {
  const current = migrateDoc(structuredClone(v2)).plan;
  const merged = mergeBackup(current, {
    usStocks: [
      { id: "voo", name: "示例标普", cat: "示例美股", cur: "USD", qty: "0.274", px: "400", costPx: "380", inc: true, note: "碎股加仓", priceMode: "auto", priceSource: "equity", ticker: "VOO" },
      { id: "qqq", name: "示例纳指", cat: "示例美股", cur: "USD", qty: "0.5", px: "100", costPx: "90", inc: true, note: "虚构", priceMode: "manual", ticker: "QQQ" },
    ],
    insurance: [
      { id: "pol-1", holder: "示例甲", insured: "示例乙", beneficiary: "示例丙", name: "示例储蓄计划", type: "储蓄", coverage: "100000", cur: "USD", annualPremium: "2000", termYears: "10", effective: "2020-03-15", paidOverride: "", unpaidOverride: "", note: "虚构保单" },
    ],
  });
  assert.deepEqual(
    merged.preview.changes.map((row) => [row.key, row.add, row.update]),
    [
      ["usStocks", 1, 1],
      ["insurance", 1, 0],
    ],
  );
  assert.equal(merged.plan.holds.find((hold) => hold.id === "voo")?.qty, "0.274");
  assert.equal(merged.plan.holds.find((hold) => hold.id === "voo")?.section, "us");
  assert.equal(merged.plan.holds.find((hold) => hold.id === "qqq")?.ticker, "QQQ");
  assert.equal(merged.plan.holds.find((hold) => hold.id === "btc")?.qty, "0.01");
  assert.equal(merged.plan.holds.find((hold) => hold.id === "usd")?.qty, "1000");
  assert.equal(merged.plan.holds.find((hold) => hold.id === "cny")?.qty, "7000");
  assert.equal(merged.plan.holds.find((hold) => hold.id === "dual")?.qty, "1000");
  assert.equal(merged.plan.holds.find((hold) => hold.id === "stable")?.qty, "2000");
  assert.equal(merged.plan.log.length, 2);
  assert.equal(merged.plan.policies?.length, 1);
  assert.equal(merged.plan.policies?.[0].holder, "示例甲");
  assert.throws(() => mergeBackup(current, v2), /完整备份/);
});

test("fractional shares use cost price, and a non-January snapshot is not treated as year start", () => {
  const plan: Plan = {
    rate: "7",
    rateAuto: false,
    mode: "pct",
    disp: "USD",
    contrib: "",
    ret: "",
    years: "10",
    holds: [{ id: "voo", name: "示例", cat: "美股", cur: "USD", qty: "0.137", px: "500", costPx: "400", dividends: "1.2", inc: true, note: "", priceMode: "manual", section: "us", ticker: "VOO", platform: "示例券商" }],
    cats: [],
    log: [],
    policies: [],
    snapshots: [{ year: 2026, takenAt: "2026-12-06T09:00", manual: false, items: [{ id: "voo", nativeValue: "54.8", costBasis: "54.8", qty: "0.137" }] }],
  };
  const figures = nativeFigures(plan.holds[0]);
  assert.equal(figures.market, 68.5);
  assert.equal(figures.cost, 54.8);
  assert.equal(figures.pnl, 14.9);
  assert.equal(hasJan1Snapshot(plan, new Date(2026, 11, 6)), false);
  const blocked = assetReturn(plan, plan.holds[0], new Date(2026, 11, 6));
  assert.equal(blocked.ytd, null);
  assert.equal(blocked.yearAnnual, null);
  const dated: Plan = { ...plan, snapshots: [{ ...plan.snapshots![0], takenAt: "2026-01-01T00:00" }] };
  const row = assetReturn(dated, dated.holds[0], new Date(2026, 11, 6));
  assert.equal(row.ytd, 14.9);
  assert.equal(row.pnl, 14.9);
  const days = 340;
  assert.equal(row.yearAnnual, cents((14.9 / days) * 365));
});

test("portfolio return converts with one rate and cash cost stays flat", () => {
  const plan: Plan = {
    rate: "7",
    rateAuto: false,
    mode: "amt",
    disp: "CNY",
    contrib: "",
    ret: "",
    years: "10",
    holds: [
      { id: "voo", name: "示例", cat: "美股", cur: "USD", qty: "2", px: "10", costPx: "4", inc: true, note: "", priceMode: "manual", section: "us" },
      { id: "cash", name: "示例现金", cat: "现金", cur: "USD", qty: "100", px: "1", costBasis: "100", inc: true, note: "", priceMode: "manual", section: "cash" },
    ],
    cats: [],
    log: [],
    policies: [],
    snapshots: [],
  };
  const report = portfolioReturns(plan, new Date(2026, 5, 1));
  const stock = report.assets.find((row) => row.id === "voo");
  assert.ok(stock?.pnl != null && Math.abs(stock.pnl - 12 * 7) < 1e-6);
  assert.ok(stock?.rate != null && Math.abs(stock.rate - 1.5) < 1e-9);
  const cash = report.assets.find((row) => row.id === "cash");
  assert.equal(cash?.pnl, 0);
  assert.equal(annualizedReturn(1, 365), 1);
  assert.equal(annualizedReturn(0.125, 1), null);
  assert.equal(annualizedReturn(-1, 365), null);
  assert.equal(annualizedReturn(1, null), null);
});

test("money rounds to cents and a low-buy dual uses spot versus strike", () => {
  assert.equal(cents(9533.699999), 9533.7);
  const hold = {
    id: "d",
    name: "示例双币",
    cat: "加密",
    cur: "USD" as const,
    qty: "1000",
    px: "1",
    inc: true,
    note: "",
    priceMode: "manual" as const,
    section: "dual" as const,
    dual: {
      direction: "low-buy" as const,
      underlying: "BTC",
      principal: "1000",
      strike: "50000",
      expiry: "2027-06-01",
      apr: "10",
      actual: "25",
      actualKind: "amount" as const,
      platform: "示例交易所",
      spot: "40000",
    },
  };
  const below = dualSettlement(hold);
  assert.equal(below?.applied, "coin");
  assert.equal(below?.market, 825);
  assert.equal(below?.coinQty, 0.02);
  const above = dualSettlement({ ...hold, dual: { ...hold.dual, spot: "60000" } });
  assert.equal(above?.applied, "cash");
  assert.equal(above?.market, 1025);
  const flipped = dualSettlement({ ...hold, dual: { ...hold.dual, direction: "high-sell", spot: "60000" } });
  assert.equal(flipped?.applied, "coin");
  assert.equal(flipped?.market, 1225);
  const blank = dualSettlement({ ...hold, dual: { ...hold.dual, direction: "" } });
  assert.equal(blank?.pending, "direction");
  assert.equal(blank?.market, null);
  const row = assetReturn({ rate: "7", rateAuto: false, mode: "amt", disp: "USD", contrib: "", ret: "", years: "10", holds: [hold], cats: [], log: [], policies: [], snapshots: [] }, hold, new Date(2026, 11, 6));
  assert.equal(row.nominalAnnual, 100);
  assert.equal(row.yearAnnual, null);
  assert.equal(row.pnl, -175);
});

test("merge warns when the same ticker arrives under another id", () => {
  const current = migrateDoc(structuredClone(v2)).plan;
  const merged = mergeBackup(current, {
    usStocks: [{ id: "voo-2", name: "示例另一笔", cat: "示例美股", cur: "USD", qty: "1", px: "100", costPx: "90", inc: true, note: "", priceMode: "manual", ticker: "VOO" }],
  });
  assert.ok(merged.preview.warnings.some((line) => line.includes("VOO") && line.includes("重复")));
  assert.equal(merged.plan.holds.filter((hold) => hold.ticker === "VOO").length, 2);
});

test("a policy counts the current year as paid only after its anniversary", () => {
  const policy: Policy = {
    id: "pol",
    holder: "示例甲",
    insured: "示例乙",
    beneficiary: "示例丙",
    name: "示例储蓄计划",
    type: "储蓄",
    coverage: "100000",
    cur: "USD",
    annualPremium: "1000",
    termYears: "10",
    effective: "2020-03-15",
    paidOverride: "",
    unpaidOverride: "",
    note: "",
  };
  const before = quotePolicy(policy, new Date(2026, 1, 1));
  assert.equal(before.paid, 6000);
  assert.equal(before.unpaid, 4000);
  assert.equal(before.dueThisYear, 1000);
  const after = quotePolicy(policy, new Date(2026, 2, 15));
  assert.equal(after.paid, 7000);
  assert.equal(after.unpaid, 3000);
  assert.equal(after.dueThisYear, 0);
  const overridden = quotePolicy({ ...policy, paidOverride: "1" }, new Date(2026, 2, 15));
  assert.equal(overridden.paid, 1);
  assert.equal(overridden.unpaid, 3000);
  assert.equal(overridden.paidManual, true);
  const awkward = quotePolicy({ ...policy, annualPremium: "1059.30", termYears: "10", effective: "2017-03-15" }, new Date(2025, 5, 1));
  assert.equal(awkward.paymentsPaid, 9);
  assert.equal(awkward.paid, 9533.7);
  assert.equal(awkward.unpaid, 1059.3);
  assert.notEqual(9 * 1059.3, 9533.7);
  const summed = insuranceTotals([policy, { ...policy, id: "pol-2" }], new Date(2026, 1, 1));
  assert.equal(summed.paid, 12000);
});
