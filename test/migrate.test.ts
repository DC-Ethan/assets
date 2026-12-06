import assert from "node:assert/strict";
import test from "node:test";
import { mergeBackup, parseBackup } from "../app/src/domain/io.ts";
import { quotePolicy } from "../app/src/domain/insurance.ts";
import { migrateDoc } from "../app/src/domain/plan.ts";
import { annualizedReturn, assetReturn, ensureYearSnapshot, nativeFigures, portfolioReturns } from "../app/src/domain/returns.ts";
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
      { id: "voo", name: "示例标普", cat: "示例美股", cur: "USD", qty: "0.023", px: "400", inc: true, note: "碎股", priceMode: "auto", priceSource: "equity", ticker: "VOO" },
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
    assert.equal(after.inc, before.inc);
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
  assert.equal(once.plan.holds.find((hold) => hold.id === "voo")?.qty, "0.023");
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
  assert.equal(result.doc.plan.holds.find((hold) => hold.id === "voo")?.qty, "0.023");
});

test("merge import updates one book and leaves the others in place", () => {
  const current = migrateDoc(structuredClone(v2)).plan;
  const merged = mergeBackup(current, {
    usStocks: [
      { id: "voo", name: "示例标普", cat: "示例美股", cur: "USD", qty: "0.046", px: "400", costPx: "380", inc: true, note: "碎股加仓", priceMode: "auto", priceSource: "equity", ticker: "VOO" },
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
  assert.equal(merged.plan.holds.find((hold) => hold.id === "voo")?.qty, "0.046");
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

test("fractional shares use cost price, and year-start snapshots are not overwritten", () => {
  const plan: Plan = {
    rate: "7",
    rateAuto: false,
    mode: "pct",
    disp: "USD",
    contrib: "",
    ret: "",
    years: "10",
    holds: [{ id: "voo", name: "示例", cat: "美股", cur: "USD", qty: "0.023", px: "500", costPx: "400", inc: true, note: "", priceMode: "manual", section: "us", ticker: "VOO" }],
    cats: [],
    log: [{ id: "open", holdingId: "voo", at: "2024-01-01T00:00", direction: "in", qty: "0.023", price: "400", counter: "", note: "", balance: "0.023", origin: "opening" }],
    policies: [],
    snapshots: [{ year: 2026, takenAt: "2026-01-02T09:00", manual: true, items: [{ id: "voo", nativeValue: "9.2", costBasis: "9.2", qty: "0.023" }] }],
  };
  const figures = nativeFigures(plan.holds[0]);
  assert.equal(figures.market, 11.5);
  assert.equal(figures.cost, 9.2);
  assert.ok(figures.pnl != null && Math.abs(figures.pnl - 2.3) < 1e-9);
  const row = assetReturn(plan, plan.holds[0], new Date(2026, 11, 6));
  assert.ok(row.ytd != null && Math.abs(row.ytd - 2.3) < 1e-9);
  assert.ok(row.ytdRate != null && Math.abs(row.ytdRate - 2.3 / 9.2) < 1e-9);
  assert.ok(row.rate != null && Math.abs(row.rate - 2.3 / 9.2) < 1e-9);
  const kept = ensureYearSnapshot(plan, new Date(2026, 11, 6));
  assert.equal(kept.snapshots?.length, 1);
  assert.equal(kept.snapshots?.[0].items[0].nativeValue, "9.2");
  const nextYear = ensureYearSnapshot(plan, new Date(2027, 0, 3));
  assert.equal(nextYear.snapshots?.length, 2);
  assert.equal(nextYear.snapshots?.find((item) => item.year === 2026)?.items[0].nativeValue, "9.2");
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
});
