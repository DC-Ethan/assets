import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { applyDemo } from "./domain/demo.ts";
import { insuranceTotals, type InsuranceTotals } from "./domain/insurance.ts";
import { exportCsv, exportDoc, mergeBackup, parseBackupText } from "./domain/io.ts";
import { adjustHolding, deleteLedgerEntry, editLedgerEntry, logQtyEdit, transferHoldings, type AdjustInput, type TransferInput } from "./domain/ledger.ts";
import { localDate } from "./domain/money.ts";
import { addCategory, addHolding, addPolicy, clearHoldings, createId, emptyDoc, ensureCategory, patchCategory, patchHolding, patchPolicy, removeCategory, removeHolding, removePolicy, syncPrincipals } from "./domain/plan.ts";
import { bookNeedsRefresh, priceIsStale } from "./prices.ts";
import { portfolioReturns, setYearStartTotal, upsertSnapshotItem, type ReturnReport } from "./domain/returns.ts";
import { summarize, type Summary } from "./domain/summary.ts";
import { BackupError } from "./domain/io.ts";
import type { Cat, Cur, Doc, Hold, Meta, Plan, Policy, Section } from "./domain/types.ts";
import { mergePriceResult, refreshPrices, withRefreshLock } from "./prices.ts";
import { idbGet, idbSet } from "./idb.ts";
import { loadMeta, loadMigrated, saveEnvelope, saveMeta } from "./storage.ts";

export type ViewId = "overview" | "us" | "crypto" | "cash" | "insurance" | "other" | "rebalance" | "data";
export type HoldingTab = "holds" | "cats";

export interface AskOptions {
  title: string;
  body: string;
  confirmLabel: string;
  altLabel?: string;
  danger?: boolean;
}

type AskResult = "confirm" | "alt" | "cancel";

interface PlanApi {
  ready: boolean;
  loadError: string | null;
  saveLabel: string;
  doc: Doc;
  summary: Summary;
  view: ViewId;
  setView: (view: ViewId) => void;
  holdingTab: HoldingTab;
  setHoldingTab: (tab: HoldingTab) => void;
  online: boolean;
  refreshMsg: string;
  refreshFailures: { name: string; message: string }[];
  refreshing: boolean;
  importNote: string;
  meta: Meta;
  bgSync: string;
  catError: { id: string; message: string } | null;
  reminder: boolean;
  maskMoney: boolean;
  setMaskMoney: (value: boolean) => void;
  selectedId: string | null;
  openAsset: (id: string | null) => void;
  returns: ReturnReport;
  insurance: InsuranceTotals;
  editPlan: (recipe: (plan: Plan) => Plan) => void;
  setAsOf: (asOf: string) => void;
  setDisp: (cur: Cur) => void;
  patchHold: (id: string, patch: Partial<Hold>) => void;
  commitQty: (id: string, from: string, to: string) => void;
  adjust: (id: string, input: AdjustInput) => string | null;
  transfer: (input: TransferInput) => string | null;
  editEntry: (id: string, patch: { note?: string; at?: string }) => string | null;
  deleteEntry: (id: string, revert: boolean) => Promise<void>;
  addHold: () => void;
  addPosition: (section: Section) => void;
  removeHold: (id: string) => Promise<void>;
  addPol: () => void;
  patchPol: (id: string, patch: Partial<Policy>) => void;
  removePol: (id: string) => Promise<void>;
  patchSnapshot: (id: string, patch: { nativeValue?: string; costBasis?: string }) => void;
  setYearTotal: (total: string) => void;
  ensureCat: (name: string, cur: Cur) => void;
  patchCat: (id: string, patch: Partial<Cat>) => void;
  addCat: () => void;
  removeCat: (id: string) => Promise<void>;
  refresh: (force?: boolean) => Promise<void>;
  exportJson: () => Promise<void>;
  exportCsvFile: () => void;
  importText: (text: string) => Promise<void>;
  mergeText: (text: string) => Promise<void>;
  restoreDemo: () => Promise<void>;
  clearAll: () => Promise<void>;
  snooze: () => void;
  setCacheUrl: (url: string) => void;
  setBgSync: (state: string) => void;
}

const PlanContext = createContext<PlanApi | null>(null);

function download(name: string, text: string, mime: string): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function PlanProvider({ children, ask }: { children: ReactNode; ask: (options: AskOptions) => Promise<AskResult> }) {
  const [doc, setDoc] = useState<Doc>(() => emptyDoc());
  const [meta, setMeta] = useState<Meta>({});
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveLabel, setSaveLabel] = useState("读取中");
  const [view, setView] = useState<ViewId>("overview");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [holdingTab, setHoldingTab] = useState<HoldingTab>("holds");
  const [online, setOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine);
  const [refreshMsg, setRefreshMsg] = useState("");
  const [refreshFailures, setRefreshFailures] = useState<{ name: string; message: string }[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [importNote, setImportNote] = useState("");
  const [bgSync, setBgSyncState] = useState("unknown");
  const [catError, setCatError] = useState<{ id: string; message: string } | null>(null);
  const docRef = useRef(doc);
  const metaRef = useRef(meta);
  docRef.current = doc;
  metaRef.current = meta;

  const replaceDoc = useCallback((next: Doc) => {
    docRef.current = next;
    setDoc(next);
  }, []);

  const editPlan = useCallback(
    (recipe: (plan: Plan) => Plan) => {
      replaceDoc({ ...docRef.current, plan: recipe(docRef.current.plan) });
    },
    [replaceDoc],
  );

  const refresh = useCallback(
    async (force = false) => {
      if (!force && !bookNeedsRefresh(docRef.current.plan)) return;
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        setRefreshMsg("离线，未更新价格");
        return;
      }
      setRefreshing(true);
      setRefreshMsg("正在更新价格…");
      const run = async () => {
        const result = await refreshPrices(docRef.current, { cacheUrl: metaRef.current.priceCacheUrl?.trim() || null });
        const merged = mergePriceResult(docRef.current, result.doc);
        replaceDoc(merged);
        setRefreshMsg(result.message);
        setRefreshFailures(result.failed);
        await saveEnvelope(merged);
      };
      try {
        let locked = await withRefreshLock(run, (key) => idbGet(key), (key, value) => idbSet(key, value)).catch(async () => {
          await run();
          return { ok: true as const, value: undefined };
        });
        if (!locked.ok) {
          await new Promise((resolve) => window.setTimeout(resolve, 1200));
          locked = await withRefreshLock(run, (key) => idbGet(key), (key, value) => idbSet(key, value));
        }
        if (!locked.ok) setRefreshMsg("上一次更新还没结束，请稍后再试");
      } finally {
        setRefreshing(false);
      }
    },
    [replaceDoc],
  );

  useEffect(() => {
    let cancel = false;
    Promise.all([loadMigrated(), loadMeta()])
      .then(([loaded, storedMeta]) => {
        if (cancel) return;
        if (loaded) replaceDoc(loaded);
        setMeta(storedMeta);
        metaRef.current = storedMeta;
        setSaveLabel("已保存在这台设备");
        setReady(true);
      })
      .catch((error: unknown) => {
        if (cancel) return;
        setLoadError(error instanceof Error ? error.message : "无法读取本机数据");
        setReady(true);
      });
    return () => {
      cancel = true;
    };
  }, [replaceDoc]);

  useEffect(() => {
    if (!ready) return;
    const timer = window.setTimeout(() => {
      if (navigator.onLine && bookNeedsRefresh(docRef.current.plan)) void refresh(false);
    }, 60);
    return () => window.clearTimeout(timer);
  }, [ready, refresh]);

  useEffect(() => {
    const onLine = () => setOnline(navigator.onLine);
    const onVisible = () => {
      if (document.visibilityState === "visible" && navigator.onLine && bookNeedsRefresh(docRef.current.plan)) void refresh(false);
    };
    window.addEventListener("online", onLine);
    window.addEventListener("offline", onLine);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("online", onLine);
      window.removeEventListener("offline", onLine);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type !== "prices-updated") return;
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      loadMigrated().then((loaded) => {
        if (loaded) {
          replaceDoc(loaded);
          setRefreshMsg("价格已在后台更新");
        }
      });
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () => navigator.serviceWorker.removeEventListener("message", onMessage);
  }, [replaceDoc]);

  useEffect(() => {
    if (!ready) return;
    setSaveLabel("保存中");
    const snapshot = doc;
    const timer = window.setTimeout(() => {
      saveEnvelope(snapshot)
        .then(() => setSaveLabel("已保存在这台设备"))
        .catch(() => setSaveLabel("没能写入本机存储"));
    }, 300);
    return () => window.clearTimeout(timer);
  }, [doc, ready]);

  const updateMeta = useCallback((next: Meta) => {
    metaRef.current = next;
    setMeta(next);
    void saveMeta(next);
  }, []);

  const markExported = useCallback(() => {
    updateMeta({ ...metaRef.current, lastExportAt: new Date().toISOString(), snoozeUntil: undefined });
  }, [updateMeta]);

  const reminder = useMemo(() => {
    if (!(doc.plan.holds.length > 0 || doc.plan.cats.length > 0 || (doc.plan.policies ?? []).length > 0)) return false;
    if (meta.snoozeUntil && Date.parse(meta.snoozeUntil) > Date.now()) return false;
    return !meta.lastExportAt || Date.now() - Date.parse(meta.lastExportAt) > 7 * 24 * 60 * 60 * 1000;
  }, [doc.plan.holds.length, doc.plan.cats.length, doc.plan.policies, meta.lastExportAt, meta.snoozeUntil]);

  const summary = useMemo(() => summarize(doc.plan), [doc.plan]);
  const returns = useMemo(() => portfolioReturns(doc.plan), [doc.plan]);
  const insurance = useMemo(() => insuranceTotals(doc.plan.policies ?? []), [doc.plan.policies]);

  const api = useMemo<PlanApi>(
    () => ({
      ready,
      loadError,
      saveLabel,
      doc,
      summary,
      view,
      setView,
      holdingTab,
      setHoldingTab,
      online,
      refreshMsg,
      refreshFailures,
      refreshing,
      importNote,
      meta,
      bgSync,
      catError,
      reminder,
      maskMoney: !!meta.maskMoney,
      setMaskMoney: (value) => updateMeta({ ...metaRef.current, maskMoney: value }),
      selectedId,
      openAsset: setSelectedId,
      returns,
      insurance,
      editPlan,
      setAsOf: (asOf) => replaceDoc({ ...docRef.current, asOf }),
      setDisp: (cur) => editPlan((plan) => ({ ...plan, disp: cur })),
      patchHold: (id, patch) => editPlan((plan) => patchHolding(plan, id, patch)),
      commitQty: (id, from, to) => editPlan((plan) => syncPrincipals(logQtyEdit(plan, id, from, to, createId("log")).plan)),
      adjust: (id, input) => {
        const result = adjustHolding(docRef.current.plan, id, input, createId("log"));
        if (result.error) return result.error;
        replaceDoc({ ...docRef.current, plan: syncPrincipals(result.plan) });
        return null;
      },
      transfer: (input) => {
        const result = transferHoldings(docRef.current.plan, input, { outId: createId("log"), inId: createId("log"), pairId: createId("pair") });
        if (result.error) return result.error;
        replaceDoc({ ...docRef.current, plan: syncPrincipals(result.plan) });
        return null;
      },
      editEntry: (id, patch) => {
        const result = editLedgerEntry(docRef.current.plan, id, patch);
        if (result.error) return result.error;
        replaceDoc({ ...docRef.current, plan: result.plan });
        return null;
      },
      deleteEntry: async (id, revert) => {
        const result = deleteLedgerEntry(docRef.current.plan, id, revert);
        if (result.error) return;
        replaceDoc({ ...docRef.current, plan: result.plan });
      },
      addHold: () => {
        const id = createId("h");
        editPlan((plan) => addHolding(plan, id, "other").plan);
        setView("other");
        setSelectedId(id);
      },
      addPosition: (section) => {
        const id = createId("h");
        editPlan((plan) => addHolding(plan, id, section).plan);
        const viewFor: Partial<Record<Section, ViewId>> = { us: "us", btc: "crypto", dual: "crypto", stable: "crypto", cash: "cash", insurance: "insurance", other: "other" };
        setView(viewFor[section] ?? "other");
        setSelectedId(id);
      },
      addPol: () => {
        const id = createId("p");
        editPlan((plan) => addPolicy(plan, id).plan);
        setView("insurance");
      },
      patchPol: (id, patch) => editPlan((plan) => patchPolicy(plan, id, patch)),
      removePol: async (id) => {
        const ok = await ask({ title: "删除这张保单？", body: "只从这台设备上删除。不会影响其他板块。", confirmLabel: "删除", danger: true });
        if (ok === "confirm") editPlan((plan) => removePolicy(plan, id));
      },
      patchSnapshot: (id, patch) => editPlan((plan) => upsertSnapshotItem(plan, new Date().getFullYear(), id, patch)),
      setYearTotal: (total) => editPlan((plan) => setYearStartTotal(plan, new Date().getFullYear(), total)),
      removeHold: async (id) => {
        const ok = await ask({ title: "删除这只持仓？", body: "只从这台设备上删除。这只持仓的变更记录会一起删除。", confirmLabel: "删除", danger: true });
        if (ok === "confirm") editPlan((plan) => removeHolding(plan, id));
      },
      ensureCat: (name, cur) => editPlan((plan) => ensureCategory(plan, name, cur)),
      patchCat: (id, patch) => {
        const result = patchCategory(docRef.current.plan, id, patch);
        if (result.error) setCatError({ id, message: result.error });
        else {
          setCatError((current) => (current?.id === id ? null : current));
          replaceDoc({ ...docRef.current, plan: result.plan });
        }
      },
      addCat: () => {
        editPlan((plan) => addCategory(plan));
        setHoldingTab("cats");
        setView("rebalance");
      },
      removeCat: async (id) => {
        const ok = await ask({ title: "删除这个类别？", body: "类别里的持仓会变成未分类，持仓本身还在。变更记录仍留在各只持仓上。", confirmLabel: "删除类别", danger: true });
        if (ok === "confirm") editPlan((plan) => removeCategory(plan, id));
      },
      refresh,
      exportJson: async () => {
        download(`asset-plan-${localDate()}.json`, exportDoc(docRef.current), "application/json");
        markExported();
      },
      exportCsvFile: () => {
        download(`asset-plan-${localDate()}.csv`, exportCsv(docRef.current), "text/csv;charset=utf-8");
        markExported();
      },
      importText: async (text) => {
        try {
          const parsed = parseBackupText(text);
          const ok = await ask({
            title: "导入会覆盖这台设备上的数据",
            body: "这会整份替换本机的持仓、类别和变更记录，无法自动撤销。如果还没导出，请先取消。",
            confirmLabel: "覆盖并导入",
            danger: true,
          });
          if (ok !== "confirm") return;
          replaceDoc(parsed.doc);
          setImportNote(parsed.warnings.join(" "));
          if (priceIsStale(parsed.doc.plan.lastFetchAt) && navigator.onLine) void refresh(false);
        } catch (error) {
          setImportNote(error instanceof BackupError ? error.message : "无法识别的备份文件");
        }
      },
      mergeText: async (text) => {
        try {
          const raw = JSON.parse(text.replace(/^\uFEFF/, "")) as unknown;
          const merged = mergeBackup(docRef.current.plan, raw);
          const ok = await ask({
            title: "合并导入",
            body: `${merged.preview.lines.join("\n")}\n\n确认后按 id 合并。其他板块不会被覆盖。`,
            confirmLabel: "确认合并",
          });
          if (ok !== "confirm") return;
          replaceDoc({ ...docRef.current, plan: merged.plan });
          setImportNote(merged.preview.lines.join(" "));
        } catch (error) {
          setImportNote(error instanceof BackupError ? error.message : "无法识别的合并文件");
        }
      },
      restoreDemo: async () => {
        const hasData = docRef.current.plan.holds.length > 0 || docRef.current.plan.cats.length > 0 || (docRef.current.plan.policies ?? []).length > 0;
        if (hasData) {
          const ok = await ask({
            title: "恢复示例数据？",
            body: "会用虚构示例替换当前持仓、类别和变更记录。汇率和显示币种保留。示例不是你的资产。",
            confirmLabel: "替换成示例",
            danger: true,
          });
          if (ok !== "confirm") return;
        }
        const next = { ...docRef.current, plan: applyDemo(docRef.current.plan, docRef.current.asOf) };
        replaceDoc(next);
        setView("overview");
        if (navigator.onLine) void refresh(true);
      },
      clearAll: async () => {
        const ok = await ask({ title: "清空持仓和类别？", body: "持仓、类别和变更记录都会从这台设备清掉。建议先导出备份。", confirmLabel: "清空", danger: true });
        if (ok === "confirm") editPlan(clearHoldings);
      },
      snooze: () => updateMeta({ ...metaRef.current, snoozeUntil: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString() }),
      setCacheUrl: (url) => updateMeta({ ...metaRef.current, priceCacheUrl: url }),
      setBgSync: (state) => {
        setBgSyncState(state);
        updateMeta({ ...metaRef.current, bgSync: state });
      },
    }),
    [ready, loadError, saveLabel, doc, summary, returns, insurance, view, holdingTab, selectedId, online, refreshMsg, refreshFailures, refreshing, importNote, meta, bgSync, catError, reminder, editPlan, replaceDoc, refresh, ask, markExported, updateMeta],
  );

  return <PlanContext.Provider value={api}>{children}</PlanContext.Provider>;
}

export function usePlan(): PlanApi {
  const value = useContext(PlanContext);
  if (!value) throw new Error("usePlan 必须在 PlanProvider 内使用");
  return value;
}
