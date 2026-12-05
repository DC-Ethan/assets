import { useEffect, useState } from "react";
import { priceIsStale } from "../domain/money.ts";
import type { Cur } from "../domain/types.ts";
import { PlanProvider, usePlan, type AskOptions } from "../plan-context.tsx";
import { subscribeUpdate } from "../pwa.ts";
import { Button } from "./bits.tsx";
import { DataPage } from "./data.tsx";
import { Holdings } from "./holdings.tsx";
import { Overview } from "./overview.tsx";
import { Rebalance } from "./rebalance.tsx";

const NAV = [
  { id: "overview" as const, label: "总览" },
  { id: "holdings" as const, label: "持仓" },
  { id: "rebalance" as const, label: "调整" },
  { id: "data" as const, label: "数据" },
];

function Icon({ id }: { id: (typeof NAV)[number]["id"] }) {
  const cls = "mb-0.5 size-5";
  if (id === "overview") {
    return (
      <svg viewBox="0 0 24 24" className={cls} aria-hidden="true">
        <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" strokeWidth="1.8" />
        <path d="M12 4a8 8 0 0 1 6.5 12.5L12 12Z" fill="currentColor" />
      </svg>
    );
  }
  if (id === "holdings") {
    return (
      <svg viewBox="0 0 24 24" className={cls} aria-hidden="true">
        <rect x="4" y="5" width="16" height="3" rx="1" fill="currentColor" />
        <rect x="4" y="10.5" width="16" height="3" rx="1" fill="currentColor" opacity="0.7" />
        <rect x="4" y="16" width="10" height="3" rx="1" fill="currentColor" opacity="0.45" />
      </svg>
    );
  }
  if (id === "rebalance") {
    return (
      <svg viewBox="0 0 24 24" className={cls} aria-hidden="true">
        <path d="M4 16h6l-2 3M20 8h-6l2-3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M8 7h8M8 17h8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" className={cls} aria-hidden="true">
      <rect x="5" y="4" width="14" height="16" rx="2" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <path d="M8 9h8M8 13h8M8 17h5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function RateRow() {
  const { doc, editPlan } = usePlan();
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
      <label className="flex min-w-0 flex-1 items-center gap-2">
        <span className="shrink-0 text-cream/80">1 USD =</span>
        <input aria-label="美元兑人民币汇率" inputMode="decimal" value={doc.plan.rate} placeholder="汇率" className="h-9 w-full min-w-0 rounded-lg bg-white/10 px-2 text-base tabular text-cream outline-none placeholder:text-cream/50" onChange={(event) => editPlan((plan) => ({ ...plan, rate: event.target.value }))} />
        <span className="shrink-0 text-cream/80">CNY</span>
      </label>
      <button type="button" aria-pressed={doc.plan.rateAuto} className="min-h-9 shrink-0 rounded-full bg-white/10 px-3 text-xs" onClick={() => editPlan((plan) => ({ ...plan, rateAuto: !plan.rateAuto }))}>
        {doc.plan.rateAuto ? "随行情更新" : "汇率已锁定"}
      </button>
    </div>
  );
}

function Shell() {
  const { ready, loadError, doc, view, setView, setDisp, online, saveLabel, refresh, refreshing, refreshMsg, reminder, exportJson, snooze } = usePlan();
  const stale = doc.plan.holds.some((hold) => hold.priceMode === "auto") && priceIsStale(doc.plan.lastFetchAt);
  const [update, setUpdate] = useState<(() => Promise<void>) | null>(null);
  const [later, setLater] = useState(false);

  useEffect(() => subscribeUpdate(setUpdate), []);

  if (!ready) return <p className="px-5 py-10 text-sm text-muted">正在读取这台设备上的记录…</p>;
  if (loadError) return <p className="px-5 py-10 text-sm leading-6">无法读取本机数据。{loadError}</p>;

  return (
    <div className="mx-auto min-h-dvh max-w-lg">
      <header className="sticky top-0 z-20 bg-pine px-4 pb-3 text-cream pt-[max(0.75rem,env(safe-area-inset-top))]">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-xs text-cream/70">只存在这台设备</p>
            <h1 className="text-xl font-semibold">资产规划</h1>
          </div>
          <div role="radiogroup" aria-label="显示币种" className="grid grid-cols-2 rounded-full bg-white/10 p-1">
            {([["CNY", "人民币"], ["USD", "美元"]] as const).map(([cur, label]) => (
              <button key={cur} type="button" role="radio" aria-checked={doc.plan.disp === cur} className={doc.plan.disp === cur ? "min-h-9 rounded-full bg-cream px-3 text-sm text-pine" : "min-h-9 rounded-full px-3 text-sm text-cream/80"} onClick={() => setDisp(cur as Cur)}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <RateRow />
      </header>
      <main className="px-4 py-4 pb-[calc(5.75rem+env(safe-area-inset-bottom))]">
        <p className="mb-3 text-xs text-muted" aria-live="polite">{online ? "在线" : "离线"} · {saveLabel}{refreshMsg ? ` · ${refreshMsg}` : ""}</p>
        {update && !later ? (
          <div className="mb-3 rounded-2xl border border-line bg-card px-3 py-3">
            <p className="text-sm leading-6">发现新版本。点「更新」后会重新载入页面，这台设备上的持仓会保留。不点则继续用现在这个版本。</p>
            <div className="mt-2 flex gap-2">
              <Button size="sm" onClick={() => void update()}>更新</Button>
              <Button size="sm" variant="ghost" onClick={() => setLater(true)}>稍后</Button>
            </div>
          </div>
        ) : null}
        {online ? null : <p className="mb-3 rounded-2xl bg-clay/10 px-3 py-2 text-sm leading-6 text-clay">当前离线。可以查看和修改，价格要联网后才能更新。</p>}
        {online && stale ? (
          <div className="mb-3 flex items-center justify-between gap-3 rounded-2xl bg-gold/15 px-3 py-2">
            <p className="text-sm leading-6">{doc.plan.lastFetchAt ? "距离上次成功更新已超过 8 小时。" : "还没有成功更新过自动价格。"}</p>
            <Button size="sm" disabled={refreshing} onClick={() => void refresh(true)}>现在更新价格</Button>
          </div>
        ) : null}
        {reminder ? (
          <div className="mb-3 rounded-2xl border border-line bg-card px-3 py-3">
            <p className="text-sm leading-6">数据只在这台设备上。建议现在导出一份备份。</p>
            <div className="mt-2 flex gap-2">
              <Button size="sm" onClick={() => void exportJson()}>导出 JSON</Button>
              <Button size="sm" variant="ghost" onClick={snooze}>三天后再说</Button>
            </div>
          </div>
        ) : null}
        {view === "overview" ? <Overview /> : null}
        {view === "holdings" ? <Holdings /> : null}
        {view === "rebalance" ? <Rebalance /> : null}
        {view === "data" ? <DataPage /> : null}
      </main>
      <nav className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-card" aria-label="主要">
        <div className="mx-auto grid max-w-lg grid-cols-4 pb-[env(safe-area-inset-bottom)]">
          {NAV.map((item) => (
            <button key={item.id} type="button" aria-current={view === item.id ? "page" : undefined} className={view === item.id ? "flex min-h-14 flex-col items-center justify-center text-sm font-medium text-pine" : "flex min-h-14 flex-col items-center justify-center text-sm text-muted"} onClick={() => setView(item.id)}>
              <Icon id={item.id} />
              {item.label}
            </button>
          ))}
        </div>
      </nav>
    </div>
  );
}

function AskDialog({ ask, onChoose }: { ask: AskOptions; onChoose: (choice: "confirm" | "alt" | "cancel") => void }) {
  return (
    <div className="fixed inset-0 z-50 bg-ink/40" role="presentation">
      <div role="dialog" aria-modal="true" aria-labelledby="ask-title" className="fixed top-1/2 left-1/2 z-50 w-[min(100%-2rem,24rem)] -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-card p-5 text-ink shadow-lg">
        <h2 id="ask-title" className="text-lg font-medium">{ask.title}</h2>
        <p className="mt-2 text-sm leading-6 text-muted">{ask.body}</p>
        <div className={`mt-5 grid gap-2 ${ask.altLabel ? "grid-cols-1" : "grid-cols-2"}`}>
          <Button variant="outline" onClick={() => onChoose("cancel")}>取消</Button>
          <Button variant={ask.danger ? "danger" : "default"} className={ask.danger ? "bg-clay text-cream" : ""} onClick={() => onChoose("confirm")}>{ask.confirmLabel}</Button>
          {ask.altLabel ? <Button variant="outline" onClick={() => onChoose("alt")}>{ask.altLabel}</Button> : null}
        </div>
      </div>
    </div>
  );
}

export function App() {
  const [ask, setAsk] = useState<AskOptions | null>(null);
  const resolver = useState<{ current: ((choice: "confirm" | "alt" | "cancel") => void) | null }>(() => ({ current: null }))[0];

  function request(options: AskOptions) {
    return new Promise<"confirm" | "alt" | "cancel">((resolve) => {
      resolver.current = resolve;
      setAsk(options);
    });
  }

  return (
    <PlanProvider ask={request}>
      <Shell />
      {ask ? (
        <AskDialog
          ask={ask}
          onChoose={(choice) => {
            setAsk(null);
            resolver.current?.(choice);
            resolver.current = null;
          }}
        />
      ) : null}
    </PlanProvider>
  );
}
