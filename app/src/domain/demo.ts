import { openingLog } from "./ledger.ts";
import type { Cat, Hold, Plan, Policy, YearSnapshot } from "./types.ts";

/**
 * Fictional sample book. Names start with「示例」. Quantities are not anyone's account.
 * Auto prices start empty so a refresh can fill them from the public quote file.
 */

function soonDate(): string {
  const date = new Date();
  date.setDate(date.getDate() + 3);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

function yearOf(asOf: string): number {
  const year = Number(asOf.slice(0, 4));
  return Number.isInteger(year) && year > 1900 ? year : new Date().getFullYear();
}

export function demoHolds(): Hold[] {
  return [
    {
      id: "demo-voo",
      name: "示例标普ETF",
      cat: "美股",
      cur: "USD",
      qty: "0.137",
      px: "450",
      costPx: "400",
      platform: "示例券商",
      dividends: "1.25",
      costBasis: "",
      inc: true,
      note: "虚构碎股。这是占位单价，公开行情成功后会换掉，不要当成真实持仓。",
      priceMode: "auto",
      priceSource: "equity",
      ticker: "VOO",
      section: "us",
    },
    {
      id: "demo-sgov",
      name: "示例短债",
      cat: "美股",
      cur: "USD",
      qty: "1.5",
      px: "100",
      costPx: "100",
      costBasis: "",
      inc: true,
      note: "虚构数量。",
      priceMode: "auto",
      priceSource: "equity",
      ticker: "SGOV",
      section: "us",
    },
    {
      id: "demo-btc",
      name: "示例比特币",
      cat: "加密",
      cur: "USD",
      qty: "0.01",
      px: "40000",
      costBasis: "500",
      inc: true,
      note: "虚构数量。",
      priceMode: "auto",
      priceSource: "bitcoin",
      section: "btc",
    },
    {
      id: "demo-dual",
      name: "示例双币",
      cat: "加密",
      cur: "USD",
      qty: "1000",
      px: "1",
      inc: true,
      note: "虚构产品，不是真实订单。",
      priceMode: "manual",
      section: "dual",
      dual: {
        direction: "low-buy",
        underlying: "BTC",
        principal: "1000",
        strike: "50000",
        expiry: soonDate(),
        apr: "10",
        actual: "2.5",
        actualKind: "rate",
        platform: "示例交易所",
        spot: "",
      },
    },
    {
      id: "demo-stable",
      name: "示例稳定币理财",
      cat: "加密",
      cur: "USD",
      qty: "2000",
      px: "1",
      inc: true,
      note: "虚构。刷新不会改这个单价。",
      priceMode: "manual",
      section: "stable",
      stable: {
        platform: "示例协议",
        chain: "Ethereum",
        principal: "2000",
        apr: "5",
        actualAmount: "20",
        period: "30 天",
        risk: "示例：智能合约风险",
      },
    },
    {
      id: "demo-gold",
      name: "示例金条",
      cat: "其他",
      cur: "CNY",
      qty: "10",
      px: "500",
      costPx: "500",
      inc: true,
      note: "虚构克数。优先上金所 Au99.99，拿不到就用国际金价折合，并标明不是上金所。",
      priceMode: "auto",
      priceSource: "gold-cny-g",
      section: "other",
    },
    {
      id: "demo-usd",
      name: "示例美元现金",
      cat: "现金",
      cur: "USD",
      qty: "1000",
      px: "1",
      costBasis: "1000",
      inc: true,
      note: "虚构。账面价格 1，保持手动。",
      priceMode: "manual",
      section: "cash",
    },
    {
      id: "demo-cny",
      name: "示例人民币现金",
      cat: "现金",
      cur: "CNY",
      qty: "7000",
      px: "1",
      costBasis: "7000",
      inc: true,
      note: "虚构。",
      priceMode: "manual",
      section: "cash",
    },
  ];
}

export function demoPolicies(): Policy[] {
  return [
    {
      id: "demo-policy",
      holder: "示例甲",
      insured: "示例乙",
      beneficiary: "示例丙",
      name: "示例储蓄计划",
      type: "储蓄",
      coverage: "100000",
      cur: "USD",
      annualPremium: "2000",
      termYears: "10",
      effective: "2020-03-15",
      paidOverride: "",
      unpaidOverride: "",
      note: "虚构保单，没有真实保单号。",
    },
  ];
}

export function demoCats(): Cat[] {
  return [
    { id: "demo-us", name: "美股", cur: "USD", amt: "", pct: "40", cap: false, note: "虚构目标。计入可投 VOO。", vooPool: true },
    { id: "demo-cash", name: "现金", cur: "USD", amt: "", pct: "10", cap: true, note: "上限：只在超出时计算可减，低于目标不要求补足。" },
    { id: "demo-crypto", name: "加密", cur: "USD", amt: "", pct: "5", cap: true, note: "虚构目标。" },
    { id: "demo-other", name: "其他", cur: "CNY", amt: "", pct: "10", cap: false, note: "虚构目标。" },
  ];
}

function demoSnapshots(holds: Hold[], asOf: string): YearSnapshot[] {
  const year = yearOf(asOf);
  return [
    {
      year,
      takenAt: `${year}-01-01T00:00`,
      manual: true,
      items: holds.map((hold) => ({
        id: hold.id,
        qty: hold.qty,
        nativeValue: hold.id === "demo-voo" ? "54.8" : hold.id === "demo-sgov" ? "150" : hold.id === "demo-btc" ? "350" : hold.id === "demo-gold" ? "4800" : hold.section === "dual" ? "1000" : hold.section === "stable" ? "2000" : hold.qty,
        costBasis: hold.costBasis || (hold.id === "demo-voo" ? "54.8" : hold.id === "demo-sgov" ? "150" : hold.id === "demo-gold" ? "5000" : hold.qty),
      })),
    },
  ];
}

export function applyDemo(plan: Plan, asOf: string): Plan {
  const holds = demoHolds();
  return {
    ...plan,
    mode: "pct",
    contrib: "100",
    ret: "5",
    years: "10",
    holds,
    cats: demoCats(),
    policies: demoPolicies(),
    snapshots: demoSnapshots(holds, asOf),
    log: openingLog(holds, asOf),
    lastFetchAt: undefined,
    lastAttemptAt: undefined,
  };
}
