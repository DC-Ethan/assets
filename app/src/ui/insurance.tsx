import { money } from "../domain/money.ts";
import { quotePolicy } from "../domain/insurance.ts";
import type { Policy } from "../domain/types.ts";
import { usePlan } from "../plan-context.tsx";
import { Button, Field, SelectInput, TextInput, Area } from "./bits.tsx";
import { shown } from "./show.tsx";

function amount(value: number | null, policy: Policy): string {
  if (value == null) return "—";
  return money(value, policy.cur);
}

function PolicyCard({ policy }: { policy: Policy }) {
  const { patchPol, removePol, maskMoney } = usePlan();
  const quote = quotePolicy(policy);
  const set = (patch: Partial<Policy>) => patchPol(policy.id, patch);
  return (
    <article className="card grid gap-3 p-4">
      <div className="grid gap-2 sm:grid-cols-3">
        <p className="text-sm"><span className="block text-xs text-muted">已缴</span><span className="tabular font-medium">{shown(amount(quote.paid, policy), maskMoney)}</span>{quote.paidManual ? <span className="ml-1 text-xs text-muted">手动</span> : null}</p>
        <p className="text-sm"><span className="block text-xs text-muted">待缴</span><span className="tabular font-medium">{shown(amount(quote.unpaid, policy), maskMoney)}</span>{quote.unpaidManual ? <span className="ml-1 text-xs text-muted">手动</span> : null}</p>
        <p className="text-sm"><span className="block text-xs text-muted">当年待缴</span><span className="tabular font-medium">{shown(amount(quote.dueThisYear, policy), maskMoney)}</span></p>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="持有人"><TextInput value={policy.holder} onChange={(event) => set({ holder: event.target.value })} /></Field>
        <Field label="受保人"><TextInput value={policy.insured} onChange={(event) => set({ insured: event.target.value })} /></Field>
        <Field label="受益人"><TextInput value={policy.beneficiary} onChange={(event) => set({ beneficiary: event.target.value })} /></Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="保单名称"><TextInput value={policy.name} onChange={(event) => set({ name: event.target.value })} /></Field>
        <Field label="保单类型"><TextInput value={policy.type} placeholder="储蓄、重疾…" onChange={(event) => set({ type: event.target.value })} /></Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="保额或基本金额"><TextInput inputMode="decimal" value={policy.coverage} onChange={(event) => set({ coverage: event.target.value })} /></Field>
        <Field label="币种">
          <SelectInput value={policy.cur} onChange={(event) => set({ cur: event.target.value === "USD" ? "USD" : "CNY" })}>
            <option value="USD">美元</option>
            <option value="CNY">人民币</option>
          </SelectInput>
        </Field>
        <Field label="年缴保费"><TextInput inputMode="decimal" value={policy.annualPremium} onChange={(event) => set({ annualPremium: event.target.value })} /></Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="缴费年期（年）"><TextInput inputMode="numeric" value={policy.termYears} onChange={(event) => set({ termYears: event.target.value })} /></Field>
        <Field label="保单生效日"><TextInput type="date" value={policy.effective} onChange={(event) => set({ effective: event.target.value })} /></Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="已缴覆盖" hint={quote.paidAuto == null ? "日期或年期不完整，只能手填。" : `留空则用自动结果 ${amount(quote.paidAuto, policy)}`}>
          <TextInput inputMode="decimal" value={policy.paidOverride} placeholder="留空使用自动" onChange={(event) => set({ paidOverride: event.target.value })} />
        </Field>
        <Field label="待缴覆盖" hint={quote.unpaidAuto == null ? "日期或年期不完整，只能手填。" : `留空则用自动结果 ${amount(quote.unpaidAuto, policy)}`}>
          <TextInput inputMode="decimal" value={policy.unpaidOverride} placeholder="留空使用自动" onChange={(event) => set({ unpaidOverride: event.target.value })} />
        </Field>
      </div>
      <Field label="备注"><Area value={policy.note} onChange={(event) => set({ note: event.target.value })} /></Field>
      <p className="text-xs leading-5 text-muted">周年日过后，当年这一期默认已缴。已缴 {quote.paymentsPaid ?? "—"} / {quote.payments ?? "—"} 期。保额不计入总资产。</p>
      <Button variant="danger" onClick={() => void removePol(policy.id)}>删除保单</Button>
    </article>
  );
}

export function InsurancePage() {
  const { doc, insurance, maskMoney, addPol, openAsset } = usePlan();
  const policies = doc.plan.policies ?? [];
  const legacy = doc.plan.holds.filter((hold) => hold.section === "insurance");
  const currencies = new Set(policies.map((policy) => policy.cur));
  const label = (value: number | null) => {
    if (value == null) return "—";
    if (currencies.size === 1) return money(value, [...currencies][0]);
    return `${value.toFixed(2)}（币种不同）`;
  };
  return (
    <section className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-medium">港险</h2>
          <p className="mt-1 text-sm leading-6 text-muted">已缴和待缴按生效日和缴费年期自动算：今年的周年日过了，当年这一期算已缴。也可以手动覆盖。</p>
        </div>
        <Button onClick={addPol}>添加保单</Button>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <article className="card px-4 py-4"><h3 className="text-xs text-muted">已缴总额</h3><p className="mt-2 text-2xl font-semibold tabular">{shown(label(insurance.paid), maskMoney)}</p></article>
        <article className="card px-4 py-4"><h3 className="text-xs text-muted">待缴总额</h3><p className="mt-2 text-2xl font-semibold tabular">{shown(label(insurance.unpaid), maskMoney)}</p></article>
        <article className="card px-4 py-4"><h3 className="text-xs text-muted">当年待缴</h3><p className="mt-2 text-2xl font-semibold tabular">{shown(label(insurance.dueThisYear), maskMoney)}</p></article>
      </div>
      {policies.length === 0 ? <p className="card px-4 py-6 text-sm leading-6 text-muted">还没有保单。示例里的名字都是虚构的。</p> : policies.map((policy) => <PolicyCard key={policy.id} policy={policy} />)}
      {legacy.length > 0 ? (
        <div>
          <h3 className="text-sm font-medium">旧账本里的保险持仓</h3>
          <p className="mt-1 text-xs leading-5 text-muted">迁移时保留的原持仓。点进去可以改成保单字段，或继续当持仓。</p>
          <ul className="mt-3 grid gap-2">
            {legacy.map((hold) => (
              <li key={hold.id}>
                <button type="button" className="card w-full px-4 py-3 text-left" onClick={() => openAsset(hold.id)}>
                  <span className="font-medium">{hold.name || "未命名"}</span>
                  <span className="mt-1 block text-sm tabular text-muted">{shown(hold.px.trim() ? money(Number(hold.qty) * Number(hold.px), hold.cur) : hold.qty || "—", maskMoney)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <p className="text-xs leading-5 text-muted">保单不计入总资产，也不计入总收益。保额只是保障数字。</p>
    </section>
  );
}
