import { base64ToBytes, bytesToBase64 } from "./crypto.ts";

/** Private repo name suggested in settings. The public site repo is never the default. */
export const DEFAULT_SYNC_REPO = "assets-sync";
export const SYNC_FILE_PATH = "sync/book.enc.json";

export class SyncError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SyncError";
  }
}

/** The file changed between read and write. Caller should read again. */
export class SyncRemoteMoved extends Error {
  constructor() {
    super("私有仓库刚被另一台设备写入，请再比对一次。");
    this.name = "SyncRemoteMoved";
  }
}

const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;

export function assertRepoTarget(owner: string, repo: string): void {
  if (!OWNER_RE.test(owner)) throw new SyncError("GitHub 账号格式无法识别。");
  if (!REPO_RE.test(repo) || repo.includes("..") || repo.startsWith(".") || repo.endsWith(".git")) {
    throw new SyncError("私有仓库名只能包含字母、数字、点、下划线和横线。");
  }
}

export interface RemoteFile {
  sha: string;
  text: string;
}

export interface GitHubClientOptions {
  owner: string;
  repo: string;
  token: string;
  fetchImpl?: typeof fetch;
}

function apiUrl(owner: string, repo: string): string {
  assertRepoTarget(owner, repo);
  const url = new URL(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${SYNC_FILE_PATH}`);
  if (url.origin !== "https://api.github.com") throw new SyncError("只允许访问 GitHub API。");
  return url.toString();
}

function headers(token: string, json: boolean): Headers {
  const result = new Headers();
  result.set("Accept", "application/vnd.github+json");
  result.set("Authorization", `Bearer ${token}`);
  result.set("X-GitHub-Api-Version", "2022-11-28");
  if (json) result.set("Content-Type", "application/json");
  return result;
}

async function request(url: string, token: string, init: RequestInit, fetchImpl: typeof fetch): Promise<Response> {
  if (new URL(url).origin !== "https://api.github.com") throw new SyncError("只允许访问 GitHub API。");
  return fetchImpl(url, {
    ...init,
    headers: headers(token, init.body != null),
    cache: "no-store",
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
  });
}

function rejectStatus(status: number): never {
  if (status === 401 || status === 403) {
    throw new SyncError("GitHub 拒绝了这台设备上的令牌。请使用只授权这一个私有仓库、并且只有 Contents 读写权限的 fine-grained token。");
  }
  if (status === 404) throw new SyncError("没有找到这个私有仓库。请先在 GitHub 建好它。应用不会创建仓库。");
  if (status === 409 || status === 422) throw new SyncRemoteMoved();
  throw new SyncError(`GitHub API 返回 ${status}，本机数据没有改。`);
}

export async function fetchEncryptedBook(options: GitHubClientOptions): Promise<RemoteFile | null> {
  const url = apiUrl(options.owner, options.repo);
  const response = await request(url, options.token, { method: "GET" }, options.fetchImpl ?? fetch);
  if (response.status === 404) return null;
  if (!response.ok) rejectStatus(response.status);
  const payload = (await response.json()) as { type?: string; encoding?: string; content?: string; sha?: string };
  if (payload.type !== "file" || payload.encoding !== "base64" || typeof payload.content !== "string" || typeof payload.sha !== "string") {
    throw new SyncError("私有仓库里的同步文件格式无法识别，没有改动本机。");
  }
  const text = new TextDecoder().decode(base64ToBytes(payload.content));
  return { sha: payload.sha, text };
}

export async function putEncryptedBook(options: GitHubClientOptions & { text: string; sha?: string }): Promise<{ sha: string }> {
  const url = apiUrl(options.owner, options.repo);
  const body: { message: string; content: string; sha?: string } = {
    message: "Update encrypted book",
    content: bytesToBase64(new TextEncoder().encode(options.text)),
  };
  if (options.sha) body.sha = options.sha;
  const response = await request(url, options.token, { method: "PUT", body: JSON.stringify(body) }, options.fetchImpl ?? fetch);
  if (!response.ok) rejectStatus(response.status);
  const payload = (await response.json()) as { content?: { sha?: string } };
  if (!payload.content?.sha) throw new SyncError("上传后没有拿到文件版本，请再比对一次。");
  return { sha: payload.content.sha };
}
