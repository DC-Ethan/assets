import { isSettledDual } from "./dual.ts";
import type { AssetGroup, AssetSection, Hold, Plan, Section, TotalOmit } from "./types.ts";

export const ASSET_GROUPS: readonly AssetGroup[] = ["us", "crypto", "cash", "other"];
export const ASSET_SECTIONS: readonly AssetSection[] = ["btc", "dual", "stable"];

const GROUP_OF: Partial<Record<Section, AssetGroup>> = {
  us: "us",
  btc: "crypto",
  dual: "crypto",
  stable: "crypto",
  cash: "cash",
  other: "other",
};

export function groupOf(section: Section | undefined): AssetGroup | null {
  if (!section) return null;
  return GROUP_OF[section] ?? null;
}

export function groupIncluded(omit: TotalOmit | undefined, group: AssetGroup): boolean {
  return omit?.groups?.[group] !== true;
}

export function sectionIncluded(omit: TotalOmit | undefined, section: AssetSection): boolean {
  return omit?.sections?.[section] !== true;
}

/**
 * Whether this holding adds into the portfolio total.
 * Per-holding `inc` still wins. A closed group drops every section under it.
 * A closed section leaves the other sections in that group alone.
 * A closed cash currency leaves the other currency in the cash group alone.
 * 港险 holdings stay on the old `inc` rule. Policies are not holdings and never enter the total.
 * A missing section or a missing omit map counts, which is how older books behave.
 */
export function countsInTotal(hold: Pick<Hold, "inc" | "section" | "cur" | "dual">, omit: TotalOmit | undefined): boolean {
  if (hold.inc === false) return false;
  if (isSettledDual(hold)) return false;
  const section = hold.section;
  if (!section || section === "insurance") return true;
  const group = groupOf(section);
  if (group && omit?.groups?.[group] === true) return false;
  if ((section === "btc" || section === "dual" || section === "stable") && omit?.sections?.[section] === true) return false;
  if (section === "cash" && (hold.cur === "USD" || hold.cur === "CNY") && omit?.cash?.[hold.cur] === true) return false;
  return true;
}

function clean(omit: TotalOmit): TotalOmit | undefined {
  const next: TotalOmit = {};
  if (omit.groups && Object.keys(omit.groups).length > 0) next.groups = omit.groups;
  if (omit.sections && Object.keys(omit.sections).length > 0) next.sections = omit.sections;
  if (omit.cash && Object.keys(omit.cash).length > 0) next.cash = omit.cash;
  return next.groups || next.sections || next.cash ? next : undefined;
}

function withOmit(plan: Plan, omit: TotalOmit | undefined): Plan {
  const next: Plan = { ...plan };
  if (omit) next.omit = omit;
  else delete next.omit;
  return next;
}

export function setGroupIncluded(plan: Plan, group: AssetGroup, included: boolean): Plan {
  const groups: NonNullable<TotalOmit["groups"]> = { ...plan.omit?.groups };
  if (included) delete groups[group];
  else groups[group] = true;
  return withOmit(plan, clean({ groups, sections: plan.omit?.sections, cash: plan.omit?.cash }));
}

export function setSectionIncluded(plan: Plan, section: AssetSection, included: boolean): Plan {
  const sections: NonNullable<TotalOmit["sections"]> = { ...plan.omit?.sections };
  if (included) delete sections[section];
  else sections[section] = true;
  return withOmit(plan, clean({ groups: plan.omit?.groups, sections, cash: plan.omit?.cash }));
}

export function setCashIncluded(plan: Plan, cur: "USD" | "CNY", included: boolean): Plan {
  const cash: NonNullable<TotalOmit["cash"]> = { ...plan.omit?.cash };
  if (included) delete cash[cur];
  else cash[cur] = true;
  return withOmit(plan, clean({ groups: plan.omit?.groups, sections: plan.omit?.sections, cash }));
}

export function readOmit(value: unknown): TotalOmit | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const source = value as { groups?: unknown; sections?: unknown; cash?: unknown };
  const groups: NonNullable<TotalOmit["groups"]> = {};
  const sections: NonNullable<TotalOmit["sections"]> = {};
  const cash: NonNullable<TotalOmit["cash"]> = {};
  if (source.groups && typeof source.groups === "object" && !Array.isArray(source.groups)) {
    const raw = source.groups as Record<string, unknown>;
    for (const id of ASSET_GROUPS) if (raw[id] === true) groups[id] = true;
  }
  if (source.sections && typeof source.sections === "object" && !Array.isArray(source.sections)) {
    const raw = source.sections as Record<string, unknown>;
    for (const id of ASSET_SECTIONS) if (raw[id] === true) sections[id] = true;
  }
  if (source.cash && typeof source.cash === "object" && !Array.isArray(source.cash)) {
    const raw = source.cash as Record<string, unknown>;
    if (raw.USD === true) cash.USD = true;
    if (raw.CNY === true) cash.CNY = true;
  }
  return clean({ groups, sections, cash });
}
