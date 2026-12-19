import { countsInTotal } from "./count.ts";
import { isDue, isSettledDual } from "./dual.ts";
import { anniversary, formatInsuranceTotals, quotePolicy } from "./insurance.ts";
import { cents, filled, fx, num, rateOf } from "./money.ts";
import { assetReturn } from "./returns.ts";
import { summarize } from "./summary.ts";
import type { Cur, Plan, Policy } from "./types.ts";

/**
 * Bottom-of-overview cards. Amounts are display currency except insurance,
 * which stays in each policy's own currency and is formatted by formatInsuranceTotals.
 */

export interface NextPremium {
  date: string;
  amount: number;
  cur: Cur;
  name: string;
}

export interface OverviewCards {
  us: { market: number | null; pnl: number | null; dividends: number | null };
  crypto: { market: number | null; share: number | null };
  cash: { market: number | null; share: number | null };
  insurance: { count: number; paid: string; unpaid: string; due: string; next: NextPremium | null };
  risk: {
    overTarget: boolean;
    share: number | null;
    target: number | null;
    expiring: { id: string; label: string; expiry: string }[];
    stableRisks: { id: string; label: string; risk: string }[];
  };
}

function dayStamp(date: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

function parseDay(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (date.getFullYear() !== Number(match[1]) || date.getMonth() !== Number(match[2]) - 1) return null;
  return date;
}

/** The next anniversary strictly after today. The anniversary day itself is already treated as paid. */
export function nextPremium(policy: Policy, today = new Date()): { date: string; amount: number } | null {
  const quote = quotePolicy(policy, today);
  if (quote.payments == null || quote.paidAuto == null) return null;
  const premium = num(policy.annualPremium);
  const effective = parseDay(policy.effective);
  if (!effective || !(premium > 0)) return null;
  const todayDay = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  for (let offset = 0; offset < quote.payments; offset += 1) {
    const when = anniversary(effective, offset);
    if (when.getTime() > todayDay) return { date: dayStamp(when), amount: cents(premium) };
  }
  return null;
}

function cryptoTargetShare(plan: Plan): number | null {
  if (plan.mode !== "pct") return null;
  const targets = plan.cats.filter((cat) => cat.name.includes("加密") && filled(cat.pct));
  if (targets.length === 0) return null;
  return targets.reduce((sum, cat) => sum + num(cat.pct), 0) / 100;
}

export function overviewCards(plan: Plan, today = new Date()): OverviewCards {
  const summary = summarize(plan);
  const rate = rateOf(plan.rate);
  let usMarket = 0;
  let usPnl = 0;
  let usDividends = 0;
  let usMarketRows = 0;
  let usPnlRows = 0;
  let usDividendRows = 0;
  for (const hold of plan.holds) {
    if (hold.section !== "us" || !countsInTotal(hold, plan.omit)) continue;
    const row = assetReturn(plan, hold, today);
    if (row.market != null) {
      usMarket = cents(usMarket + row.market);
      usMarketRows += 1;
    }
    if (row.pnl != null) {
      usPnl = cents(usPnl + row.pnl);
      usPnlRows += 1;
    }
    if (filled(hold.dividends)) {
      const converted = fx(num(hold.dividends), hold.cur, plan.disp, rate);
      if (converted != null) {
        usDividends = cents(usDividends + converted);
        usDividendRows += 1;
      }
    }
  }
  const premiums = formatInsuranceTotals(plan.policies ?? [], today);
  let next: NextPremium | null = null;
  for (const policy of plan.policies ?? []) {
    const coming = nextPremium(policy, today);
    if (!coming) continue;
    if (!next || coming.date < next.date) next = { ...coming, cur: policy.cur, name: policy.name || "未命名保单" };
  }
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const end = new Date(start);
  end.setDate(end.getDate() + 7);
  const expiring = plan.holds
    .filter((hold) => hold.section === "dual" && hold.dual)
    .flatMap((hold) => {
      const when = parseDay(hold.dual?.expiry ?? "");
      if (!when || when < start || when > end || isSettledDual(hold) || isDue(hold.dual?.expiry ?? "", today)) return [];
      return [{ id: hold.id, label: hold.dual?.underlying || hold.name || "未命名", expiry: hold.dual?.expiry ?? "" }];
    });
  const stableRisks = plan.holds
    .filter((hold) => hold.section === "stable" && filled(hold.stable?.risk))
    .map((hold) => ({ id: hold.id, label: hold.name || hold.stable?.platform || "未命名", risk: hold.stable?.risk ?? "" }));
  const target = cryptoTargetShare(plan);
  return {
    us: {
      market: usMarketRows > 0 ? usMarket : null,
      pnl: usPnlRows > 0 ? usPnl : null,
      dividends: usDividendRows > 0 ? usDividends : null,
    },
    crypto: { market: summary.cryptoValue, share: summary.cryptoShare },
    cash: { market: summary.cashValue, share: summary.cashShare },
    insurance: { count: (plan.policies ?? []).length, paid: premiums.paid, unpaid: premiums.unpaid, due: premiums.due, next },
    risk: {
      overTarget: summary.cryptoShare != null && target != null && summary.cryptoShare > target + 1e-9,
      share: summary.cryptoShare,
      target,
      expiring,
      stableRisks,
    },
  };
}
