import { openingLog } from "./ledger.ts";
import type { Cat, Hold, Plan } from "./types.ts";

/** Fictional sample book. Quantities are not anyone's account. Prices for auto rows stay empty. */
export function demoHolds(): Hold[] {
  return [
    {
      id: "demo-voo",
      name: "示例标普ETF",
      cat: "示例美股指数",
      cur: "USD",
      qty: "2",
      px: "",
      inc: true,
      note: "虚构数量。单价留给行情接口，不要当成真实持仓。",
      priceMode: "auto",
      priceSource: "equity",
      ticker: "VOO",
    },
    {
      id: "demo-sgov",
      name: "示例短债",
      cat: "示例美股指数",
      cur: "USD",
      qty: "3",
      px: "",
      inc: true,
      note: "虚构数量。",
      priceMode: "auto",
      priceSource: "equity",
      ticker: "SGOV",
    },
    {
      id: "demo-btc",
      name: "示例比特币",
      cat: "示例加密",
      cur: "USD",
      qty: "0.01",
      px: "",
      inc: true,
      note: "虚构数量。",
      priceMode: "auto",
      priceSource: "bitcoin",
    },
    {
      id: "demo-gold",
      name: "示例金条",
      cat: "示例黄金",
      cur: "CNY",
      qty: "10",
      px: "",
      inc: true,
      note: "虚构克数。优先上金所 Au99.99，拿不到就用国际金价折合，并标明不是上金所。",
      priceMode: "auto",
      priceSource: "gold-cny-g",
    },
    {
      id: "demo-cash",
      name: "示例活期",
      cat: "示例现金",
      cur: "USD",
      qty: "1000",
      px: "1",
      inc: true,
      note: "虚构。账面价格 1，保持手动。",
      priceMode: "manual",
    },
    {
      id: "demo-par",
      name: "示例货币基金",
      cat: "示例现金等价",
      cur: "USD",
      qty: "500",
      px: "1",
      inc: true,
      note: "类别名含「等价」，不计入现金占比。虚构。",
      priceMode: "manual",
    },
    {
      id: "demo-stable",
      name: "示例稳定币",
      cat: "示例加密",
      cur: "USD",
      qty: "100",
      px: "1",
      inc: true,
      note: "虚构。稳定币、双币和保费请保持手动，刷新不会改这个单价。",
      priceMode: "manual",
    },
  ];
}

export function demoCats(): Cat[] {
  return [
    { id: "demo-us", name: "示例美股指数", cur: "USD", amt: "", pct: "40", cap: false, note: "虚构目标。计入可投 VOO。", vooPool: true },
    { id: "demo-cash", name: "示例现金", cur: "USD", amt: "", pct: "10", cap: true, note: "上限：只在超出时计算可减，低于目标不要求补足。" },
    { id: "demo-par", name: "示例现金等价", cur: "USD", amt: "", pct: "5", cap: false, note: "含「等价」，不计入现金占比。" },
    { id: "demo-crypto", name: "示例加密", cur: "USD", amt: "", pct: "5", cap: true, note: "虚构目标。" },
    { id: "demo-gold", name: "示例黄金", cur: "CNY", amt: "", pct: "10", cap: false, note: "虚构目标。" },
  ];
}

export function applyDemo(plan: Plan, asOf: string): Plan {
  const holds = demoHolds();
  return {
    ...plan,
    mode: "pct",
    contrib: "",
    ret: "",
    years: "10",
    holds,
    cats: demoCats(),
    log: openingLog(holds, asOf),
    lastFetchAt: undefined,
    lastAttemptAt: undefined,
  };
}
