import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { exportDoc, parseBackupText } from "../app/src/domain/io.ts";
import { emptyDoc } from "../app/src/domain/plan.ts";
import { APP_ID, type Doc, type Envelope } from "../app/src/domain/types.ts";
import { SYNC_KDF_ITERATIONS, SyncCryptoError, SyncPasswordError, decryptPlain, docHash, encryptPlain, userDocHash, type SyncPlain } from "../app/src/sync/crypto.ts";
import { SYNC_POLL_MS, decideSync, syncBooks } from "../app/src/sync/engine.ts";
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
    async seed(doc: Doc, savedAt: number, password = PASSWORD, editedAt = savedAt) {
      const cipher = await encryptPlain({ app: APP_ID, savedAt, editedAt, doc } satisfies SyncPlain, password, FAST_ITERATIONS);
      file = { sha: "blob-remote", text: JSON.stringify(cipher) };
    },
    sha: () => file?.sha ?? "",
  };
}

async function run(options: {
  local: Doc;
  localSavedAt: number;
  localEditedAt?: number;
  remote?: { doc: Doc; savedAt: number; editedAt?: number; password?: string } | null;
  base?: { sha: string; hash: string; userHash?: string } | null;
  backups?: Envelope[];
}) {
  const remoteStore = memoryGitHub();
  if (options.remote) await remoteStore.seed(options.remote.doc, options.remote.savedAt, options.remote.password, options.remote.editedAt ?? options.remote.savedAt);
  const backups = options.backups ?? [];
  const result = await syncBooks({
    getLocal: () => ({ doc: options.local, savedAt: options.localSavedAt, editedAt: options.localEditedAt ?? options.localSavedAt }),
    password: PASSWORD,
    base: options.base ?? null,
    iterations: FAST_ITERATIONS,
    readRemote: () => fetchEncryptedBook({ owner: "demo-user", repo: DEFAULT_SYNC_REPO, token: TOKEN, fetchImpl: remoteStore.fetchImpl }),
    writeRemote: (text, sha) => putEncryptedBook({ owner: "demo-user", repo: DEFAULT_SYNC_REPO, token: TOKEN, text, sha, fetchImpl: remoteStore.fetchImpl }),
    backup: async (local, replacedRemote) => {
      remoteStore.events.push("backup");
      backups.push(local);
      if (replacedRemote) backups.push(replacedRemote);
    },
  });
  return { result, events: remoteStore.events, text: remoteStore.text(), sha: remoteStore.sha(), backups };
}

interface Device {
  doc: Doc;
  savedAt: number;
  editedAt: number;
  base: { sha: string; hash: string; userHash?: string } | null;
  backups: Envelope[];
}

async function syncDevice(device: Device, remoteStore: ReturnType<typeof memoryGitHub>) {
  const result = await syncBooks({
    getLocal: () => ({ doc: device.doc, savedAt: device.savedAt, editedAt: device.editedAt }),
    password: PASSWORD,
    base: device.base,
    iterations: FAST_ITERATIONS,
    readRemote: () => fetchEncryptedBook({ owner: "demo-user", repo: DEFAULT_SYNC_REPO, token: TOKEN, fetchImpl: remoteStore.fetchImpl }),
    writeRemote: (text, sha) => putEncryptedBook({ owner: "demo-user", repo: DEFAULT_SYNC_REPO, token: TOKEN, text, sha, fetchImpl: remoteStore.fetchImpl }),
    backup: async (local, replacedRemote) => {
      device.backups.push(local);
      if (replacedRemote) device.backups.push(replacedRemote);
    },
  });
  if (result.type === "downloaded") {
    device.doc = result.doc;
    device.savedAt = result.savedAt;
    device.editedAt = result.editedAt;
  }
  if (result.type === "uploaded" || result.type === "downloaded" || result.type === "linked") {
    device.base = { sha: result.sha, hash: result.hash, userHash: result.userHash };
  }
  return result;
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

function stamp(hash: string, userHash: string, editedAt: number, blank = false) {
  return { hash, userHash, savedAt: editedAt, editedAt, blank };
}

test("the first connection keeps a blank device from wiping a remote book, and otherwise takes the later edit", () => {
  const blankDownloads = decideSync({
    linked: false,
    local: stamp("blank", "blank-user", 9_000, true),
    base: null,
    remote: { sha: "phone", ...stamp("phone-book", "phone-user", 1_000) },
  });
  assert.equal(blankDownloads.type, "download");

  const laterLocal = decideSync({
    linked: false,
    local: stamp("local-book", "local-user", 9_000),
    base: null,
    remote: { sha: "phone", ...stamp("phone-book", "phone-user", 1_000) },
  });
  assert.equal(laterLocal.type, "upload");

  const laterRemote = decideSync({
    linked: false,
    local: stamp("local-book", "local-user", 1_000),
    base: null,
    remote: { sha: "phone", ...stamp("phone-book", "phone-user", 9_000) },
  });
  assert.equal(laterRemote.type, "download");
});

test("after a baseline, only the side that changed is applied, and both sides keep the later edit", () => {
  const upload = decideSync({
    linked: true,
    local: stamp("edited", "edited-user", 100),
    base: { sha: "sha-1", hash: "same", userHash: "same-user" },
    remote: { sha: "sha-1", ...stamp("same", "same-user", 99_000) },
  });
  assert.equal(upload.type, "upload");

  const download = decideSync({
    linked: true,
    local: stamp("same", "same-user", 99_000),
    base: { sha: "sha-1", hash: "same", userHash: "same-user" },
    remote: { sha: "sha-2", ...stamp("other", "other-user", 100) },
  });
  assert.equal(download.type, "download");

  const both = decideSync({
    linked: true,
    local: stamp("local-edit", "local-user", 100),
    base: { sha: "sha-1", hash: "base", userHash: "base-user" },
    remote: { sha: "sha-2", ...stamp("remote-edit", "remote-user", 99_000) },
  });
  assert.equal(both.type, "download");
  if (both.type === "download") assert.equal(both.keepRemote, true);
});

test("a first connection uploads into an empty private repo and a blank device downloads the remote book", async () => {
  const uploaded = await run({ local: fictional("3"), localSavedAt: 5_000 });
  assert.equal(uploaded.result.type, "uploaded");
  assert.ok(uploaded.events.indexOf("backup") < uploaded.events.indexOf("write"));
  assert.equal(uploaded.text.includes(PASSWORD), false);
  assert.equal(uploaded.text.includes("DEMO_ETF"), false);

  const blank = emptyDoc(new Date("2020-01-15T00:00:00Z"));
  const adopted = await run({
    local: blank,
    localSavedAt: 9_000,
    remote: { doc: fictional("9"), savedAt: 1_000 },
  });
  assert.equal(adopted.result.type, "downloaded");
  if (adopted.result.type === "downloaded") assert.equal(adopted.result.doc.plan.holds[0]?.qty, "9");
  assert.equal(adopted.events.includes("backup"), true);
  assert.equal(adopted.events.includes("write"), false);
});

test("a linked device uploads only a local change and downloads only a remote change", async () => {
  const original = fictional("3");
  const hash = await docHash(original);
  const userHash = await userDocHash(original);
  const base = { sha: "blob-remote", hash, userHash };

  const uploaded = await run({
    local: fictional("4"),
    localSavedAt: 100,
    remote: { doc: original, savedAt: 99_000 },
    base,
  });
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
  assert.equal(downloaded.result.type, "downloaded");
  if (downloaded.result.type === "downloaded") assert.equal(downloaded.result.doc.plan.holds[0]?.qty, "8");
  assert.equal(downloaded.events.includes("backup"), true);
  assert.equal(downloaded.events.includes("write"), false);
});

test("both sides changing never asks and keeps the later fictional book, with the replaced copy backed up", async () => {
  const original = fictional("3");
  const hash = await docHash(original);
  const userHash = await userDocHash(original);
  const backups: Envelope[] = [];
  const keptRemote = await run({
    local: fictional("4"),
    localSavedAt: 1_000,
    localEditedAt: 1_000,
    remote: { doc: fictional("8"), savedAt: 9_000, editedAt: 9_000 },
    base: { sha: "blob-remote", hash, userHash },
    backups,
  });
  assert.equal(keptRemote.result.type, "downloaded");
  if (keptRemote.result.type === "downloaded") assert.equal(keptRemote.result.doc.plan.holds[0]?.qty, "8");
  assert.equal(keptRemote.events.includes("backup"), true);
  assert.equal(keptRemote.events.includes("write"), false);
  assert.equal(backups[0]?.doc.plan.holds[0]?.qty, "4");

  const laterLocalBackups: Envelope[] = [];
  const keptLocal = await run({
    local: fictional("4"),
    localSavedAt: 9_000,
    localEditedAt: 9_000,
    remote: { doc: fictional("8"), savedAt: 1_000, editedAt: 1_000 },
    base: { sha: "blob-remote", hash, userHash },
    backups: laterLocalBackups,
  });
  assert.equal(keptLocal.result.type, "uploaded");
  const stored = await decryptPlain(JSON.parse(keptLocal.text), PASSWORD, FAST_ITERATIONS);
  assert.equal(stored.doc.plan.holds[0]?.qty, "4");
  assert.equal(laterLocalBackups.some((row) => row.doc.plan.holds[0]?.qty === "4"), true);
  assert.equal(laterLocalBackups.some((row) => row.doc.plan.holds[0]?.qty === "8"), true);
});

test("one device editing a fictional book is applied on the other device without a confirmation", async () => {
  const remoteStore = memoryGitHub();
  const start = fictional("3");
  const phone: Device = { doc: start, savedAt: 1_000, editedAt: 1_000, base: null, backups: [] };
  const laptop: Device = { doc: emptyDoc(new Date("2020-01-15T00:00:00Z")), savedAt: 1_100, editedAt: 1_100, base: null, backups: [] };

  assert.equal((await syncDevice(phone, remoteStore)).type, "uploaded");
  assert.equal((await syncDevice(laptop, remoteStore)).type, "downloaded");
  assert.equal(laptop.doc.plan.holds[0]?.qty, "3");

  phone.doc = fictional("6");
  phone.savedAt = 2_000;
  phone.editedAt = 2_000;
  assert.equal((await syncDevice(phone, remoteStore)).type, "uploaded");
  assert.equal((await syncDevice(laptop, remoteStore)).type, "downloaded");
  assert.equal(laptop.doc.plan.holds[0]?.qty, "6");
  assert.equal(phone.doc.plan.holds[0]?.qty, laptop.doc.plan.holds[0]?.qty);

  laptop.doc = fictional("7");
  laptop.savedAt = 3_000;
  laptop.editedAt = 3_000;
  assert.equal((await syncDevice(laptop, remoteStore)).type, "uploaded");
  assert.equal((await syncDevice(phone, remoteStore)).type, "downloaded");
  assert.equal(phone.doc.plan.holds[0]?.qty, "7");
  assert.equal(laptop.doc.plan.holds[0]?.name, "DEMO_ETF");
});

test("when both devices edit, they converge on the later book and keep the replaced copy in a local backup", async () => {
  const remoteStore = memoryGitHub();
  const start = fictional("3");
  const phone: Device = { doc: start, savedAt: 1_000, editedAt: 1_000, base: null, backups: [] };
  const laptop: Device = { doc: start, savedAt: 1_000, editedAt: 1_000, base: null, backups: [] };
  await syncDevice(phone, remoteStore);
  await syncDevice(laptop, remoteStore);

  phone.doc = fictional("4");
  phone.savedAt = 2_000;
  phone.editedAt = 2_000;
  laptop.doc = fictional("8");
  laptop.savedAt = 3_000;
  laptop.editedAt = 3_000;

  const phoneFirst = await syncDevice(phone, remoteStore);
  assert.equal(phoneFirst.type, "uploaded");
  const laptopConflict = await syncDevice(laptop, remoteStore);
  assert.equal(laptopConflict.type, "uploaded");
  assert.equal(laptop.backups.some((row) => row.doc.plan.holds[0]?.qty === "4"), true);
  const phoneCatchUp = await syncDevice(phone, remoteStore);
  assert.equal(phoneCatchUp.type, "downloaded");
  assert.equal(phone.doc.plan.holds[0]?.qty, "8");
  assert.equal(laptop.doc.plan.holds[0]?.qty, "8");
  assert.equal(phone.backups.some((row) => row.doc.plan.holds[0]?.qty === "4"), true);
});

test("importing a fictional JSON book uploads it so the other device receives the same holdings", async () => {
  const remoteStore = memoryGitHub();
  const start = fictional("3");
  const phone: Device = { doc: start, savedAt: 1_000, editedAt: 1_000, base: null, backups: [] };
  const laptop: Device = { doc: start, savedAt: 1_000, editedAt: 1_000, base: null, backups: [] };
  await syncDevice(phone, remoteStore);
  await syncDevice(laptop, remoteStore);

  const imported = parseBackupText(exportDoc(fictional("11"), new Date("2020-06-02T00:00:00Z")));
  laptop.doc = imported.doc;
  laptop.savedAt = 4_000;
  laptop.editedAt = 4_000;
  assert.equal((await syncDevice(laptop, remoteStore)).type, "uploaded");
  assert.equal((await syncDevice(phone, remoteStore)).type, "downloaded");
  assert.equal(phone.doc.plan.holds[0]?.qty, "11");
  assert.equal(laptop.doc.plan.holds[0]?.qty, "11");
  const stored = await decryptPlain(JSON.parse(remoteStore.text()), PASSWORD, FAST_ITERATIONS);
  assert.equal(stored.doc.plan.holds[0]?.qty, "11");
  assert.equal(remoteStore.text().includes("DEMO_ETF"), false);
});

test("a missing holdings hash still downloads the other device's newer holdings after a local price refresh", async () => {
  const original = fictional("3");
  original.plan.holds[0] = { ...original.plan.holds[0]!, priceMode: "auto", ticker: "DEMO_ETF" };
  const priced = fictional("3");
  priced.plan.holds[0] = { ...priced.plan.holds[0]!, priceMode: "auto", ticker: "DEMO_ETF", px: "9", lastPriceAt: "2020-01-16T00:00:00Z" };
  const hash = await docHash(original);
  const downloaded = await run({
    local: priced,
    localSavedAt: 9_000,
    localEditedAt: 1_000,
    remote: { doc: fictional("8"), savedAt: 2_000, editedAt: 2_000 },
    base: { sha: "blob-remote", hash },
  });
  assert.equal(downloaded.result.type, "downloaded");
  if (downloaded.result.type === "downloaded") assert.equal(downloaded.result.doc.plan.holds[0]?.qty, "8");
  assert.equal(downloaded.events.includes("write"), false);
});

test("a price refresh that lost editedAt does not overwrite a later fictional holdings edit", async () => {
  const original = fictional("3");
  original.plan.holds[0] = { ...original.plan.holds[0]!, priceMode: "auto", ticker: "DEMO_ETF" };
  const priced = fictional("3");
  priced.plan.holds[0] = { ...priced.plan.holds[0]!, priceMode: "auto", ticker: "DEMO_ETF", px: "9" };
  const hash = await docHash(original);
  const userHash = await userDocHash(original);
  const downloaded = await run({
    local: priced,
    localSavedAt: 9_000,
    localEditedAt: 0,
    remote: { doc: fictional("8"), savedAt: 2_000, editedAt: 2_000 },
    base: { sha: "blob-remote", hash, userHash },
  });
  assert.equal(downloaded.result.type, "downloaded");
  if (downloaded.result.type === "downloaded") assert.equal(downloaded.result.doc.plan.holds[0]?.qty, "8");
  assert.equal(downloaded.events.includes("write"), false);

  const staleUpload = await run({
    local: priced,
    localSavedAt: 9_000,
    localEditedAt: 0,
    remote: { doc: fictional("8"), savedAt: 2_000, editedAt: 2_000 },
    base: { sha: "blob-remote", hash },
  });
  assert.equal(staleUpload.result.type, "downloaded");
  if (staleUpload.result.type === "downloaded") assert.equal(staleUpload.result.doc.plan.holds[0]?.qty, "8");
  assert.equal(staleUpload.events.includes("write"), false);
});

test("a noop sync still records the holdings hash so a later price refresh is not treated as a book edit", async () => {
  const original = fictional("3");
  const hash = await docHash(original);
  const userHash = await userDocHash(original);
  const aligned = await run({
    local: original,
    localSavedAt: 1_000,
    remote: { doc: original, savedAt: 1_000 },
    base: { sha: "blob-remote", hash },
  });
  assert.equal(aligned.result.type, "noop");
  if (aligned.result.type === "noop") {
    assert.equal(aligned.result.userHash, userHash);
    assert.equal(aligned.result.sha, "blob-remote");
  }
});

test("an automatic price refresh does not hide a holding edit from the other device", async () => {
  const original = fictional("3");
  original.plan.holds[0] = { ...original.plan.holds[0]!, priceMode: "auto", ticker: "DEMO_ETF" };
  const priced = fictional("3");
  priced.plan.holds[0] = { ...priced.plan.holds[0]!, priceMode: "auto", ticker: "DEMO_ETF", px: "9", lastPriceAt: "2020-01-16T00:00:00Z" };
  const hash = await docHash(original);
  const userHash = await userDocHash(original);
  assert.equal(await userDocHash(priced), userHash);
  assert.notEqual(await docHash(priced), hash);

  const downloaded = await run({
    local: priced,
    localSavedAt: 9_000,
    localEditedAt: 1_000,
    remote: { doc: fictional("8"), savedAt: 2_000, editedAt: 2_000 },
    base: { sha: "blob-remote", hash, userHash },
  });
  assert.equal(downloaded.result.type, "downloaded");
  if (downloaded.result.type === "downloaded") assert.equal(downloaded.result.doc.plan.holds[0]?.qty, "8");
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
  assert.doesNotMatch(session, /syncPromptCopy/);
  assert.match(session, /SYNC_POLL_MS/);
  assert.match(session, /bitcoinNeedsOpenRefresh/);
  assert.match(session, /refresh\(false, true\)/);
  assert.doesNotMatch(session, /editedAtRef\.current \|\| savedAtRef\.current/);
  const worker = readFileSync(path.join(root, "app/src/sw.ts"), "utf8");
  assert.match(worker, /editedAt: latestRaw\.editedAt/);
  assert.match(worker, /savedAt: Date\.now\(\), editedAt/);
  assert.match(session, /setInterval/);
  assert.match(session, /saveLabel !== "已保存在这台设备"/);
  assert.match(session, /replaceDoc\(parsed\.doc\)/);
  assert.match(session, /replaceDoc\(\{ \.\.\.docRef\.current, plan: merged\.plan \}\)/);
  assert.equal(SYNC_POLL_MS, 15_000);
  const engine = readFileSync(path.join(root, "app/src/sync/engine.ts"), "utf8");
  assert.doesNotMatch(engine, /input\.ask|SyncPrompt|syncPromptCopy/);
  assert.doesNotMatch(ui, /会先问你留哪边/);
});
