import { cents, filled, money, num } from "./money.ts";
import type { Cur, Policy } from "./types.ts";

/**
 * 港险已缴 / 待缴
 *
 * 缴费日是保单周年日：生效日当天是第 1 次，之后每满一年一次，一共「缴费年期」次。
 * 2 月 29 日生效的保单，平年落在 2 月 28 日。
 *
 * 某一期的周年日已经过了（含当天），这一期默认算已缴。还没到的算待缴。
 * 当年待缴 = 周年日落在今年、且今天还没过那个周年日的保费。今年没有应缴的一期时，当年待缴是 0。
 * 生效日、年缴保费或缴费年期缺了，自动结果留空，不按 0。
 *
 * paidOverride / unpaidOverride 非空时，只替换对应的那一项，另一项仍用自动结果。
 * 当年待缴始终用自动结果，没有单独的覆盖字段。
 *
 * 已缴、待缴和当年待缴都先按分四舍五入。9 期 × 1059.30 是 9533.70，不是 9533.699999。
 * 总览和港险页的合计都走 insuranceTotals，再经 formatInsuranceTotals 格式化。保单卡片用同一条 quotePolicy。
 * 保单不计入总资产，也不计入总收益。旧账本里已经存在的保险持仓仍按原「计入总资产」开关计价。
 */

export interface PremiumQuote {
  paidAuto: number | null;
  unpaidAuto: number | null;
  dueThisYear: number | null;
  paid: number | null;
  unpaid: number | null;
  paidManual: boolean;
  unpaidManual: boolean;
  payments: number | null;
  paymentsPaid: number | null;
}

function parseDay(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return date;
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/** Anniversary `offset` years after the effective date. Offset 0 is the effective date itself. */
export function anniversary(effective: Date, offset: number): Date {
  const year = effective.getFullYear() + offset;
  const month = effective.getMonth();
  const day = effective.getDate();
  const last = new Date(year, month + 1, 0).getDate();
  return new Date(year, month, Math.min(day, last));
}

function termYears(raw: string): number | null {
  if (!filled(raw)) return null;
  const value = num(raw);
  if (!Number.isInteger(value) || value <= 0 || value > 100) return null;
  return value;
}

function premiumAmount(raw: string): number | null {
  if (!filled(raw)) return null;
  const value = num(raw);
  if (!(value > 0)) return null;
  return value;
}

export function quotePolicy(policy: Policy, today = new Date()): PremiumQuote {
  const premium = premiumAmount(policy.annualPremium);
  const term = termYears(policy.termYears);
  const effective = parseDay(policy.effective);
  let paidAuto: number | null = null;
  let unpaidAuto: number | null = null;
  let dueThisYear: number | null = null;
  let payments: number | null = null;
  let paymentsPaid: number | null = null;
  if (premium != null && term != null && effective) {
    const todayDay = startOfDay(today).getTime();
    let paidCount = 0;
    let due = 0;
    for (let offset = 0; offset < term; offset += 1) {
      const when = anniversary(effective, offset);
      if (when.getTime() <= todayDay) paidCount += 1;
      else if (when.getFullYear() === today.getFullYear()) due = cents(due + premium);
    }
    paidAuto = cents(paidCount * premium);
    unpaidAuto = cents((term - paidCount) * premium);
    dueThisYear = cents(due);
    payments = term;
    paymentsPaid = paidCount;
  }
  const paidManual = filled(policy.paidOverride);
  const unpaidManual = filled(policy.unpaidOverride);
  return {
    paidAuto,
    unpaidAuto,
    dueThisYear,
    paid: paidManual ? cents(num(policy.paidOverride)) : paidAuto,
    unpaid: unpaidManual ? cents(num(policy.unpaidOverride)) : unpaidAuto,
    paidManual,
    unpaidManual,
    payments,
    paymentsPaid,
  };
}

export interface InsuranceTotals {
  paid: number | null;
  unpaid: number | null;
  dueThisYear: number | null;
  incomplete: boolean;
}

/** Sum of policies. A missing piece makes that column incomplete instead of treating it as zero. */
export function insuranceTotals(policies: Policy[], today = new Date()): InsuranceTotals {
  if (policies.length === 0) return { paid: 0, unpaid: 0, dueThisYear: 0, incomplete: false };
  let paid = 0;
  let unpaid = 0;
  let due = 0;
  let paidGap = false;
  let unpaidGap = false;
  let dueGap = false;
  for (const policy of policies) {
    const quote = quotePolicy(policy, today);
    if (quote.paid == null) paidGap = true;
    else paid = cents(paid + quote.paid);
    if (quote.unpaid == null) unpaidGap = true;
    else unpaid = cents(unpaid + quote.unpaid);
    if (quote.dueThisYear == null) dueGap = true;
    else due = cents(due + quote.dueThisYear);
  }
  return {
    paid: paidGap ? null : paid,
    unpaid: unpaidGap ? null : unpaid,
    dueThisYear: dueGap ? null : due,
    incomplete: paidGap || unpaidGap || dueGap,
  };
}

/** One labeler for the overview and the insurance page, desktop and phone. */
export function formatInsuranceTotals(policies: Policy[], today = new Date()): { paid: string; unpaid: string; due: string } {
  const totals = insuranceTotals(policies, today);
  const currencies = new Set(policies.map((policy) => policy.cur));
  const cur: Cur | null = currencies.size === 1 ? [...currencies][0] : null;
  const text = (value: number | null) => {
    if (value == null) return "—";
    if (cur) return money(value, cur);
    return `${cents(value).toFixed(2)}（币种不同）`;
  };
  return { paid: text(totals.paid), unpaid: text(totals.unpaid), due: text(totals.dueThisYear) };
}
