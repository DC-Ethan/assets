import { parseDec } from "./decimal.ts";
import type { Hold, Section } from "./types.ts";

const ARCHIVABLE: ReadonlySet<Section> = new Set(["us", "btc", "dual", "stable", "cash", "other"]);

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

export function partitionHoldings<T extends Pick<Hold, "section" | "qty" | "stable" | "dual">>(holds: readonly T[]): { active: T[]; archived: T[] } {
  const active: T[] = [];
  const archived: T[] = [];
  for (const hold of holds) {
    if (isAutoArchived(hold)) archived.push(hold);
    else active.push(hold);
  }
  return { active, archived };
}
