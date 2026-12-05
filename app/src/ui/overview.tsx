import { money, pct } from "../domain/money.ts";
import { formatWhen } from "../domain/money.ts";
import { usePlan } from "../plan-context.tsx";
import { Button } from "./bits.tsx";

const SLICE_COLORS = ["#1e3a34", "#8d7040", "#9a4e36", "#3d6d8c", "#6e6256", "#2f6a5c", "#c4a574", "#4e6b52"];

function Stat({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <article className="rounded-2xl border border-line bg-card px-3 py-3">
      <h3 className="text-xs text-muted">{label}</h3>
      <p className="mt-1 text-base leading-snug font-semibold tabular">{value}</p>
      <p className="mt-1 text-xs leading-5 text-muted">{detail}</p>
    </article>
  );
}

function Donut({ slices }: { slices: { name: string; share: number }[] }) {
  if (slices.length === 0) return <p className="rounded-2xl border border-dashed border-line bg-card px-4 py-6 text-sm leading-6 text-muted">有价格之后，这里会画出当前结构。</p>;
  const ring = 2 * Math.PI * 42;
  let offset = 0;
  const arcs = slices.map((slice) => {
    const length = Math.max(slice.share * ring, 0);
    const arc = { ...slice, length, offset };
    offset += length;
    return arc;
  });
  return (
    <div className="rounded-2xl border border-line bg-card p-4">
      <div className="flex items-center gap-4">
        <svg viewBox="0 0 120 120" className="size-28 shrink-0" role="img" aria-label="按类别划分的当前结构">
          <g transform="rotate(-90 60 60)">
            {arcs.map((arc, index) => (
              <circle key={arc.name} cx="60" cy="60" r="42" fill="none" stroke={SLICE_COLORS[index % SLICE_COLORS.length]} strokeWidth="16" strokeDasharray={`${arc.length} ${ring - arc.length}`} strokeDashoffset={-arc.offset} />
            ))}
          </g>
        </svg>
        <ul className="min-w-0 flex-1 space-y-1.5 text-sm">
          {slices.map((slice, index) => (
            <li key={slice.name} className="flex items-center gap-2">
              <span className="size-2.5 shrink-0 rounded-full" style={{ background: SLICE_COLORS[index % SLICE_COLORS.length] }} />
              <span className="truncate">{slice.name}</span>
              <span className="ml-auto tabular text-muted">{pct(slice.share)}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function Bars({ categories, cur }: { categories: ReturnType<typeof usePlan>["summary"]["categories"]; cur: ReturnType<typeof usePlan>["summary"]["disp"] }) {
  const rows = categories.filter((cat) => cat.hasTarget || (cat.current ?? 0) > 0);
  if (rows.length === 0) return <p className="rounded-2xl border border-dashed border-line bg-card px-4 py-6 text-sm leading-6 text-muted">添加类别和目标后，这里比较当前和目标。</p>;
  const max = Math.max(...rows.map((cat) => Math.max(cat.current ?? 0, cat.target ?? 0)), 1);
  return (
    <div className="space-y-3">
      {rows.map((cat) => (
        <article key={cat.id} className="rounded-2xl border border-line bg-card p-3">
          <div className="flex items-baseline justify-between gap-3">
            <h3 className="font-medium">{cat.name}</h3>
            <p className="text-xs text-muted">{cat.cap ? "上限" : cat.hasTarget ? "目标" : "未设目标"}</p>
          </div>
          <Bar label="当前" value={cat.current} max={max} cur={cur} tone="current" />
          <Bar label="目标" value={cat.target} max={max} cur={cur} tone="target" />
        </article>
      ))}
    </div>
  );
}

function Bar({ label, value, max, cur, tone }: { label: string; value: number | null; max: number; cur: "USD" | "CNY"; tone: "current" | "target" }) {
  const width = value == null || value <= 0 ? 0 : Math.min(100, (value / max) * 100);
  return (
    <div className="mt-2">
      <div className="mb-1 flex justify-between text-xs text-muted">
        <span>{label}</span>
        <span className="tabular">{value == null ? "暂无" : money(value, cur)}</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-black/5">
        <div className={tone === "current" ? "h-full bg-pine" : "h-full bg-gold"} style={{ width: `${width}%` }} />
      </div>
    </div>
  );
}

export function Overview() {
  const { doc, summary, addHold, restoreDemo, setAsOf } = usePlan();
  const empty = doc.plan.holds.length === 0 && doc.plan.cats.length === 0;
  const headline = summary.total == null ? (summary.known > 0 ? money(summary.known, summary.disp) : "—") : money(summary.total, summary.disp);
  const sub = summary.total != null && summary.totalOther != null ? `约合 ${money(summary.totalOther, summary.other)}` : "总资产还不完整";
  if (empty) {
    return (
      <section className="rounded-3xl border border-dashed border-line bg-card px-5 py-8 text-center">
        <h2 className="text-lg font-medium">还没有持仓</h2>
        <p className="mt-2 text-sm leading-6 text-muted">数据只写在这台设备上。可以从空表开始，也可以先看一组虚构示例，再一键清掉。</p>
        <div className="mt-5 grid gap-2">
          <Button size="block" onClick={addHold}>添加一笔</Button>
          <Button size="block" variant="outline" onClick={() => void restoreDemo()}>载入示例数据</Button>
        </div>
      </section>
    );
  }
  return (
    <div>
      <section className="rounded-3xl bg-pine px-5 py-5 text-cream">
        <div className="flex items-center justify-between gap-3 text-sm text-cream/75">
          <p>总资产 · {summary.disp === "CNY" ? "人民币" : "美元"}</p>
          <label className="flex items-center gap-2">
            账面
            <input type="date" value={doc.asOf} aria-label="账面日期" className="bg-transparent text-cream" onChange={(event) => setAsOf(event.target.value)} />
          </label>
        </div>
        <p className="mt-2 text-4xl leading-none font-semibold tabular">{headline}</p>
        <p className="mt-3 text-sm text-cream/80">{sub}</p>
        {summary.total == null && summary.known > 0 ? <p className="mt-2 text-xs leading-5 text-cream/75">上面是已有价格的部分，还有项目没算进去，所以没有合并成总资产。</p> : null}
        <p className="mt-3 text-xs text-cream/70">
          {doc.plan.lastFetchAt ? `价格 ${formatWhen(doc.plan.lastFetchAt)}` : "自动价格尚未成功更新"}
          {doc.plan.rateSource ? ` · 汇率 ${doc.plan.rateSource}` : ""}
        </p>
      </section>
      {(summary.pendingCount > 0 || summary.fxGapCount > 0 || doc.plan.rateError) && (
        <div className="mt-3 space-y-2 text-sm leading-6">
          {summary.pendingCount > 0 ? <p className="rounded-2xl bg-gold/15 px-3 py-2">还有 {summary.pendingCount} 项没有价格，没有算进总资产。</p> : null}
          {summary.fxGapCount > 0 ? <p className="rounded-2xl bg-gold/15 px-3 py-2">有持仓因为缺汇率没能换算。</p> : null}
          {doc.plan.rateError ? <p className="rounded-2xl bg-clay/10 px-3 py-2 text-clay">{doc.plan.rateError}</p> : null}
        </div>
      )}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Stat label="加密占比" value={summary.cryptoShare == null ? "—" : pct(summary.cryptoShare)} detail={summary.cryptoValue == null ? "类别名含「加密」" : money(summary.cryptoValue, summary.disp)} />
        <Stat label="现金占比" value={summary.cashShare == null ? "—" : pct(summary.cashShare)} detail={summary.cashValue == null ? "含「现金」且不含「等价」" : money(summary.cashValue, summary.disp)} />
        <Stat
          label="最大偏离"
          value={summary.largest ? `${summary.largest.gap > 0 ? "超出" : "低于"} ${money(Math.abs(summary.largest.gap), summary.disp)}` : "—"}
          detail={summary.largest ? `${summary.largest.name}${summary.largest.cap && summary.largest.gap < 0 ? " · 未超上限" : ""}` : "设定目标后显示"}
        />
        <Stat label="可投 VOO 资金" value={summary.vooDeployable == null ? "—" : money(summary.vooDeployable, summary.disp)} detail={summary.hasVooPool ? "美股/SGOV 现值 + 上限溢出" : "到配置里打开「计入可投 VOO」"} />
      </div>
      <h2 className="mt-6 mb-2 text-sm font-medium text-pine">当前结构</h2>
      <Donut slices={summary.slices} />
      {summary.pendingCount > 0 ? <p className="mt-2 text-xs text-muted">环形图未包含还没有价格的持仓。</p> : null}
      <h2 className="mt-6 mb-2 text-sm font-medium text-pine">当前与目标</h2>
      <Bars categories={summary.categories} cur={summary.disp} />
    </div>
  );
}
