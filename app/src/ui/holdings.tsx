import { useState } from "react";
import { previewCostSentence } from "../domain/cost.ts";
import { formatDec, parseDec } from "../domain/decimal.ts";
import { suggestCounter } from "../domain/ledger.ts";
import { formatWhen, localStamp, money } from "../domain/money.ts";
import { holdingValue } from "../domain/summary.ts";
import { rateOf } from "../domain/money.ts";
import type { Hold } from "../domain/types.ts";
import { usePlan } from "../plan-context.tsx";
import { Area, Button, Check, Field, Segmented, SelectInput, TextInput, Toggle } from "./bits.tsx";
import { HistorySheet } from "./history.tsx";

function AdjustForm({ holding, onClose }: { holding: Hold; onClose: () => void }) {
  const { adjust } = usePlan();
  const [direction, setDirection] = useState<"in" | "out">("out");
  const [qty, setQty] = useState("");
  const [price, setPrice] = useState("");
  const [note, setNote] = useState("");
  const [at, setAt] = useState(() => localStamp());
  const [error, setError] = useState("");
  const preview = previewCostSentence(holding, direction, qty, price);
  const balance = (() => {
    const base = parseDec(holding.qty) ?? 0n;
    const delta = parseDec(qty);
    if (delta == null || delta <= 0n) return null;
    const next = direction === "in" ? base + delta : base - delta;
    return formatDec(next);
  })();
  const counter = price.trim() ? suggestCounter(qty, price) : "";

  return (
    <form
      className="mt-3 grid gap-3 rounded-2xl bg-cream p-3"
      onSubmit={(event) => {
        event.preventDefault();
        const message = adjust(holding.id, { direction, qty, price, note, at });
        if (message) setError(message);
        else onClose();
      }}
    >
      <Segmented label="增加或减少" value={direction} onChange={setDirection} options={[{ value: "in", label: "增加" }, { value: "out", label: "减少" }]} />
      <Field label="数量">
        <TextInput inputMode="decimal" value={qty} placeholder="5000" onChange={(event) => setQty(event.target.value)} />
      </Field>
      <Field label="单价 / 汇率" hint="可以不填。填了就按加权平均重算成本价，不会改现价。留空则成本价不变。">
        <TextInput inputMode="decimal" value={price} placeholder="80" onChange={(event) => setPrice(event.target.value)} />
      </Field>
      <Field label="日期">
        <TextInput type="datetime-local" value={at} onChange={(event) => setAt(event.target.value)} />
      </Field>
      <Field label="备注" hint="自己写。留空也可以，之后还能改。">
        <Area value={note} placeholder="例如：出金" onChange={(event) => setNote(event.target.value)} />
      </Field>
      <p className="text-sm leading-6 text-muted">
        {balance == null ? "填好数量后，这里显示调整后的结余。" : `调整后数量 ${balance}`}
        {counter ? ` · 对应 ${counter}` : ""}
      </p>
      {preview ? <p className="text-sm tabular text-pine">{preview}</p> : null}
      {error ? <p className="text-sm text-clay">{error}</p> : null}
      <div className="grid grid-cols-2 gap-2">
        <Button variant="outline" onClick={onClose}>取消</Button>
        <Button type="submit">{direction === "out" ? "记下卖出" : "记下增加"}</Button>
      </div>
    </form>
  );
}

function HoldingCard({ holding, onHistory }: { holding: Hold; onHistory: () => void }) {
  const { doc, patchHold, commitQty, removeHold, ensureCat } = usePlan();
  const [qtyAtFocus, setQtyAtFocus] = useState(holding.qty);
  const [adjusting, setAdjusting] = useState(false);
  const value = holdingValue(holding, doc.plan.disp, rateOf(doc.plan.rate));
  const native =
    holding.name.trim() === "" && holding.qty.trim() === "" && holding.px.trim() === ""
      ? "—"
      : holding.inc === false
        ? "不计入"
        : value.pending
          ? "等待价格"
          : value.fxGap
            ? "缺汇率"
            : money(value.native, holding.cur);
  const changes = doc.plan.log.filter((entry) => entry.holdingId === holding.id).length;

  return (
    <article id={`hold-${holding.id}`} className="rounded-2xl border border-line bg-card p-4 shadow-sm">
      <div className="grid grid-cols-[1fr_auto] items-end gap-3">
        <Field label="名称">
          <TextInput value={holding.name} placeholder="例如：示例标普ETF" onChange={(event) => patchHold(holding.id, { name: event.target.value })} />
        </Field>
        <p className={`pb-2 text-right text-sm tabular ${holding.priceStale ? "text-clay" : "text-pine"}`}>{native}</p>
      </div>
      {value.disp != null && holding.cur !== doc.plan.disp ? <p className="mt-1 text-right text-xs tabular text-muted">约合 {money(value.disp, doc.plan.disp)}</p> : null}
      <div className="mt-3 grid grid-cols-2 gap-3">
        <Field label="类别">
          <TextInput list="category-names" value={holding.cat} placeholder="选择或输入" onChange={(event) => patchHold(holding.id, { cat: event.target.value })} onBlur={() => ensureCat(holding.cat, holding.cur)} />
        </Field>
        <Field label="币种">
          <SelectInput value={holding.cur} onChange={(event) => patchHold(holding.id, { cur: event.target.value === "CNY" ? "CNY" : "USD" })}>
            <option value="USD">美元</option>
            <option value="CNY">人民币</option>
          </SelectInput>
        </Field>
        <Field label="数量">
          <TextInput
            inputMode="decimal"
            value={holding.qty}
            onFocus={() => setQtyAtFocus(holding.qty)}
            onChange={(event) => patchHold(holding.id, { qty: event.target.value })}
            onBlur={(event) => commitQty(holding.id, qtyAtFocus, event.target.value)}
          />
        </Field>
        <Field label="单价" hint={holding.priceMode === "auto" ? "自动计价时，成功刷新会覆盖单价" : undefined}>
          <TextInput inputMode="decimal" value={holding.px} onChange={(event) => patchHold(holding.id, { px: event.target.value })} />
        </Field>
      </div>
      <label className="mt-3 flex min-h-11 items-center gap-3 text-sm">
        <Check checked={holding.inc} onChange={(checked) => patchHold(holding.id, { inc: checked })} />
        计入总资产
      </label>
      <div className="mt-3">
        <Segmented
          label="计价方式"
          value={holding.priceMode}
          onChange={(mode) => patchHold(holding.id, { priceMode: mode })}
          options={[{ value: "manual", label: "手动" }, { value: "auto", label: "自动" }]}
        />
      </div>
      {holding.priceMode === "auto" ? (
        <div className="mt-3 grid gap-3">
          <Field label="行情来源" hint="稳定币、双币和保费请改回手动。手动单价不会被刷新覆盖。">
            <SelectInput value={holding.priceSource ?? ""} onChange={(event) => patchHold(holding.id, { priceSource: event.target.value === "equity" || event.target.value === "bitcoin" || event.target.value === "gold-cny-g" ? event.target.value : undefined })}>
              <option value="">请选择</option>
              <option value="equity">美股 / ETF 代码</option>
              <option value="bitcoin">比特币</option>
              <option value="gold-cny-g">黄金（人民币/克）</option>
            </SelectInput>
          </Field>
          {holding.priceSource === "equity" ? (
            <Field label="代码" hint="例如 VOO、SGOV。只填代码，不要填数量。">
              <TextInput value={holding.ticker ?? ""} autoCapitalize="characters" autoCorrect="off" spellCheck={false} placeholder="VOO" onChange={(event) => patchHold(holding.id, { ticker: event.target.value })} />
            </Field>
          ) : null}
        </div>
      ) : (
        <p className="mt-3 text-xs leading-5 text-muted">手动价格会一直保留。保费、双币和按 1 记账的稳定币用这个。</p>
      )}
      <div className="mt-3">
        <Field label="备注">
          <Area value={holding.note} onChange={(event) => patchHold(holding.id, { note: event.target.value })} />
        </Field>
      </div>
      <p className="mt-3 text-xs leading-5 text-muted">
        {holding.priceMode === "manual" ? "手动单价，不会被行情覆盖" : holding.quoteVia ? `${holding.quoteVia} · ${formatWhen(holding.lastPriceAt)}` : "还没有自动行情"}
        {holding.priceMode === "auto" && holding.priceStale && holding.priceError ? `。${holding.priceError}` : ""}
      </p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Button variant="outline" onClick={() => setAdjusting((open) => !open)}>调整持仓</Button>
        <Button variant="outline" onClick={onHistory}>变更记录{changes ? ` · ${changes}` : ""}</Button>
      </div>
      {adjusting ? <AdjustForm holding={holding} onClose={() => setAdjusting(false)} /> : null}
      <Button variant="danger" className="mt-2 w-full" onClick={() => void removeHold(holding.id)}>删除</Button>
    </article>
  );
}

function CategoryCard({ id, onHistory }: { id: string; onHistory: () => void }) {
  const { doc, summary, patchCat, removeCat, catError } = usePlan();
  const category = doc.plan.cats.find((item) => item.id === id);
  if (!category) return null;
  const row = summary.categories.find((item) => item.id === category.id);
  const error = catError?.id === category.id ? catError.message : "";
  return (
    <article className="rounded-2xl border border-line bg-card p-4 shadow-sm">
      <Field label="类别名称" hint={error || undefined}>
        <TextInput value={category.name} onChange={(event) => patchCat(category.id, { name: event.target.value })} />
      </Field>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <Field label="目标币种">
          <SelectInput value={category.cur} onChange={(event) => patchCat(category.id, { cur: event.target.value === "USD" ? "USD" : "CNY" })}>
            <option value="USD">美元</option>
            <option value="CNY">人民币</option>
          </SelectInput>
        </Field>
        {doc.plan.mode === "pct" ? (
          <Field label="目标比例 %" hint="占已计入总资产的百分比">
            <TextInput inputMode="decimal" value={category.pct} onChange={(event) => patchCat(category.id, { pct: event.target.value })} />
          </Field>
        ) : (
          <Field label="目标金额">
            <TextInput inputMode="decimal" value={category.amt} onChange={(event) => patchCat(category.id, { amt: event.target.value })} />
          </Field>
        )}
      </div>
      <div className="mt-4 grid gap-3">
        <label className="flex min-h-11 items-center justify-between gap-3 text-sm">
          <span>
            上限
            <span className="mt-0.5 block text-xs leading-5 text-muted">只在超过目标时计算可减金额，低于目标不要求补上。</span>
          </span>
          <Toggle label="上限" checked={category.cap} onChange={(checked) => patchCat(category.id, { cap: checked })} />
        </label>
        <label className="flex min-h-11 items-center justify-between gap-3 text-sm">
          <span>
            计入可投 VOO
            <span className="mt-0.5 block text-xs leading-5 text-muted">现值计入「可投 VOO 资金」。其他已超上限的类别，溢出也会加上。</span>
          </span>
          <Toggle label="计入可投 VOO" checked={row?.vooPool ?? false} onChange={(checked) => patchCat(category.id, { vooPool: checked })} />
        </label>
      </div>
      <Field label="备注" className="mt-3">
        <Area value={category.note} onChange={(event) => patchCat(category.id, { note: event.target.value })} />
      </Field>
      <p className="mt-3 text-sm leading-6 tabular text-muted">
        当前 {row?.current == null ? "—" : money(row.current, summary.disp)}
        {row?.share == null ? "" : ` · ${(row.share * 100).toFixed(1)}%`}
        {row?.hasTarget ? ` · 目标 ${row.target == null ? "—" : money(row.target, summary.disp)}` : ""}
      </p>
      <Button variant="outline" className="mt-3 w-full" onClick={onHistory}>类别变更记录</Button>
      <Button variant="danger" className="mt-2 w-full" onClick={() => void removeCat(category.id)}>删除类别</Button>
    </article>
  );
}

export function TransferSheet({ onClose }: { onClose: () => void }) {
  const { doc, transfer } = usePlan();
  const [fromId, setFromId] = useState(doc.plan.holds[0]?.id ?? "");
  const [toId, setToId] = useState(doc.plan.holds[1]?.id ?? doc.plan.holds[0]?.id ?? "");
  const [outQty, setOutQty] = useState("");
  const [rate, setRate] = useState("");
  const [inQty, setInQty] = useState("");
  const [inTouched, setInTouched] = useState(false);
  const [noteFrom, setNoteFrom] = useState("");
  const [noteTo, setNoteTo] = useState("");
  const [at, setAt] = useState(() => localStamp());
  const [error, setError] = useState("");

  function updateOut(value: string) {
    setOutQty(value);
    if (!inTouched) setInQty(suggestCounter(value, rate));
  }
  function updateRate(value: string) {
    setRate(value);
    if (!inTouched) setInQty(suggestCounter(outQty, value));
  }

  return (
    <div className="fixed inset-0 z-50 overflow-auto bg-paper">
      <form
        className="mx-auto min-h-dvh max-w-lg px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-8"
        onSubmit={(event) => {
          event.preventDefault();
          const message = transfer({ fromId, toId, outQty, inQty, rate, noteFrom, noteTo, at });
          if (message) setError(message);
          else onClose();
        }}
      >
        <button type="button" className="min-h-11 text-sm text-pine" onClick={onClose}>返回</button>
        <h2 className="mt-2 text-xl font-semibold">换汇 / 出金</h2>
        <p className="mt-1 text-sm leading-6 text-muted">一次记下两笔，各自有备注。记录仍然是两条，可以分开改、分开删。</p>
        <div className="mt-4 grid gap-3">
          <Field label="转出持仓">
            <SelectInput value={fromId} onChange={(event) => setFromId(event.target.value)}>
              {doc.plan.holds.map((hold) => <option key={hold.id} value={hold.id}>{hold.name || "未命名"} · {hold.cat || "未分类"}</option>)}
            </SelectInput>
          </Field>
          <Field label="转入持仓">
            <SelectInput value={toId} onChange={(event) => setToId(event.target.value)}>
              {doc.plan.holds.map((hold) => <option key={hold.id} value={hold.id}>{hold.name || "未命名"} · {hold.cat || "未分类"}</option>)}
            </SelectInput>
          </Field>
          <Field label="转出数量">
            <TextInput inputMode="decimal" value={outQty} placeholder="5000" onChange={(event) => updateOut(event.target.value)} />
          </Field>
          <Field label="汇率" hint="只记在两条流水上，不当成成交单价。两边的单位成本保持不变，总成本随数量变。">
            <TextInput inputMode="decimal" value={rate} placeholder="6.72" onChange={(event) => updateRate(event.target.value)} />
          </Field>
          <Field label="转入数量" hint="汇率变化时会先填一个乘积，你改过之后就不再覆盖。">
            <TextInput inputMode="decimal" value={inQty} placeholder="33600" onChange={(event) => { setInTouched(true); setInQty(event.target.value); }} />
          </Field>
          <Field label="日期">
            <TextInput type="datetime-local" value={at} onChange={(event) => setAt(event.target.value)} />
          </Field>
          <Field label="转出备注">
            <Area value={noteFrom} placeholder="例如：出金" onChange={(event) => setNoteFrom(event.target.value)} />
          </Field>
          <Field label="转入备注">
            <Area value={noteTo} placeholder="例如：入金" onChange={(event) => setNoteTo(event.target.value)} />
          </Field>
          {error ? <p className="text-sm text-clay">{error}</p> : null}
          <Button type="submit" size="block">记下两笔</Button>
        </div>
      </form>
    </div>
  );
}

export function CategoryEditor() {
  const { doc, addCat, editPlan } = usePlan();
  const [history, setHistory] = useState<{ mode: "hold" | "cat"; id: string } | null>(null);
  return (
    <div className="space-y-3">
      <Segmented label="目标方式" value={doc.plan.mode} onChange={(mode) => editPlan((plan) => ({ ...plan, mode }))} options={[{ value: "pct", label: "按比例" }, { value: "amt", label: "按金额" }]} />
      <p className="text-xs leading-5 text-muted">{doc.plan.mode === "pct" ? "目标是总资产的百分比。两种数字都会留下，切换时不会清掉。" : "目标金额使用各类别自己的币种，显示时换成当前币种。"}</p>
      <Button size="block" onClick={addCat}>添加类别</Button>
      {doc.plan.cats.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-line px-4 py-6 text-sm leading-6 text-muted">还没有类别。改名时，使用这个名字的持仓会一起改。</p>
      ) : (
        doc.plan.cats.map((cat) => <CategoryCard key={cat.id} id={cat.id} onHistory={() => setHistory({ mode: "cat", id: cat.id })} />)
      )}
      {history ? <HistorySheet mode={history.mode} id={history.id} onClose={() => setHistory(null)} /> : null}
    </div>
  );
}

export function Holdings() {
  const { doc, holdingTab, setHoldingTab, addHold, addCat, editPlan } = usePlan();
  const [history, setHistory] = useState<{ mode: "hold" | "cat"; id: string } | null>(null);
  const [transferOpen, setTransferOpen] = useState(false);

  return (
    <div>
      <Segmented label="持仓或类别" value={holdingTab} onChange={setHoldingTab} options={[{ value: "holds", label: "持仓" }, { value: "cats", label: "类别" }]} />
      {holdingTab === "holds" ? (
        <div className="mt-4 space-y-3">
          <Button size="block" onClick={addHold}>添加持仓</Button>
          <Button size="block" variant="outline" disabled={doc.plan.holds.length < 2} onClick={() => setTransferOpen(true)}>换汇 / 出金</Button>
          <datalist id="category-names">
            {doc.plan.cats.map((cat) => <option key={cat.id} value={cat.name} />)}
          </datalist>
          {doc.plan.holds.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-line px-4 py-6 text-sm leading-6 text-muted">还没有持仓。添加后，数量和单价一改，总资产会马上重算。直接改数量也会留下一条没有备注的记录。</p>
          ) : (
            doc.plan.holds.map((hold) => <HoldingCard key={hold.id} holding={hold} onHistory={() => setHistory({ mode: "hold", id: hold.id })} />)
          )}
        </div>
      ) : (
        <div className="mt-4 space-y-3">
          <Segmented label="目标方式" value={doc.plan.mode} onChange={(mode) => editPlan((plan) => ({ ...plan, mode }))} options={[{ value: "pct", label: "按比例" }, { value: "amt", label: "按金额" }]} />
          <p className="text-xs leading-5 text-muted">{doc.plan.mode === "pct" ? "目标是总资产的百分比。两种数字都会留下，切换时不会清掉。" : "目标金额使用各类别自己的币种，显示时换成当前币种。"}</p>
          <Button size="block" onClick={addCat}>添加类别</Button>
          {doc.plan.cats.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-line px-4 py-6 text-sm leading-6 text-muted">还没有类别。改名时，使用这个名字的持仓会一起改。</p>
          ) : (
            doc.plan.cats.map((cat) => <CategoryCard key={cat.id} id={cat.id} onHistory={() => setHistory({ mode: "cat", id: cat.id })} />)
          )}
        </div>
      )}
      {history ? <HistorySheet mode={history.mode} id={history.id} onClose={() => setHistory(null)} /> : null}
      {transferOpen ? <TransferSheet onClose={() => setTransferOpen(false)} /> : null}
    </div>
  );
}
