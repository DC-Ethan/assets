import { readOmit } from "./count.ts";
import { APP_ID, SCHEMA_VERSION, type Doc, type Plan } from "./types.ts";
import { base64ToBytes, bytesToBase64 } from "../sync/crypto.ts";

const PREFIX = "share=";
const MAX_HASH = 1_500_000;
const MAX_JSON = 2_000_000;

export interface ShareSession {
  doc: Doc;
  readonly: true;
  maskMoney: false;
}

/** A caller's ledger. Opening a share must not call `write`. */
export interface ShareLedger {
  write: (doc: Doc) => void;
  /** The viewer's local hide switch. The share view ignores it. */
  maskMoney?: boolean;
}

function isSecretKey(key: string): boolean {
  return /token|password|secret|credential|authorization/i.test(key);
}

function scrub(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(scrub);
  if (!value || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (isSecretKey(key)) continue;
    out[key] = scrub(item);
  }
  return out;
}

function toUrl(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function fromUrl(value: string): Uint8Array {
  const pad = value.length % 4 === 0 ? "" : "=".repeat(4 - (value.length % 4));
  return base64ToBytes(value.replaceAll("-", "+").replaceAll("_", "/") + pad);
}

async function pipe(stream: CompressionStream | DecompressionStream, bytes: Uint8Array): Promise<Uint8Array> {
  const done = new Response(stream.readable).arrayBuffer();
  const writer = stream.writable.getWriter();
  await writer.write(bytes as BufferSource);
  await writer.close();
  return new Uint8Array(await done);
}

function gzip(bytes: Uint8Array): Promise<Uint8Array> {
  return pipe(new CompressionStream("gzip"), bytes);
}

function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  return pipe(new DecompressionStream("gzip"), bytes);
}

function text(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asDoc(raw: unknown): Doc | null {
  if (!raw || typeof raw !== "object") return null;
  const body = raw as { v?: unknown; asOf?: unknown; plan?: unknown };
  if (body.v !== 1) return null;
  const plan = scrub(body.plan) as Partial<Plan> | null;
  if (!plan || typeof plan !== "object" || !Array.isArray(plan.holds) || !Array.isArray(plan.cats)) return null;
  const asOf = typeof body.asOf === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.asOf) ? body.asOf : "2000-01-01";
  const omit = readOmit(plan.omit);
  const next: Plan = {
    rate: text(plan.rate),
    rateAuto: plan.rateAuto !== false,
    mode: plan.mode === "amt" ? "amt" : "pct",
    disp: plan.disp === "USD" ? "USD" : "CNY",
    contrib: text(plan.contrib),
    ret: text(plan.ret),
    years: text(plan.years, "10"),
    holds: plan.holds,
    cats: plan.cats,
    log: Array.isArray(plan.log) ? plan.log : [],
    policies: Array.isArray(plan.policies) ? plan.policies : [],
    snapshots: Array.isArray(plan.snapshots) ? plan.snapshots : [],
  };
  if (omit) next.omit = omit;
  if (typeof plan.rateSource === "string") next.rateSource = plan.rateSource;
  if (typeof plan.rateAsOf === "string") next.rateAsOf = plan.rateAsOf;
  if (typeof plan.lastFetchAt === "string") next.lastFetchAt = plan.lastFetchAt;
  if (typeof plan.lastAttemptAt === "string") next.lastAttemptAt = plan.lastAttemptAt;
  return { app: APP_ID, version: SCHEMA_VERSION, asOf, plan: next };
}

/** Encode the current book as a URL fragment. Meta, tokens, and passwords are not included. */
export async function encodeShare(doc: Doc): Promise<string> {
  const payload = { v: 1 as const, asOf: doc.asOf, plan: scrub(doc.plan) };
  const json = JSON.stringify(payload);
  if (json.length > MAX_JSON) throw new Error("账本太大，放不进链接。");
  return `${PREFIX}${toUrl(await gzip(new TextEncoder().encode(json)))}`;
}

export async function decodeShare(hash: string): Promise<Doc | null> {
  const textHash = hash.startsWith("#") ? hash.slice(1) : hash;
  if (!textHash.startsWith(PREFIX)) return null;
  const body = textHash.slice(PREFIX.length);
  if (!body || body.length > MAX_HASH) return null;
  try {
    const jsonBytes = await gunzip(fromUrl(body));
    if (jsonBytes.length > MAX_JSON) return null;
    return asDoc(JSON.parse(new TextDecoder().decode(jsonBytes)) as unknown);
  } catch {
    return null;
  }
}

export function shareHref(pageUrl: string, fragment: string): string {
  const url = new URL(pageUrl, "https://dc-ethan.github.io");
  url.hash = fragment;
  url.username = "";
  url.password = "";
  return url.toString();
}

/**
 * Turn a share fragment into a read-only session.
 * `ledger.write` is never called. The viewer's hide switch is ignored.
 */
export async function loadShare(hash: string, ledger: ShareLedger): Promise<ShareSession | null> {
  const doc = await decodeShare(hash);
  if (!doc) return null;
  void ledger.write;
  void ledger.maskMoney;
  return { doc, readonly: true, maskMoney: false };
}
