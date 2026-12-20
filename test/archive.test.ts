import assert from "node:assert/strict";
import test from "node:test";
import { isAutoArchived, partitionHoldings } from "../app/src/domain/archive.ts";
import { applyDualSettlement } from "../app/src/domain/dual.ts";
import { exportDoc, parseBackupText } from "../app/src/domain/io.ts";
import { blankHold, patchHolding } from "../app/src/domain/plan.ts";
import { summarize } from "../app/src/domain/summary.ts";
import { APP_ID, SCHEMA_VERSION, type Cur, type Doc, type Hold, type LedgerEntry, type Plan, type Section } from "../app/src/domain/types.ts";

function hold(section: Section, qty: string, patch: Partial<Hold> = {}): Hold {
  const row: Hold = {
    id: patch.id ?? `${section}-${qty || "blank"}`,
    name: patch.name ?? `示例${section}`,
    cat: patch.cat ?? "示例",
    cur: patch.cur ?? "USD",
    qty,
    px: patch.px ?? (section === "cash" || section === "stable" || section === "dual" ? "1" : "10"),
    inc: patch.inc ?? true,
    note: "",
    priceMode: "manual",
    section,
    costPx: patch.costPx ?? "",
    costBasis: patch.costBasis ?? "",
  };
  if (section === "stable") {
    row.stable = patch.stable ?? { platform: "示例协议", chain: "", principal: qty, apr: "", actualAmount: "", period: "", risk: "" };
  }
  if (section === "dual") {
    row.dual = patch.dual ?? {
      direction: "",
      underlying: "BTC",
      principal: qty,
      strike: "",
      expiry: "2099-01-01",
      apr: "",
      actual: "",
      actualKind: "",
      platform: "示例交易所",
      spot: "",
    };
  }
  return { ...row, ...patch, section, qty };
}

function book(holds: Hold[], log: LedgerEntry[] = []): Plan {
  return {
    rate: "7",
    rateAuto: false,
    mode: "pct",
    disp: "USD",
    contrib: "",
    ret: "",
    years: "10",
    holds,
    cats: [{ id: "cat-1", name: "示例", cur: "USD" as Cur, amt: "", pct: "100", cap: false, note: "" }],
    log,
    policies: [{ id: "policy-1", holder: "示例甲", insured: "示例乙", beneficiary: "示例丙", name: "示例储蓄计划", type: "储蓄", coverage: "1000", cur: "USD", annualPremium: "100", termYears: "5", effective: "2020-01-01", paidOverride: "", unpaidOverride: "", note: "" }],
    snapshots: [],
  };
}

test("a newly opened holding has a blank quantity and stays in the active list", () => {
  for (const section of ["us", "btc", "dual", "stable", "cash", "other"] as const) {
    const fresh = blankHold(section, "USD", `new-${section}`);
    assert.equal(fresh.qty, "");
    assert.equal(isAutoArchived(fresh), false, section);
  }
});

test("quantity 0 is archived across categories, and a later quantity above 0 comes back", () => {
  const rows = [
    hold("us", "0", { id: "us-0", name: "示例美股", ticker: "DEMO" }),
    hold("us", "0.137", { id: "us-live", name: "示例美股-2", ticker: "DEMO2" }),
    hold("btc", "0", { id: "btc-0", name: "示例比特币" }),
    hold("btc", "0.01", { id: "btc-live", name: "示例比特币-2" }),
    hold("stable", "0", { id: "stable-0", name: "USDC" }),
    hold("stable", "100", { id: "stable-live", name: "示例稳定币" }),
    hold("cash", "0", { id: "cash-0", name: "示例美元" }),
    hold("cash", "20", { id: "cash-live", name: "示例美元-2" }),
    hold("other", "0.00", { id: "other-0", name: "示例金条" }),
    hold("other", "1", { id: "other-live", name: "示例金条-2" }),
    hold("dual", "0", { id: "dual-0", name: "示例双币" }),
    hold("dual", "1000", { id: "dual-live", name: "示例双币-2" }),
    hold("insurance", "0", { id: "ins-0", name: "示例旧保费" }),
  ];
  const log: LedgerEntry[] = [
    { id: "log-1", holdingId: "us-0", at: "2020-06-01T00:00", direction: "out", qty: "1", price: "", counter: "", note: "", balance: "0", origin: "adjust" },
    { id: "log-2", holdingId: "stable-0", at: "2020-06-01T00:00", direction: "out", qty: "5", price: "", counter: "", note: "", balance: "0", origin: "adjust" },
  ];
  const plan = book(rows, log);
  const { active, archived } = partitionHoldings(plan.holds);
  assert.deepEqual(active.map((row) => row.id), ["us-live", "btc-live", "stable-live", "cash-live", "other-live", "dual-live", "ins-0"]);
  assert.deepEqual(archived.map((row) => row.id), ["us-0", "btc-0", "stable-0", "cash-0", "other-0", "dual-0"]);
  assert.equal(plan.holds.length, rows.length);
  assert.equal(plan.log.length, 2);
  assert.equal(plan.policies?.length, 1);

  const restored = patchHolding(plan, "stable-0", { qty: "2" });
  const moved = restored.holds.find((row) => row.id === "stable-0");
  assert.equal(moved?.qty, "2");
  assert.equal(moved?.stable?.principal, "2");
  assert.equal(isAutoArchived(moved!), false);
  assert.equal(restored.log.length, 2);

  const blankPrincipal = hold("stable", "", { id: "stable-blank-principal", stable: { platform: "", chain: "", principal: "0", apr: "", actualAmount: "", period: "", risk: "" } });
  assert.equal(isAutoArchived(blankPrincipal), true);
  const positiveDespitePrincipal = hold("stable", "8", { id: "stable-mismatch", stable: { platform: "", chain: "", principal: "0", apr: "", actualAmount: "", period: "", risk: "" } });
  assert.equal(isAutoArchived(positiveDespitePrincipal), false);
});

test("archiving a zero-quantity row does not change totals, the book, or a round trip", () => {
  const live = hold("us", "2", { id: "live", name: "示例美股", px: "10", costBasis: "20" });
  const zero = hold("us", "0", { id: "zero", name: "示例美股零", px: "10", costBasis: "0" });
  const withZero = book([live, zero]);
  const without = book([live]);
  assert.equal(summarize(withZero).total, summarize(without).total);
  assert.equal(summarize(withZero).includedCount, summarize(without).includedCount + 1);
  const omitted = book([live, { ...zero, inc: false }]);
  assert.equal(summarize(omitted).total, summarize(without).total);
  assert.equal(summarize(withZero).categories.find((cat) => cat.name === "示例")?.current, summarize(without).categories.find((cat) => cat.name === "示例")?.current);

  const source = book([zero]);
  assert.equal(applyDualSettlement(source, [], new Date("2026-06-01T00:00:00Z")), source);

  const doc: Doc = { app: APP_ID, version: SCHEMA_VERSION, asOf: "2020-06-01", plan: withZero };
  const imported = parseBackupText(exportDoc(doc, new Date("2020-06-02T00:00:00Z")));
  const back = imported.doc.plan.holds.find((row) => row.id === "zero");
  assert.equal(back?.qty, "0");
  assert.equal(isAutoArchived(back!), true);
  assert.equal(imported.doc.plan.holds.length, 2);
});
