import { money, num } from "../domain/money.ts";
import type { Cur } from "../domain/types.ts";
import { HORIZONS, project } from "../domain/summary.ts";
import { usePlan } from "../plan-context.tsx";
import { CategoryEditor } from "./holdings.tsx";
import { Field, Segmented, TextInput } from "./bits.tsx";

function actionText(action: string, amount: number | null, cur: Cur): string {
  const shown = money(amount ?? 0, cur);
  const table: Record<string, string> = {
    aligned: "已接近目标",
    topup: `建议补足 ${shown}`,
    trim: `建议减持 ${shown}`,
    "cap-ok": "未超过上限，不需补足",
    "cap-trim": `可减出 ${shown}`,
    "no-target": "还没有目标",
    incomplete: "缺价格或汇率，暂时算不了",
  };
  return table[action] ?? "还没有目标";
}

export function Rebalance() {
  const { doc, summary, editPlan } = usePlan();
  const annual = doc.plan.ret.trim() === "" ? null : num(doc.plan.ret);
  const monthly = doc.plan.contrib.trim() === "" ? 0 : num(doc.plan.contrib);
  const path = annual == null || summary.total == null ? null : HORIZONS.map((years) => ({ years, value: project(summary.total!, monthly, annual, years) }));
  return (
    <div className="space-y-6">
      <section>
        <h2 className="text-sm font-medium text-pine">再平衡</h2>
        <p className="mt-1 text-sm leading-6 text-muted">上限类只在超出目标时给出可减金额。低于上限不要求补足。</p>
        <div className="mt-3 space-y-3">
          {summary.categories.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-line px-4 py-6 text-sm text-muted">还没有可以调整的类别。</p>
          ) : (
            summary.categories.map((cat) => (
              <article key={cat.id} className="rounded-2xl border border-line bg-card p-4">
                <div className="flex items-start justify-between gap-3">
                  <h3 className="font-medium">{cat.name}</h3>
                  <div className="flex gap-1">
                    {cat.cap ? <span className="rounded-full bg-cream px-2 py-0.5 text-xs text-pine">上限</span> : null}
                    {cat.vooPool ? <span className="rounded-full bg-cream px-2 py-0.5 text-xs text-pine">可投 VOO</span> : null}
                  </div>
                </div>
                <p className="mt-2 text-sm tabular text-muted">
                  当前 {cat.current == null ? "—" : money(cat.current, summary.disp)} · 目标 {cat.hasTarget ? (cat.target == null ? "—" : money(cat.target, summary.disp)) : "未设"}
                </p>
                <p className="mt-2 text-base font-medium">{actionText(cat.action, cat.actionAmount, summary.disp)}</p>
              </article>
            ))
          )}
        </div>
      </section>
      <section>
        <h2 className="text-sm font-medium text-pine">情景推演</h2>
        <p className="mt-1 text-sm leading-6 text-muted">按你填的假设往下算，不是预测，也不含税费和回撤。</p>
        <div className="mt-3 grid gap-3">
          <Field label={`每月投入（${summary.disp}）`} hint={doc.plan.contrib.trim() === "" ? "留空则按 0 计算" : undefined}>
            <TextInput inputMode="decimal" value={doc.plan.contrib} onChange={(event) => editPlan((plan) => ({ ...plan, contrib: event.target.value }))} />
          </Field>
          <Field label="假设年化收益率 %" hint="不填就不会算。应用不会替你假设一个收益率。">
            <TextInput inputMode="decimal" value={doc.plan.ret} onChange={(event) => editPlan((plan) => ({ ...plan, ret: event.target.value }))} />
          </Field>
        </div>
        <div className="mt-3">
          <Segmented label="看哪一年" value={doc.plan.years} onChange={(years) => editPlan((plan) => ({ ...plan, years }))} options={HORIZONS.map((years) => ({ value: String(years), label: `${years} 年` }))} />
        </div>
        {path == null ? (
          <p className="mt-3 text-sm leading-6 text-muted">{summary.total == null ? "总资产还不完整，情景先不算。" : "填写假设年化收益率后才会出数字。"}</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {path.map((row) => {
              const selected = String(row.years) === doc.plan.years;
              return (
                <li key={row.years} className={selected ? "rounded-2xl bg-pine px-4 py-3 text-cream" : "rounded-2xl border border-line bg-card px-4 py-3"}>
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="text-sm">{row.years} 年后</span>
                    <span className="text-lg font-semibold tabular">{money(row.value, summary.disp)}</span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <p className="mt-3 text-xs leading-5 text-muted">假设每月末投入。月利率 = (1 + 年化收益率 / 100) ^ (1 / 12) − 1。这只是一条情景。</p>
      </section>
      <section>
        <h2 className="text-sm font-medium text-pine">类别目标</h2>
        <p className="mt-1 mb-3 text-sm leading-6 text-muted">持仓靠类别名字归到这里。上限只在超出时给出可减金额。</p>
        <CategoryEditor />
      </section>
    </div>
  );
}
