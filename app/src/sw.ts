import { clientsClaim } from "workbox-core";
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from "workbox-precaching";
import { NavigationRoute, registerRoute } from "workbox-routing";
import { NetworkFirst } from "workbox-strategies";
import { applyDualSettlement, proceedsLabelsChanged, settlementAppeared } from "./domain/dual.ts";
import { migrateDoc, needsMigration } from "./domain/plan.ts";
import type { Envelope } from "./domain/types.ts";
import { idbGet, idbSet } from "./idb.ts";
import { bookNeedsRefresh, mergePriceResult, refreshPrices, withRefreshLock } from "./prices.ts";
import { savePreDualSettleBackup, savePreMigrationBackup, savePreProceedsLabelBackup } from "./storage.ts";

declare global {
  interface Window {
    __WB_MANIFEST: Array<string | { url: string; revision: string | null }>;
  }
}

const worker = self as unknown as {
  skipWaiting: () => void;
  clients: {
    matchAll: (opts: { includeUncontrolled: boolean; type: "window" }) => Promise<Array<{ postMessage: (data: unknown) => void }>>;
  };
  addEventListener: (type: string, listener: (event: { tag?: string; waitUntil: (p: Promise<unknown>) => void; data?: { type?: string } }) => void) => void;
};

precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();
clientsClaim();

try {
  registerRoute(new NavigationRoute(createHandlerBoundToURL("./index.html")));
} catch {
  try {
    registerRoute(new NavigationRoute(createHandlerBoundToURL("index.html")));
  } catch {
    /* the precache list uses one of these two urls */
  }
}

registerRoute(
  ({ url }) => url.pathname.endsWith("price-cache.json"),
  new NetworkFirst({ cacheName: "price-cache", networkTimeoutSeconds: 4 }),
);

async function refreshStored(force: boolean): Promise<void> {
  await withRefreshLock(
    async () => {
      const stored = await idbGet<Envelope>("doc");
      if (!stored?.doc) return;
      if (needsMigration(stored.doc)) await savePreMigrationBackup(stored);
      if (!force && !bookNeedsRefresh(stored.doc.plan)) return;
      const result = await refreshPrices(migrateDoc(stored.doc));
      const latestRaw = (await idbGet<Envelope>("doc")) ?? stored;
      const merged = mergePriceResult(migrateDoc(latestRaw.doc), result.doc);
      const plan = applyDualSettlement(merged.plan, result.dualFixes, new Date(), result.bitcoin);
      const settled = plan === merged.plan ? merged : { ...merged, plan };
      const prior = { doc: merged, savedAt: latestRaw.savedAt || Date.now(), editedAt: latestRaw.editedAt };
      if (settlementAppeared(merged.plan, plan)) await savePreDualSettleBackup(prior);
      if (proceedsLabelsChanged(merged.plan, plan)) await savePreProceedsLabelBackup(prior);
      const bookChanged = settled !== merged;
      const editedAt = bookChanged ? Date.now() : latestRaw.editedAt;
      await idbSet("doc", editedAt && editedAt > 0 ? { doc: settled, savedAt: Date.now(), editedAt } : { doc: settled, savedAt: Date.now() });
      const clients = await worker.clients.matchAll({ includeUncontrolled: true, type: "window" });
      for (const client of clients) client.postMessage({ type: "prices-updated" });
    },
    (key) => idbGet(key),
    (key, value) => idbSet(key, value),
  );
}

worker.addEventListener("periodicsync", (event) => {
  if (event.tag === "price-refresh") event.waitUntil(refreshStored(false));
});

worker.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") worker.skipWaiting();
});
