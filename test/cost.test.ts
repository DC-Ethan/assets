import assert from "node:assert/strict";
import test from "node:test";
import { previewCostSentence } from "../app/src/domain/cost.ts";
import { divDec, formatDec, mulDec, parseDec } from "../app/src/domain/decimal.ts";
import { parseBackup } from "../app/src/domain/io.ts";
import { adjustHolding, deleteLedgerEntry, editLedgerEntry, logQtyEdit, transferHoldings } from "../app/src/domain/ledger.ts";
import { syncPrincipals } from "../app/src/domain/plan.ts";
import { nativeCost, nativeFigures } from "../app/src/domain/returns.ts";
import type { Hold, Plan, Section } from "../app/src/domain/types.ts";

function book(partial: Partial<Hold> = {}, extra: Partial<Plan> = {}): Plan {
  const hold: Hold = {
    id: "h",
    name: "示例ETF",
    cat: "示例美股",
    cur: "USD",
    qty: "10",
    px: "100",
    inc: true,
    note: "",
    priceMode: "manual",
    section: "us",
    costPx: "100",
    costBasis: "",
    ticker: "DEMO",
    ...partial,
  };
  return {
    rate: "7",
    rateAuto: false,
    mode: "amt",
    disp: "USD",
    contrib: "",
    ret: "",
    years: "10",
    holds: [hold],
    cats: [],
    log: [],
    policies: [],
    snapshots: [],
    ...extra,
  };
}

function trade(plan: Plan, direction: "in" | "out", qty: string, price: string, id = "e1") {
  return adjustHolding(plan, "h", { direction, qty, price, note: "", at: "2020-06-01T15:30" }, id);
}

test("decimal division stays exact and does not divide by zero", () => {
  assert.equal(formatDec(divDec(parseDec("1800")!, parseDec("20")!)!), "90");
  assert.equal(formatDec(divDec(parseDec("260")!, parseDec("3")!)!), "86.666666666667");
  assert.equal(formatDec(mulDec(parseDec("0.1")!, parseDec("0.2")!)), "0.02");
  assert.equal(divDec(parseDec("1")!, 0n), null);
});

test("buying more shares recomputes the weighted average cost and leaves the market price", () => {
  const result = trade(book(), "in", "10", "80");
  const hold = result.plan.holds[0];
  assert.equal(result.error, undefined);
  assert.equal(hold?.qty, "20");
  assert.equal(hold?.costPx, "90");
  assert.equal(hold?.px, "100");
  assert.equal(hold?.costBasis, "");
  const figures = nativeFigures(hold!);
  assert.equal(figures.market, 2000);
  assert.equal(figures.cost, 1800);
  assert.equal(figures.pnl, 200);
  assert.equal(figures.rate, 200 / 1800);
  assert.equal(Number.isFinite(figures.pnl!), true);
  assert.match(previewCostSentence(book().holds[0]!, "in", "10", "80") ?? "", /90/);
});

test("an existing total cost is the base of the average, then both fields stay aligned", () => {
  const result = trade(book({ costPx: "100", costBasis: "800" }), "in", "10", "100");
  assert.equal(result.plan.holds[0]?.qty, "20");
  assert.equal(result.plan.holds[0]?.costPx, "90");
  assert.equal(result.plan.holds[0]?.costBasis, "1800");
});

test("a partial sale keeps the unit cost and scales the total", () => {
  const result = trade(book({ costPx: "90", costBasis: "1800", qty: "20" }), "out", "5", "150");
  assert.equal(result.plan.holds[0]?.qty, "15");
  assert.equal(result.plan.holds[0]?.costPx, "90");
  assert.equal(result.plan.holds[0]?.costBasis, "1350");
  assert.equal(result.plan.holds[0]?.px, "100");
  const figures = nativeFigures(result.plan.holds[0]!);
  assert.equal(figures.cost, 1350);
  assert.equal(Number.isFinite(figures.rate!), true);
});

test("closing a position keeps the last cost price and zeroes the total", () => {
  const result = trade(book({ costPx: "90", costBasis: "1800", qty: "20" }), "out", "20", "150");
  const hold = result.plan.holds[0]!;
  assert.equal(hold.qty, "0");
  assert.equal(hold.costPx, "90");
  assert.equal(hold.costBasis, "0");
  assert.equal(nativeCost(hold), 0);
  const figures = nativeFigures(hold);
  assert.equal(figures.market, 0);
  assert.equal(figures.cost, 0);
  assert.equal(figures.pnl, 0);
  assert.equal(figures.rate, null);
  assert.equal(hold.costPx.includes("NaN") || hold.costPx.includes("Infinity"), false);
  assert.match(previewCostSentence(book({ costPx: "90", costBasis: "1800", qty: "20" }).holds[0]!, "out", "20", "150") ?? "", /保留成本价/);
});

test("a buy after a full close uses the new fill and does not blend the old cost", () => {
  const closed = trade(book(), "out", "10", "150").plan;
  const reopened = trade(closed, "in", "4", "70", "e2");
  assert.equal(reopened.plan.holds[0]?.qty, "4");
  assert.equal(reopened.plan.holds[0]?.costPx, "70");
  assert.equal(nativeCost(reopened.plan.holds[0]!), 280);
  assert.match(previewCostSentence(closed.holds[0]!, "in", "4", "70") ?? "", /改记为/);
});

test("a blank, garbage, or negative price does not invent or destroy a cost", () => {
  const priced = book();
  for (const price of ["", "  ", "abc", "-3"]) {
    const result = trade(priced, "in", "10", price);
    assert.equal(result.plan.holds[0]?.qty, "20", price);
    assert.equal(result.plan.holds[0]?.costPx, "100", price);
    assert.equal(result.plan.holds[0]?.costBasis, "");
  }
  const unknown = trade(book({ costPx: "", costBasis: "", qty: "10" }), "in", "5", "80");
  assert.equal(unknown.plan.holds[0]?.qty, "15");
  assert.equal(unknown.plan.holds[0]?.costPx, "");
  assert.equal(unknown.plan.holds[0]?.costBasis, "");
  assert.equal(nativeCost(unknown.plan.holds[0]!), null);
  assert.match(previewCostSentence(book({ costPx: "", costBasis: "" }).holds[0]!, "in", "5", "80") ?? "", /不新编/);
});

test("a zero fill price is a real price and lowers the average", () => {
  const result = trade(book(), "in", "10", "0");
  assert.equal(result.plan.holds[0]?.qty, "20");
  assert.equal(result.plan.holds[0]?.costPx, "50");
  assert.equal(result.plan.holds[0]?.costBasis, "");
});

test("an empty book opened with a fill takes that fill as the cost", () => {
  const result = trade(book({ qty: "", costPx: "", costBasis: "" }), "in", "10", "80");
  assert.equal(result.plan.holds[0]?.qty, "10");
  assert.equal(result.plan.holds[0]?.costPx, "80");
  assert.equal(nativeFigures(result.plan.holds[0]!).cost, 800);
});

test("fractional shares and repeating decimals stay in decimal strings", () => {
  const fractional = trade(book({ qty: "0.137", costPx: "400", px: "450" }), "in", "0.137", "380");
  assert.equal(fractional.plan.holds[0]?.qty, "0.274");
  assert.equal(fractional.plan.holds[0]?.costPx, "390");
  assert.equal(fractional.plan.holds[0]?.costPx.includes("000000000004"), false);

  const awkward = trade(book({ qty: "1", costPx: "0.1", costBasis: "0.1" }), "in", "1", "0.2");
  assert.equal(awkward.plan.holds[0]?.costPx, "0.15");
  assert.equal(awkward.plan.holds[0]?.costBasis, "0.3");
  assert.equal(awkward.plan.holds[0]?.costBasis.includes("000000000004"), false);

  const repeating = trade(book({ qty: "1", costPx: "100", costBasis: "100" }), "in", "2", "80");
  assert.equal(repeating.plan.holds[0]?.costPx, "86.666666666667");
  assert.equal(repeating.plan.holds[0]?.costBasis, "260");
});

test("the same weighted-average rules apply to every share-like book", () => {
  const sections: Section[] = ["us", "btc", "other", "insurance"];
  for (const section of sections) {
    const cur = section === "other" ? "CNY" : "USD";
    const result = trade(book({ section, cur, name: "示例标的", costPx: "100", qty: "10", px: "110" }), "in", "10", "80");
    assert.equal(result.plan.holds[0]?.costPx, "90", section);
    assert.equal(result.plan.holds[0]?.qty, "20", section);
    assert.equal(result.plan.holds[0]?.px, "110", section);
  }
  const btc = trade(book({ section: "btc", qty: "0.5", costPx: "40000", px: "50000", name: "示例比特币" }), "in", "0.5", "20000");
  assert.equal(btc.plan.holds[0]?.costPx, "30000");
  const gold = trade(book({ section: "other", cur: "CNY", qty: "10", costPx: "500", px: "520", name: "示例金条" }), "in", "10", "400");
  assert.equal(gold.plan.holds[0]?.costPx, "450");
  assert.equal(gold.plan.holds[0]?.px, "520");
});

test("cash and stable balances scale by face value and ignore an FX-style adjust price on the way out", () => {
  const cash = trade(book({ section: "cash", qty: "1000", px: "1", costPx: "", costBasis: "1000", name: "示例美元现金" }), "in", "500", "");
  assert.equal(cash.plan.holds[0]?.qty, "1500");
  assert.equal(cash.plan.holds[0]?.costBasis, "1500");
  assert.equal(cash.plan.holds[0]?.costPx, "");
  assert.equal(nativeFigures(cash.plan.holds[0]!).pnl, 0);

  const cashedIn = trade(book({ section: "cash", qty: "1000", px: "1", costPx: "", costBasis: "1000", name: "示例美元现金" }), "in", "500", "1");
  assert.equal(cashedIn.plan.holds[0]?.costBasis, "1500");
  assert.equal(cashedIn.plan.holds[0]?.costPx, "");

  const withdrawn = trade(book({ section: "cash", qty: "8000", px: "1", costPx: "", costBasis: "8000", name: "示例美元现金" }), "out", "5000", "6.72");
  assert.equal(withdrawn.plan.holds[0]?.qty, "3000");
  assert.equal(withdrawn.plan.holds[0]?.costBasis, "3000");
  assert.equal(withdrawn.plan.holds[0]?.costPx, "");
  assert.notEqual(withdrawn.plan.holds[0]?.costBasis, "6.72");

  const stable = trade(book({ section: "stable", qty: "2000", px: "1", costPx: "", costBasis: "", name: "示例稳定币" }), "in", "1000", "1");
  assert.equal(stable.plan.holds[0]?.qty, "3000");
  assert.equal(stable.plan.holds[0]?.costPx, "");
  assert.equal(stable.plan.holds[0]?.costBasis, "");
  assert.equal(nativeCost(stable.plan.holds[0]!), 3000);

  const discounted = trade(book({ section: "stable", qty: "2000", px: "1", costPx: "", costBasis: "", name: "示例稳定币" }), "in", "1000", "0.98");
  assert.equal(discounted.plan.holds[0]?.costBasis, "2980");
  assert.equal(discounted.plan.holds[0]?.costPx, "");
  assert.equal(nativeCost(discounted.plan.holds[0]!), 2980);

  const dual = trade(
    book({
      section: "dual",
      qty: "1000",
      px: "1",
      costPx: "",
      costBasis: "",
      name: "示例双币",
      dual: { direction: "", underlying: "DEMO", principal: "1000", strike: "50000", expiry: "2020-12-01", apr: "10", actual: "", actualKind: "", platform: "示例交易所", spot: "" },
    }),
    "in",
    "1000",
    "1",
  );
  const synced = syncPrincipals(dual.plan);
  assert.equal(synced.holds[0]?.qty, "2000");
  assert.equal(synced.holds[0]?.dual?.principal, "2000");
  assert.equal(synced.holds[0]?.costBasis, "");
  assert.equal(nativeCost(synced.holds[0]!), 2000);
});

test("a transfer uses the FX rate as a memo, not as a unit cost", () => {
  const plan = book(
    { id: "usd", section: "cash", name: "示例美元现金", qty: "8000", px: "1", costPx: "", costBasis: "8000" },
    {
      holds: [
        { id: "usd", section: "cash", name: "示例美元现金", cat: "示例现金", cur: "USD", qty: "8000", px: "1", inc: true, note: "", priceMode: "manual", costPx: "", costBasis: "8000" },
        { id: "cny", section: "cash", name: "示例人民币现金", cat: "示例现金", cur: "CNY", qty: "1000", px: "1", inc: true, note: "", priceMode: "manual", costPx: "", costBasis: "1000" },
        { id: "voo", section: "us", name: "示例ETF", cat: "示例美股", cur: "USD", qty: "10", px: "100", inc: true, note: "", priceMode: "manual", costPx: "100", costBasis: "1000", ticker: "DEMO" },
      ],
    },
  );
  const moved = transferHoldings(
    plan,
    { fromId: "usd", toId: "cny", outQty: "5000", inQty: "33600", rate: "6.72", noteFrom: "", noteTo: "", at: "2020-06-01T15:30" },
    { outId: "out", inId: "in", pairId: "pair" },
  );
  const usd = moved.plan.holds.find((hold) => hold.id === "usd");
  const cny = moved.plan.holds.find((hold) => hold.id === "cny");
  assert.equal(usd?.qty, "3000");
  assert.equal(usd?.costBasis, "3000");
  assert.equal(usd?.px, "1");
  assert.equal(cny?.qty, "34600");
  assert.equal(cny?.costBasis, "34600");
  assert.notEqual(cny?.costBasis, "6.72");
  assert.equal(cny?.costPx, "");
  const stock = transferHoldings(
    moved.plan,
    { fromId: "voo", toId: "usd", outQty: "4", inQty: "400", rate: "100", noteFrom: "", noteTo: "", at: "2020-06-02T15:30" },
    { outId: "out2", inId: "in2", pairId: "pair-2" },
  );
  const voo = stock.plan.holds.find((hold) => hold.id === "voo");
  assert.equal(voo?.qty, "6");
  assert.equal(voo?.costPx, "100");
  assert.equal(voo?.costBasis, "600");
  assert.equal(voo?.px, "100");
});

test("typing a new quantity keeps the unit cost and scales the total", () => {
  const edited = logQtyEdit(book({ costBasis: "1000" }), "h", "10", "15", "e", "2020-06-01T15:30");
  assert.equal(edited.plan.holds[0]?.qty, "15");
  assert.equal(edited.plan.holds[0]?.costPx, "100");
  assert.equal(edited.plan.holds[0]?.costBasis, "1500");
  assert.equal(edited.plan.log[0]?.origin, "edit");
  assert.equal(edited.plan.log[0]?.price, "");

  const closed = logQtyEdit(book({ costBasis: "1000" }), "h", "10", "0", "e2", "2020-06-02T15:30");
  assert.equal(closed.plan.holds[0]?.qty, "0");
  assert.equal(closed.plan.holds[0]?.costPx, "100");
  assert.equal(closed.plan.holds[0]?.costBasis, "0");
  assert.equal(nativeCost(closed.plan.holds[0]!), 0);

  const reopened = logQtyEdit(closed.plan, "h", "0", "4", "e3", "2020-06-03T15:30");
  assert.equal(reopened.plan.holds[0]?.qty, "4");
  assert.equal(reopened.plan.holds[0]?.costPx, "100");
  assert.equal(reopened.plan.holds[0]?.costBasis, "400");

  const fresh = logQtyEdit(book({ qty: "", costPx: "", costBasis: "" }), "h", "", "8", "e4", "2020-06-04T15:30");
  assert.equal(fresh.plan.holds[0]?.qty, "8");
  assert.equal(fresh.plan.holds[0]?.costPx, "");
  assert.equal(fresh.plan.log.length, 1);

  const cleared = logQtyEdit(book({ qty: "10", costPx: "100", costBasis: "1000" }), "h", "10", "", "e5", "2020-06-05T15:30");
  assert.equal(cleared.plan.holds[0]?.qty, "0");
  assert.equal(cleared.plan.holds[0]?.costPx, "100");
  assert.equal(cleared.plan.holds[0]?.costBasis, "0");
  assert.equal(nativeCost(cleared.plan.holds[0]!), 0);
});

test("reverting the latest priced buy restores the previous average", () => {
  const first = trade(book({ costBasis: "1000" }), "in", "10", "80");
  assert.equal(first.plan.holds[0]?.costPx, "90");
  assert.equal(first.plan.holds[0]?.costBasis, "1800");
  const reverted = deleteLedgerEntry(first.plan, "e1", true);
  assert.equal(reverted.plan.log.length, 0);
  assert.equal(reverted.plan.holds[0]?.qty, "10");
  assert.equal(reverted.plan.holds[0]?.costPx, "100");
  assert.equal(reverted.plan.holds[0]?.costBasis, "1000");

  const kept = deleteLedgerEntry(first.plan, "e1", false);
  assert.equal(kept.plan.holds[0]?.qty, "20");
  assert.equal(kept.plan.holds[0]?.costPx, "90");
  assert.equal(kept.plan.holds[0]?.costBasis, "1800");
});

test("reverting a sale restores quantity at the same unit cost", () => {
  const sold = trade(book({ qty: "10", costPx: "100", costBasis: "1000" }), "out", "4", "999");
  assert.equal(sold.plan.holds[0]?.costPx, "100");
  assert.equal(sold.plan.holds[0]?.costBasis, "600");
  const reverted = deleteLedgerEntry(sold.plan, "e1", true);
  assert.equal(reverted.plan.holds[0]?.qty, "10");
  assert.equal(reverted.plan.holds[0]?.costPx, "100");
  assert.equal(reverted.plan.holds[0]?.costBasis, "1000");
});

test("reverting an older buy keeps the current unit cost instead of going negative", () => {
  const first = trade(book({ costBasis: "1000" }), "in", "10", "40", "e1");
  const second = adjustHolding(first.plan, "h", { direction: "in", qty: "10", price: "100", note: "", at: "2020-06-02T15:30" }, "e2");
  assert.equal(second.plan.holds[0]?.qty, "30");
  assert.equal(second.plan.holds[0]?.costPx, "80");
  assert.equal(second.plan.holds[0]?.costBasis, "2400");
  const older = deleteLedgerEntry(second.plan, "e1", true);
  assert.equal(older.plan.holds[0]?.qty, "20");
  assert.equal(older.plan.holds[0]?.costPx, "80");
  assert.equal(older.plan.holds[0]?.costBasis, "1600");
  const latest = deleteLedgerEntry(second.plan, "e2", true);
  assert.equal(latest.plan.holds[0]?.qty, "20");
  assert.equal(latest.plan.holds[0]?.costPx, "70");
  assert.equal(latest.plan.holds[0]?.costBasis, "1400");

  const inconsistent = book({ qty: "10", costPx: "10", costBasis: "100" });
  inconsistent.log = [{ id: "e", holdingId: "h", at: "2020-06-01T15:30", direction: "in", qty: "5", price: "80", counter: "", note: "", balance: "10", origin: "adjust" }];
  const safe = deleteLedgerEntry(inconsistent, "e", true);
  assert.equal(safe.plan.holds[0]?.qty, "5");
  assert.equal(safe.plan.holds[0]?.costPx, "10");
  assert.equal(safe.plan.holds[0]?.costBasis, "50");
  assert.equal(Number(safe.plan.holds[0]?.costBasis) >= 0, true);
});

test("editing a note or date does not recompute cost", () => {
  const bought = trade(book({ costBasis: "1000" }), "in", "10", "80");
  const edited = editLedgerEntry(bought.plan, "e1", { note: "虚构加仓", at: "2020-06-03T08:00" });
  assert.equal(edited.plan.holds[0]?.qty, "20");
  assert.equal(edited.plan.holds[0]?.costPx, "90");
  assert.equal(edited.plan.holds[0]?.costBasis, "1800");
  assert.equal(edited.plan.log[0]?.note, "虚构加仓");
});

test("import keeps the saved cost and does not replay the log", () => {
  const parsed = parseBackup({
    app: "asset-plan",
    version: 3,
    asOf: "2020-01-01",
    plan: {
      rate: "7",
      mode: "amt",
      disp: "USD",
      holds: [{ id: "h", name: "示例ETF", cat: "示例美股", cur: "USD", qty: "20", px: "100", costPx: "100", costBasis: "2000", inc: true, note: "", priceMode: "manual", section: "us", ticker: "DEMO" }],
      cats: [],
      log: [{ id: "e", holdingId: "h", at: "2020-01-02T00:00", direction: "in", qty: "10", price: "80", counter: "800", note: "", balance: "20", origin: "adjust" }],
      policies: [],
      snapshots: [],
    },
  });
  assert.equal(parsed.doc.plan.holds[0]?.costPx, "100");
  assert.equal(parsed.doc.plan.holds[0]?.costBasis, "2000");
  assert.equal(parsed.doc.plan.holds[0]?.qty, "20");
  const next = trade(parsed.doc.plan, "in", "10", "50", "e2");
  assert.equal(next.plan.holds[0]?.qty, "30");
  assert.equal(next.plan.holds[0]?.costPx, "83.333333333333");
  assert.equal(next.plan.holds[0]?.costBasis, "2500");
});
