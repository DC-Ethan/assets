import { useEffect, useRef, useState } from "react";
import { previewCostSentence } from "../domain/cost.ts";
import { localStamp, money, signedPct } from "../domain/money.ts";
import { entriesForHolding } from "../domain/ledger.ts";
import { BLOCK_LABEL, dualView, handPriceReady, isDue, settlementStamp } from "../domain/dual.ts";
import { assetReturn, dualValue, nativeFigures, sectionLabel, trendPoints } from "../domain/returns.ts";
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

function SettlementPriceField({ hold }: { hold: Hold }) {
  const { patchHold, readonly } = usePlan();
  const stamp = settlementStamp(hold.dual?.expiry ?? "");
  const stored =
    hold.dual?.fix?.at === stamp && hold.dual.fix.price
      ? hold.dual.fix.price
      : hold.dual?.settlement?.at === stamp
        ? hold.dual.settlement.price
        : "";
  const [draft, setDraft] = useState(stored);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setDraft(stored);
  }, [stored, focused]);
  if (!hold.dual || !stamp || !isDue(hold.dual.expiry, new Date())) return null;
  const commit = (raw: string) => {
    const price = raw.trim();
    const dual = { ...hold.dual! };
    if (!price) {
      setDraft(stored);
      return;
    }
    if (!handPriceReady(price, dual.strike)) return;
    if (price === stored) return;
    dual.fix = { at: stamp, price, via: "手填" };
    patchHold(hold.id, { dual });
  };
  return (
    <Field label="行权日 16:00 比特币价格" hint="到期后会自动取这一分钟的价格并归档。可以改这个价格；改完后按原来的行权规则重新判断，并改归到稳定币或比特币。输入还没完成时不会结算。">
      <TextInput
        inputMode="decimal"
        value={draft}
        disabled={readonly}
        onFocus={() => setFocused(true)}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={(event) => {
          setFocused(false);
          commit(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") (event.target as HTMLInputElement).blur();
        }}
      />
    </Field>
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
  const { adjust, readonly } = usePlan();
  const [direction, setDirection] = useState<"in" | "out">("in");
  const [qty, setQty] = useState("");
  const [price, setPrice] = useState("");
  const [note, setNote] = useState("");
  const [at, setAt] = useState(() => localStamp());
  const [error, setError] = useState("");
  const preview = previewCostSentence(holding, direction, qty, price);
  if (readonly) return null;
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
      <p className="text-xs leading-5 text-muted">填了成交单价就按加权平均重算成本价，现价不动。单价留空则成本价保持不变。减仓不改剩下的成本价；卖光后保留成本价，总成本归零。</p>
      <Segmented label="方向" value={direction} onChange={setDirection} options={[{ value: "in", label: "增加" }, { value: "out", label: "减少" }]} />
      <div className="grid grid-cols-2 gap-2">
        <Field label="数量">
          <TextInput inputMode="decimal" value={qty} placeholder="0.137" onChange={(event) => setQty(event.target.value)} />
        </Field>
        <Field label="单价或汇率" hint="这里当成这只持仓的成交单价。换汇汇率请用现金页的「换汇 / 出金」。">
          <TextInput inputMode="decimal" value={price} onChange={(event) => setPrice(event.target.value)} />
        </Field>
      </div>
      {preview ? <p className="text-sm tabular text-pine">{preview}</p> : null}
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
  const { doc, maskMoney, patchHold, commitQty, removeHold, ensureCat, readonly } = usePlan();
  const qtyAtFocus = useRef<string | null>(null);
  const hold = doc.plan.holds.find((item) => item.id === id);
  if (!hold) {
    return (
      <div className="fixed inset-0 z-40 bg-white p-5 lg:left-auto lg:w-[440px]">
        <button type="button" className="min-h-11 text-sm text-pine" onClick={onClose}>关闭</button>
        <p className="mt-4 text-sm">这笔记不存在了。</p>
      </div>
    );
  }
  const proceeds = hold.dual?.settlement ? doc.plan.holds.find((item) => item.id === hold.dual?.settlement?.holdingId) : undefined;
  const valued = proceeds ?? hold;
  const row = assetReturn(doc.plan, valued);
  const native = nativeFigures(valued);
  const phase = hold.section === "dual" ? dualView(hold) : null;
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
            <p className="text-xs text-muted">{hold.settledFrom ? "双币结算 · " : ""}{sectionLabel(hold.section ?? "other")}{hold.quoteVia ? ` · ${hold.quoteVia}` : ""}</p>
          </div>
          <button type="button" className="hidden min-h-10 text-sm text-muted lg:inline" onClick={onClose}>关闭</button>
        </div>
        <div className="grid gap-5 px-4 py-4 pb-16">
          <div className="grid grid-cols-2 gap-2">
            <article className="rounded-2xl bg-paper px-3 py-3">
              <p className="text-xs text-muted">市值</p>
              <p className="mt-1 text-lg font-semibold tabular">{shown(native.market == null ? "—" : money(native.market, valued.cur), maskMoney)}</p>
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
            {hold.section === "btc" ? (
              <Field label="平台" hint="存放位置。双币归入的比特币默认是交易所活期理财，改过之后会保留。">
                <TextInput value={hold.platform ?? ""} placeholder="交易所活期理财" onChange={(event) => patchHold(hold.id, { platform: event.target.value })} />
              </Field>
            ) : null}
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
              <Field label={hold.section === "dual" || hold.section === "stable" ? "本金" : "数量"} hint="改完后点到别处。数量变了会记一条空备注；单位成本不变，总成本跟着变。">
                <TextInput
                  inputMode="decimal"
                  value={hold.qty}
                  onFocus={() => {
                    qtyAtFocus.current = hold.qty;
                  }}
                  onChange={(event) => patchHold(hold.id, { qty: event.target.value })}
                  onBlur={(event) => {
                    if (qtyAtFocus.current == null) return;
                    commitQty(hold.id, qtyAtFocus.current, event.target.value);
                    qtyAtFocus.current = null;
                  }}
                />
              </Field>
              <Field label="币种" hint={hold.section === "dual" ? "选比特币就是比特币双币，美元或人民币是稳定币双币。" : undefined}>
                <SelectInput
                  value={hold.cur}
                  onChange={(event) => {
                    const value = event.target.value;
                    const cur = hold.section === "dual" && value === "BTC" ? "BTC" : value === "USD" ? "USD" : "CNY";
                    patchHold(hold.id, { cur });
                  }}
                >
                  <option value="USD">美元</option>
                  <option value="CNY">人民币</option>
                  {hold.section === "dual" ? <option value="BTC">比特币</option> : null}
                </SelectInput>
              </Field>
            </div>
            {hold.section === "dual" ? null : (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="成本价" hint="每股或每单位。和成本总额二选一即可。">
                    <TextInput inputMode="decimal" value={hold.costPx ?? ""} onChange={(event) => patchHold(hold.id, { costPx: event.target.value })} />
                  </Field>
                  <Field label="成本总额" hint="填了就优先用它。">
                    <TextInput inputMode="decimal" value={hold.costBasis ?? ""} onChange={(event) => patchHold(hold.id, { costBasis: event.target.value })} />
                  </Field>
                </div>
                <Field label="现价" hint={hold.priceMode === "auto" ? "自动计价。刷新成功后会换成公开行情。" : "手动计价，刷新不会覆盖。"}>
                  <TextInput inputMode="decimal" value={hold.px} onChange={(event) => patchHold(hold.id, { px: event.target.value })} />
                </Field>
              </>
            )}
            {hold.section === "dual" && hold.dual ? (
              <div className="grid gap-3 rounded-2xl border border-line p-3">
                <p className="text-xs leading-5 text-muted">持有期间仍用手填收益率，不用现价。到期日香港时间 16:00 后，用那一刻的比特币价格和行权价比较。稳定币双币：价格高于行权价则不行权，否则行权，相等也行权。比特币双币相反，相等不行权。未行权时本金加收益留在原币种；行权时按行权价换成另一种。归档后不再计入进行中的双币。</p>
                <Field label="标的">
                  <TextInput value={hold.dual.underlying} onChange={(event) => patchHold(hold.id, { dual: { ...hold.dual!, underlying: event.target.value } })} />
                </Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="行权价格">
                    <TextInput inputMode="decimal" value={hold.dual.strike} onChange={(event) => patchHold(hold.id, { dual: { ...hold.dual!, strike: event.target.value } })} />
                  </Field>
                  <Field label="行权日期">
                    <TextInput type="date" value={hold.dual.expiry} onChange={(event) => patchHold(hold.id, { dual: { ...hold.dual!, expiry: event.target.value } })} />
                  </Field>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="年化收益率 %">
                    <TextInput inputMode="decimal" value={hold.dual.apr} onChange={(event) => patchHold(hold.id, { dual: { ...hold.dual!, apr: event.target.value } })} />
                  </Field>
                  <Field label="实际收益率 %" hint="到期前留空则收益额按 0。到期结算必须填写，否则不归类。">
                    <TextInput inputMode="decimal" value={hold.dual.actual} onChange={(event) => patchHold(hold.id, { dual: { ...hold.dual!, actual: event.target.value, actualKind: event.target.value.trim() ? "rate" : "" } })} />
                  </Field>
                </div>
                <Field label="所在平台">
                  <TextInput value={hold.dual.platform} onChange={(event) => patchHold(hold.id, { dual: { ...hold.dual!, platform: event.target.value } })} />
                </Field>
                <Field label="方向（可选）" hint="只作备注，不改变市值。">
                  <SelectInput value={hold.dual.direction} onChange={(event) => patchHold(hold.id, { dual: { ...hold.dual!, direction: event.target.value === "high-sell" ? "high-sell" : event.target.value === "low-buy" ? "low-buy" : "" } })}>
                    <option value="">不填</option>
                    <option value="low-buy">低买</option>
                    <option value="high-sell">高卖</option>
                  </SelectInput>
                </Field>
                <p className="text-sm tabular">实际收益额 {shown(dualValue(hold) ? money(dualValue(hold)!.profit, hold.cur) : "—", maskMoney)} · 市值 {shown(dualValue(hold) ? money(dualValue(hold)!.market, hold.cur) : "—", maskMoney)}</p>
                {phase?.phase === "settled" && phase.settlement ? (
                  <p className="text-sm leading-6">已归档，{phase.settlement.exercised ? "行权" : "未行权"}。16:00 价格 {phase.settlement.price}（{phase.settlement.via}）。归入{phase.settlement.section === "btc" ? "比特币" : "稳定币"} {phase.settlement.cur === "BTC" ? `${phase.settlement.qty} BTC` : money(Number(phase.settlement.qty), phase.settlement.cur)}。不再计入进行中的双币。</p>
                ) : null}
                {phase?.phase === "blocked" ? <p className="text-sm leading-6 text-clay">待结算：{phase.reasons.map((reason) => BLOCK_LABEL[reason]).join("、")}。缺的数字不会被猜成一个结果。</p> : null}
                <SettlementPriceField hold={hold} />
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
          {readonly ? null : <Button variant="danger" onClick={() => void removeHold(hold.settledFrom || hold.id)}>{hold.settledFrom || hold.dual?.settlement ? "删除归档和归入的那一笔" : "删除这笔记"}</Button>}
        </div>
      </aside>
    </div>
  );
}
