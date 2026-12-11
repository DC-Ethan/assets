import { useState } from "react";
import { curLabel, money } from "../domain/money.ts";
import { categoryValues } from "../domain/ledger.ts";
import type { LedgerEntry } from "../domain/types.ts";
import { usePlan } from "../plan-context.tsx";
import { Area, Button, Field, TextInput } from "./bits.tsx";

function verb(entry: LedgerEntry): string {
  if (entry.origin === "opening") return "期初";
  return entry.direction === "out" ? "卖出" : "增加";
}

function whenLabel(at: string): string {
  const [date, time] = at.split("T");
  if (!time) return date;
  return `${date} ${time.slice(0, 5)}`;
}

export function HistoryList({ entries, showHolding }: { entries: LedgerEntry[]; showHolding: boolean }) {
  const { doc, editEntry, deleteEntry } = usePlan();
  const [editing, setEditing] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [at, setAt] = useState("");
  const [message, setMessage] = useState("");

  function startEdit(entry: LedgerEntry) {
    setEditing(entry.id);
    setNote(entry.note);
    setAt(entry.at.length === 10 ? `${entry.at}T00:00` : entry.at);
    setMessage("");
  }

  async function remove(entry: LedgerEntry, revert: boolean) {
    const hold = doc.plan.holds.find((item) => item.id === entry.holdingId);
    const name = hold?.name || "这只持仓";
    const pair = entry.pairId ? "另一边的记录不会自动删除。" : "";
    const ok = window.confirm(
      revert
        ? `删除并回滚数量？\n会按这笔${entry.direction === "out" ? "卖出" : "增加"} ${entry.qty} 调整「${name}」现在的数量，并重算成本。最近一笔带成交单价的买入，会把这笔成本从总额里减回去。减仓、没填单价，或这笔之后还有别的变动，则单位成本保持不变。其他记录上的结余不会重算。${pair}`
        : `只删除这条记录？\n「${name}」的当前数量和成本价保持不变。${pair}`,
    );
    if (!ok) return;
    await deleteEntry(entry.id, revert);
  }

  if (entries.length === 0) {
    return <p className="rounded-2xl border border-dashed border-line px-4 py-6 text-sm leading-6 text-muted">还没有变更记录。用「调整持仓」记一笔之后，会出现在这里。</p>;
  }

  return (
    <ul className="space-y-2">
      {entries.map((entry) => {
        const hold = doc.plan.holds.find((item) => item.id === entry.holdingId);
        return (
          <li key={entry.id} className="rounded-2xl border border-line bg-card px-3 py-3">
            <div className="flex items-baseline justify-between gap-3">
              <p className="text-sm text-muted">{whenLabel(entry.at)}</p>
              <p className="text-sm tabular text-pine">结余 {entry.balance || "—"}</p>
            </div>
            <p className="mt-1 text-base font-medium tabular">
              {verb(entry)} {entry.qty}
              {entry.price ? <span className="ml-2 text-sm font-normal text-muted">@ {entry.price}</span> : null}
            </p>
            {showHolding ? <p className="mt-1 text-xs text-muted">{hold?.name || "已删除的持仓"}</p> : null}
            {entry.counter ? <p className="mt-1 text-xs tabular text-muted">对应 {entry.counter}</p> : null}
            {entry.note ? <p className="mt-1 text-sm leading-6">{entry.note}</p> : <p className="mt-1 text-xs text-muted">没有备注</p>}
            {editing === entry.id ? (
              <div className="mt-3 grid gap-2">
                <Field label="日期">
                  <TextInput type="datetime-local" value={at} onChange={(event) => setAt(event.target.value)} />
                </Field>
                <Field label="备注">
                  <Area value={note} onChange={(event) => setNote(event.target.value)} />
                </Field>
                <p className="text-xs leading-5 text-muted">只能改日期和备注。要改数量或成交单价，请删除并回滚后重新记一笔，成本才会跟着重算。</p>
                {message ? <p className="text-sm text-clay">{message}</p> : null}
                <div className="grid grid-cols-2 gap-2">
                  <Button variant="outline" onClick={() => setEditing(null)}>取消</Button>
                  <Button
                    onClick={() => {
                      const error = editEntry(entry.id, { note, at });
                      if (error) setMessage(error);
                      else setEditing(null);
                    }}
                  >
                    保存
                  </Button>
                </div>
              </div>
            ) : (
              <div className="mt-2 grid grid-cols-3 gap-2">
                <Button size="sm" variant="outline" onClick={() => startEdit(entry)}>改备注</Button>
                <Button size="sm" variant="ghost" onClick={() => void remove(entry, false)}>只删记录</Button>
                <Button size="sm" variant="danger" onClick={() => void remove(entry, true)}>回滚数量</Button>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function HistorySheet({ mode, id, onClose }: { mode: "hold" | "cat"; id: string; onClose: () => void }) {
  const { doc } = usePlan();
  const hold = doc.plan.holds.find((item) => item.id === id);
  const cat = doc.plan.cats.find((item) => item.id === id);
  const catName = mode === "cat" ? (cat?.name ?? "") : (hold?.cat ?? "");
  const entries =
    mode === "hold"
      ? doc.plan.log.filter((entry) => entry.holdingId === id).sort((a, b) => (a.at === b.at ? (a.id < b.id ? 1 : -1) : a.at < b.at ? 1 : -1))
      : doc.plan.log
          .filter((entry) => doc.plan.holds.some((item) => item.id === entry.holdingId && item.cat === catName))
          .sort((a, b) => (a.at === b.at ? (a.id < b.id ? 1 : -1) : a.at < b.at ? 1 : -1));
  const totals = categoryValues(doc.plan.holds, catName);
  const title = mode === "hold" ? hold?.name || "未命名持仓" : catName || "未命名类别";

  return (
    <div className="fixed inset-0 z-50 overflow-auto bg-paper">
      <div className="mx-auto min-h-dvh max-w-lg px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-8">
        <button type="button" className="min-h-11 text-sm text-pine" onClick={onClose}>
          返回
        </button>
        <h2 className="mt-2 text-xl font-semibold">{title}</h2>
        <p className="mt-1 text-sm leading-6 text-muted">{mode === "hold" ? "这只持仓的变更，新的在上面。" : "这个类别名下所有持仓的变更，新的在上面。合计按各自币种相加，不换算。"}</p>
        <div className="mt-3 rounded-2xl bg-pine px-4 py-4 text-cream">
          <p className="text-xs text-cream/75">{mode === "cat" ? "类别当前合计" : "当前数量"}</p>
          {mode === "hold" ? (
            <>
              <p className="mt-1 text-2xl font-semibold tabular">{hold?.qty || "—"}</p>
              {hold && hold.px.trim() ? <p className="mt-1 text-sm text-cream/80">市值 {money(Number(hold.qty) * Number(hold.px) || 0, hold.cur)}</p> : null}
            </>
          ) : totals.length === 0 ? (
            <p className="mt-1 text-lg">这个类别下还没有持仓</p>
          ) : (
            totals.map((row) => (
              <p key={row.cur} className="mt-1 text-2xl font-semibold tabular">
                {money(row.value, row.cur)}
                <span className="ml-2 text-sm font-normal text-cream/80">{curLabel(row.cur)}{row.pending ? ` · ${row.pending} 笔没有单价` : ""}</span>
              </p>
            ))
          )}
        </div>
        {mode === "cat" && catName ? (
          <p className="mt-2 text-xs leading-5 text-muted">持仓靠类别名字归到这里。同一类别里的几笔会加在一起。</p>
        ) : null}
        <div className="mt-4">
          <HistoryList entries={entries} showHolding={mode === "cat"} />
        </div>
      </div>
    </div>
  );
}
