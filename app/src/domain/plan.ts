import { formatDec, mulDec, parseDec } from "./decimal.ts";
import { openingLog } from "./ledger.ts";
import { filled, localDate } from "./money.ts";
import { APP_ID, SCHEMA_VERSION, SECTIONS, type Cat, type Cur, type Doc, type DualTerms, type Hold, type LedgerEntry, type Plan, type Policy, type Section, type StableTerms } from "./types.ts";

export function createId(prefix: string): string {
  const rand = globalThis.crypto?.randomUUID?.() ?? Math.random().toString(16).slice(2);
  return `${prefix}-${rand.slice(0, 8)}`;
}

export function emptyPlan(): Plan {
  return {
    rate: "",
    rateAuto: true,
    mode: "pct",
    disp: "CNY",
    contrib: "",
    ret: "",
    years: "10",
    holds: [],
    cats: [],
    log: [],
    policies: [],
    snapshots: [],
  };
}

export function emptyDoc(now = new Date()): Doc {
  return { app: APP_ID, version: SCHEMA_VERSION, asOf: localDate(now), plan: emptyPlan() };
}

export function classifyHolding(hold: Hold): Section {
  if (hold.section && (SECTIONS as readonly string[]).includes(hold.section)) return hold.section;
  const blob = `${hold.name}\n${hold.cat}\n${hold.note}`;
  const lower = blob.toLowerCase();
  if (hold.priceSource === "bitcoin" || /比特币|bitcoin|\bbtc\b/i.test(blob)) return "btc";
  if (/双币/.test(blob)) return "dual";
  if (/稳定币|\busdc\b|\busdt\b|\bdai\b/i.test(lower)) return "stable";
  if (/港险|保单|保险|保费/.test(blob)) return "insurance";
  if (/现金/.test(hold.cat) && !/等价/.test(hold.cat)) return "cash";
  if (hold.priceSource === "equity" || (hold.priceMode === "auto" && !!hold.ticker?.trim())) return "us";
  if (/美股|etf|\bvoo\b|\bsgov\b|\bqqq\b|指数/i.test(lower)) return "us";
  return "other";
}

export function emptyDual(hold?: Pick<Hold, "name" | "qty">): DualTerms {
  return {
    direction: "",
    underlying: hold?.name ?? "",
    principal: hold?.qty ?? "",
    strike: "",
    expiry: "",
    apr: "",
    actual: "",
    actualKind: "",
    platform: "",
    spot: "",
  };
}

export function isLegacyPremiumHold(hold: Pick<Hold, "name" | "cat" | "note">): boolean {
  return /已缴保费|保费已缴|港险已缴|已缴港险/.test(`${hold.name}\n${hold.cat}\n${hold.note}`);
}

export function emptyStable(hold?: Pick<Hold, "qty">): StableTerms {
  return { platform: "", chain: "", principal: hold?.qty ?? "", apr: "", actualAmount: "", period: "", risk: "" };
}

function faceAmount(hold: Hold): string {
  const qty = parseDec(hold.qty);
  if (qty == null) return "";
  const px = parseDec(hold.px);
  if (px == null) return hold.qty;
  return formatDec(mulDec(qty, px));
}

/** Fill section and typed fields. `fromLegacy` is true only when the row had no section yet. */
export function upgradeHold(hold: Hold, fromLegacy: boolean): Hold {
  const section = classifyHolding(hold);
  const next: Hold = { ...hold, section, costPx: hold.costPx ?? "", costBasis: hold.costBasis ?? "" };
  if (section === "dual" && !next.dual) next.dual = emptyDual(hold);
  if (section === "stable" && !next.stable) next.stable = emptyStable(hold);
  if (section === "dual" && next.dual) next.dual = normalizeDual({ ...next.dual, principal: next.dual.principal || next.qty });
  if (section === "stable" && next.stable && !next.stable.principal) next.stable = { ...next.stable, principal: next.qty };
  // v2 cash had no cost field. Face value becomes the cost so the return starts at 0 instead of "unknown".
  if (fromLegacy && section === "cash" && !next.costBasis && !next.costPx) next.costBasis = faceAmount(next);
  if (fromLegacy && isLegacyPremiumHold(hold)) {
    next.section = "insurance";
    next.legacyPremium = true;
    next.inc = false;
  }
  if (next.section === "us") {
    next.platform = next.platform ?? "";
    next.dividends = next.dividends ?? "";
  }
  if (next.manualArchive !== true) delete next.manualArchive;
  return next;
}

function normalizeDual(dual: DualTerms): DualTerms {
  const next = { ...dual, spot: dual.spot ?? "" };
  if (next.actualKind === "amount" && filled(next.actual) && filled(next.principal)) {
    const principal = Number(String(next.principal).replace(/,/g, ""));
    const amount = Number(String(next.actual).replace(/,/g, ""));
    if (principal > 0 && Number.isFinite(amount)) {
      const rate = (amount / principal) * 100;
      next.actual = String(Math.round((rate + 1e-8) * 10000) / 10000);
      next.actualKind = "rate";
    }
  }
  return next;
}

export function needsMigration(doc: Doc): boolean {
  if (doc.version !== SCHEMA_VERSION) return true;
  if (!Array.isArray(doc.plan.policies) || !Array.isArray(doc.plan.snapshots)) return true;
  if ((doc.plan.holds ?? []).some((hold) => !hold.section)) return true;
  return (doc.plan.holds ?? []).some((hold) => hold.section === "dual" && hold.dual?.actualKind === "amount");
}

/**
 * Upgrade an on-device document to v3.
 * A missing log gets one 期初 row per non-zero holding. An existing log is copied unchanged.
 * Every holding keeps its id, name, category, currency, quantity, price, note, and price settings.
 */
export function migrateDoc(doc: Doc): Doc {
  const hadLog = Array.isArray(doc.plan.log);
  const legacy = doc.plan as Plan & { log?: LedgerEntry[] };
  const log = hadLog ? legacy.log! : openingLog(doc.plan.holds ?? [], doc.asOf);
  const holds = (doc.plan.holds ?? []).map((hold) => upgradeHold(hold, !hold.section));
  return {
    ...doc,
    app: APP_ID,
    version: SCHEMA_VERSION,
    plan: {
      ...legacy,
      holds,
      log,
      policies: legacy.policies ?? [],
      snapshots: legacy.snapshots ?? [],
    },
  };
}

export function nextCatName(plan: Plan): string {
  const names = new Set(plan.cats.map((cat) => cat.name));
  if (!names.has("新类别")) return "新类别";
  let n = 2;
  while (names.has(`新类别 ${n}`)) n += 1;
  return `新类别 ${n}`;
}

const SECTION_CAT: Record<Section, string> = {
  us: "美股",
  btc: "加密",
  dual: "加密",
  stable: "加密",
  cash: "现金",
  insurance: "港险",
  other: "其他",
};

export function blankHold(section: Section, cur: Cur, id = createId("h")): Hold {
  const priced = section === "cash" || section === "dual" || section === "stable";
  const hold: Hold = {
    id,
    name: "",
    cat: SECTION_CAT[section],
    cur,
    qty: "",
    px: priced ? "1" : "",
    inc: true,
    note: "",
    priceMode: section === "us" || section === "btc" ? "auto" : "manual",
    section,
    costPx: "",
    costBasis: "",
  };
  if (section === "us") {
    hold.priceSource = "equity";
    hold.ticker = "";
    hold.cur = "USD";
  }
  if (section === "btc") {
    hold.priceSource = "bitcoin";
    hold.name = "比特币";
    hold.cur = "USD";
  }
  if (section === "dual") hold.dual = emptyDual();
  if (section === "stable") hold.stable = emptyStable();
  if (section === "other") hold.priceMode = "manual";
  return hold;
}

export function addHolding(plan: Plan, id = createId("h"), section: Section = "other"): { plan: Plan; id: string } {
  const hold = blankHold(section, plan.disp, id);
  if (section === "cash") hold.cur = plan.disp;
  const withCat = ensureCategory({ ...plan, holds: [...plan.holds, hold] }, hold.cat, hold.cur);
  return { plan: withCat, id };
}

export function blankPolicy(id = createId("p")): Policy {
  return {
    id,
    holder: "",
    insured: "",
    beneficiary: "",
    name: "",
    type: "",
    coverage: "",
    cur: "USD",
    annualPremium: "",
    termYears: "",
    effective: "",
    paidOverride: "",
    unpaidOverride: "",
    note: "",
  };
}

export function addPolicy(plan: Plan, id = createId("p")): { plan: Plan; id: string } {
  return { plan: { ...plan, policies: [...(plan.policies ?? []), blankPolicy(id)] }, id };
}

export function patchPolicy(plan: Plan, id: string, patch: Partial<Policy>): Plan {
  return {
    ...plan,
    policies: (plan.policies ?? []).map((policy) => (policy.id === id ? { ...policy, ...patch, id: policy.id } : policy)),
  };
}

export function removePolicy(plan: Plan, id: string): Plan {
  return { ...plan, policies: (plan.policies ?? []).filter((policy) => policy.id !== id) };
}

function syncBook(hold: Hold): Hold {
  if (hold.section === "dual") return { ...hold, dual: { ...(hold.dual ?? emptyDual(hold)), principal: hold.qty } };
  if (hold.section === "stable") return { ...hold, stable: { ...(hold.stable ?? emptyStable(hold)), principal: hold.qty } };
  return hold;
}

export function patchHolding(plan: Plan, id: string, patch: Partial<Hold>): Plan {
  return {
    ...plan,
    holds: plan.holds.map((hold) => {
      if (hold.id !== id) return hold;
      const next: Hold = { ...hold, ...patch, id: hold.id };
      if (patch.dual) next.dual = { ...(hold.dual ?? emptyDual(hold)), ...patch.dual };
      if (patch.stable) next.stable = { ...(hold.stable ?? emptyStable(hold)), ...patch.stable };
      if (next.section === "dual" && !next.dual) next.dual = emptyDual(next);
      if (next.section === "stable" && !next.stable) next.stable = emptyStable(next);
      if (next.section !== "dual" && next.cur === "BTC") next.cur = "USD";
      if (next.priceMode === "manual") {
        next.priceError = "";
        next.priceStale = false;
      }
      if (patch.dual?.principal !== undefined && patch.qty === undefined) next.qty = next.dual?.principal ?? next.qty;
      if (patch.stable?.principal !== undefined && patch.qty === undefined) next.qty = next.stable?.principal ?? next.qty;
      return syncBook(next);
    }),
  };
}

/** After a ledger quantity change, keep dual/stable principal equal to qty. */
export function syncPrincipals(plan: Plan): Plan {
  return { ...plan, holds: plan.holds.map((hold) => syncBook(hold)) };
}

export function removeHolding(plan: Plan, id: string): Plan {
  const ids = new Set<string>([id]);
  const target = plan.holds.find((hold) => hold.id === id);
  const dualId = target?.settledFrom || (target?.section === "dual" ? id : "");
  if (dualId) {
    ids.add(dualId);
    for (const hold of plan.holds) if (hold.id === dualId || hold.settledFrom === dualId) ids.add(hold.id);
  }
  return {
    ...plan,
    holds: plan.holds.filter((hold) => !ids.has(hold.id)),
    log: plan.log.filter((entry) => !ids.has(entry.holdingId)),
  };
}

export function addCategory(plan: Plan, cur?: Cur, id = createId("c")): Plan {
  const cat: Cat = {
    id,
    name: nextCatName(plan),
    cur: cur ?? plan.disp,
    amt: "",
    pct: "",
    cap: false,
    note: "",
  };
  return { ...plan, cats: [...plan.cats, cat] };
}

export function ensureCategory(plan: Plan, name: string, cur: Cur): Plan {
  const trimmed = name.trim();
  if (!trimmed || plan.cats.some((cat) => cat.name === trimmed)) return plan;
  const cat: Cat = { id: createId("c"), name: trimmed, cur, amt: "", pct: "", cap: false, note: "" };
  return { ...plan, cats: [...plan.cats, cat] };
}

export function patchCategory(plan: Plan, id: string, patch: Partial<Cat>): { plan: Plan; error?: string } {
  const current = plan.cats.find((cat) => cat.id === id);
  if (!current) return { plan };
  if (
    patch.name !== undefined &&
    patch.name !== current.name &&
    patch.name.trim() !== "" &&
    plan.cats.some((cat) => cat.id !== id && cat.name === patch.name)
  ) {
    return { plan, error: "已有同名类别" };
  }
  const name = patch.name ?? current.name;
  const cats = plan.cats.map((cat) => (cat.id === id ? { ...cat, ...patch, id: cat.id } : cat));
  const holds = name === current.name ? plan.holds : plan.holds.map((hold) => (hold.cat === current.name ? { ...hold, cat: name } : hold));
  return { plan: { ...plan, cats, holds } };
}

export function removeCategory(plan: Plan, id: string): Plan {
  const current = plan.cats.find((cat) => cat.id === id);
  if (!current) return plan;
  return {
    ...plan,
    cats: plan.cats.filter((cat) => cat.id !== id),
    holds: plan.holds.map((hold) => (hold.cat === current.name ? { ...hold, cat: "" } : hold)),
  };
}

export function clearHoldings(plan: Plan): Plan {
  return { ...plan, holds: [], cats: [], log: [], policies: [], snapshots: [] };
}
