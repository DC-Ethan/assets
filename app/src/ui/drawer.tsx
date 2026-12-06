import { useState } from "react";
import { localStamp, money, signedPct } from "../domain/money.ts";
import { entriesForHolding } from "../domain/ledger.ts";
import { assetReturn, dualSettlement, nativeFigures, sectionLabel, trendPoints } from "../domain/returns.ts";
import type { Hold, Section } from "../domain/types.ts";
import { usePlan } from "../plan-context.tsx";
import { Area, Button, Field, Segmented, SelectInput, TextInput, Toggle } from "./bits.tsx";
import { HistoryList } from "./history.tsx";
import { shown, tone } from "./show.tsx";

const SECTIONS: { id: Section; label: string }[] = [
  { id: "us", label: "美股" },
  { id: "btc", label: "比特币" },
  { id: "dual", label: "双币" },
  { id: "stable", label: "稳定币" },
  { id: "cash", label: "现金" },
  { id: "insurance", label: "港险" },
  { id: "other", label: "其他" },
];

function DualNote({ hold }: { hold: Hold }) {
  const settlement = dualSettlement(hold);
  if (!settlement) return null;
  if (settlement.pending === "direction") {
    return <p className="rounded-xl bg-gold/15 px-3 py-2 text-sm leading-6">请补填方向（低买或高卖）。未填时不会猜测按哪一边估值。</p>;
  }
  if (settlement.pending === "strike") return <p className="text-sm text-muted">填了行权价之后，才能按「本金 ÷ 行权价 × 现价」估值。</p>;
  if (settlement.pending === "spot") return <p className="text-sm text-muted">还没有标的现价，所以先不算双币市值。</p>;
  const coin = settlement.coinQty == null ? "—" : settlement.coinQty.toLocaleString("zh-CN", { maximumFractionDigits: 8 });
  const cash = settlement.cashBack == null ? "—" : money(settlement.cashBack, hold.cur);
  const underlying = hold.dual?.underlying || "标的";
  return (
    <p className="rounded-xl bg-paper px-3 py-2 text-sm leading-6">
      若今天到期将换成 {coin} {underlying}，或换回 {cash}。按现价，今天会{settlement.applied === "coin" ? "换成标的" : "换回本金"}。
    </p>
  );
}

function MiniTrend({ id }: { id: string }) {
  const { doc, maskMoney } = usePlan();
  const hold = doc.plan.holds.find((item) => item.id === id);
  if (!hold) return null;
  const row = assetReturn(doc.plan, hold);
  const points = trendPoints(
    { ...doc.plan, holds: [hold], snapshots: (doc.plan.snapshots ?? []).map((snapshot) => ({ ...snapshot, items: snapshot.items.filter((item) => item.id === id) })) },
    row.market,
  ).filter((point) => point.value != null || point.label === "今天");
  const max = Math.max(...points.map((point) => point.value ?? 0), 1);
  return (
    <div>
      <h3 className="text-sm font-medium">走势</h3>
      <p className="mt-1 text-xs leading-5 text-muted">按年初快照和今天的市值，不是逐日行情。</p>
      <div className="mt-3 flex h-28 items-end gap-2">
        {points.map((point) => (
          <div key={point.label} className="flex min-w-0 flex-1 flex-col items-center gap-1">
            <span className="text-[11px] tabular text-muted">{point.value == null ? "—" : shown(money(point.value, doc.plan.disp), maskMoney)}</span>
            <div className="w-full rounded-t-md bg-pine/80" style={{ height: `${Math.max(8, ((point.value ?? 0) / max) * 72)}px` }} />
            <span className="text-[11px] text-muted">{point.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function AdjustBox({ holding }: { holding: Hold }) {
  const { adjust } = usePlan();
  const [direction, setDirection] = useState<"in" | "out">("in");
  const [qty, setQty] = useState("");
  const [price, setPrice] = useState("");
  const [note, setNote] = useState("");
  const [at, setAt] = useState(() => localStamp());
  const [error, setError] = useState("");
  return (
    <form
      className="grid gap-3 rounded-2xl bg-paper p-3"
      onSubmit={(event) => {
        event.preventDefault();
        const message = adjust(holding.id, { direction, qty, price, note, at });
        if (message) setError(message);
        else {
          setQty("");
          setPrice("");
          setNote("");
          setError("");
        }
      }}
    >
      <h3 className="text-sm font-medium">记一笔调仓</h3>
      <Segmented label="方向" value={direction} onChange={setDirection} options={[{ value: "in", label: "增加" }, { value: "out", label: "减少" }]} />
      <div className="grid grid-cols-2 gap-2">
        <Field label="数量">
          <TextInput inputMode="decimal" value={qty} placeholder="0.137" onChange={(event) => setQty(event.target.value)} />
        </Field>
        <Field label="单价或汇率">
          <TextInput inputMode="decimal" value={price} onChange={(event) => setPrice(event.target.value)} />
        </Field>
      </div>
      <Field label="日期">
        <TextInput type="datetime-local" value={at} onChange={(event) => setAt(event.target.value)} />
      </Field>
      <Field label="备注">
        <Area value={note} placeholder="只有你自己写的字会出现在记录里" onChange={(event) => setNote(event.target.value)} />
      </Field>
      {error ? <p className="text-sm text-clay">{error}</p> : null}
      <Button type="submit" size="sm">写入变更记录</Button>
    </form>
  );
}

export function AssetDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const { doc, maskMoney, patchHold, removeHold, ensureCat } = usePlan();
  const hold = doc.plan.holds.find((item) => item.id === id);
  if (!hold) {
    return (
      <div className="fixed inset-0 z-40 bg-white p-5 lg:left-auto lg:w-[440px]">
        <button type="button" className="min-h-11 text-sm text-pine" onClick={onClose}>关闭</button>
        <p className="mt-4 text-sm">这笔记不存在了。</p>
      </div>
    );
  }
  const row = assetReturn(doc.plan, hold);
  const native = nativeFigures(hold);
  const entries = entriesForHolding(doc.plan, hold.id);
  const title = hold.ticker || hold.name || "未命名";
  return (
    <div className="fixed inset-0 z-40">
      <button type="button" aria-label="关闭详情" className="absolute inset-0 hidden bg-ink/30 lg:block" onClick={onClose} />
      <aside className="absolute inset-0 overflow-auto bg-white lg:left-auto lg:w-[440px] lg:shadow-2xl" role="dialog" aria-modal="true" aria-label={title}>
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-line bg-white px-4 py-3">
          <button type="button" className="min-h-10 text-sm text-pine lg:hidden" onClick={onClose}>返回</button>
          <div className="min-w-0">
            <p className="truncate text-lg font-semibold">{title}</p>
            <p className="text-xs text-muted">{sectionLabel(hold.section ?? "other")}{hold.quoteVia ? ` · ${hold.quoteVia}` : ""}</p>
          </div>
          <button type="button" className="hidden min-h-10 text-sm text-muted lg:inline" onClick={onClose}>关闭</button>
        </div>
        <div className="grid gap-5 px-4 py-4 pb-16">
          <div className="grid grid-cols-2 gap-2">
            <article className="rounded-2xl bg-paper px-3 py-3">
              <p className="text-xs text-muted">市值</p>
              <p className="mt-1 text-lg font-semibold tabular">{shown(native.market == null ? "—" : money(native.market, hold.cur), maskMoney)}</p>
            </article>
            <article className="rounded-2xl bg-paper px-3 py-3">
              <p className="text-xs text-muted">总收益额</p>
              <p className={`mt-1 text-lg font-semibold tabular ${tone(row.pnl)}`}>{shown(row.pnl == null ? "—" : money(row.pnl, doc.plan.disp), maskMoney)}</p>
              <p className={`text-xs tabular ${tone(row.rate)}`}>{shown(signedPct(row.rate), maskMoney)} 总收益率</p>
            </article>
            <article className="rounded-2xl bg-paper px-3 py-3">
              <p className="text-xs text-muted">当年年化收益额</p>
              <p className={`mt-1 font-semibold tabular ${tone(row.yearAnnual)}`}>{shown(row.yearAnnual == null ? "—" : money(row.yearAnnual, doc.plan.disp), maskMoney)}</p>
              <p className="text-xs text-muted">按市值：年初至今 ÷ 已过天数 × 365</p>
              {row.nominalAnnual != null ? <p className="text-xs text-muted">名义年化 {shown(money(row.nominalAnnual, doc.plan.disp), maskMoney)}（本金 × 年化率，不计入总览合计）</p> : null}
            </article>
            <article className="rounded-2xl bg-paper px-3 py-3">
              <p className="text-xs text-muted">当年收益率</p>
              <p className={`mt-1 font-semibold tabular ${tone(row.ytdRate)}`}>{shown(signedPct(row.ytdRate), maskMoney)}</p>
              <p className="text-xs text-muted">年初至今收益 / 年初市值</p>
            </article>
          </div>
          <MiniTrend id={hold.id} />
          <div className="grid gap-3">
            <Field label="名称">
              <TextInput value={hold.name} onChange={(event) => patchHold(hold.id, { name: event.target.value })} />
            </Field>
            {hold.section === "us" ? (
              <>
                <Field label="代码" hint="字母、数字、点和横线。碎股直接填数量，例如 0.137。">
                  <TextInput value={hold.ticker ?? ""} placeholder="VOO" onChange={(event) => patchHold(hold.id, { ticker: event.target.value.toUpperCase(), priceSource: "equity", priceMode: "auto" })} />
                </Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="平台" hint="例如示例券商。">
                    <TextInput value={hold.platform ?? ""} placeholder="示例券商" onChange={(event) => patchHold(hold.id, { platform: event.target.value })} />
                  </Field>
                  <Field label="累计股息（税后）" hint="收益 = 市值 − 成本 + 这笔。留空当 0。">
                    <TextInput inputMode="decimal" value={hold.dividends ?? ""} onChange={(event) => patchHold(hold.id, { dividends: event.target.value })} />
                  </Field>
                </div>
              </>
            ) : null}
            <div className="grid grid-cols-2 gap-3">
              <Field label={hold.section === "dual" || hold.section === "stable" ? "本金" : "数量"}>
                <TextInput inputMode="decimal" value={hold.qty} onChange={(event) => patchHold(hold.id, { qty: event.target.value })} />
              </Field>
              <Field label="币种">
                <SelectInput value={hold.cur} onChange={(event) => patchHold(hold.id, { cur: event.target.value === "USD" ? "USD" : "CNY" })}>
                  <option value="USD">美元</option>
                  <option value="CNY">人民币</option>
                </SelectInput>
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="成本价" hint="每股或每单位。和成本总额二选一即可。">
                <TextInput inputMode="decimal" value={hold.costPx ?? ""} onChange={(event) => patchHold(hold.id, { costPx: event.target.value })} />
              </Field>
              <Field label="成本总额" hint="填了就优先用它。">
                <TextInput inputMode="decimal" value={hold.costBasis ?? ""} onChange={(event) => patchHold(hold.id, { costBasis: event.target.value })} />
              </Field>
            </div>
            <Field label="现价" hint={hold.priceMode === "auto" ? "自动计价。刷新成功后会换成公开行情。" : "手动计价，刷新不会覆盖。"}>
              <TextInput inputMode="decimal" value={hold.px} onChange={(event) => patchHold(hold.id, { px: event.target.value, priceMode: "manual" })} />
            </Field>
            {hold.section === "dual" && hold.dual ? (
              <div className="grid gap-3 rounded-2xl border border-line p-3">
                <Field label="方向">
                  <SelectInput value={hold.dual.direction} onChange={(event) => patchHold(hold.id, { dual: { ...hold.dual!, direction: event.target.value === "high-sell" ? "high-sell" : event.target.value === "low-buy" ? "low-buy" : "" } })}>
                    <option value="">请选择</option>
                    <option value="low-buy">低买</option>
                    <option value="high-sell">高卖</option>
                  </SelectInput>
                </Field>
                <Field label="标的">
                  <TextInput value={hold.dual.underlying} onChange={(event) => patchHold(hold.id, { dual: { ...hold.dual!, underlying: event.target.value } })} />
                </Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="行权价">
                    <TextInput inputMode="decimal" value={hold.dual.strike} onChange={(event) => patchHold(hold.id, { dual: { ...hold.dual!, strike: event.target.value } })} />
                  </Field>
                  <Field label="行权日期">
                    <TextInput type="date" value={hold.dual.expiry} onChange={(event) => patchHold(hold.id, { dual: { ...hold.dual!, expiry: event.target.value } })} />
                  </Field>
                </div>
                <Field label="标的现价" hint="和行权价同一单位。标的是比特币时，刷新会写入公开行情。">
                  <TextInput inputMode="decimal" value={hold.dual.spot} onChange={(event) => patchHold(hold.id, { dual: { ...hold.dual!, spot: event.target.value } })} />
                </Field>
                <DualNote hold={hold} />
                <Field label="名义年化收益率 %" hint="填了之后，当年年化收益额 = 本金 × 这个比率。">
                  <TextInput inputMode="decimal" value={hold.dual.apr} onChange={(event) => patchHold(hold.id, { dual: { ...hold.dual!, apr: event.target.value } })} />
                </Field>
                <Field label="实际收益按">
                  <SelectInput value={hold.dual.actualKind} onChange={(event) => patchHold(hold.id, { dual: { ...hold.dual!, actualKind: event.target.value === "rate" || event.target.value === "amount" ? event.target.value : "" } })}>
                    <option value="">未填</option>
                    <option value="amount">金额</option>
                    <option value="rate">收益率 %</option>
                  </SelectInput>
                </Field>
                <Field label="实际收益">
                  <TextInput inputMode="decimal" value={hold.dual.actual} onChange={(event) => patchHold(hold.id, { dual: { ...hold.dual!, actual: event.target.value } })} />
                </Field>
                <Field label="平台">
                  <TextInput value={hold.dual.platform} onChange={(event) => patchHold(hold.id, { dual: { ...hold.dual!, platform: event.target.value } })} />
                </Field>
              </div>
            ) : null}
            {hold.section === "stable" && hold.stable ? (
              <div className="grid gap-3 rounded-2xl border border-line p-3">
                <Field label="平台或协议">
                  <TextInput value={hold.stable.platform} onChange={(event) => patchHold(hold.id, { stable: { ...hold.stable!, platform: event.target.value } })} />
                </Field>
                <Field label="链">
                  <TextInput value={hold.stable.chain} onChange={(event) => patchHold(hold.id, { stable: { ...hold.stable!, chain: event.target.value } })} />
                </Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="名义年化 %">
                    <TextInput inputMode="decimal" value={hold.stable.apr} onChange={(event) => patchHold(hold.id, { stable: { ...hold.stable!, apr: event.target.value } })} />
                  </Field>
                  <Field label="实际收益金额">
                    <TextInput inputMode="decimal" value={hold.stable.actualAmount} onChange={(event) => patchHold(hold.id, { stable: { ...hold.stable!, actualAmount: event.target.value } })} />
                  </Field>
                </div>
                <Field label="周期">
                  <TextInput value={hold.stable.period} placeholder="30 天" onChange={(event) => patchHold(hold.id, { stable: { ...hold.stable!, period: event.target.value } })} />
                </Field>
                <Field label="风险点">
                  <Area value={hold.stable.risk} onChange={(event) => patchHold(hold.id, { stable: { ...hold.stable!, risk: event.target.value } })} />
                </Field>
              </div>
            ) : null}
            <Field label="板块">
              <SelectInput value={hold.section ?? "other"} onChange={(event) => patchHold(hold.id, { section: event.target.value as Section })}>
                {SECTIONS.map((item) => (
                  <option key={item.id} value={item.id}>{item.label}</option>
                ))}
              </SelectInput>
            </Field>
            <Field label="类别" hint="配置目标按类别名字汇总。">
              <TextInput list="category-names" value={hold.cat} onChange={(event) => { patchHold(hold.id, { cat: event.target.value }); ensureCat(event.target.value, hold.cur); }} />
            </Field>
            <datalist id="category-names">
              {doc.plan.cats.map((cat) => <option key={cat.id} value={cat.name} />)}
            </datalist>
            <label className="flex items-center justify-between gap-3 text-sm">
              <span>计入总资产</span>
              <Toggle label="计入总资产" checked={hold.inc} onChange={(checked) => patchHold(hold.id, { inc: checked })} />
            </label>
            <label className="flex items-center justify-between gap-3 text-sm">
              <span>自动更新现价</span>
              <Toggle label="自动更新现价" checked={hold.priceMode === "auto"} onChange={(checked) => patchHold(hold.id, { priceMode: checked ? "auto" : "manual", priceSource: checked ? hold.priceSource ?? (hold.section === "btc" ? "bitcoin" : hold.section === "us" ? "equity" : hold.priceSource) : hold.priceSource })} />
            </label>
            {hold.priceError ? <p className="text-sm text-clay">{hold.priceError} 现价仍是上次的数字。</p> : null}
          </div>
          <div>
            <h3 className="text-sm font-medium">逻辑记录</h3>
            <p className="mt-1 text-xs leading-5 text-muted">只保存你写下的话，程序不会代写。</p>
            <Area className="mt-2" value={hold.note} placeholder="为什么持有、什么情况下调整" onChange={(event) => patchHold(hold.id, { note: event.target.value })} />
          </div>
          <AdjustBox holding={hold} />
          <div>
            <h3 className="mb-2 text-sm font-medium">交易流水</h3>
            <HistoryList entries={entries} showHolding={false} />
          </div>
          <Button variant="danger" onClick={() => void removeHold(hold.id)}>删除这笔记</Button>
        </div>
      </aside>
    </div>
  );
}
