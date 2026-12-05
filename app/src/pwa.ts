import { registerSW } from "virtual:pwa-register";

export type BgSync = "unknown" | "enabled" | "unsupported" | "denied" | "failed";

const listeners = new Set<(update: (() => Promise<void>) | null) => void>();
let pending: (() => Promise<void>) | null = null;

async function registerBackground(registration: ServiceWorkerRegistration | undefined): Promise<BgSync> {
  const sync = registration?.periodicSync;
  if (!sync) return "unsupported";
  try {
    const status = await navigator.permissions.query({ name: "periodic-background-sync" as PermissionName });
    if (status.state === "denied") return "denied";
    await sync.register("price-refresh", { minInterval: 8 * 60 * 60 * 1000 });
    return "enabled";
  } catch {
    return "failed";
  }
}

export let applyUpdate: (reloadPage?: boolean) => Promise<void> = async () => {};

applyUpdate = registerSW({
  immediate: true,
  onNeedRefresh() {
    pending = () => applyUpdate(true);
    listeners.forEach((listener) => listener(pending));
  },
  onRegisteredSW(_url, registration) {
    void registerBackground(registration).then((state) => {
      window.dispatchEvent(new CustomEvent("asset-plan-bgsync", { detail: state }));
    });
  },
});

export function subscribeUpdate(listener: (update: (() => Promise<void>) | null) => void): () => void {
  listener(pending);
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export async function checkBackground(): Promise<BgSync> {
  if (!("serviceWorker" in navigator)) return "unsupported";
  const registration = await Promise.race([
    navigator.serviceWorker.ready,
    new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 4000)),
  ]);
  return registerBackground(registration ?? undefined);
}
