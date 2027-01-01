import assert from "node:assert/strict";
import test from "node:test";
import { yearStartGroups, yearStartHoldLabel } from "../app/src/domain/year-start-view.ts";
import type { DualTerms, Hold, Plan, YearSnapshot } from "../app/src/domain/types.ts";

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

function dualTerms(patch: Partial<DualTerms> = {}): DualTerms {
  return {
    direction: "",
    underlying: "BTC",
    principal: "1000",
    strike: "50000",
    expiry: "2026-12-31",
    apr: "10",
    actual: "2.5",
    actualKind: "rate",
    platform: "示例交易所",
    spot: "",
    ...patch,
  };
}

function book(holds: Hold[], snapshots: YearSnapshot[] = [], disp: Plan["disp"] = "USD"): Plan {
  return {
    rate: "7",
    rateAuto: false,
    mode: "amt",
    disp,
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
    hold({ id: "demo-etf-a", name: "示例成长ETF", ticker: "EXGA", section: "us", qty: "2", px: "10" }),
    hold({ id: "demo-etf-b", name: "示例红利ETF", ticker: "EXHB", section: "us", qty: "3", px: "20" }),
    hold({ id: "demo-btc-a", name: "示例比特币甲", section: "btc", qty: "0.01", px: "40000", costBasis: "300" }),
    hold({ id: "demo-btc-b", name: "示例比特币乙", section: "btc", qty: "0.02", px: "40000", costBasis: "700" }),
    hold({
      id: "demo-dual-live",
      name: "示例进行中双币",
      section: "dual",
      qty: "1000",
      px: "1",
      dual: dualTerms({ expiry: "2027-06-01" }),
    }),
    hold({
      id: "demo-dual-settled",
      name: "示例已结算双币",
      section: "dual",
      qty: "800",
      px: "1",
      dual: dualTerms({
        principal: "800",
        expiry: "2026-12-31",
        settlement: {
          at: "2026-12-31T16:00:00+08:00",
          price: "52000",
          via: "测试行情",
          exercised: false,
          section: "stable",
          cur: "USD",
          qty: "820",
          principal: "800",
          profit: "20",
          costBasis: "800",
          holdingId: "demo-stable-b",
        },
      }),
    }),
    hold({ id: "demo-stable-a", name: "示例稳定币甲", section: "stable", qty: "2000", px: "1", costBasis: "2000" }),
    hold({ id: "demo-stable-b", name: "示例稳定币乙", section: "stable", qty: "820", px: "1", costBasis: "800", settledFrom: "demo-dual-settled" }),
    hold({ id: "demo-usd-a", name: "示例美元现金甲", section: "cash", cur: "USD", qty: "100", px: "1", costBasis: "100" }),
    hold({ id: "demo-usd-b", name: "示例美元现金乙", section: "cash", cur: "USD", qty: "50", px: "1", costBasis: "50" }),
    hold({ id: "demo-cny-a", name: "示例人民币现金甲", section: "cash", cur: "CNY", qty: "700", px: "1", costBasis: "700" }),
    hold({ id: "demo-cny-b", name: "示例人民币现金乙", section: "cash", cur: "CNY", qty: "300", px: "1", costBasis: "300" }),
    hold({ id: "demo-gold", name: "示例金条", section: "other", cur: "CNY", qty: "10", px: "500", costBasis: "5000" }),
    hold({ id: "demo-bond", name: "示例债券", section: "other", cur: "USD", qty: "1", px: "90", costBasis: "90" }),
  ];
}

function sampleSnapshot(): YearSnapshot {
  return {
    year: 2027,
    takenAt: "2027-01-01T00:00",
    manual: true,
    items: [
      { id: "demo-etf-a", nativeValue: "20", costBasis: "18", qty: "2" },
      { id: "demo-etf-b", nativeValue: "60", costBasis: "54", qty: "3" },
      { id: "demo-btc-a", nativeValue: "400", costBasis: "300", qty: "0.01" },
      { id: "demo-btc-b", nativeValue: "800", costBasis: "700", qty: "0.02" },
      { id: "demo-dual-live", nativeValue: "1025", costBasis: "1000", qty: "1000" },
      { id: "demo-dual-settled", nativeValue: "820", costBasis: "800", qty: "800" },
      { id: "demo-stable-a", nativeValue: "2020", costBasis: "2000", qty: "2000" },
      { id: "demo-stable-b", nativeValue: "820", costBasis: "800", qty: "820" },
      { id: "demo-usd-a", nativeValue: "100", costBasis: "100", qty: "100" },
      { id: "demo-usd-b", nativeValue: "50", costBasis: "50", qty: "50" },
      { id: "demo-cny-a", nativeValue: "700", costBasis: "700", qty: "700" },
      { id: "demo-cny-b", nativeValue: "300", costBasis: "300", qty: "300" },
      { id: "demo-gold", nativeValue: "5000", costBasis: "5000", qty: "10" },
      { id: "demo-bond", nativeValue: "90", costBasis: "90", qty: "1" },
    ],
  };
}

test("year-start view groups big books and merges crypto and cash small books", () => {
  const groups = yearStartGroups(book(sampleHolds(), [sampleSnapshot()]), 2027);
  assert.deepEqual(groups.map((group) => group.label), ["美股", "加密", "现金", "其他"]);

  const us = groups.find((group) => group.id === "us")!;
  assert.deepEqual(us.holds.map((row) => yearStartHoldLabel(row.hold)), ["EXGA", "EXHB"]);
  assert.equal(us.sections.length, 0);
  assert.equal(us.holds[0]?.nativeValue, "20");
  assert.equal(us.holds[1]?.costBasis, "54");

  const crypto = groups.find((group) => group.id === "crypto")!;
  assert.equal(crypto.holds.length, 0);
  assert.deepEqual(crypto.sections.map((section) => section.label), ["比特币", "双币", "稳定币"]);
  const btc = crypto.sections.find((section) => section.id === "btc")!.row;
  assert.equal(btc.market, 1200);
  assert.equal(btc.cost, 1000);
  const dual = crypto.sections.find((section) => section.id === "dual")!.row;
  assert.equal(dual.market, 1025);
  assert.equal(dual.cost, 1000);
  const stable = crypto.sections.find((section) => section.id === "stable")!.row;
  assert.equal(stable.market, 2840);
  assert.equal(stable.cost, 2800);

  const cash = groups.find((group) => group.id === "cash")!;
  assert.equal(cash.holds.length, 0);
  assert.deepEqual(cash.sections.map((section) => section.label), ["美元", "人民币"]);
  assert.equal(cash.sections[0]?.row.market, 150);
  assert.equal(cash.sections[0]?.row.cost, 150);
  assert.equal(cash.sections[1]?.row.market, 142.86);
  assert.equal(cash.sections[1]?.row.cost, 142.86);

  const other = groups.find((group) => group.id === "other")!;
  assert.deepEqual(other.holds.map((row) => row.hold.name), ["示例金条", "示例债券"]);
  assert.equal(other.sections.length, 0);
});

test("settled dual archives are omitted from the year-start list and totals", () => {
  const groups = yearStartGroups(book(sampleHolds(), [sampleSnapshot()]), 2027);
  const labels = groups.flatMap((group) => [
    ...group.holds.map((row) => row.hold.name),
    ...group.sections.map((section) => section.label),
  ]);
  assert.equal(labels.includes("示例已结算双币"), false);
  const dual = groups.find((group) => group.id === "crypto")!.sections.find((section) => section.id === "dual")!.row;
  assert.equal(dual.market, 1025);
});

test("mixed native currencies in one small book convert to the display currency before adding", () => {
  const holds = [
    hold({ id: "demo-btc-px", name: "示例比特币价", section: "btc", qty: "0.01", px: "40000" }),
    hold({ id: "demo-dual-usd", name: "示例美元双币", section: "dual", cur: "USD", qty: "100", px: "1", dual: dualTerms({ principal: "100", expiry: "2027-06-01" }) }),
    hold({ id: "demo-dual-cny", name: "示例人民币双币", section: "dual", cur: "CNY", qty: "700", px: "1", dual: dualTerms({ principal: "700", expiry: "2027-06-01" }) }),
    hold({ id: "demo-dual-btc", name: "示例比特币双币", section: "dual", cur: "BTC", qty: "0.01", px: "1", dual: dualTerms({ principal: "0.01", expiry: "2027-06-01" }) }),
  ];
  const snapshot: YearSnapshot = {
    year: 2027,
    takenAt: "2027-01-01T00:00",
    manual: true,
    items: [
      { id: "demo-btc-px", nativeValue: "400", costBasis: "400", qty: "0.01" },
      { id: "demo-dual-usd", nativeValue: "100", costBasis: "100", qty: "100" },
      { id: "demo-dual-cny", nativeValue: "700", costBasis: "700", qty: "700" },
      { id: "demo-dual-btc", nativeValue: "0.01", costBasis: "0.01", qty: "0.01" },
    ],
  };
  const usd = yearStartGroups(book(holds, [snapshot], "USD"), 2027)
    .find((group) => group.id === "crypto")!
    .sections.find((section) => section.id === "dual")!.row;
  assert.equal(usd.cur, "USD");
  assert.equal(usd.market, 100 + 100 + 400);
  assert.equal(usd.cost, 100 + 100 + 400);

  const cny = yearStartGroups(book(holds, [snapshot], "CNY"), 2027)
    .find((group) => group.id === "crypto")!
    .sections.find((section) => section.id === "dual")!.row;
  assert.equal(cny.cur, "CNY");
  assert.equal(cny.market, 700 + 700 + 2800);
  assert.equal(cny.cost, 700 + 700 + 2800);
});

test("a missing FX rate leaves a mixed small-book total blank instead of adding native amounts", () => {
  const holds = [
    hold({ id: "demo-dual-usd", name: "示例美元双币", section: "dual", cur: "USD", qty: "100", px: "1", dual: dualTerms({ principal: "100", expiry: "2027-06-01" }) }),
    hold({ id: "demo-dual-cny", name: "示例人民币双币", section: "dual", cur: "CNY", qty: "700", px: "1", dual: dualTerms({ principal: "700", expiry: "2027-06-01" }) }),
  ];
  const snapshot: YearSnapshot = {
    year: 2027,
    takenAt: "2027-01-01T00:00",
    manual: true,
    items: [
      { id: "demo-dual-usd", nativeValue: "100", costBasis: "100", qty: "100" },
      { id: "demo-dual-cny", nativeValue: "700", costBasis: "700", qty: "700" },
    ],
  };
  const plan = { ...book(holds, [snapshot], "USD"), rate: "" };
  const dual = yearStartGroups(plan, 2027).find((group) => group.id === "crypto")!.sections.find((section) => section.id === "dual")!.row;
  assert.equal(dual.market, null);
  assert.equal(dual.marketGap, true);
  assert.equal(dual.cost, null);
  assert.equal(dual.costGap, true);
});
