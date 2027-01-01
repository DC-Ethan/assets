import { countsInTotal, groupIncluded } from "../domain/count.ts";
import { money, pct, signedPct } from "../domain/money.ts";
import { formatWhen } from "../domain/money.ts";
import { holdingValue } from "../domain/summary.ts";
import { rateOf } from "../domain/money.ts";
import { overviewCards } from "../domain/briefs.ts";
import { hasJan1Snapshot, sectionLabel, trendPoints } from "../domain/returns.ts";
import { yearStartGroups, yearStartHoldLabel, type YearStartHoldRow, type YearStartTotalRow } from "../domain/year-start-view.ts";
import type { Section } from "../domain/types.ts";
import { usePlan } from "../plan-context.tsx";
import { Button, Field, TextInput } from "./bits.tsx";
import { shown, tone } from "./show.tsx";

const COLORS: Record<Section, string> = {
  us: "#16a34a",
  btc: "#f97316",
  dual: "#0ea5e9",
  stable: "#6366f1",
  cash: "#14b8a6",
  insurance: "#a16207",
  other: "#94a3b8",
};

function Stat({ label, value, detail, className = "", valueClass = "" }: { label: string; value: string; detail?: string; className?: string; valueClass?: string }) {
  return (
    <article className={`card px-4 py-4 ${className}`}>
      <h3 className="text-xs text-muted">{label}</h3>
      <p className={`mt-2 text-2xl font-semibold tabular tracking-tight ${valueClass}`}>{value}</p>
      {detail ? <p className="mt-1 text-xs leading-5 text-muted">{detail}</p> : null}
    </article>
  );
}

function Allocation() {
  const { doc, summary, maskMoney } = usePlan();
  const rate = rateOf(doc.plan.rate);
  const buckets = new Map<Section, number>();
  for (const hold of doc.plan.holds) {
    if (!countsInTotal(hold, doc.plan.omit)) continue;
    const row = holdingValue(hold, summary.disp, rate);
    if (!row.counted || row.disp == null || row.disp <= 0) continue;
    const section = hold.section ?? "other";
    buckets.set(section, (buckets.get(section) ?? 0) + row.disp);
  }
  const rows = [...buckets.entries()].map(([id, value]) => ({ id, value })).sort((a, b) => b.value - a.value);
  const total = rows.reduce((sum, row) => sum + row.value, 0);
  if (rows.length === 0) return <p className="card px-4 py-6 text-sm leading-6 text-muted">有价格之后，这里会画出资产配置。</p>;
  return (
    <article className="card p-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-medium">资产配置</h2>
        <p className="text-xs text-muted">{rows.length} 类</p>
      </div>
      <div className="mt-4 flex h-3 overflow-hidden rounded-full bg-paper" role="img" aria-label="按板块划分的当前配置">
        {rows.map((row) => (
          <div key={row.id} style={{ width: `${(row.value / total) * 100}%`, background: COLORS[row.id] }} />
        ))}
      </div>
      <ul className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-sm">
        {rows.map((row) => (
          <li key={row.id} className="flex items-center gap-2">
            <span className="size-2.5 rounded-full" style={{ background: COLORS[row.id] }} />
            <span>{sectionLabel(row.id)}</span>
            <span className="tabular text-muted">{pct(row.value / total)}</span>
            <span className="tabular text-muted">{shown(money(row.value, summary.disp), maskMoney)}</span>
          </li>
        ))}
      </ul>
    </article>
  );
}

function Trend() {
  const { doc, summary, maskMoney } = usePlan();
  const today = summary.total ?? (summary.pendingCount === 0 ? summary.known : summary.known > 0 ? summary.known : null);
  const points = trendPoints(doc.plan, today);
  const max = Math.max(...points.map((point) => point.value ?? 0), 1);
  return (
    <article className="card p-4">
      <h2 className="font-medium">资产净值趋势</h2>
      <p className="mt-1 text-xs leading-5 text-muted">柱子只画写明是 1 月 1 日的年初值，最后一根是今天。没有年初值时不会拿今天的数来充。</p>
      <div className="mt-4 flex items-end gap-3">
        {points.map((point) => {
          const bar = point.value == null || point.value <= 0 ? 8 : Math.max(18, Math.round((point.value / max) * 140));
          return (
            <div key={point.label} className="flex min-w-0 flex-1 flex-col items-center">
              <span className="mb-2 text-center text-xs tabular text-muted">{point.value == null ? "—" : shown(money(point.value, summary.disp), maskMoney)}</span>
              <div className="w-full max-w-24 rounded-t-lg bg-pine" style={{ height: `${bar}px` }} />
              <span className="mt-2 text-center text-xs text-muted">{point.label}</span>
            </div>
          );
        })}
      </div>
    </article>
  );
}

function yearStartAmount(value: number | null, gap: boolean, cur: YearStartTotalRow["cur"], maskMoney: boolean): string {
  if (maskMoney) return "****";
  if (gap) return "缺汇率";
  if (value == null) return "—";
  return money(value, cur);
}

function YearStartHold({ row, year }: { row: YearStartHoldRow; year: number }) {
  const { patchSnapshot, maskMoney } = usePlan();
  const hold = row.hold;
  const label = yearStartHoldLabel(hold);
  return (
    <div className="grid gap-2 rounded-xl bg-paper px-3 py-3 sm:grid-cols-[minmax(0,1fr)_8rem_8rem] sm:items-end">
      <p className="text-sm font-medium">{label}</p>
      <Field label={`${year}-01-01 市值`}>
        <TextInput aria-label={`${label}年初市值`} inputMode="decimal" value={maskMoney ? "" : row.nativeValue} placeholder={maskMoney ? "****" : "原币"} disabled={maskMoney} onChange={(event) => patchSnapshot(hold.id, { nativeValue: event.target.value })} />
      </Field>
      <Field label="年初成本">
        <TextInput aria-label={`${label}年初成本`} inputMode="decimal" value={maskMoney ? "" : row.costBasis} placeholder={maskMoney ? "****" : "原币"} disabled={maskMoney} onChange={(event) => patchSnapshot(hold.id, { costBasis: event.target.value })} />
      </Field>
    </div>
  );
}

function YearStartTotal({ row }: { row: YearStartTotalRow }) {
  const { maskMoney } = usePlan();
  return (
    <div className="grid gap-2 rounded-xl bg-paper px-3 py-3 sm:grid-cols-[minmax(0,1fr)_8rem_8rem] sm:items-end">
      <p className="text-sm font-medium">{row.label}</p>
      <div>
        <p className="text-sm text-muted">年初市值合计</p>
        <p className="mt-1 text-sm font-medium tabular" aria-label={`${row.label}年初市值合计`}>{yearStartAmount(row.market, row.marketGap, row.cur, maskMoney)}</p>
      </div>
      <div>
        <p className="text-sm text-muted">年初成本合计</p>
        <p className="mt-1 text-sm font-medium tabular" aria-label={`${row.label}年初成本合计`}>{yearStartAmount(row.cost, row.costGap, row.cur, maskMoney)}</p>
      </div>
    </div>
  );
}

function YearStart({ open }: { open: boolean }) {
  const { doc, setYearTotal, maskMoney } = usePlan();
  const year = new Date().getFullYear();
  const snapshot = (doc.plan.snapshots ?? []).find((row) => row.year === year);
  const groups = yearStartGroups(doc.plan, year);
  return (
    <details className="card px-4 py-3" open={open}>
      <summary className="cursor-pointer text-sm font-medium">填写 {year}-01-01 的年初值</summary>
      <p className="mt-2 text-xs leading-5 text-muted">可以逐项填那天的市值，也可以只填一个总额。逐项填了市值就按逐项算；一项都没填时才用总额。不会用今天的数代替。加密和现金的小项只显示合计，数字仍按每一笔保存。</p>
      <Field className="mt-3" label={`只填总额（${doc.plan.disp === "USD" ? "美元" : "人民币"}）`}>
        <TextInput aria-label="年初总资产" inputMode="decimal" value={maskMoney ? "" : (snapshot?.totalDisp ?? "")} placeholder={maskMoney ? "****" : "显示币种的总资产"} disabled={maskMoney} onChange={(event) => setYearTotal(event.target.value)} />
      </Field>
      {groups.length === 0 ? <p className="mt-3 text-sm text-muted">还没有资产。</p> : null}
      <div className="mt-3 grid gap-4">
        {groups.map((group) => (
          <section key={group.id} className="grid gap-2">
            <h3 className="text-sm font-medium">{group.label}</h3>
            {group.holds.map((row) => (
              <YearStartHold key={row.hold.id} row={row} year={year} />
            ))}
            {group.sections.map((section) => (
              <div key={section.id} className="grid gap-2">
                <p className="text-xs text-muted">{section.label}</p>
                <YearStartTotal row={section.row} />
              </div>
            ))}
          </section>
        ))}
      </div>
    </details>
  );
}

export function Overview() {
  const { doc, summary, returns, maskMoney, restoreDemo, setAsOf, addPosition, patchHold, removeHold, setView, readonly } = usePlan();
  const cards = overviewCards(doc.plan);
  const empty = doc.plan.holds.length === 0 && doc.plan.cats.length === 0 && (doc.plan.policies ?? []).length === 0;
  const legacy = doc.plan.holds.filter((hold) => hold.legacyPremium);
  const missingYearStart = !hasJan1Snapshot(doc.plan);
  const headline = summary.total == null ? (summary.known > 0 ? money(summary.known, summary.disp) : "—") : money(summary.total, summary.disp);
  const sub = summary.total != null && summary.totalOther != null ? `约合 ${money(summary.totalOther, summary.other)}` : summary.total == null ? "总资产还不完整" : "";
  if (empty) {
    return (
      <section className="card px-5 py-8 text-center">
        <h2 className="text-lg font-medium">还没有资产</h2>
        <p className="mt-2 text-sm leading-6 text-muted">数据只写在这台设备上。可以从空表开始，也可以先看一组虚构示例，再清掉。</p>
        {readonly ? null : (
          <div className="mx-auto mt-5 grid max-w-sm gap-2">
            <Button size="block" onClick={() => addPosition("us")}>添加美股</Button>
            <Button size="block" variant="outline" onClick={() => void restoreDemo()}>载入示例数据</Button>
          </div>
        )}
      </section>
    );
  }
  return (
    <div className="grid gap-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <Stat className="sm:col-span-2 xl:col-span-1" label={`总资产 · ${summary.disp === "CNY" ? "人民币" : "美元"}`} value={shown(headline, maskMoney)} detail={shown(sub, maskMoney) || undefined} />
        <Stat label="总收益额" value={shown(returns.pnl == null ? "—" : money(returns.pnl, summary.disp), maskMoney)} detail={returns.incomplete ? "有资产还没填成本或价格" : "市值 − 成本，美股另加税后股息"} valueClass={maskMoney ? "" : tone(returns.pnl)} />
        <Stat label="总收益率" value={shown(signedPct(returns.rate), maskMoney)} detail="总收益额 / 成本" valueClass={maskMoney ? "" : tone(returns.rate)} />
        <Stat label="当年年化收益额" value={shown(returns.yearAnnual == null ? "—" : money(returns.yearAnnual, summary.disp), maskMoney)} detail="只按市值外推，不含名义年化" valueClass={maskMoney ? "" : tone(returns.yearAnnual)} />
        <Stat label="当年收益率" value={shown(signedPct(returns.ytdRate), maskMoney)} detail="年初至今收益 / 年初市值" valueClass={maskMoney ? "" : tone(returns.ytdRate)} />
      </div>
      <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
        <label className="flex items-center gap-2">
          账面
          <input type="date" value={doc.asOf} aria-label="账面日期" readOnly={readonly} className="h-8 rounded-lg border border-line bg-white px-2" onChange={(event) => setAsOf(event.target.value)} />
        </label>
        <span>{doc.plan.lastFetchAt ? `价格 ${formatWhen(doc.plan.lastFetchAt)}` : "自动价格尚未成功更新"}</span>
        {doc.plan.rateSource ? <span>汇率 {doc.plan.rateSource}</span> : null}
      </div>
      <p className="text-xs leading-5 text-muted">当年年化收益额 = 年初至今的市值收益 ÷ 今年已过天数 × 365，可能为负。双币、稳定币的名义年化（本金 × 年化率）只标在该项上，不并进这个合计。当年收益率是年初至今收益 / 年初市值。金额按分四舍五入。</p>
      {missingYearStart ? (
        <div className="rounded-2xl border border-gold/40 bg-gold/10 px-4 py-3 text-sm leading-6">
          <p className="font-medium">今年还没有 1 月 1 日的年初值</p>
          <p className="mt-1">当年收益先空着。在下面逐项填 {new Date().getFullYear()}-01-01 的市值，或只填一个总额。不会用今天或升级当天的数字代替年初。</p>
          <div className="mt-3">
            <YearStart open />
          </div>
        </div>
      ) : null}
      {legacy.length > 0 ? (
        <div className="rounded-2xl border border-clay/30 bg-clay/10 px-4 py-3 text-sm leading-6">
          <p className="font-medium">旧账本里的港险已缴保费已暂停计入总资产</p>
          <p className="mt-1">这些旧项可能和新的保单明细重复。请确认删除，或保留并重新计入。</p>
          <ul className="mt-3 grid gap-2">
            {legacy.map((hold) => (
              <li key={hold.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white px-3 py-2">
                <span>{hold.name || "未命名旧项"} · {hold.qty || "—"} {hold.cur}</span>
                <span className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => patchHold(hold.id, { legacyPremium: false, inc: true })}>保留</Button>
                  <Button size="sm" variant="danger" onClick={() => void removeHold(hold.id)}>删除</Button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {(summary.pendingCount > 0 || summary.fxGapCount > 0 || doc.plan.rateError) && (
        <div className="grid gap-2 text-sm leading-6">
          {summary.pendingCount > 0 ? <p className="rounded-2xl bg-gold/10 px-3 py-2">还有 {summary.pendingCount} 项没有价格，没有算进总资产。</p> : null}
          {summary.fxGapCount > 0 ? <p className="rounded-2xl bg-gold/10 px-3 py-2">有持仓因为缺汇率没能换算。</p> : null}
          {doc.plan.rateError ? <p className="rounded-2xl bg-clay/10 px-3 py-2 text-clay">{doc.plan.rateError}</p> : null}
        </div>
      )}
      <div className="grid gap-3 lg:grid-cols-2">
        <Allocation />
        <Trend />
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <button type="button" className="card px-4 py-4 text-left" onClick={() => setView("us")}>
          <h3 className="text-sm font-medium">美股概览</h3>
          {groupIncluded(doc.plan.omit, "us") ? null : <p className="mt-1 text-xs text-clay">不计入总资产</p>}
          <p className="mt-2 text-xs text-muted">市值</p>
          <p className="text-xl font-semibold tabular">{shown(cards.us.market == null ? "—" : money(cards.us.market, summary.disp), maskMoney)}</p>
          <p className="mt-2 text-xs text-muted">收益</p>
          <p className={`font-medium tabular ${maskMoney ? "" : tone(cards.us.pnl)}`}>{shown(cards.us.pnl == null ? "—" : money(cards.us.pnl, summary.disp), maskMoney)}</p>
          <p className="mt-2 text-xs text-muted">累计税后股息</p>
          <p className="tabular">{shown(cards.us.dividends == null ? "—" : money(cards.us.dividends, summary.disp), maskMoney)}</p>
        </button>
        <button type="button" className="card px-4 py-4 text-left" onClick={() => setView("crypto")}>
          <h3 className="text-sm font-medium">加密概览</h3>
          {groupIncluded(doc.plan.omit, "crypto") ? null : <p className="mt-1 text-xs text-clay">不计入总资产</p>}
          <p className="mt-2 text-xs text-muted">市值</p>
          <p className="text-xl font-semibold tabular">{shown(cards.crypto.market == null ? "—" : money(cards.crypto.market, summary.disp), maskMoney)}</p>
          <p className="mt-2 text-xs text-muted">占比</p>
          <p className="font-medium tabular">{cards.crypto.share == null ? "—" : pct(cards.crypto.share)}</p>
        </button>
        <button type="button" className="card px-4 py-4 text-left" onClick={() => setView("cash")}>
          <h3 className="text-sm font-medium">现金概览</h3>
          {groupIncluded(doc.plan.omit, "cash") ? null : <p className="mt-1 text-xs text-clay">不计入总资产</p>}
          <p className="mt-2 text-xs text-muted">市值</p>
          <p className="text-xl font-semibold tabular">{shown(cards.cash.market == null ? "—" : money(cards.cash.market, summary.disp), maskMoney)}</p>
          <p className="mt-2 text-xs text-muted">占比</p>
          <p className="font-medium tabular">{cards.cash.share == null ? "—" : pct(cards.cash.share)}</p>
        </button>
        <button type="button" className="card px-4 py-4 text-left" onClick={() => setView("insurance")}>
          <h3 className="text-sm font-medium">港险概览</h3>
          <p className="mt-2 text-xs text-muted">{cards.insurance.count} 张保单 · 已缴 / 待缴 / 当年待缴</p>
          <p className="mt-1 font-medium tabular">{shown(cards.insurance.paid, maskMoney)} · {shown(cards.insurance.unpaid, maskMoney)} · {shown(cards.insurance.due, maskMoney)}</p>
          <p className="mt-2 text-xs leading-5 text-muted">
            {cards.insurance.next ? `下一笔 ${cards.insurance.next.date} ${shown(money(cards.insurance.next.amount, cards.insurance.next.cur), maskMoney)}` : "没有未到的缴费日"}
          </p>
        </button>
        <button type="button" className="card px-4 py-4 text-left sm:col-span-2 xl:col-span-2" onClick={() => setView("crypto")}>
          <h3 className="text-sm font-medium">加密风险提醒</h3>
          <p className="mt-2 text-sm leading-6">{cards.risk.overTarget ? `加密占比 ${cards.risk.share == null ? "" : pct(cards.risk.share)}，高于配置目标 ${cards.risk.target == null ? "" : pct(cards.risk.target)}。` : "加密占比没有超过配置目标。"}</p>
          <p className="mt-1 text-sm leading-6">{cards.risk.expiring.length === 0 ? "未来 7 天没有到期的双币。" : `未来 7 天到期：${cards.risk.expiring.map((item) => `${item.label} ${item.expiry}`).join("、")}`}</p>
          <p className="mt-1 text-sm leading-6">{cards.risk.stableRisks.length === 0 ? "稳定币理财没有填写风险点。" : cards.risk.stableRisks.map((item) => `${item.label}：${item.risk}`).join("；")}</p>
        </button>
      </div>
      <p className="text-xs leading-5 text-muted">最大偏离和可投 VOO 资金在「配置」页。港险金额按各保单自己的币种相加，不换算。点卡片进入对应板块。</p>
      {missingYearStart ? null : <YearStart open={false} />}
      <CategoryBars />
    </div>
  );
}

function CategoryBars() {
  const { summary, maskMoney } = usePlan();
  const rows = summary.categories.filter((cat) => cat.hasTarget || (cat.current ?? 0) > 0);
  if (rows.length === 0) return null;
  const max = Math.max(...rows.map((cat) => Math.max(cat.current ?? 0, cat.target ?? 0)), 1);
  return (
    <section>
      <h2 className="mb-3 text-sm font-medium">当前与目标</h2>
      <div className="grid gap-3 lg:grid-cols-2">
        {rows.map((cat) => (
          <article key={cat.id} className="card p-4">
            <div className="flex items-baseline justify-between gap-3">
              <h3 className="font-medium">{cat.name}</h3>
              <p className="text-xs text-muted">{cat.cap ? "上限" : cat.hasTarget ? "目标" : "未设目标"}</p>
            </div>
            <Bar label="当前" value={cat.current} max={max} text={cat.current == null ? "暂无" : shown(money(cat.current, summary.disp), maskMoney)} tone="current" />
            <Bar label="目标" value={cat.target} max={max} text={!cat.hasTarget ? "未设" : cat.target == null ? "暂无" : shown(money(cat.target, summary.disp), maskMoney)} tone="target" />
          </article>
        ))}
      </div>
    </section>
  );
}

function Bar({ label, value, max, text, tone: barTone }: { label: string; value: number | null; max: number; text: string; tone: "current" | "target" }) {
  const width = value == null || value <= 0 ? 0 : Math.min(100, (value / max) * 100);
  return (
    <div className="mt-3">
      <div className="mb-1 flex justify-between text-xs text-muted">
        <span>{label}</span>
        <span className="tabular">{text}</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-paper">
        <div className={barTone === "current" ? "h-full rounded-full bg-pine" : "h-full rounded-full bg-gold/80"} style={{ width: `${width}%` }} />
      </div>
    </div>
  );
}
