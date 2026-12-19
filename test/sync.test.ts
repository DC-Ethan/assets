import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { emptyDoc } from "../app/src/domain/plan.ts";
import { APP_ID, type Doc } from "../app/src/domain/types.ts";
import { SYNC_KDF_ITERATIONS, SyncCryptoError, SyncPasswordError, decryptPlain, docHash, encryptPlain, type SyncPlain } from "../app/src/sync/crypto.ts";
import { decideSync, syncBooks, syncPromptCopy, type SyncChoice, type SyncPrompt } from "../app/src/sync/engine.ts";
import { DEFAULT_SYNC_REPO, assertRepoTarget, fetchEncryptedBook, putEncryptedBook } from "../app/src/sync/github.ts";

const PASSWORD = "sync-password-demo";
const TOKEN = "test-token-demo";
const FAST_ITERATIONS = 2_000;
const root = path.resolve(import.meta.dirname, "..");

/** Fictional book. DEMO_ETF and these quantities are not a real account. */
function fictional(qty: string): Doc {
  const doc = emptyDoc(new Date("2020-01-15T00:00:00Z"));
  doc.plan.holds = [
    {
      id: "demo-etf",
      name: "DEMO_ETF",
      cat: "演示",
      cur: "USD",
      qty,
      px: "2",
      inc: true,
      note: "虚构",
      priceMode: "manual",
      section: "us",
      ticker: "DEMO_ETF",
    },
  ];
  doc.plan.cats = [{ id: "demo-cat", name: "演示", cur: "USD", amt: "", pct: "", cap: false, note: "" }];
  return doc;
}

function memoryGitHub() {
  let file: { sha: string; text: string } | null = null;
  let blob = 0;
  const events: string[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.origin, "https://api.github.com");
    assert.equal(url.pathname, "/repos/demo-user/assets-sync/contents/sync/book.enc.json");
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("Authorization"), `Bearer ${TOKEN}`);
    if (init?.method === "PUT") {
      events.push("write");
      const body = JSON.parse(String(init.body)) as { message: string; content: string; sha?: string };
      assert.equal(body.message, "Update encrypted book");
      const text = Buffer.from(body.content, "base64").toString("utf8");
      assert.equal(text.includes("DEMO_ETF"), false);
      assert.equal(text.includes(PASSWORD), false);
      assert.equal(text.includes(TOKEN), false);
      if (file && body.sha !== file.sha) return new Response("conflict", { status: 409 });
      blob += 1;
      file = { sha: `blob-${blob}`, text };
      return new Response(JSON.stringify({ content: { sha: file.sha } }), { status: 201 });
    }
    events.push("read");
    if (!file) return new Response("missing", { status: 404 });
    const wrapped = Buffer.from(file.text, "utf8").toString("base64").replace(/.{60}/g, "$&\n");
    return new Response(JSON.stringify({ type: "file", encoding: "base64", sha: file.sha, content: wrapped }), { status: 200 });
  };
  return {
    events,
    fetchImpl,
    text: () => file?.text ?? "",
    async seed(doc: Doc, savedAt: number, password = PASSWORD) {
      const cipher = await encryptPlain({ app: APP_ID, savedAt, doc } satisfies SyncPlain, password, FAST_ITERATIONS);
      file = { sha: "blob-remote", text: JSON.stringify(cipher) };
    },
  };
}

async function run(options: {
  local: Doc;
  localSavedAt: number;
  remote?: { doc: Doc; savedAt: number; password?: string } | null;
  base?: { sha: string; hash: string } | null;
  choose?: (prompt: SyncPrompt) => SyncChoice;
}) {
  const remoteStore = memoryGitHub();
  if (options.remote) await remoteStore.seed(options.remote.doc, options.remote.savedAt, options.remote.password);
  const prompts: SyncPrompt[] = [];
  const result = await syncBooks({
    getLocal: () => ({ doc: options.local, savedAt: options.localSavedAt }),
    password: PASSWORD,
    base: options.base ?? null,
    iterations: FAST_ITERATIONS,
    readRemote: () => fetchEncryptedBook({ owner: "demo-user", repo: DEFAULT_SYNC_REPO, token: TOKEN, fetchImpl: remoteStore.fetchImpl }),
    writeRemote: (text, sha) => putEncryptedBook({ owner: "demo-user", repo: DEFAULT_SYNC_REPO, token: TOKEN, text, sha, fetchImpl: remoteStore.fetchImpl }),
    backup: async () => {
      remoteStore.events.push("backup");
    },
    ask: async (prompt) => {
      prompts.push(prompt);
      return options.choose?.(prompt) ?? "cancel";
    },
  });
  return { result, prompts, events: remoteStore.events, text: remoteStore.text() };
}

test("encrypting DEMO_ETF decrypts with the same password and rejects the wrong one", async () => {
  const plain = { app: APP_ID, savedAt: 20, doc: fictional("1") } satisfies SyncPlain;
  const first = await encryptPlain(plain, PASSWORD, FAST_ITERATIONS);
  const second = await encryptPlain(plain, PASSWORD, FAST_ITERATIONS);
  assert.notEqual(first.salt, second.salt);
  assert.notEqual(first.iv, second.iv);
  assert.notEqual(first.ciphertext, second.ciphertext);
  const back = await decryptPlain(first, PASSWORD, FAST_ITERATIONS);
  assert.equal(back.doc.plan.holds[0]?.name, "DEMO_ETF");
  assert.equal(back.doc.plan.holds[0]?.qty, "1");
  assert.deepEqual(Object.keys(back).sort(), ["app", "doc", "savedAt"]);
  const encoded = JSON.stringify(first);
  assert.equal(encoded.includes("DEMO_ETF"), false);
  assert.equal(encoded.includes(PASSWORD), false);
  assert.equal(encoded.includes(TOKEN), false);
  await assert.rejects(() => decryptPlain(first, "wrong-password", FAST_ITERATIONS), SyncPasswordError);
});

test("the production key derivation is PBKDF2-SHA-256 at the OWASP iteration count", async () => {
  assert.ok(SYNC_KDF_ITERATIONS >= 600_000);
  const cipher = await encryptPlain({ app: APP_ID, savedAt: 30, doc: fictional("1") }, PASSWORD);
  assert.equal(cipher.kdf, "PBKDF2");
  assert.equal(cipher.hash, "SHA-256");
  assert.equal(cipher.iterations, SYNC_KDF_ITERATIONS);
  const back = await decryptPlain(cipher, PASSWORD);
  assert.equal(back.doc.plan.holds[0]?.ticker, "DEMO_ETF");
  await assert.rejects(() => decryptPlain(cipher, "wrong-password"), SyncPasswordError);
  const weak = await encryptPlain({ app: APP_ID, savedAt: 30, doc: fictional("1") }, PASSWORD, FAST_ITERATIONS);
  await assert.rejects(() => decryptPlain(weak, PASSWORD), SyncCryptoError);
});

test("the first connection does not let a newer timestamp overwrite either side", () => {
  const newerRemote = decideSync({
    linked: false,
    localHash: "baseline",
    localSavedAt: 1_000,
    base: null,
    remote: { sha: "phone", hash: "phone-book", savedAt: 9_000 },
  });
  assert.equal(newerRemote.type, "ask");
  if (newerRemote.type !== "ask") return;
  assert.equal(newerRemote.prompt.kind, "first");
  assert.equal(syncPromptCopy(newerRemote.prompt).confirmLabel, "以本机这份为准上传");
  assert.equal(syncPromptCopy(newerRemote.prompt).altLabel, "改用仓库里的那份");

  const newerLocal = decideSync({
    linked: false,
    localHash: "baseline",
    localSavedAt: 9_000,
    base: null,
    remote: { sha: "phone", hash: "phone-book", savedAt: 1_000 },
  });
  assert.equal(newerLocal.type, "ask");
  if (newerLocal.type === "ask") assert.equal(newerLocal.prompt.kind, "first");
});

test("after a baseline, only the side that changed is applied, and both sides ask", () => {
  const upload = decideSync({
    linked: true,
    localHash: "edited",
    localSavedAt: 100,
    base: { sha: "sha-1", hash: "same" },
    remote: { sha: "sha-1", hash: "same", savedAt: 99_000 },
  });
  assert.equal(upload.type, "upload");

  const download = decideSync({
    linked: true,
    localHash: "same",
    localSavedAt: 99_000,
    base: { sha: "sha-1", hash: "same" },
    remote: { sha: "sha-2", hash: "other", savedAt: 100 },
  });
  assert.equal(download.type, "download");

  const both = decideSync({
    linked: true,
    localHash: "local-edit",
    localSavedAt: 100,
    base: { sha: "sha-1", hash: "base" },
    remote: { sha: "sha-2", hash: "remote-edit", savedAt: 99_000 },
  });
  assert.equal(both.type, "ask");
  if (both.type === "ask") assert.equal(both.prompt.kind, "conflict");
});

test("a newer remote book waits for an explicit upload on the first connection", async () => {
  const cancelled = await run({
    local: fictional("3"),
    localSavedAt: 1_700_000_000_000,
    remote: { doc: fictional("9"), savedAt: 1_800_000_000_000 },
    choose: () => "cancel",
  });
  assert.equal(cancelled.result.type, "cancelled");
  assert.equal(cancelled.prompts[0]?.kind, "first");
  assert.ok((cancelled.prompts[0]?.remoteSavedAt ?? 0) > (cancelled.prompts[0]?.localSavedAt ?? 0));
  assert.equal(cancelled.events.includes("backup"), false);
  assert.equal(cancelled.events.includes("write"), false);

  const uploaded = await run({
    local: fictional("3"),
    localSavedAt: 1_700_000_000_000,
    remote: { doc: fictional("9"), savedAt: 1_800_000_000_000 },
    choose: () => "upload",
  });
  assert.equal(uploaded.result.type, "uploaded");
  assert.ok(uploaded.events.indexOf("backup") < uploaded.events.indexOf("write"));
  const stored = await decryptPlain(JSON.parse(uploaded.text), PASSWORD, FAST_ITERATIONS);
  assert.equal(stored.doc.plan.holds[0]?.qty, "3");
  assert.equal(uploaded.text.includes("DEMO_ETF"), false);
  assert.equal(uploaded.text.includes(TOKEN), false);

  const adopted = await run({
    local: fictional("3"),
    localSavedAt: 1_900_000_000_000,
    remote: { doc: fictional("9"), savedAt: 1_000 },
    choose: () => "download",
  });
  assert.equal(adopted.result.type, "downloaded");
  if (adopted.result.type === "downloaded") assert.equal(adopted.result.doc.plan.holds[0]?.qty, "9");
  assert.equal(adopted.events.includes("backup"), true);
  assert.equal(adopted.events.includes("write"), false);
});

test("an empty private repo is not uploaded until this device is chosen as the baseline", async () => {
  const cancelled = await run({ local: fictional("3"), localSavedAt: 5_000, choose: () => "cancel" });
  assert.equal(cancelled.result.type, "cancelled");
  assert.equal(cancelled.prompts[0]?.kind, "first");
  assert.equal(cancelled.prompts[0]?.remoteSavedAt, null);
  assert.equal(cancelled.events.includes("write"), false);

  const uploaded = await run({ local: fictional("3"), localSavedAt: 5_000, choose: () => "upload" });
  assert.equal(uploaded.result.type, "uploaded");
  assert.ok(uploaded.events.indexOf("backup") < uploaded.events.indexOf("write"));
  assert.equal(uploaded.text.includes(PASSWORD), false);
});

test("a linked device uploads only a local change and downloads only a remote change", async () => {
  const original = fictional("3");
  const hash = await docHash(original);
  const base = { sha: "blob-remote", hash };

  const uploaded = await run({
    local: fictional("4"),
    localSavedAt: 100,
    remote: { doc: original, savedAt: 99_000 },
    base,
  });
  assert.equal(uploaded.prompts.length, 0);
  assert.equal(uploaded.result.type, "uploaded");
  assert.ok(uploaded.events.indexOf("backup") < uploaded.events.indexOf("write"));
  const stored = await decryptPlain(JSON.parse(uploaded.text), PASSWORD, FAST_ITERATIONS);
  assert.equal(stored.doc.plan.holds[0]?.qty, "4");

  const downloaded = await run({
    local: original,
    localSavedAt: 99_000,
    remote: { doc: fictional("8"), savedAt: 100 },
    base,
  });
  assert.equal(downloaded.prompts.length, 0);
  assert.equal(downloaded.result.type, "downloaded");
  if (downloaded.result.type === "downloaded") assert.equal(downloaded.result.doc.plan.holds[0]?.qty, "8");
  assert.equal(downloaded.events.includes("backup"), true);
  assert.equal(downloaded.events.includes("write"), false);
});

test("both sides changing asks before anything is overwritten", async () => {
  const hash = await docHash(fictional("3"));
  const asked = await run({
    local: fictional("4"),
    localSavedAt: 1_000,
    remote: { doc: fictional("8"), savedAt: 9_000_000_000_000 },
    base: { sha: "blob-remote", hash },
    choose: () => "cancel",
  });
  assert.equal(asked.result.type, "cancelled");
  assert.equal(asked.prompts[0]?.kind, "conflict");
  assert.equal(syncPromptCopy(asked.prompts[0]!).confirmLabel, "保留本机并上传");
  assert.equal(asked.events.includes("backup"), false);
  assert.equal(asked.events.includes("write"), false);
});

test("the wrong sync password changes nothing", async () => {
  const wrong = await run({
    local: fictional("3"),
    localSavedAt: 1_000,
    remote: { doc: fictional("9"), savedAt: 2_000, password: "other-password" },
    base: { sha: "blob-remote", hash: "stale" },
  });
  assert.equal(wrong.result.type, "error");
  if (wrong.result.type === "error") assert.match(wrong.result.message, /密码/);
  assert.equal(wrong.events.includes("backup"), false);
  assert.equal(wrong.events.includes("write"), false);
  assert.equal(wrong.prompts.length, 0);
});

test("sync requests stay on the GitHub API for the private repo the user named", async () => {
  assert.equal(DEFAULT_SYNC_REPO, "assets-sync");
  assert.throws(() => assertRepoTarget("demo-user", "DC-Ethan/assets"));
  assert.throws(() => assertRepoTarget("demo-user", "../assets"));
  let seen = "";
  const fetchImpl: typeof fetch = async (input) => {
    seen = String(input);
    return new Response("missing", { status: 404 });
  };
  const missing = await fetchEncryptedBook({ owner: "demo-user", repo: "assets-sync", token: TOKEN, fetchImpl });
  assert.equal(missing, null);
  assert.equal(seen, "https://api.github.com/repos/demo-user/assets-sync/contents/sync/book.enc.json");
  assert.equal(seen.includes("DC-Ethan"), false);
});

test("the public repo does not contain an access token or plaintext demo holdings outside tests", () => {
  const tokenHits: string[] = [];
  const plaintextHits: string[] = [];
  const skipDir = new Set(["node_modules", "dist", ".git"]);
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (skipDir.has(name)) continue;
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) {
        walk(full);
        continue;
      }
      if (/\.(png|jpe?g|webp|ico|woff2?)$/i.test(name)) continue;
      const text = readFileSync(full);
      const source = text.toString("utf8");
      if (/github_pat_[A-Za-z0-9_]{20,}/.test(source) || /ghp_[A-Za-z0-9]{20,}/.test(source) || /gho_[A-Za-z0-9]{20,}/.test(source)) tokenHits.push(path.relative(root, full));
      const relative = path.relative(root, full);
      if (!relative.startsWith(`test${path.sep}`) && source.includes("DEMO_ETF")) plaintextHits.push(relative);
    }
  };
  walk(root);
  assert.deepEqual(tokenHits, []);
  assert.deepEqual(plaintextHits, []);

  const policy = readFileSync(path.join(root, "tools/harden-dist.mjs"), "utf8");
  const line = policy.split("\n").find((row) => row.includes("connect-src"));
  assert.ok(line);
  const origins = [...line.matchAll(/https:\/\/[^\s"']+/g)].map((match) => match[0]);
  assert.deepEqual(origins, [
    "https://quote.cnbc.com",
    "https://qt.gtimg.cn",
    "https://api.coingecko.com",
    "https://api.coinbase.com",
    "https://api.exchange.coinbase.com",
    "https://www.bitstamp.net",
    "https://open.er-api.com",
    "https://api.frankfurter.app",
    "https://api.gold-api.com",
    "https://www.sge.com.cn",
    "https://api.github.com",
  ]);

  const ui = readFileSync(path.join(root, "app/src/ui/data.tsx"), "utf8");
  assert.match(ui, /type="password"/);
  assert.doesNotMatch(ui, /meta\.syncToken/);
  assert.doesNotMatch(ui, /meta\.syncPassword/);
  assert.match(ui, /value=\{tokenDraft\}/);
  assert.match(ui, /value=\{passwordDraft\}/);
  const session = readFileSync(path.join(root, "app/src/plan-context.tsx"), "utf8");
  assert.match(session, /delete next\.syncToken/);
  assert.match(session, /delete next\.syncPassword/);
  assert.doesNotMatch(session, /iterations:/);
});
