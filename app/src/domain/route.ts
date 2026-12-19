/**
 * The open page lives in the URL hash so a refresh of the site or the installed app
 * reloads the same page. React state alone starts on 总览, which is why a refresh
 * used to leave the page the user was on.
 * `#share=` is a read-only snapshot and is never rewritten.
 */

export const PAGE_VIEWS = ["overview", "us", "crypto", "cash", "insurance", "other", "rebalance", "data"] as const;
export type PageView = (typeof PAGE_VIEWS)[number];
export const CRYPTO_TABS = ["btc", "dual", "stable"] as const;
export type CryptoTab = (typeof CRYPTO_TABS)[number];

export interface PageRoute {
  view: PageView;
  crypto: CryptoTab;
}

const HOME: PageRoute = { view: "overview", crypto: "btc" };

function isView(value: string): value is PageView {
  return (PAGE_VIEWS as readonly string[]).includes(value);
}

function isCryptoTab(value: string): value is CryptoTab {
  return (CRYPTO_TABS as readonly string[]).includes(value);
}

/** Read the page from a location hash. A share link and an unknown hash stay on 总览. */
export function parsePageRoute(hash: string): PageRoute {
  const text = hash.startsWith("#") ? hash.slice(1) : hash;
  if (text.startsWith("share=")) return HOME;
  const [viewRaw, tabRaw = ""] = text.split("/");
  if (!viewRaw || !isView(viewRaw)) return HOME;
  return { view: viewRaw, crypto: isCryptoTab(tabRaw) ? tabRaw : "btc" };
}

/** Hash for this page. 总览 keeps the hash empty. Other pages do not carry the crypto tab. */
export function pageHash(route: PageRoute): string {
  if (route.view === "overview") return "";
  if (route.view === "crypto") return `#crypto/${route.crypto}`;
  return `#${route.view}`;
}

/** Replace the current hash without adding a history entry. Leaves a share link alone. */
export function rememberPage(route: PageRoute): void {
  if (typeof location === "undefined" || typeof history === "undefined") return;
  if (location.hash.startsWith("#share=")) return;
  const next = pageHash(route);
  if (location.hash === next) return;
  history.replaceState(history.state, "", `${location.pathname}${location.search}${next}`);
}
