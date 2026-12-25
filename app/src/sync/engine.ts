import { APP_ID, type Doc, type Envelope } from "../domain/types.ts";
import { SYNC_KDF_ITERATIONS, SyncCryptoError, SyncPasswordError, decryptPlain, docHash, encryptPlain, isBlankBook, parseCipherFile, userDocHash, type SyncPlain } from "./crypto.ts";
import { SyncError, SyncRemoteMoved, type RemoteFile } from "./github.ts";

/** How often a visible page checks the private repo for another device's upload. */
export const SYNC_POLL_MS = 15_000;

export interface LocalBook {
  doc: Doc;
  savedAt: number;
  editedAt: number;
}

export interface SyncBase {
  sha: string;
  hash: string;
  userHash?: string;
}

export type SyncDecision =
  | { type: "noop" }
  | { type: "link"; sha: string; hash: string }
  | { type: "upload"; remoteSha?: string; keepRemote?: boolean }
  | { type: "download"; keepRemote?: boolean };

interface BookStamp {
  hash: string;
  userHash: string;
  savedAt: number;
  editedAt: number;
  blank: boolean;
}

function revisionOf(book: { editedAt: number; savedAt: number }): number {
  if (book.editedAt > 0) return book.editedAt;
  return 0;
}

/** Later user edit wins. A missing editedAt is not treated as a user edit. Equal times fall back to the content hash. */
function localWinsConflict(local: BookStamp, remote: BookStamp): boolean {
  const localRev = revisionOf(local);
  const remoteRev = revisionOf(remote);
  if (localRev !== remoteRev) return localRev > remoteRev;
  if (localRev === 0 && remoteRev === 0 && local.savedAt !== remote.savedAt) return local.savedAt > remote.savedAt;
  if (local.userHash !== remote.userHash) return local.userHash > remote.userHash;
  return local.hash >= remote.hash;
}

/**
 * Decide how two books relate. Never asks the user.
 * A blank first connection downloads a remote book so a newly opened device cannot wipe the baseline.
 * After a baseline, a one-sided user-data change is applied. Both sides changing keeps the later edit.
 */
export function decideSync(input: {
  linked: boolean;
  local: BookStamp;
  base: SyncBase | null;
  remote: (BookStamp & { sha: string }) | null;
}): SyncDecision {
  const { local, remote } = input;
  const base = input.linked ? input.base : null;

  if (!base) {
    if (!remote) return { type: "upload" };
    if (remote.hash === local.hash) return { type: "link", sha: remote.sha, hash: remote.hash };
    if (local.blank && !remote.blank) return { type: "download" };
    if (!local.blank && remote.blank) return { type: "upload", remoteSha: remote.sha, keepRemote: true };
    const winner = localWinsConflict(local, remote) ? "upload" : "download";
    return winner === "upload"
      ? { type: "upload", remoteSha: remote.sha, keepRemote: true }
      : { type: "download", keepRemote: true };
  }

  if (!remote) return { type: "upload" };

  if (local.userHash === remote.userHash) {
    if (local.hash === remote.hash) {
      if (remote.sha !== base.sha || local.hash !== base.hash) return { type: "link", sha: remote.sha, hash: remote.hash };
      return { type: "noop" };
    }
    if (remote.sha !== base.sha) return { type: "link", sha: remote.sha, hash: remote.hash };
    return { type: "noop" };
  }

  if (!base.userHash) {
    return localWinsConflict(local, remote)
      ? { type: "upload", remoteSha: remote.sha, keepRemote: true }
      : { type: "download", keepRemote: true };
  }

  const localUserChanged = local.userHash !== base.userHash;
  const remoteUserChanged = remote.userHash !== base.userHash;
  if (!localUserChanged && remoteUserChanged) return { type: "download" };
  if (localUserChanged && !remoteUserChanged) return { type: "upload", remoteSha: remote.sha };
  if (!localUserChanged && !remoteUserChanged) {
    if (remote.sha !== base.sha) return { type: "link", sha: remote.sha, hash: remote.hash };
    return { type: "noop" };
  }

  return localWinsConflict(local, remote)
    ? { type: "upload", remoteSha: remote.sha, keepRemote: true }
    : { type: "download", keepRemote: true };
}

export type SyncResult =
  | { type: "noop"; sha: string; hash: string; userHash: string; message: string }
  | { type: "linked"; sha: string; hash: string; userHash: string; message: string }
  | { type: "uploaded"; sha: string; hash: string; userHash: string; message: string }
  | { type: "downloaded"; doc: Doc; sha: string; hash: string; userHash: string; editedAt: number; savedAt: number; message: string }
  | { type: "error"; message: string }
  | { type: "stale" };

type SyncAttempt = SyncResult | { type: "retry" };

export interface SyncInput {
  getLocal: () => LocalBook;
  password: string;
  base: SyncBase | null;
  readRemote: () => Promise<RemoteFile | null>;
  writeRemote: (text: string, sha: string | undefined) => Promise<{ sha: string }>;
  backup: (local: Envelope, replacedRemote?: Envelope) => Promise<void>;
  stillCurrent?: () => boolean;
  /**
   * Encryption cost for this call, also the lowest PBKDF2 count accepted when decrypting.
   * Production omits it and uses {@link SYNC_KDF_ITERATIONS}.
   */
  iterations?: number;
}

interface OpenedRemote {
  sha: string;
  plain: SyncPlain;
  hash: string;
  userHash: string;
}

function alive(input: SyncInput): boolean {
  return input.stillCurrent?.() !== false;
}

function savedAtOf(local: LocalBook): number {
  return local.savedAt > 0 ? local.savedAt : Date.now();
}

function editedAtOf(local: LocalBook): number {
  return local.editedAt > 0 ? local.editedAt : 0;
}

async function stampOf(doc: Doc, savedAt: number, editedAt: number): Promise<BookStamp> {
  return {
    hash: await docHash(doc),
    userHash: await userDocHash(doc),
    savedAt,
    editedAt,
    blank: isBlankBook(doc),
  };
}

async function openRemote(file: RemoteFile | null, input: SyncInput): Promise<OpenedRemote | null | SyncAttempt> {
  if (!file) return null;
  let cipher;
  try {
    cipher = parseCipherFile(file.text);
  } catch (error) {
    return { type: "error", message: error instanceof Error ? error.message : "仓库里的文件不是本应用的密文，没有改动本机。" };
  }
  try {
    const plain = await decryptPlain(cipher, input.password, input.iterations ?? SYNC_KDF_ITERATIONS);
    return { sha: file.sha, plain, hash: await docHash(plain.doc), userHash: await userDocHash(plain.doc) };
  } catch (error) {
    if (error instanceof SyncPasswordError) return { type: "error", message: error.message };
    if (error instanceof SyncCryptoError) return { type: "error", message: error.message };
    return { type: "error", message: "密文无法解密，没有改动本机或仓库。" };
  }
}

function isResult(value: OpenedRemote | null | SyncAttempt): value is SyncAttempt {
  return !!value && "type" in value;
}

async function backupFirst(input: SyncInput, book: LocalBook, replacedRemote?: Envelope): Promise<string | null> {
  try {
    await input.backup({ doc: book.doc, savedAt: book.savedAt, editedAt: book.editedAt }, replacedRemote);
    return null;
  } catch {
    return "没能在本机留下备份，因此没有覆盖。";
  }
}

function remoteEnvelope(remote: OpenedRemote): Envelope {
  return {
    doc: remote.plain.doc,
    savedAt: remote.plain.savedAt,
    editedAt: remote.plain.editedAt && remote.plain.editedAt > 0 ? remote.plain.editedAt : 0,
  };
}

async function upload(input: SyncInput, book: LocalBook, hash: string, userHash: string, remoteSha: string | undefined, remote: OpenedRemote | null, keepRemote: boolean, message: string): Promise<SyncAttempt> {
  if (!alive(input)) return { type: "stale" };
  const failed = await backupFirst(input, book, keepRemote && remote ? remoteEnvelope(remote) : undefined);
  if (failed) return { type: "error", message: failed };
  const cipher = await encryptPlain(
    { app: APP_ID, savedAt: book.savedAt, editedAt: book.editedAt, doc: book.doc },
    input.password,
    input.iterations ?? SYNC_KDF_ITERATIONS,
  );
  if (!alive(input)) return { type: "stale" };
  const latest = await docHash(input.getLocal().doc);
  if (latest !== hash) return { type: "retry" };
  const written = await input.writeRemote(JSON.stringify(cipher), remoteSha);
  return { type: "uploaded", sha: written.sha, hash, userHash, message };
}

async function download(input: SyncInput, book: LocalBook, localHash: string, remote: OpenedRemote, keepRemote: boolean, message: string): Promise<SyncAttempt> {
  if (!alive(input)) return { type: "stale" };
  const latest = await docHash(input.getLocal().doc);
  if (latest !== localHash) return { type: "retry" };
  const failed = await backupFirst(input, book, keepRemote ? remoteEnvelope(remote) : undefined);
  if (failed) return { type: "error", message: failed };
  return {
    type: "downloaded",
    doc: remote.plain.doc,
    sha: remote.sha,
    hash: remote.hash,
    userHash: remote.userHash,
    editedAt: remote.plain.editedAt && remote.plain.editedAt > 0 ? remote.plain.editedAt : 0,
    savedAt: remote.plain.savedAt,
    message,
  };
}

async function act(input: SyncInput, remote: OpenedRemote | null): Promise<SyncAttempt> {
  if (!alive(input)) return { type: "stale" };
  const local = input.getLocal();
  const book = { doc: local.doc, savedAt: savedAtOf(local), editedAt: editedAtOf(local) };
  const localStamp = await stampOf(book.doc, book.savedAt, book.editedAt);
  const decision = decideSync({
    linked: input.base != null,
    local: localStamp,
    base: input.base,
    remote: remote
      ? {
          sha: remote.sha,
          hash: remote.hash,
          userHash: remote.userHash,
          savedAt: remote.plain.savedAt,
          editedAt: remote.plain.editedAt && remote.plain.editedAt > 0 ? remote.plain.editedAt : 0,
          blank: isBlankBook(remote.plain.doc),
        }
      : null,
  });
  if (!alive(input)) return { type: "stale" };

  if (decision.type === "noop") {
    return {
      type: "noop",
      sha: remote?.sha ?? input.base?.sha ?? "",
      hash: localStamp.hash,
      userHash: localStamp.userHash,
      message: "两边都没有新的修改。",
    };
  }
  if (decision.type === "link") {
    return { type: "linked", sha: decision.sha, hash: decision.hash, userHash: remote?.userHash ?? localStamp.userHash, message: "本机和仓库里的账本相同，已记下同步基准。没有覆盖任何一边。" };
  }
  if (decision.type === "upload") {
    const conflict = decision.keepRemote === true;
    const message = conflict
      ? "两边都改过，已按较晚的修改时间保留这一份并加密上传。被替换的本机账本和仓库账本都已备份在这台设备上。"
      : "本机有更新，已加密上传。覆盖前已在本机留了备份。";
    return upload(input, book, localStamp.hash, localStamp.userHash, decision.remoteSha, remote, conflict, message);
  }
  if (!remote) return { type: "error", message: "仓库里没有可恢复的账本，本机没有改。" };
  const conflict = decision.keepRemote === true;
  const message = conflict
    ? "两边都改过，已按较晚的修改时间改用仓库里的那份。覆盖前的本机账本已备份在这台设备上。"
    : "仓库里有更新，已用那份替换本机。覆盖前已在本机留了备份。";
  return download(input, book, localStamp.hash, remote, conflict, message);
}

async function syncOnce(input: SyncInput): Promise<SyncAttempt> {
  if (!alive(input)) return { type: "stale" };
  let file: RemoteFile | null;
  try {
    file = await input.readRemote();
  } catch (error) {
    if (error instanceof SyncRemoteMoved) throw error;
    if (error instanceof SyncError) return { type: "error", message: error.message };
    return { type: "error", message: "没有读到私有仓库，本机数据没有改。" };
  }
  if (!alive(input)) return { type: "stale" };
  const opened = await openRemote(file, input);
  if (isResult(opened)) return opened;
  return act(input, opened);
}

export async function syncBooks(input: SyncInput): Promise<SyncResult> {
  let last: SyncAttempt = { type: "error", message: "同步没有完成，本机数据没有改。" };
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      last = await syncOnce(input);
    } catch (error) {
      if (error instanceof SyncRemoteMoved && attempt < 3) continue;
      if (error instanceof SyncError || error instanceof SyncRemoteMoved) return { type: "error", message: error.message };
      throw error;
    }
    if (last.type !== "retry") return last;
  }
  return { type: "error", message: "同步期间账本又有修改，没有覆盖。稍后会再试。" };
}
