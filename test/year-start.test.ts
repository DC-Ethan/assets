import assert from "node:assert/strict";
import test from "node:test";
import { applyDualSettlement, settlementStamp } from "../app/src/domain/dual.ts";
import { fill2027YearStart, hasJan1Snapshot, nativeCost, nativeMarket, pendingDualSettlement } from "../app/src/domain/returns.ts";
import type { DualTerms, Hold, Plan } from "../app/src/domain/types.ts";

const NOW = new Date("2027-01-01T08:00:00Z");
const EXPIRY = "2026-12-31";

function dualTerms(patch: Partial<DualTerms> = {}): DualTerms {
  return {
    direction: "",
    underlying: "BTC",
    principal: "1000",
    strike: "50000",
    expiry: EXPIRY,
    apr: "10",
    actual: "2.5",
    actualKind: "rate",
    platform: "示例交易所",
    spot: "",
    ...patch,
  };
}

function hold(partial: Partial<Hold> & Pick<Hold, "id">): Hold {
  return {
    name: partial.id,
    cat: "示例",
    cur: "USD",
    qty: "1",
    px: "1",
    inc: true,
    note: "",
    priceMode: "manual",
    ...partial,
  };
}

function book(holds: Hold[], snapshots: Plan["snapshots"] = []): Plan {
  return {
    rate: "7",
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
    snapshots,
  };
}

function sampleHolds(): Hold[] {
  return [
    hold({ id: "demo-etf", name: "示例ETF", section: "us", qty: "2", px: "100", costPx: "90", costBasis: "180" }),
    hold({ id: "demo-cash", name: "示例美元现金", section: "cash", qty: "500", px: "1", costBasis: "500" }),
  ];
}

function quote(price: string) {
  return [{ expiry: EXPIRY, at: settlementStamp(EXPIRY), price, via: "测试行情" }];
}

test("after settlement, a missing 2027-01-01 snapshot is filled from the current book", () => {
  const settled = applyDualSettlement(
    book([
      ...sampleHolds(),
      hold({
        id: "demo-dual",
        name: "示例稳定币双币",
        section: "dual",
        qty: "1000",
        px: "1",
        dual: dualTerms(),
      }),
    ]),
    quote("52000"),
    NOW,
  );
  assert.equal(pendingDualSettlement(settled, NOW), false);
  assert.equal(settled.holds.find((row) => row.settledFrom)?.section, "stable");
  const filled = fill2027YearStart(settled, NOW);
  assert.equal(hasJan1Snapshot(filled, NOW), true);
  const snapshot = filled.snapshots?.find((row) => row.year === 2027);
  assert.equal(snapshot?.takenAt, "2027-01-01T00:00");
  assert.equal(snapshot?.manual, false);
  const etf = snapshot?.items.find((item) => item.id === "demo-etf");
  assert.equal(etf?.nativeValue, String(nativeMarket(settled.holds.find((row) => row.id === "demo-etf")!)));
  assert.equal(etf?.costBasis, String(nativeCost(settled.holds.find((row) => row.id === "demo-etf")!)));
  assert.equal(etf?.qty, "2");
  const proceeds = settled.holds.find((row) => row.settledFrom);
  const proceedsItem = snapshot?.items.find((item) => item.id === proceeds?.id);
  assert.equal(proceedsItem?.nativeValue, "1025");
  assert.equal(proceedsItem?.costBasis, "1000");
  assert.equal(proceedsItem?.qty, "1000");
});

test("an existing 2027-01-01 snapshot is not overwritten", () => {
  const existing = book(sampleHolds(), [
    {
      year: 2027,
      takenAt: "2027-01-01T00:00",
      manual: true,
      items: [{ id: "demo-etf", nativeValue: "11", costBasis: "10", qty: "2" }],
    },
  ]);
  const filled = fill2027YearStart(existing, NOW);
  assert.equal(filled, existing);
  assert.equal(filled.snapshots?.[0]?.items[0]?.nativeValue, "11");
});

test("a due dual still waiting for the 16:00 price does not write the 2027 snapshot", () => {
  const pending = applyDualSettlement(
    book([
      ...sampleHolds(),
      hold({
        id: "demo-dual",
        name: "示例稳定币双币",
        section: "dual",
        qty: "1000",
        px: "1",
        dual: dualTerms(),
      }),
    ]),
    [],
    NOW,
  );
  assert.equal(pendingDualSettlement(pending, NOW), true);
  const filled = fill2027YearStart(pending, NOW);
  assert.equal(filled, pending);
  assert.equal(hasJan1Snapshot(filled, NOW), false);
});

test("a wrongly archived dual is corrected first, then the snapshot uses the stablecoin proceeds", () => {
  const stamp = settlementStamp(EXPIRY);
  const wrong = book([
    ...sampleHolds(),
    hold({
      id: "demo-dual",
      name: "示例稳定币双币",
      section: "dual",
      qty: "1000",
      px: "1",
      dual: dualTerms({
        fix: { at: stamp, price: "9", via: "手填" },
        settlement: {
          at: stamp,
          price: "9",
          via: "手填",
          exercised: true,
          section: "btc",
          cur: "BTC",
          qty: "0.0205",
          principal: "1000",
          profit: "25",
          costBasis: "1000",
          holdingId: "settle-demo-dual",
        },
      }),
    }),
    hold({
      id: "settle-demo-dual",
      name: "比特币",
      section: "btc",
      qty: "0.0205",
      px: "40000",
      costBasis: "1000",
      settledFrom: "demo-dual",
      priceMode: "auto",
      priceSource: "bitcoin",
    }),
  ]);
  const blocked = fill2027YearStart(applyDualSettlement(wrong, [], NOW), NOW);
  assert.equal(hasJan1Snapshot(blocked, NOW), false);
  const corrected = applyDualSettlement(wrong, quote("52000"), NOW);
  assert.equal(corrected.holds.find((row) => row.settledFrom)?.section, "stable");
  assert.equal(corrected.holds.find((row) => row.settledFrom)?.name, "USDC");
  const filled = fill2027YearStart(corrected, NOW);
  const item = filled.snapshots?.find((row) => row.year === 2027)?.items.find((row) => row.id === "settle-demo-dual");
  assert.equal(item?.nativeValue, "1025");
  assert.equal(item?.qty, "1000");
  assert.equal(item?.costBasis, "1000");
});

test("later years still do not take today's market value as the year-start snapshot", () => {
  const plan = book(sampleHolds());
  const later = fill2027YearStart(plan, new Date("2028-01-01T08:00:00Z"));
  assert.equal(later, plan);
  assert.equal(hasJan1Snapshot(later, new Date("2028-01-01T08:00:00Z")), false);
});
