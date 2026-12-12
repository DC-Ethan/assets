import { APP_ID, type Doc, type Envelope } from "../domain/types.ts";
import { SYNC_KDF_ITERATIONS, SyncCryptoError, SyncPasswordError, decryptPlain, docHash, encryptPlain, parseCipherFile, type SyncPlain } from "./crypto.ts";
import { SyncError, SyncRemoteMoved, type RemoteFile } from "./github.ts";

export interface LocalBook {
  doc: Doc;
  savedAt: number;
}

export interface SyncBase {
  sha: string;
  hash: string;
}

export type SyncChoice = "upload" | "download" | "cancel";

export interface SyncPrompt {
  kind: "first" | "conflict" | "remote-missing";
  localSavedAt: number;
  remoteSavedAt: number | null;
  localChanged: boolean;
}

export type SyncDecision =
  | { type: "noop" }
  | { type: "link"; sha: string; hash: string }
  | { type: "upload"; remoteSha?: string }
  | { type: "download" }
  | { type: "ask"; prompt: SyncPrompt; remoteSha?: string };

/**
 * Decide how two books relate.
 * The first connection never picks a winner from savedAt: a newer clock on another device must not replace the baseline.
 * After a baseline exists, a one-sided content change is the newer copy. Both sides changing asks.
 */
export function decideSync(input: {
  linked: boolean;
  localHash: string;
  localSavedAt: number;
  base: SyncBase | null;
  remote: { sha: string; hash: string; savedAt: number } | null;
}): SyncDecision {
  const { localHash, localSavedAt, remote } = input;
  const base = input.linked ? input.base : null;
  if (!base) {
    if (!remote) return { type: "ask", prompt: { kind: "first", localSavedAt, remoteSavedAt: null, localChanged: true } };
    if (remote.hash === localHash) return { type: "link", sha: remote.sha, hash: remote.hash };
    return {
      type: "ask",
      prompt: { kind: "first", localSavedAt, remoteSavedAt: remote.savedAt, localChanged: true },
      remoteSha: remote.sha,
    };
  }

  const localChanged = localHash !== base.hash;
  if (!remote) return { type: "ask", prompt: { kind: "remote-missing", localSavedAt, remoteSavedAt: null, localChanged } };

  const remoteChanged = remote.hash !== base.hash;
  if (!localChanged && !remoteChanged) {
    if (remote.sha !== base.sha) return { type: "link", sha: remote.sha, hash: remote.hash };
    return { type: "noop" };
  }
  if (localChanged && !remoteChanged) return { type: "upload", remoteSha: remote.sha };
  if (!localChanged && remoteChanged) return { type: "download" };
  return {
    type: "ask",
    prompt: { kind: "conflict", localSavedAt, remoteSavedAt: remote.savedAt, localChanged: true },
    remoteSha: remote.sha,
  };
}

export type SyncResult =
  | { type: "noop"; message: string }
  | { type: "linked"; sha: string; hash: string; message: string }
  | { type: "uploaded"; sha: string; hash: string; message: string }
  | { type: "downloaded"; doc: Doc; sha: string; hash: string; message: string }
  | { type: "cancelled"; message: string }
  | { type: "error"; message: string }
  | { type: "stale" };

export interface SyncInput {
  getLocal: () => LocalBook;
  password: string;
  base: SyncBase | null;
  readRemote: () => Promise<RemoteFile | null>;
  writeRemote: (text: string, sha: string | undefined) => Promise<{ sha: string }>;
  backup: (envelope: Envelope) => Promise<void>;
  ask: (prompt: SyncPrompt) => Promise<SyncChoice>;
  stillCurrent?: () => boolean;
  /**
   * Encryption cost for this call, also the lowest PBKDF2 count accepted when decrypting.
   * Production omits it and uses {@link SYNC_KDF_ITERATIONS}.
   */
  iterations?: number;
  retried?: boolean;
}

interface OpenedRemote {
  sha: string;
  plain: SyncPlain;
  hash: string;
}

function alive(input: SyncInput): boolean {
  return input.stillCurrent?.() !== false;
}

function savedAtOf(local: LocalBook): number {
  return local.savedAt > 0 ? local.savedAt : Date.now();
}

export function syncPromptCopy(prompt: SyncPrompt): { title: string; body: string; confirmLabel: string; altLabel?: string } {
  const local = `本机保存时间：${formatSyncTime(prompt.localSavedAt)}。`;
  if (prompt.kind === "first") {
    const remote = prompt.remoteSavedAt == null
      ? "私有仓库里还没有加密账本。"
      : `仓库里那份的保存时间：${formatSyncTime(prompt.remoteSavedAt)}。不会因为这份时间较新就自动覆盖。`;
    return {
      title: "首次同步",
      body: `这是这台设备第一次连接私有仓库。不会因为另一台设备的修改时间较新，就自动覆盖基准。\n\n${local}\n${remote}\n\n要以这台设备上的账本作为基准，请选「以本机这份为准上传」。如果基准已经由另一台设备上传，请改用仓库里的那份。\n\n覆盖任何一端之前，会先把当前本机账本备份在这台设备上。`,
      confirmLabel: "以本机这份为准上传",
      altLabel: prompt.remoteSavedAt == null ? undefined : "改用仓库里的那份",
    };
  }
  if (prompt.kind === "conflict") {
    return {
      title: "两边都改过",
      body: `上次同步之后，这台设备和私有仓库都有修改。请选择保留哪一边，不会自动覆盖。\n\n${local}\n仓库保存时间：${formatSyncTime(prompt.remoteSavedAt ?? 0)}。\n\n覆盖本机之前会先在这台设备留一份备份。`,
      confirmLabel: "保留本机并上传",
      altLabel: "保留仓库里的",
    };
  }
  const changed = prompt.localChanged ? "本机也有修改。" : "本机没有新的修改。";
  return {
    title: "仓库里没有加密账本",
    body: `上次同步之后，私有仓库里的加密文件不见了。${changed}本机不会被自动清空。\n\n${local}\n\n可以重新以本机这份上传。上传前会先在本机留一份备份。`,
    confirmLabel: "以本机这份为准上传",
  };
}

export function formatSyncTime(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "还没有保存时间";
  const date = new Date(ms);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

async function openRemote(file: RemoteFile | null, input: SyncInput): Promise<OpenedRemote | null | SyncResult> {
  if (!file) return null;
  let cipher;
  try {
    cipher = parseCipherFile(file.text);
  } catch (error) {
    return { type: "error", message: error instanceof Error ? error.message : "仓库里的文件不是本应用的密文，没有改动本机。" };
  }
  try {
    const plain = await decryptPlain(cipher, input.password, input.iterations ?? SYNC_KDF_ITERATIONS);
    return { sha: file.sha, plain, hash: await docHash(plain.doc) };
  } catch (error) {
    if (error instanceof SyncPasswordError) return { type: "error", message: error.message };
    if (error instanceof SyncCryptoError) return { type: "error", message: error.message };
    return { type: "error", message: "密文无法解密，没有改动本机或仓库。" };
  }
}

function isResult(value: OpenedRemote | null | SyncResult): value is SyncResult {
  return !!value && "type" in value;
}

async function backupFirst(input: SyncInput, book: LocalBook): Promise<string | null> {
  try {
    await input.backup({ doc: book.doc, savedAt: book.savedAt });
    return null;
  } catch {
    return "没能在本机留下备份，因此没有覆盖。";
  }
}

async function upload(input: SyncInput, book: LocalBook, hash: string, remoteSha: string | undefined, message: string): Promise<SyncResult> {
  if (!alive(input)) return { type: "stale" };
  const failed = await backupFirst(input, book);
  if (failed) return { type: "error", message: failed };
  const cipher = await encryptPlain({ app: APP_ID, savedAt: book.savedAt, doc: book.doc }, input.password, input.iterations ?? SYNC_KDF_ITERATIONS);
  if (!alive(input)) return { type: "stale" };
  const latest = await docHash(input.getLocal().doc);
  if (latest !== hash) return { type: "error", message: "加密期间本机账本又有修改，没有上传。请再比对一次。" };
  const written = await input.writeRemote(JSON.stringify(cipher), remoteSha);
  return { type: "uploaded", sha: written.sha, hash, message };
}

async function download(input: SyncInput, book: LocalBook, localHash: string, remote: OpenedRemote, message: string): Promise<SyncResult> {
  if (!alive(input)) return { type: "stale" };
  const latest = await docHash(input.getLocal().doc);
  if (latest !== localHash) return { type: "error", message: "比对期间本机账本又有修改，没有覆盖本机。" };
  const failed = await backupFirst(input, book);
  if (failed) return { type: "error", message: failed };
  return { type: "downloaded", doc: remote.plain.doc, sha: remote.sha, hash: remote.hash, message };
}

async function act(input: SyncInput, remote: OpenedRemote | null): Promise<SyncResult> {
  if (!alive(input)) return { type: "stale" };
  const local = input.getLocal();
  const book = { doc: local.doc, savedAt: savedAtOf(local) };
  const localHash = await docHash(book.doc);
  const decision = decideSync({
    linked: input.base != null,
    localHash,
    localSavedAt: book.savedAt,
    base: input.base,
    remote: remote ? { sha: remote.sha, hash: remote.hash, savedAt: remote.plain.savedAt } : null,
  });
  if (!alive(input)) return { type: "stale" };

  if (decision.type === "noop") return { type: "noop", message: "两边都没有新的修改。" };
  if (decision.type === "link") {
    return { type: "linked", sha: decision.sha, hash: decision.hash, message: "本机和仓库里的账本相同，已记下同步基准。没有覆盖任何一边。" };
  }
  if (decision.type === "upload") {
    return upload(input, book, localHash, decision.remoteSha, "只有本机改过，已把较新的这份加密上传。覆盖前已在本机留了备份。");
  }
  if (decision.type === "download") {
    if (!remote) return { type: "error", message: "仓库里没有可恢复的账本，本机没有改。" };
    return download(input, book, localHash, remote, "只有仓库改过，已用较新的那份替换本机。覆盖前已在本机留了备份。");
  }

  const choice = await input.ask(decision.prompt);
  if (!alive(input)) return { type: "stale" };
  if (choice === "cancel") return { type: "cancelled", message: "已取消。本机和仓库都没有改。" };
  const fresh = input.getLocal();
  const freshBook = { doc: fresh.doc, savedAt: savedAtOf(fresh) };
  if ((await docHash(freshBook.doc)) !== localHash) {
    return { type: "error", message: "选择期间本机账本又有修改，没有上传，也没有覆盖本机。请再比对一次。" };
  }
  if (choice === "upload") {
    const message = decision.prompt.kind === "conflict"
      ? "已按你的选择保留本机并加密上传。覆盖前已在本机留了备份。"
      : "已按你的选择，以本机这份为准写入私有仓库。仓库里只有密文。覆盖前已在本机留了备份。";
    return upload(input, freshBook, localHash, decision.remoteSha, message);
  }
  if (!remote) return { type: "error", message: "仓库里没有可恢复的账本，本机没有改。" };
  const message = decision.prompt.kind === "conflict"
    ? "已按你的选择保留仓库里的那份。覆盖前的本机账本已备份在这台设备上。"
    : "已按你的选择改用仓库里的账本。覆盖前的本机账本已备份在这台设备上。";
  return download(input, freshBook, localHash, remote, message);
}

async function syncOnce(input: SyncInput): Promise<SyncResult> {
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
  try {
    return await syncOnce(input);
  } catch (error) {
    if (error instanceof SyncRemoteMoved && !input.retried) {
      try {
        return await syncOnce({ ...input, retried: true });
      } catch (again) {
        if (again instanceof SyncError || again instanceof SyncRemoteMoved) return { type: "error", message: again.message };
        throw again;
      }
    }
    if (error instanceof SyncError || error instanceof SyncRemoteMoved) return { type: "error", message: error.message };
    throw error;
  }
}
