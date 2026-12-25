import { APP_ID, type Doc } from "../domain/types.ts";

/** OWASP's PBKDF2-HMAC-SHA256 floor. Web Crypto has no Argon2. */
export const SYNC_KDF_ITERATIONS = 600_000;
export const SYNC_FORMAT = "asset-plan-sync" as const;

export class SyncPasswordError extends Error {
  constructor() {
    super("同步密码不对，本机和仓库都没有改。");
    this.name = "SyncPasswordError";
  }
}

export class SyncCryptoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SyncCryptoError";
  }
}

/** Ciphertext file stored in the private repo. No plaintext book, password, or token. */
export interface CipherFile {
  format: typeof SYNC_FORMAT;
  version: 1;
  kdf: "PBKDF2";
  hash: "SHA-256";
  iterations: number;
  salt: string;
  iv: string;
  ciphertext: string;
}

export interface SyncPlain {
  app: typeof APP_ID;
  savedAt: number;
  editedAt?: number;
  doc: Doc;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const step = 0x8000;
  for (let index = 0; index < bytes.length; index += step) {
    binary += String.fromCharCode(...bytes.subarray(index, index + step));
  }
  return btoa(binary);
}

export function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value.replace(/\s/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    const source = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) {
      if (source[key] !== undefined) out[key] = canonical(source[key]);
    }
    return out;
  }
  return value;
}

export async function docHash(doc: Doc): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(canonical(doc)));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** True when the book has no holdings, categories, policies, log rows, or snapshots. */
export function isBlankBook(doc: Doc): boolean {
  const plan = doc.plan;
  return plan.holds.length === 0
    && plan.cats.length === 0
    && (plan.policies ?? []).length === 0
    && (plan.log ?? []).length === 0
    && (plan.snapshots ?? []).length === 0;
}

/**
 * Holdings, notes, costs, and other user edits. Automatic quotes and fetch stamps are left out
 * so a price refresh does not look like a second device editing the book.
 */
export function userDataView(doc: Doc): Doc {
  const followRate = doc.plan.rateAuto !== false;
  return {
    ...doc,
    exportedAt: undefined,
    plan: {
      ...doc.plan,
      lastFetchAt: undefined,
      lastAttemptAt: undefined,
      rate: followRate ? "" : doc.plan.rate,
      rateSource: followRate ? undefined : doc.plan.rateSource,
      rateAsOf: followRate ? undefined : doc.plan.rateAsOf,
      rateError: followRate ? undefined : doc.plan.rateError,
      holds: doc.plan.holds.map((hold) => {
        const next = { ...hold };
        if (hold.priceMode === "auto") {
          next.px = "";
          next.lastPriceAt = undefined;
          next.priceError = undefined;
          next.priceStale = undefined;
          next.quoteVia = undefined;
        }
        if (next.dual) next.dual = { ...next.dual, spot: "" };
        return next;
      }),
    },
  };
}

export async function userDocHash(doc: Doc): Promise<string> {
  return docHash(userDataView(doc));
}

function buffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

async function deriveKey(password: string, salt: Uint8Array, iterations: number, usages: KeyUsage[]): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: buffer(salt), iterations, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    usages,
  );
}

export async function encryptPlain(plain: SyncPlain, password: string, iterations = SYNC_KDF_ITERATIONS): Promise<CipherFile> {
  if (!password) throw new SyncCryptoError("请先设置同步密码。");
  if (!Number.isInteger(iterations) || iterations < 1) throw new SyncCryptoError("密钥参数无效。");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt, iterations, ["encrypt"]);
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(plain)));
  return {
    format: SYNC_FORMAT,
    version: 1,
    kdf: "PBKDF2",
    hash: "SHA-256",
    iterations,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(ciphertext)),
  };
}

function isDoc(value: unknown): value is Doc {
  if (!value || typeof value !== "object") return false;
  const doc = value as Doc;
  return doc.app === APP_ID && !!doc.plan && Array.isArray(doc.plan.holds) && Array.isArray(doc.plan.cats);
}

export function parseCipherFile(text: string): CipherFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SyncCryptoError("仓库里的文件不是本应用的密文，没有改动本机。");
  }
  if (!raw || typeof raw !== "object") throw new SyncCryptoError("仓库里的文件不是本应用的密文，没有改动本机。");
  const file = raw as Partial<CipherFile>;
  if (file.format !== SYNC_FORMAT || file.version !== 1 || file.kdf !== "PBKDF2" || file.hash !== "SHA-256") {
    throw new SyncCryptoError("仓库里的文件不是本应用的密文，没有改动本机。");
  }
  if (!Number.isInteger(file.iterations) || typeof file.salt !== "string" || typeof file.iv !== "string" || typeof file.ciphertext !== "string") {
    throw new SyncCryptoError("仓库里的文件不是本应用的密文，没有改动本机。");
  }
  return file as CipherFile;
}

/**
 * Decrypt a private-repo file on this device.
 * `minIterations` defaults to the production floor so a downgraded salt cannot be brute-forced quietly.
 * Tests pass a lower floor together with a matching ciphertext.
 */
export async function decryptPlain(file: CipherFile, password: string, minIterations = SYNC_KDF_ITERATIONS): Promise<SyncPlain> {
  if (!password) throw new SyncCryptoError("请先设置同步密码。");
  if (!Number.isInteger(file.iterations) || file.iterations < minIterations) {
    throw new SyncCryptoError("密文的密钥参数不符合要求，没有解密。");
  }
  let plainText: string;
  try {
    const key = await deriveKey(password, base64ToBytes(file.salt), file.iterations, ["decrypt"]);
    const decrypted = await crypto.subtle.decrypt({ name: "AES-GCM", iv: buffer(base64ToBytes(file.iv)) }, key, buffer(base64ToBytes(file.ciphertext)));
    plainText = new TextDecoder().decode(decrypted);
  } catch (error) {
    if (error instanceof SyncCryptoError) throw error;
    throw new SyncPasswordError();
  }
  let raw: unknown;
  try {
    raw = JSON.parse(plainText);
  } catch {
    throw new SyncCryptoError("解开后的内容不是账本，没有改动本机。");
  }
  if (!raw || typeof raw !== "object") throw new SyncCryptoError("解开后的内容不是账本，没有改动本机。");
  const plain = raw as Partial<SyncPlain>;
  if (plain.app !== APP_ID || typeof plain.savedAt !== "number" || !isDoc(plain.doc)) {
    throw new SyncCryptoError("解开后的内容不是账本，没有改动本机。");
  }
  const editedAt = typeof plain.editedAt === "number" && Number.isFinite(plain.editedAt) ? plain.editedAt : undefined;
  return editedAt == null
    ? { app: APP_ID, savedAt: plain.savedAt, doc: plain.doc }
    : { app: APP_ID, savedAt: plain.savedAt, editedAt, doc: plain.doc };
}
