import { openingLog } from "./ledger.ts";
import { localDate } from "./money.ts";
import { APP_ID, SCHEMA_VERSION, type Cat, type Cur, type Doc, type Hold, type LedgerEntry, type Plan } from "./types.ts";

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
  };
}

export function emptyDoc(now = new Date()): Doc {
  return { app: APP_ID, version: SCHEMA_VERSION, asOf: localDate(now), plan: emptyPlan() };
}

/** Upgrade an on-device document. A missing log gets 期初 rows; an existing log is kept as-is. */
export function migrateDoc(doc: Doc): Doc {
  if (Array.isArray(doc.plan.log)) {
    return { ...doc, app: APP_ID, version: SCHEMA_VERSION, plan: doc.plan };
  }
  const legacy = doc.plan as Plan & { log?: LedgerEntry[] };
  return {
    ...doc,
    app: APP_ID,
    version: SCHEMA_VERSION,
    plan: { ...legacy, log: openingLog(doc.plan.holds, doc.asOf) },
  };
}

export function nextCatName(plan: Plan): string {
  const names = new Set(plan.cats.map((cat) => cat.name));
  if (!names.has("新类别")) return "新类别";
  let n = 2;
  while (names.has(`新类别 ${n}`)) n += 1;
  return `新类别 ${n}`;
}

export function addHolding(plan: Plan, id = createId("h")): { plan: Plan; id: string } {
  const hold: Hold = {
    id,
    name: "",
    cat: plan.cats[0]?.name ?? "",
    cur: plan.disp,
    qty: "",
    px: "",
    inc: true,
    note: "",
    priceMode: "manual",
  };
  return { plan: { ...plan, holds: [...plan.holds, hold] }, id };
}

export function patchHolding(plan: Plan, id: string, patch: Partial<Hold>): Plan {
  return {
    ...plan,
    holds: plan.holds.map((hold) => {
      if (hold.id !== id) return hold;
      const next = { ...hold, ...patch, id: hold.id };
      if (next.priceMode === "manual") {
        next.priceError = "";
        next.priceStale = false;
      }
      return next;
    }),
  };
}

export function removeHolding(plan: Plan, id: string): Plan {
  return {
    ...plan,
    holds: plan.holds.filter((hold) => hold.id !== id),
    log: plan.log.filter((entry) => entry.holdingId !== id),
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
  return { ...plan, holds: [], cats: [], log: [] };
}
