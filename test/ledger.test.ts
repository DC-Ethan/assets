import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { adjustHolding, categoryValues, deleteLedgerEntry, editLedgerEntry, logQtyEdit, openingId, transferHoldings } from "../app/src/domain/ledger.ts";
import { exportDoc, parseBackup } from "../app/src/domain/io.ts";
import { migrateDoc } from "../app/src/domain/plan.ts";
import { LEDGER_FIELDS, type Doc, type Plan } from "../app/src/domain/types.ts";

function plan(partial: Partial<Plan> = {}): Plan {
  return {
    rate: "7.000",
    rateAuto: false,
    mode: "amt",
    disp: "USD",
    contrib: "",
    ret: "",
    years: "10",
    holds: [
      { id: "h1", name: "示例稳定币甲", cat: "示例稳定币", cur: "USD", qty: "8000", px: "1", inc: true, note: "", priceMode: "manual" },
      { id: "h2", name: "示例稳定币乙", cat: "示例稳定币", cur: "USD", qty: "2000", px: "1", inc: true, note: "", priceMode: "manual" },
      { id: "h3", name: "示例人民币现金", cat: "示例人民币现金", cur: "CNY", qty: "1000", px: "1", inc: true, note: "", priceMode: "manual" },
    ],
    cats: [
      { id: "c1", name: "示例稳定币", cur: "USD", amt: "", pct: "", cap: true, note: "" },
      { id: "c2", name: "示例人民币现金", cur: "CNY", amt: "", pct: "", cap: false, note: "" },
    ],
    log: [],
    ...partial,
  };
}

const v1 = {
  app: "asset-plan",
  version: 1,
  asOf: "2020-01-01",
  exportedAt: "2020-01-02",
  plan: {
    rate: "7.000",
    rateAuto: false,
    mode: "amt",
    disp: "USD",
    contrib: "",
    ret: "",
    years: "10",
    rateSource: "示例来源",
    rateAsOf: "2020-01-01",
    rateError: "",
    lastFetchAt: "2020-01-02T00:00:00.000Z",
    lastAttemptAt: "2020-01-02T00:00:00.000Z",
    holds: [
      { id: "h1", name: "示例稳定币甲", cat: "示例稳定币", cur: "USD", qty: "2", px: "1", inc: true, note: "", priceMode: "manual", priceError: "", priceStale: false },
      { id: "h2", name: "示例稳定币乙", cat: "示例稳定币", cur: "USD", qty: "3", px: "1", inc: true, note: "", priceMode: "manual", priceError: "", priceStale: false },
    ],
    cats: [{ id: "c1", name: "示例稳定币", cur: "USD", amt: "", pct: "", cap: true, note: "" }],
  },
};

test("version 1 backup imports with an empty log and unchanged holdings", () => {
  const result = parseBackup(v1, new Date("2020-01-03T00:00:00Z"));
  assert.equal(result.doc.version, 3);
  assert.equal(result.doc.plan.log.length, 0);
  assert.equal(result.doc.plan.rateAuto, false);
  assert.equal(result.doc.plan.holds[0].qty, "2");
  assert.equal(result.doc.plan.holds[1].cat, "示例稳定币");
  assert.equal(result.doc.plan.holds[0].px, "1");
  assert.ok(result.warnings.some((line) => line.includes("不会补写期初")));
  const totals = categoryValues(result.doc.plan.holds, "示例稳定币");
  assert.deepEqual(totals.map((row) => [row.cur, row.value]), [["USD", 5]]);
});

test("on-device upgrade adds one labelled 期初 row and does not repeat it", () => {
  const stored = { app: "asset-plan" as const, version: 1, asOf: "2020-01-01", plan: plan({ holds: [...plan().holds, { id: "h0", name: "空仓", cat: "示例稳定币", cur: "USD", qty: "0", px: "1", inc: true, note: "", priceMode: "manual" }], log: undefined as never }) };
  const once = migrateDoc(stored);
  assert.equal(once.version, 3);
  const opening = once.plan.log.filter((entry) => entry.origin === "opening");
  assert.deepEqual(opening.map((entry) => entry.id).sort(), [openingId("h1"), openingId("h2"), openingId("h3")].sort());
  assert.equal(opening.find((entry) => entry.holdingId === "h1")?.note, "");
  assert.equal(opening.find((entry) => entry.holdingId === "h1")?.balance, "8000");
  assert.equal(opening.find((entry) => entry.holdingId === "h1")?.direction, "in");
  const twice = migrateDoc(once);
  assert.equal(twice.plan.log.length, once.plan.log.length);
});

test("adjusting a holding appends a log row and keeps the valuation price", () => {
  const result = adjustHolding(plan(), "h1", { direction: "out", qty: "5000", price: "6.72", note: "出金", at: "2020-06-01T15:30" }, "e1");
  assert.equal(result.error, undefined);
  assert.equal(result.plan.holds[0].qty, "3000");
  assert.equal(result.plan.holds[0].px, "1");
  assert.equal(result.plan.holds[0].costPx, undefined);
  assert.equal(result.plan.holds[0].costBasis, undefined);
  const entry = result.plan.log[0];
  assert.deepEqual(Object.keys(entry), [...LEDGER_FIELDS]);
  assert.equal(entry.direction, "out");
  assert.equal(entry.qty, "5000");
  assert.equal(entry.price, "6.72");
  assert.equal(entry.counter, "33600");
  assert.equal(entry.note, "出金");
  assert.equal(entry.balance, "3000");
  assert.equal(entry.origin, "adjust");
  const totals = categoryValues(result.plan.holds, "示例稳定币");
  assert.equal(totals.find((row) => row.cur === "USD")?.value, 5000);
});

test("a direct quantity edit logs the delta with an empty note", () => {
  const result = logQtyEdit(plan(), "h1", "8000", "7500", "e2", "2020-06-02T09:00");
  assert.equal(result.plan.log[0].note, "");
  assert.equal(result.plan.log[0].origin, "edit");
  assert.equal(result.plan.log[0].direction, "out");
  assert.equal(result.plan.log[0].qty, "500");
  assert.equal(result.plan.log[0].balance, "7500");
  assert.equal(logQtyEdit(plan(), "h1", "8000", "8000", "e3").plan.log.length, 0);
});

test("deleting a row can leave the quantity alone or revert it", () => {
  const adjusted = adjustHolding(plan(), "h1", { direction: "out", qty: "5000", price: "", note: "", at: "2020-06-01T15:30" }, "e1").plan;
  const kept = deleteLedgerEntry(adjusted, "e1", false);
  assert.equal(kept.plan.log.length, 0);
  assert.equal(kept.plan.holds[0].qty, "3000");
  const reverted = deleteLedgerEntry(adjusted, "e1", true);
  assert.equal(reverted.plan.log.length, 0);
  assert.equal(reverted.plan.holds[0].qty, "8000");
});

test("editing a note or date does not change quantity", () => {
  const adjusted = adjustHolding(plan(), "h3", { direction: "in", qty: "33600", price: "", note: "", at: "2020-06-01T15:30" }, "e9").plan;
  const edited = editLedgerEntry(adjusted, "e9", { note: "入金", at: "2020-06-03T08:00" });
  assert.equal(edited.plan.holds[2].qty, "34600");
  assert.equal(edited.plan.log[0].note, "入金");
  assert.equal(edited.plan.log[0].at, "2020-06-03T08:00");
  assert.equal(edited.plan.log[0].balance, "34600");
});

test("a transfer writes two separate rows", () => {
  const result = transferHoldings(plan(), {
    fromId: "h1",
    toId: "h3",
    outQty: "5000",
    inQty: "33600",
    rate: "6.72",
    noteFrom: "出金",
    noteTo: "入金",
    at: "2020-06-01T15:30",
  }, { outId: "out", inId: "in", pairId: "pair-1" });
  assert.equal(result.plan.holds[0].qty, "3000");
  assert.equal(result.plan.holds[2].qty, "34600");
  assert.equal(result.plan.log.length, 2);
  assert.equal(result.plan.log[0].pairId, "pair-1");
  assert.equal(result.plan.log[1].pairId, "pair-1");
  assert.equal(result.plan.log[0].note, "出金");
  assert.equal(result.plan.log[1].note, "入金");
  assert.notEqual(result.plan.log[0].id, result.plan.log[1].id);
  const stable = categoryValues(result.plan.holds, "示例稳定币").find((row) => row.cur === "USD");
  const cash = categoryValues(result.plan.holds, "示例人民币现金").find((row) => row.cur === "CNY");
  assert.equal(stable?.value, 5000);
  assert.equal(cash?.value, 34600);
});

test("exported version 3 json round-trips the log", () => {
  const adjusted = adjustHolding(plan(), "h1", { direction: "out", qty: "5000", price: "6.72", note: "出金", at: "2020-06-01T15:30" }, "e1").plan;
  const doc: Doc = { app: "asset-plan", version: 2, asOf: "2020-06-01", plan: adjusted };
  const text = exportDoc(doc, new Date("2020-06-02T00:00:00Z"));
  const parsed = JSON.parse(text) as { version: number; plan: { log: { note: string; balance: string }[] } };
  assert.equal(parsed.version, 3);
  assert.equal(parsed.plan.log[0].note, "出金");
  assert.equal(parsed.plan.log[0].balance, "3000");
  const back = parseBackup(JSON.parse(text));
  assert.equal(back.doc.plan.log[0].counter, "33600");
  assert.equal(back.doc.plan.holds[0].qty, "3000");
});

test("the service worker waits for an explicit update", () => {
  const source = readFileSync(new URL("../app/src/sw.ts", import.meta.url), "utf8");
  assert.match(source, /SKIP_WAITING/);
  assert.match(source, /worker\.skipWaiting\(\)/);
  assert.doesNotMatch(source, /self\.skipWaiting\(\)/);
});
