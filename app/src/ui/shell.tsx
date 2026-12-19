import { useEffect, useState } from "react";
import { encodeShare, loadShare, shareHref } from "../domain/share.ts";
import { bookNeedsRefresh, priceIsStale } from "../prices.ts";
import type { Cur, Doc } from "../domain/types.ts";
import { PlanProvider, usePlan, type AskOptions, type ViewId } from "../plan-context.tsx";
import { subscribeUpdate } from "../pwa.ts";
import { AssetDrawer } from "./drawer.tsx";
import { Button } from "./bits.tsx";
import { CashPage, CryptoPage, OtherPage, UsPage } from "./positions.tsx";
import { DataPage } from "./data.tsx";
import { InsurancePage } from "./insurance.tsx";
import { Overview } from "./overview.tsx";
import { Rebalance } from "./rebalance.tsx";
import { EyeButton } from "./show.tsx";

const NAV: { id: ViewId; label: string; mobile?: boolean }[] = [
  { id: "overview", label: "总览", mobile: true },
  { id: "us", label: "美股", mobile: true },
  { id: "crypto", label: "加密", mobile: true },
  { id: "cash", label: "现金", mobile: true },
  { id: "insurance", label: "港险" },
  { id: "other", label: "其他" },
  { id: "rebalance", label: "配置" },
  { id: "data", label: "数据" },
];

function NavIcon({ id }: { id: ViewId }) {
  const cls = "size-5";
  if (id === "overview") {
    return (
      <svg viewBox="0 0 24 24" className={cls} aria-hidden="true">
        <rect x="4" y="4" width="7" height="7" rx="1.5" fill="currentColor" />
        <rect x="13" y="4" width="7" height="7" rx="1.5" fill="currentColor" opacity="0.45" />
        <rect x="4" y="13" width="7" height="7" rx="1.5" fill="currentColor" opacity="0.45" />
        <rect x="13" y="13" width="7" height="7" rx="1.5" fill="currentColor" opacity="0.7" />
      </svg>
    );
  }
  if (id === "us") {
    return (
      <svg viewBox="0 0 24 24" className={cls} aria-hidden="true">
        <path d="M4 16l5-6 4 3 7-8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (id === "crypto") {
    return (
      <svg viewBox="0 0 24 24" className={cls} aria-hidden="true">
        <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" strokeWidth="1.8" />
        <path d="M9 8.5h4.2a2 2 0 0 1 0 4H9m0 0h4.6a2 2 0 0 1 0 4H9M10 7v10" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    );
  }
  if (id === "cash") {
    return (
      <svg viewBox="0 0 24 24" className={cls} aria-hidden="true">
        <rect x="3" y="6" width="18" height="12" rx="2" fill="none" stroke="currentColor" strokeWidth="1.8" />
        <circle cx="12" cy="12" r="2.2" fill="none" stroke="currentColor" strokeWidth="1.6" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" className={cls} aria-hidden="true">
      <path d="M5 7h14M5 12h14M5 17h10" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function RateRow() {
  const { doc, editPlan, readonly } = usePlan();
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <label className="flex min-w-0 items-center gap-2">
        <span className="shrink-0 text-muted">1 USD =</span>
        <input aria-label="美元兑人民币汇率" inputMode="decimal" readOnly={readonly} value={doc.plan.rate} placeholder="汇率" className="h-9 w-24 rounded-lg border border-line bg-white px-2 text-base tabular text-ink outline-none" onChange={(event) => editPlan((plan) => ({ ...plan, rate: event.target.value }))} />
        <span className="shrink-0 text-muted">CNY</span>
      </label>
      <button type="button" aria-pressed={doc.plan.rateAuto} disabled={readonly} className="min-h-9 rounded-full bg-white px-3 text-xs text-ink shadow-sm disabled:opacity-60" onClick={() => editPlan((plan) => ({ ...plan, rateAuto: !plan.rateAuto }))}>
        {doc.plan.rateAuto ? "随行情更新" : "汇率已锁定"}
      </button>
    </div>
  );
}

function ShareDialog({ onClose }: { onClose: () => void }) {
  const { doc } = usePlan();
  const [url, setUrl] = useState("");
  const [note, setNote] = useState("正在生成链接…");
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let cancel = false;
    void encodeShare(doc)
      .then((fragment) => {
        if (cancel) return;
        setUrl(shareHref(location.href, fragment));
        setNote("");
      })
      .catch((error: unknown) => {
        if (!cancel) setNote(error instanceof Error ? error.message : "没能生成链接。");
      });
    return () => {
      cancel = true;
    };
    // Snapshot the book open in this dialog. Later price ticks must not cancel the link.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="fixed inset-0 z-50 bg-ink/40" role="presentation">
      <div role="dialog" aria-modal="true" aria-labelledby="share-title" className="fixed top-1/2 left-1/2 z-50 max-h-[80dvh] w-[min(100%-2rem,32rem)] -translate-x-1/2 -translate-y-1/2 overflow-auto rounded-2xl bg-card p-5 text-ink shadow-lg">
        <h2 id="share-title" className="text-lg font-medium">分享只读快照</h2>
        <p className="mt-2 text-sm leading-6 text-muted">
          分享的是现在这份账本。对方打开链接能看到实际数字，不能修改，也不会改写对方设备上已有的账本。之后你在这台设备上再改持仓，这份链接不会跟着变。链接里就是这些数字，不要发给不该看的人。里面没有同步令牌或同步密码。
        </p>
        <label className="mt-4 grid gap-1 text-sm">
          <span className="text-muted">分享链接</span>
          <input readOnly aria-label="分享链接" value={url} className="h-11 w-full rounded-xl border border-line bg-paper px-3 text-xs text-ink" onFocus={(event) => event.currentTarget.select()} />
        </label>
        {note ? <p className="mt-2 text-sm text-muted">{note}</p> : null}
        {copied ? <p className="mt-2 text-sm text-pine">已复制。</p> : null}
        <div className="mt-5 grid grid-cols-2 gap-2">
          <Button variant="outline" onClick={onClose}>关闭</Button>
          <Button
            disabled={!url}
            onClick={() => {
              const done = () => setCopied(true);
              if (navigator.clipboard?.writeText) {
                void navigator.clipboard.writeText(url).then(done).catch(() => setNote("没有写入剪贴板。请选中上面的链接复制。"));
              } else setNote("请选中上面的链接复制。");
            }}
          >
            复制链接
          </Button>
        </div>
      </div>
    </div>
  );
}

function Shell() {
  const { ready, loadError, doc, view, setView, setDisp, online, saveLabel, refresh, refreshing, refreshMsg, refreshFailures, reminder, exportJson, snooze, maskMoney, setMaskMoney, selectedId, openAsset, syncConfigured, readonly } = usePlan();
  const [sharing, setSharing] = useState(false);
  const stale = bookNeedsRefresh(doc.plan);
  const place = readonly ? "只读快照" : syncConfigured ? "密文可同步到私有仓库" : "只存在这台设备";
  const [update, setUpdate] = useState<(() => Promise<void>) | null>(null);
  const [later, setLater] = useState(false);
  const [more, setMore] = useState(false);
  useEffect(() => setMore(false), [view]);
  const moreActive = !NAV.find((item) => item.mobile && item.id === view);

  useEffect(() => subscribeUpdate(setUpdate), []);

  if (!ready) return <p className="px-5 py-10 text-sm text-muted">正在读取这台设备上的记录…</p>;
  if (loadError) return <p className="px-5 py-10 text-sm leading-6">无法读取本机数据。{loadError}</p>;

  return (
    <div className="min-h-dvh bg-paper lg:grid lg:grid-cols-[220px_minmax(0,1fr)]">
      <aside className="hidden border-r border-line bg-white lg:flex lg:min-h-dvh lg:flex-col lg:px-3 lg:py-5">
        <div className="px-3">
          <p className="text-xs text-muted">{place}</p>
          <p className="text-lg font-semibold">资产规划</p>
        </div>
        <nav className="mt-6 grid gap-1" aria-label="主要">
          {NAV.map((item) => (
            <button key={item.id} type="button" aria-current={view === item.id ? "page" : undefined} className={view === item.id ? "flex min-h-11 items-center gap-3 rounded-xl bg-ink px-3 text-sm font-medium text-white" : "flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm text-ink hover:bg-paper"} onClick={() => setView(item.id)}>
              <NavIcon id={item.id} />
              {item.label}
            </button>
          ))}
        </nav>
        <p className="mt-auto px-3 pt-6 text-xs leading-5 text-muted">{online ? "在线" : "离线"} · {saveLabel}</p>
      </aside>
      <div className="min-w-0">
        <header className="sticky top-0 z-20 border-b border-line/80 bg-paper/95 px-4 py-3 backdrop-blur lg:px-8 pt-[max(0.75rem,env(safe-area-inset-top))]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="lg:hidden">
              <p className="text-xs text-muted">{place}</p>
              <h1 className="text-lg font-semibold">资产规划</h1>
            </div>
            <h1 className="hidden text-lg font-semibold lg:block">{NAV.find((item) => item.id === view)?.label}</h1>
            <div className="flex items-center gap-2">
              <div role="radiogroup" aria-label="显示币种" className="grid grid-cols-2 rounded-full bg-white p-1 shadow-sm">
                {([["CNY", "人民币"], ["USD", "美元"]] as const).map(([cur, label]) => (
                  <button key={cur} type="button" role="radio" aria-checked={doc.plan.disp === cur} className={doc.plan.disp === cur ? "min-h-9 rounded-full bg-pine px-3 text-sm text-white" : "min-h-9 rounded-full px-3 text-sm text-muted"} onClick={() => setDisp(cur as Cur)}>
                    {label}
                  </button>
                ))}
              </div>
              {readonly ? null : <button type="button" className="min-h-10 rounded-full bg-white px-3 text-sm text-ink shadow-sm" onClick={() => setSharing(true)}>分享</button>}
              {readonly ? null : <EyeButton masked={maskMoney} onToggle={() => setMaskMoney(!maskMoney)} />}
            </div>
          </div>
          <div className="mt-3">
            <RateRow />
          </div>
        </header>
        <main className="px-4 py-4 pb-[calc(5.5rem+env(safe-area-inset-bottom))] lg:px-8 lg:pb-10">
          <p className="mb-3 text-xs text-muted" aria-live="polite">{online ? "在线" : "离线"} · {saveLabel}</p>
          {readonly ? <p className="mb-3 rounded-2xl bg-gold/10 px-3 py-2 text-sm leading-6">这是一份只读快照。数字是分享当时的持仓，可以看到实际金额。不能修改，也不会写入这台设备上的账本。之后对方再改自己的持仓，这里不会跟着变。</p> : null}
          {refreshFailures.length > 0 ? (
            <details className="mb-3 rounded-2xl bg-gold/10 px-3 py-2 text-sm">
              <summary className="cursor-pointer">{refreshMsg || `${refreshFailures.length} 项价格没有更新`}</summary>
              <ul className="mt-2 space-y-1 text-xs leading-5">
                {refreshFailures.map((item) => (
                  <li key={item.name}>{item.name}：{item.message}</li>
                ))}
              </ul>
            </details>
          ) : refreshMsg ? <p className="mb-3 text-xs text-muted">{refreshMsg}</p> : null}
          {update && !later ? (
            <div className="card mb-3 px-4 py-3">
              <p className="text-sm leading-6">发现新版本。点「更新」后会重新载入页面，这台设备上的持仓会保留。不点则继续用现在这个版本。</p>
              <div className="mt-2 flex gap-2">
                <Button size="sm" onClick={() => void update()}>更新</Button>
                <Button size="sm" variant="ghost" onClick={() => setLater(true)}>稍后</Button>
              </div>
            </div>
          ) : null}
          {online ? null : <p className="mb-3 rounded-2xl bg-gold/10 px-3 py-2 text-sm leading-6">当前离线。可以查看和修改，价格要联网后才能更新。</p>}
          {!readonly && online && stale ? (
            <div className="mb-3 flex items-center justify-between gap-3 rounded-2xl bg-gold/10 px-3 py-2">
              <p className="text-sm leading-6">{!doc.plan.lastFetchAt ? "还没有成功更新过自动价格。" : priceIsStale(doc.plan.lastFetchAt) ? "距离上次成功更新已超过 8 小时。" : "有到期双币还缺行权日 16:00 的比特币价格。"}</p>
              <Button size="sm" disabled={refreshing} onClick={() => void refresh(true)}>现在更新价格</Button>
            </div>
          ) : null}
          {reminder ? (
            <div className="card mb-3 px-4 py-3">
              <p className="text-sm leading-6">{syncConfigured ? "私有仓库里只有密文。建议仍定期导出一份 JSON。" : "数据只在这台设备上。建议现在导出一份备份。"}</p>
              <div className="mt-2 flex gap-2">
                <Button size="sm" onClick={() => void exportJson()}>导出 JSON</Button>
                <Button size="sm" variant="ghost" onClick={snooze}>三天后再说</Button>
              </div>
            </div>
          ) : null}
          {view === "overview" ? <Overview /> : null}
          {view === "us" ? <UsPage /> : null}
          {view === "crypto" ? <CryptoPage /> : null}
          {view === "cash" ? <CashPage /> : null}
          {view === "insurance" ? <InsurancePage /> : null}
          {view === "other" ? <OtherPage /> : null}
          {view === "rebalance" ? <Rebalance /> : null}
          {view === "data" ? <DataPage /> : null}
        </main>
      </div>
      <nav className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-white lg:hidden" aria-label="主要">
        <div className="grid grid-cols-5 pb-[env(safe-area-inset-bottom)]">
          {NAV.filter((item) => item.mobile).map((item) => (
            <button key={item.id} type="button" aria-current={view === item.id ? "page" : undefined} className={view === item.id ? "flex min-h-14 flex-col items-center justify-center text-xs font-medium text-pine" : "flex min-h-14 flex-col items-center justify-center text-xs text-muted"} onClick={() => { setMore(false); setView(item.id); }}>
              <NavIcon id={item.id} />
              {item.label}
            </button>
          ))}
          <button type="button" aria-expanded={more} className={moreActive ? "flex min-h-14 flex-col items-center justify-center text-xs font-medium text-pine" : "flex min-h-14 flex-col items-center justify-center text-xs text-muted"} onClick={() => setMore((open) => !open)}>
            <NavIcon id="data" />
            更多
          </button>
        </div>
      </nav>
      {more ? (
        <div className="fixed inset-0 z-30 lg:hidden" role="presentation">
          <button type="button" aria-label="关闭菜单" className="absolute inset-0 bg-ink/30" onClick={() => setMore(false)} />
          <div className="absolute inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] rounded-t-3xl bg-white px-4 pt-4 pb-4 shadow-lg">
            <p className="px-1 text-xs text-muted">更多</p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {NAV.filter((item) => !item.mobile).map((item) => (
                <button key={item.id} type="button" className={view === item.id ? "min-h-12 rounded-2xl bg-ink text-sm font-medium text-white" : "min-h-12 rounded-2xl bg-paper text-sm"} onClick={() => { setView(item.id); setMore(false); }}>
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : null}
      {selectedId ? <AssetDrawer id={selectedId} onClose={() => openAsset(null)} /> : null}
      {sharing ? <ShareDialog onClose={() => setSharing(false)} /> : null}
    </div>
  );
}

function AskDialog({ ask, onChoose }: { ask: AskOptions; onChoose: (choice: "confirm" | "alt" | "cancel") => void }) {
  return (
    <div className="fixed inset-0 z-50 bg-ink/40" role="presentation">
      <div role="dialog" aria-modal="true" aria-labelledby="ask-title" className="fixed top-1/2 left-1/2 z-50 max-h-[80dvh] w-[min(100%-2rem,28rem)] -translate-x-1/2 -translate-y-1/2 overflow-auto rounded-2xl bg-card p-5 text-ink shadow-lg">
        <h2 id="ask-title" className="text-lg font-medium">{ask.title}</h2>
        <p className="mt-2 text-sm leading-6 whitespace-pre-line text-muted">{ask.body}</p>
        <div className={`mt-5 grid gap-2 ${ask.altLabel ? "grid-cols-1" : "grid-cols-2"}`}>
          <Button variant="outline" className="w-full whitespace-normal" onClick={() => onChoose("cancel")}>取消</Button>
          <Button variant={ask.danger ? "danger" : "default"} className={`w-full whitespace-normal ${ask.danger ? "bg-clay text-white" : ""}`} onClick={() => onChoose("confirm")}>{ask.confirmLabel}</Button>
          {ask.altLabel ? <Button variant="outline" className="w-full whitespace-normal" onClick={() => onChoose("alt")}>{ask.altLabel}</Button> : null}
        </div>
      </div>
    </div>
  );
}

export function App() {
  const sharedHash = typeof location !== "undefined" && location.hash.startsWith("#share=");
  const [gate, setGate] = useState<"live" | "pending" | "bad" | Doc>(sharedHash ? "pending" : "live");
  const [ask, setAsk] = useState<AskOptions | null>(null);
  const resolver = useState<{ current: ((choice: "confirm" | "alt" | "cancel") => void) | null }>(() => ({ current: null }))[0];

  useEffect(() => {
    let cancel = false;
    const open = () => {
      if (!location.hash.startsWith("#share=")) return;
      setGate("pending");
      void loadShare(location.hash, {
        maskMoney: true,
        write() {
          throw new Error("分享链接不能写入账本");
        },
      })
        .then((session) => {
          if (!cancel) setGate(session ? session.doc : "bad");
        })
        .catch(() => {
          if (!cancel) setGate("bad");
        });
    };
    open();
    window.addEventListener("hashchange", open);
    return () => {
      cancel = true;
      window.removeEventListener("hashchange", open);
    };
  }, []);

  function request(options: AskOptions) {
    return new Promise<"confirm" | "alt" | "cancel">((resolve) => {
      resolver.current = resolve;
      setAsk(options);
    });
  }

  if (gate === "pending") return <p className="px-5 py-10 text-sm text-muted">正在打开分享…</p>;
  if (gate === "bad") {
    return (
      <section className="px-5 py-10">
        <h1 className="text-lg font-medium">无法打开这份分享</h1>
        <p className="mt-2 text-sm leading-6 text-muted">链接不完整或已损坏。没有写入这台设备上的账本。</p>
        <a className="mt-4 inline-flex min-h-11 items-center text-sm text-pine" href={location.pathname}>回到本机账本</a>
      </section>
    );
  }

  return (
    <PlanProvider ask={request} shared={gate === "live" ? null : gate}>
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
