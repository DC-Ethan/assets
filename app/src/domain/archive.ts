import { parseDec } from "./decimal.ts";
import { patchHolding } from "./plan.ts";
import type { AssetGroup, Hold, Plan, Section } from "./types.ts";

const ARCHIVABLE: ReadonlySet<Section> = new Set(["us", "btc", "dual", "stable", "cash", "other"]);

type ArchiveHold = Pick<Hold, "section" | "qty" | "stable" | "dual" | "manualArchive">;

function parsedQty(raw: string | undefined): bigint | null {
  return parseDec(raw ?? "");
}

function isZero(raw: string | undefined): boolean {
  return parsedQty(raw) === 0n;
}

function hasQuantity(raw: string | undefined): boolean {
  const parsed = parsedQty(raw);
  return parsed != null && parsed !== 0n;
}

function archivable(hold: Pick<Hold, "section">): boolean {
  return ARCHIVABLE.has(hold.section ?? "other");
}

/**
 * Quantity 0 leaves the active list for that category.
 * A blank quantity is a new row the user has not filled in, so it stays visible.
 * 港险 policies are not holdings. Legacy insurance rows have no quantity rule here.
 * For 稳定币 and 双币, a principal of 0 is the same as quantity 0 when qty itself is blank.
 */
export function isAutoArchived(hold: Pick<Hold, "section" | "qty" | "stable" | "dual">): boolean {
  const section = hold.section ?? "other";
  if (!ARCHIVABLE.has(section)) return false;
  if (isZero(hold.qty)) return true;
  if (hasQuantity(hold.qty)) return false;
  if (section === "stable" && isZero(hold.stable?.principal)) return true;
  if (section === "dual" && isZero(hold.dual?.principal)) return true;
  return false;
}

/** Manual archive, or a finished quantity of 0. Incomplete drafts must not be written here. */
export function isArchived(hold: ArchiveHold): boolean {
  if (!archivable(hold)) return false;
  if (hold.manualArchive === true) return true;
  return isAutoArchived(hold);
}

export function partitionHoldings<T extends ArchiveHold>(holds: readonly T[]): { active: T[]; archived: T[] } {
  const active: T[] = [];
  const archived: T[] = [];
  for (const hold of holds) {
    if (isArchived(hold)) archived.push(hold);
    else active.push(hold);
  }
  return { active, archived };
}

/**
 * Quantity stored after blur or Enter.
 * A blank or unfinished number does not pull an archived row back to the normal list.
 * Only a finished quantity greater than 0 can do that, and only when the row was not archived by hand.
 */
export function finishedQuantity(hold: ArchiveHold, raw: string): string {
  if (raw.trim() === "") {
    if (isArchived(hold) && !hasQuantity(hold.qty)) return hold.qty;
    return "";
  }
  if (parseDec(raw) == null) return hold.qty;
  return raw;
}

export function applyFinishedQty(plan: Plan, id: string, raw: string): Plan {
  const hold = plan.holds.find((item) => item.id === id);
  if (!hold) return plan;
  const qty = finishedQuantity(hold, raw);
  if (qty === hold.qty) return plan;
  return patchHolding(plan, id, { qty });
}

export function archiveHolding(plan: Plan, id: string): Plan {
  return {
    ...plan,
    holds: plan.holds.map((hold) => (hold.id === id && archivable(hold) ? { ...hold, manualArchive: true } : hold)),
  };
}

export function unarchiveHolding(plan: Plan, id: string): Plan {
  return {
    ...plan,
    holds: plan.holds.map((hold) => {
      if (hold.id !== id || hold.manualArchive !== true) return hold;
      const next = { ...hold };
      delete next.manualArchive;
      return next;
    }),
  };
}

/** Move currently active holdings that match into 已归档. Quantity does not have to be 0. */
export function archiveActiveHoldings(plan: Plan, match: (hold: Hold) => boolean): Plan {
  return {
    ...plan,
    holds: plan.holds.map((hold) => {
      if (!match(hold) || !archivable(hold) || isArchived(hold)) return hold;
      return { ...hold, manualArchive: true };
    }),
  };
}

export function holdInGroup(hold: Pick<Hold, "section">, group: AssetGroup): boolean {
  const section = hold.section ?? "other";
  if (group === "us") return section === "us";
  if (group === "crypto") return section === "btc" || section === "dual" || section === "stable";
  if (group === "cash") return section === "cash";
  return section === "other";
}

export function archiveGroup(plan: Plan, group: AssetGroup): Plan {
  return archiveActiveHoldings(plan, (hold) => holdInGroup(hold, group));
}

export function archiveSection(plan: Plan, section: Section): Plan {
  return archiveActiveHoldings(plan, (hold) => (hold.section ?? "other") === section);
}

export function archiveCashCurrency(plan: Plan, cur: "USD" | "CNY"): Plan {
  return archiveActiveHoldings(plan, (hold) => hold.section === "cash" && hold.cur === cur);
}
