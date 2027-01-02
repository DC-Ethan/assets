import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { setCashIncluded, setGroupIncluded, setSectionIncluded } from "./domain/count.ts";
import { applyDemo } from "./domain/demo.ts";
import { insuranceTotals, type InsuranceTotals } from "./domain/insurance.ts";
import { exportCsv, exportDoc, mergeBackup, parseBackupText } from "./domain/io.ts";
import { adjustHolding, deleteLedgerEntry, editLedgerEntry, logQtyEdit, transferHoldings, type AdjustInput, type TransferInput } from "./domain/ledger.ts";
import { localDate } from "./domain/money.ts";
import { applyDualSettlement, needsSettlementQuote, proceedsLabelsChanged, settlementAppeared, settlementInstant, type SettlementQuote } from "./domain/dual.ts";
import { applyFinishedQty, archiveCashCurrency, archiveGroup, archiveHolding, archiveSection, unarchiveHolding } from "./domain/archive.ts";
import { parseDec } from "./domain/decimal.ts";
import { addCategory, addHolding, addPolicy, clearHoldings, createId, emptyDoc, ensureCategory, migrateDoc, needsMigration, patchCategory, patchHolding, patchPolicy, removeCategory, removeHolding, removePolicy, syncPrincipals } from "./domain/plan.ts";
import { bitcoinNeedsOpenRefresh, bookNeedsRefresh, priceIsStale } from "./prices.ts";
import { rememberPage, parsePageRoute, type CryptoTab } from "./domain/route.ts";
import { fill2027YearStart, portfolioReturns, setYearStartTotal, upsertSnapshotItem, yearStart2027Appeared, type ReturnReport } from "./domain/returns.ts";
import { summarize, type Summary } from "./domain/summary.ts";
import { BackupError } from "./domain/io.ts";
import type { AssetGroup, AssetSection, Cat, Cur, Doc, Hold, Meta, Plan, Policy, Section } from "./domain/types.ts";
import { mergePriceResult, refreshPrices, withRefreshLock, type Quote } from "./prices.ts";
import { idbGet, idbSet } from "./idb.ts";
import { loadEnvelope, loadMeta, loadMigrated, saveEnvelope, saveMeta, savePreDualSettleBackup, savePreProceedsLabelBackup, savePreYearStartBackup, saveSyncBackup } from "./storage.ts";
import { SYNC_POLL_MS, syncBooks } from "./sync/engine.ts";
import { DEFAULT_SYNC_REPO, assertRepoTarget, fetchEncryptedBook, putEncryptedBook } from "./sync/github.ts";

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
  cryptoTab: CryptoTab;
  setCryptoTab: (tab: CryptoTab) => void;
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
  readonly: boolean;
  setGroupCounted: (group: AssetGroup, counted: boolean) => void;
  setSectionCounted: (section: AssetSection, counted: boolean) => void;
  setCashCounted: (cur: "USD" | "CNY", counted: boolean) => void;
  selectedId: string | null;
  openAsset: (id: string | null) => void;
  returns: ReturnReport;
  insurance: InsuranceTotals;
  editPlan: (recipe: (plan: Plan) => Plan) => void;
  setAsOf: (asOf: string) => void;
  setDisp: (cur: Cur) => void;
  patchHold: (id: string, patch: Partial<Hold>) => void;
  finishQty: (id: string, from: string, to: string) => void;
  archiveHold: (id: string) => void;
  unarchiveHold: (id: string) => void;
  archiveAssetGroup: (group: AssetGroup) => void;
  archiveAssetSection: (section: AssetSection) => void;
  archiveCashCur: (cur: "USD" | "CNY") => void;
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
  syncConfigured: boolean;
  syncNote: string;
  syncing: boolean;
  syncOwner: string;
  syncRepo: string;
  syncTokenSaved: boolean;
  syncPasswordSaved: boolean;
  syncNow: () => Promise<void>;
  saveSyncSettings: (input: { owner: string; repo: string; token: string; password: string }) => string | null;
  clearSyncSecrets: () => void;
}

let syncChain: Promise<void> = Promise.resolve();

function visibleMeta(meta: Meta): Meta {
  if (!meta.syncToken && !meta.syncPassword) return meta;
  const next = { ...meta };
  delete next.syncToken;
  delete next.syncPassword;
  return next;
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

export function PlanProvider({ children, ask, shared = null }: { children: ReactNode; ask: (options: AskOptions) => Promise<AskResult>; shared?: Doc | null }) {
  const readonly = shared != null;
  const [doc, setDoc] = useState<Doc>(() => shared ?? emptyDoc());
  const [meta, setMeta] = useState<Meta>({});
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveLabel, setSaveLabel] = useState("读取中");
  const initialPage = parsePageRoute(typeof location === "undefined" ? "" : location.hash);
  const [view, setViewState] = useState<ViewId>(initialPage.view);
  const [cryptoTab, setCryptoTabState] = useState<CryptoTab>(initialPage.crypto);
  const viewRef = useRef(initialPage.view);
  const cryptoRef = useRef(initialPage.crypto);
  const setView = useCallback((next: ViewId) => {
    const tab = next === "crypto" && viewRef.current === "crypto" ? cryptoRef.current : "btc";
    viewRef.current = next;
    cryptoRef.current = tab;
    setViewState(next);
    setCryptoTabState(tab);
    if (!readonly) rememberPage({ view: next, crypto: tab });
  }, [readonly]);
  const setCryptoTab = useCallback((tab: CryptoTab) => {
    cryptoRef.current = tab;
    setCryptoTabState(tab);
    if (!readonly && viewRef.current === "crypto") rememberPage({ view: "crypto", crypto: tab });
  }, [readonly]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const settleWatch = doc.plan.holds
    .filter((hold) => hold.section === "dual" && hold.dual)
    .map((hold) => `${hold.id}:${hold.dual?.expiry ?? ""}:${hold.dual?.fix?.price ?? ""}:${hold.dual?.settlement?.price ?? ""}`)
    .join("|");
  const [holdingTab, setHoldingTab] = useState<HoldingTab>("holds");
  const [online, setOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine);
  const [refreshMsg, setRefreshMsg] = useState("");
  const [refreshFailures, setRefreshFailures] = useState<{ name: string; message: string }[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [importNote, setImportNote] = useState("");
  const [bgSync, setBgSyncState] = useState("unknown");
  const [catError, setCatError] = useState<{ id: string; message: string } | null>(null);
  const [syncNote, setSyncNote] = useState("");
  const [syncing, setSyncing] = useState(false);
  const docRef = useRef(doc);
  const metaRef = useRef(meta);
  const savedAtRef = useRef(0);
  const editedAtRef = useRef(0);
  const pricesReadyRef = useRef(false);
  docRef.current = doc;
  metaRef.current = meta;

  const replaceDoc = useCallback((next: Doc, quotes: readonly SettlementQuote[] = [], spot: Quote | null = null, touchEdit = true) => {
    if (readonly) return;
    const settledPlan = applyDualSettlement(next.plan, quotes, new Date(), spot);
    const prior = { doc: next, savedAt: savedAtRef.current || Date.now(), editedAt: editedAtRef.current || undefined };
    if (settlementAppeared(next.plan, settledPlan)) void savePreDualSettleBackup(prior);
    if (proceedsLabelsChanged(next.plan, settledPlan)) void savePreProceedsLabelBackup(prior);
    const settled = settledPlan === next.plan ? next : { ...next, plan: settledPlan };
    const filledPlan = pricesReadyRef.current ? fill2027YearStart(settled.plan) : settled.plan;
    if (yearStart2027Appeared(settled.plan, filledPlan)) {
      void savePreYearStartBackup({ doc: settled, savedAt: savedAtRef.current || Date.now(), editedAt: editedAtRef.current || undefined });
    }
    const filled = filledPlan === settled.plan ? settled : { ...settled, plan: filledPlan };
    if (touchEdit || filled !== next) editedAtRef.current = Date.now();
    docRef.current = filled;
    setDoc(filled);
  }, [readonly]);

  const editPlan = useCallback(
    (recipe: (plan: Plan) => Plan) => {
      if (readonly) return;
      replaceDoc({ ...docRef.current, plan: recipe(docRef.current.plan) });
    },
    [readonly, replaceDoc],
  );

  const refresh = useCallback(
    async (force = false, bitcoinOnly = false) => {
      if (readonly) return;
      if (!force && !bitcoinOnly && !bookNeedsRefresh(docRef.current.plan)) {
        pricesReadyRef.current = true;
        replaceDoc(docRef.current, [], null, false);
        return;
      }
      if (bitcoinOnly && !bitcoinNeedsOpenRefresh(docRef.current.plan) && !docRef.current.plan.holds.some((hold) => needsSettlementQuote(hold, new Date()))) {
        pricesReadyRef.current = true;
        replaceDoc(docRef.current, [], null, false);
        return;
      }
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        setRefreshMsg("离线，未更新价格");
        pricesReadyRef.current = true;
        replaceDoc(docRef.current, [], null, false);
        return;
      }
      setRefreshing(true);
      setRefreshMsg("正在更新价格…");
      const run = async () => {
        const result = await refreshPrices(docRef.current, { cacheUrl: metaRef.current.priceCacheUrl?.trim() || null, bitcoinOnly });
        const merged = mergePriceResult(docRef.current, result.doc);
        replaceDoc(merged, result.dualFixes, result.bitcoin, false);
        setRefreshMsg(result.message);
        setRefreshFailures(result.failed);
        await saveEnvelope(docRef.current, editedAtRef.current);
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
        pricesReadyRef.current = true;
        replaceDoc(docRef.current, [], null, false);
        setRefreshing(false);
      }
    },
    [readonly, replaceDoc],
  );

  useEffect(() => {
    if (readonly) {
      setReady(true);
      setSaveLabel("只读快照");
      return;
    }
    let cancel = false;
    Promise.all([loadMigrated(), loadMeta(), loadEnvelope()])
      .then(([loaded, storedMeta, envelope]) => {
        if (cancel) return;
        if (envelope) {
          savedAtRef.current = envelope.savedAt;
          editedAtRef.current = envelope.editedAt && envelope.editedAt > 0 ? envelope.editedAt : 0;
        }
        if (loaded) replaceDoc(loaded, [], null, false);
        setMeta(storedMeta);
        metaRef.current = storedMeta;
        const plan = docRef.current.plan;
        const onlineNow = typeof navigator === "undefined" || navigator.onLine;
        const willRefresh = onlineNow && (bookNeedsRefresh(plan) || bitcoinNeedsOpenRefresh(plan) || plan.holds.some((hold) => needsSettlementQuote(hold, new Date())));
        if (!willRefresh) {
          pricesReadyRef.current = true;
          if (loaded) replaceDoc(docRef.current, [], null, false);
        }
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
  }, [readonly, replaceDoc]);

  useEffect(() => {
    if (!ready || readonly) return;
    const timer = window.setTimeout(() => {
      if (!navigator.onLine) {
        pricesReadyRef.current = true;
        replaceDoc(docRef.current, [], null, false);
        return;
      }
      if (bookNeedsRefresh(docRef.current.plan)) void refresh(false);
      else if (bitcoinNeedsOpenRefresh(docRef.current.plan)) void refresh(false, true);
      else {
        pricesReadyRef.current = true;
        replaceDoc(docRef.current, [], null, false);
      }
    }, 60);
    return () => window.clearTimeout(timer);
  }, [ready, readonly, refresh]);

  useEffect(() => {
    if (!ready || readonly) return;
    const pullIfDue = () => {
      if (!navigator.onLine) return;
      if (docRef.current.plan.holds.some((hold) => needsSettlementQuote(hold, new Date()))) void refresh(false);
    };
    pullIfDue();
    const interval = window.setInterval(pullIfDue, 30_000);
    const now = Date.now();
    let wait = 0;
    for (const hold of docRef.current.plan.holds) {
      if (hold.section !== "dual" || !hold.dual) continue;
      const at = settlementInstant(hold.dual.expiry);
      if (at == null || at <= now) continue;
      const delay = at - now + 1500;
      if (!wait || delay < wait) wait = delay;
    }
    const dueTimer = wait > 0 ? window.setTimeout(pullIfDue, wait) : 0;
    return () => {
      window.clearInterval(interval);
      if (dueTimer) window.clearTimeout(dueTimer);
    };
  }, [ready, readonly, refresh, settleWatch]);

  useEffect(() => {
    if (readonly) return;
    const onLine = () => setOnline(navigator.onLine);
    const onVisible = () => {
      if (document.visibilityState !== "visible" || !navigator.onLine) return;
      if (bookNeedsRefresh(docRef.current.plan)) void refresh(false);
      else if (bitcoinNeedsOpenRefresh(docRef.current.plan)) void refresh(false, true);
    };
    window.addEventListener("online", onLine);
    window.addEventListener("offline", onLine);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("online", onLine);
      window.removeEventListener("offline", onLine);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [readonly, refresh]);

  useEffect(() => {
    if (readonly || !("serviceWorker" in navigator)) return;
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type !== "prices-updated") return;
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      loadMigrated().then((loaded) => {
        if (loaded) {
          replaceDoc(loaded, [], null, false);
          setRefreshMsg("价格已在后台更新");
        }
      });
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () => navigator.serviceWorker.removeEventListener("message", onMessage);
  }, [readonly, replaceDoc]);

  useEffect(() => {
    if (!ready || readonly) return;
    setSaveLabel("保存中");
    const snapshot = doc;
    const timer = window.setTimeout(() => {
      saveEnvelope(snapshot, editedAtRef.current)
        .then((savedAt) => {
          savedAtRef.current = savedAt;
          setSaveLabel("已保存在这台设备");
        })
        .catch(() => setSaveLabel("没能写入本机存储"));
    }, 300);
    return () => window.clearTimeout(timer);
  }, [doc, ready, readonly]);

  const updateMeta = useCallback((next: Meta) => {
    if (readonly) return;
    metaRef.current = next;
    setMeta(next);
    void saveMeta(next);
  }, [readonly]);

  const runSync = useCallback((manual: boolean, stillCurrent?: () => boolean) => {
    const task = async () => {
      if (stillCurrent && !stillCurrent()) return;
      const current = metaRef.current;
      const owner = current.syncOwner?.trim() ?? "";
      const repo = current.syncRepo?.trim() || DEFAULT_SYNC_REPO;
      const token = current.syncToken ?? "";
      const password = current.syncPassword ?? "";
      if (!owner || !token || !password) {
        if (manual) setSyncNote("请先填写 GitHub 账号、私有仓库、访问令牌和同步密码。");
        return;
      }
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        setSyncNote("离线，没有比对私有仓库。");
        return;
      }
      if (manual) {
        setSyncing(true);
        setSyncNote("正在比对私有仓库…");
      }
      try {
        const base = current.syncBaseSha && current.syncBaseHash && current.syncBaseOwner === owner && current.syncBaseRepo === repo
          ? { sha: current.syncBaseSha, hash: current.syncBaseHash, userHash: current.syncBaseUserHash }
          : null;
        const result = await syncBooks({
          getLocal: () => ({ doc: docRef.current, savedAt: savedAtRef.current, editedAt: editedAtRef.current }),
          password,
          base,
          readRemote: () => fetchEncryptedBook({ owner, repo, token }),
          writeRemote: (text, sha) => putEncryptedBook({ owner, repo, token, text, sha }),
          backup: (envelope, replacedRemote) => saveSyncBackup(envelope, replacedRemote),
          stillCurrent,
        });
        if (stillCurrent && !stillCurrent()) return;
        if (result.type === "stale") return;
        if (result.type === "downloaded") {
          editedAtRef.current = result.editedAt;
          savedAtRef.current = result.savedAt;
          replaceDoc(needsMigration(result.doc) ? migrateDoc(result.doc) : result.doc, [], null, false);
        }
        if (result.type === "uploaded" || result.type === "downloaded" || result.type === "linked" || result.type === "noop") {
          const latest = metaRef.current;
          if ((latest.syncOwner?.trim() ?? "") === owner && (latest.syncRepo?.trim() || DEFAULT_SYNC_REPO) === repo && result.sha) {
            updateMeta({
              ...latest,
              syncBaseSha: result.sha,
              syncBaseHash: result.hash,
              syncBaseUserHash: result.userHash,
              syncBaseOwner: owner,
              syncBaseRepo: repo,
            });
          }
        }
        if (manual || result.type !== "noop") setSyncNote(result.message);
        else setSyncNote((currentNote) => currentNote === "正在比对私有仓库…" ? "已与私有仓库对齐。" : currentNote);
      } catch (error) {
        setSyncNote(error instanceof Error ? error.message : "同步没有完成，本机数据没有改。");
      } finally {
        if (manual) setSyncing(false);
      }
    };
    const job = syncChain.then(task, task);
    syncChain = job.then(
      () => undefined,
      () => undefined,
    );
    return job;
  }, [replaceDoc, updateMeta]);

  const saveSyncSettings = useCallback((input: { owner: string; repo: string; token: string; password: string }) => {
    const owner = input.owner.trim();
    const repo = input.repo.trim() || DEFAULT_SYNC_REPO;
    const prev = metaRef.current;
    const token = input.token.trim() || prev.syncToken || "";
    const password = input.password || prev.syncPassword || "";
    if (!owner) return "请填写 GitHub 账号。私有仓库要写在这个账号下面。";
    try {
      assertRepoTarget(owner, repo);
    } catch (error) {
      return error instanceof Error ? error.message : "仓库名无法识别。";
    }
    if (!token) return "请填写访问令牌。它只会留在这台浏览器里。";
    if (!password) return "请填写同步密码。它只会留在这台浏览器里。";
    const keepBase = prev.syncBaseOwner === owner && prev.syncBaseRepo === repo;
    updateMeta({
      ...prev,
      syncOwner: owner,
      syncRepo: repo,
      syncToken: token,
      syncPassword: password,
      syncBaseSha: keepBase ? prev.syncBaseSha : undefined,
      syncBaseHash: keepBase ? prev.syncBaseHash : undefined,
      syncBaseUserHash: keepBase ? prev.syncBaseUserHash : undefined,
      syncBaseOwner: keepBase ? prev.syncBaseOwner : undefined,
      syncBaseRepo: keepBase ? prev.syncBaseRepo : undefined,
    });
    setSyncNote("同步设置已保存在这台浏览器。");
    return null;
  }, [updateMeta]);

  const clearSyncSecrets = useCallback(() => {
    const next: Meta = { ...metaRef.current };
    delete next.syncToken;
    delete next.syncPassword;
    updateMeta(next);
    setSyncNote("已从这台浏览器清除令牌和同步密码。私有仓库里的密文还在。");
  }, [updateMeta]);

  useEffect(() => {
    if (!ready || readonly) return;
    let current = true;
    void runSync(false, () => current);
    return () => {
      current = false;
    };
  }, [ready, readonly, runSync]);

  useEffect(() => {
    if (!ready || readonly) return;
    let current = true;
    const onVisible = () => {
      if (document.visibilityState === "visible") void runSync(false, () => current);
    };
    const onOnline = () => {
      void runSync(false, () => current);
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void runSync(false, () => current);
    }, SYNC_POLL_MS);
    return () => {
      current = false;
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
      window.clearInterval(timer);
    };
  }, [ready, readonly, runSync]);

  useEffect(() => {
    if (!ready || readonly) return;
    if (saveLabel !== "已保存在这台设备") return;
    const currentMeta = metaRef.current;
    if (!currentMeta.syncOwner || !currentMeta.syncToken || !currentMeta.syncPassword) return;
    let current = true;
    const timer = window.setTimeout(() => {
      void runSync(false, () => current);
    }, 400);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [doc, ready, readonly, runSync, saveLabel]);

  const markExported = useCallback(() => {
    updateMeta({ ...metaRef.current, lastExportAt: new Date().toISOString(), snoozeUntil: undefined });
  }, [updateMeta]);

  const reminder = useMemo(() => {
    if (readonly) return false;
    if (!(doc.plan.holds.length > 0 || doc.plan.cats.length > 0 || (doc.plan.policies ?? []).length > 0)) return false;
    if (meta.snoozeUntil && Date.parse(meta.snoozeUntil) > Date.now()) return false;
    return !meta.lastExportAt || Date.now() - Date.parse(meta.lastExportAt) > 7 * 24 * 60 * 60 * 1000;
  }, [readonly, doc.plan.holds.length, doc.plan.cats.length, doc.plan.policies, meta.lastExportAt, meta.snoozeUntil]);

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
      cryptoTab,
      setCryptoTab,
      holdingTab,
      setHoldingTab,
      online,
      refreshMsg,
      refreshFailures,
      refreshing,
      importNote,
      meta: visibleMeta(meta),
      bgSync,
      catError,
      reminder,
      maskMoney: readonly ? false : !!meta.maskMoney,
      setMaskMoney: (value) => {
        if (readonly) return;
        updateMeta({ ...metaRef.current, maskMoney: value });
      },
      readonly,
      setGroupCounted: (group, counted) => editPlan((plan) => setGroupIncluded(plan, group, counted)),
      setSectionCounted: (section, counted) => editPlan((plan) => setSectionIncluded(plan, section, counted)),
      setCashCounted: (cur, counted) => editPlan((plan) => setCashIncluded(plan, cur, counted)),
      selectedId,
      openAsset: setSelectedId,
      returns,
      insurance,
      editPlan,
      setAsOf: (asOf) => replaceDoc({ ...docRef.current, asOf }),
      setDisp: (cur) => editPlan((plan) => ({ ...plan, disp: cur })),
      patchHold: (id, patch) => editPlan((plan) => patchHolding(plan, id, patch)),
      finishQty: (id, from, to) =>
        editPlan((plan) => {
          const applied = applyFinishedQty(plan, id, to);
          const stored = applied.holds.find((hold) => hold.id === id)?.qty ?? to;
          if (parseDec(stored) == null) return syncPrincipals(applied);
          return syncPrincipals(logQtyEdit(applied, id, from, stored, createId("log")).plan);
        }),
      archiveHold: (id) => editPlan((plan) => archiveHolding(plan, id)),
      unarchiveHold: (id) => editPlan((plan) => unarchiveHolding(plan, id)),
      archiveAssetGroup: (group) => editPlan((plan) => archiveGroup(plan, group)),
      archiveAssetSection: (section) => editPlan((plan) => archiveSection(plan, section)),
      archiveCashCur: (cur) => editPlan((plan) => archiveCashCurrency(plan, cur)),
      adjust: (id, input) => {
        if (readonly) return "这是只读快照，不能修改。";
        const result = adjustHolding(docRef.current.plan, id, input, createId("log"));
        if (result.error) return result.error;
        replaceDoc({ ...docRef.current, plan: syncPrincipals(result.plan) });
        return null;
      },
      transfer: (input) => {
        if (readonly) return "这是只读快照，不能修改。";
        const result = transferHoldings(docRef.current.plan, input, { outId: createId("log"), inId: createId("log"), pairId: createId("pair") });
        if (result.error) return result.error;
        replaceDoc({ ...docRef.current, plan: syncPrincipals(result.plan) });
        return null;
      },
      editEntry: (id, patch) => {
        if (readonly) return "这是只读快照，不能修改。";
        const result = editLedgerEntry(docRef.current.plan, id, patch);
        if (result.error) return result.error;
        replaceDoc({ ...docRef.current, plan: result.plan });
        return null;
      },
      deleteEntry: async (id, revert) => {
        if (readonly) return;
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
        if (readonly) return;
        const ok = await ask({ title: "删除这张保单？", body: "只从这台设备上删除。不会影响其他板块。", confirmLabel: "删除", danger: true });
        if (ok === "confirm") editPlan((plan) => removePolicy(plan, id));
      },
      patchSnapshot: (id, patch) => editPlan((plan) => upsertSnapshotItem(plan, new Date().getFullYear(), id, patch)),
      setYearTotal: (total) => editPlan((plan) => setYearStartTotal(plan, new Date().getFullYear(), total)),
      removeHold: async (id) => {
        if (readonly) return;
        const hold = docRef.current.plan.holds.find((row) => row.id === id);
        const linked = !!hold?.settledFrom || !!(hold?.section === "dual" && hold.dual?.settlement);
        const ok = await ask({
          title: "删除这只持仓？",
          body: linked ? "这笔记双币已经结算。删除后，归档记录和归入稳定币或比特币的那一笔会一起去掉。" : "只从这台设备上删除。这只持仓的变更记录会一起删除。",
          confirmLabel: "删除",
          danger: true,
        });
        if (ok === "confirm") editPlan((plan) => removeHolding(plan, hold?.settledFrom || id));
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
        if (readonly) return;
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
        if (readonly) return;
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
        if (readonly) return;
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
        if (readonly) return;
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
        if (readonly) return;
        const ok = await ask({ title: "清空持仓和类别？", body: "持仓、类别和变更记录都会从这台设备清掉。建议先导出备份。", confirmLabel: "清空", danger: true });
        if (ok === "confirm") editPlan(clearHoldings);
      },
      snooze: () => updateMeta({ ...metaRef.current, snoozeUntil: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString() }),
      setCacheUrl: (url) => updateMeta({ ...metaRef.current, priceCacheUrl: url }),
      setBgSync: (state) => {
        setBgSyncState(state);
        updateMeta({ ...metaRef.current, bgSync: state });
      },
      syncConfigured: !!(meta.syncOwner && meta.syncToken && meta.syncPassword),
      syncNote,
      syncing,
      syncOwner: meta.syncOwner ?? "",
      syncRepo: meta.syncRepo || DEFAULT_SYNC_REPO,
      syncTokenSaved: !!meta.syncToken,
      syncPasswordSaved: !!meta.syncPassword,
      syncNow: () => (readonly ? Promise.resolve() : runSync(true)),
      saveSyncSettings,
      clearSyncSecrets,
    }),
    [ready, loadError, saveLabel, doc, summary, returns, insurance, view, setView, cryptoTab, setCryptoTab, holdingTab, selectedId, online, refreshMsg, refreshFailures, refreshing, importNote, meta, bgSync, catError, reminder, readonly, editPlan, replaceDoc, refresh, ask, markExported, updateMeta, syncNote, syncing, runSync, saveSyncSettings, clearSyncSecrets],
  );

  return <PlanContext.Provider value={api}>{children}</PlanContext.Provider>;
}

export function usePlan(): PlanApi {
  const value = useContext(PlanContext);
  if (!value) throw new Error("usePlan 必须在 PlanProvider 内使用");
  return value;
}
