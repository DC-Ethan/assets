import assert from "node:assert/strict";
import test from "node:test";
import { applyDemo } from "../app/src/domain/demo.ts";
import { exportDoc, parseBackupText } from "../app/src/domain/io.ts";
import { money } from "../app/src/domain/money.ts";
import { portfolioReturns } from "../app/src/domain/returns.ts";
import { decodeShare, encodeShare, loadShare, shareHref } from "../app/src/domain/share.ts";
import { summarize } from "../app/src/domain/summary.ts";
import type { Doc, Hold, Plan } from "../app/src/domain/types.ts";

function hold(partial: Partial<Hold> & Pick<Hold, "id" | "qty" | "px">): Hold {
  return {
    name: "示例",
    cat: "类别",
    cur: "USD",
    inc: true,
    note: "",
    priceMode: "manual",
    ...partial,
  };
}

function plan(holds: Hold[], extra: Partial<Plan> = {}): Plan {
  return {
    rate: "7",
    rateAuto: false,
    mode: "amt",
    disp: "USD",
    contrib: "",
    ret: "",
    years: "10",
    holds,
    cats: [],
    log: [],
    ...extra,
  };
}

function book(): Plan {
  return plan([
    hold({ id: "us", qty: "2", px: "100", section: "us", name: "示例美股" }),
    hold({ id: "us-out", qty: "9", px: "100", section: "us", inc: false, name: "示例不计入" }),
    hold({ id: "btc", qty: "1", px: "50", section: "btc", name: "示例比特币" }),
    hold({ id: "dual", qty: "40", px: "1", section: "dual", name: "示例双币" }),
    hold({ id: "stable", qty: "30", px: "1", section: "stable", name: "示例稳定币" }),
    hold({ id: "cash", qty: "10", px: "1", section: "cash", name: "示例现金" }),
    hold({ id: "other", qty: "5", px: "4", section: "other", name: "示例黄金" }),
  ]);
}

test("closing a group drops every section under it, and one section leaves the others", () => {
  const base = book();
  assert.equal(summarize(base).total, 350);
  const groupOff = summarize({ ...base, omit: { groups: { crypto: true } } });
  assert.equal(groupOff.total, 230);
  const dualOff = summarize({ ...base, omit: { sections: { dual: true } } });
  assert.equal(dualOff.total, 310);
  const both = summarize({ ...base, omit: { groups: { crypto: true }, sections: { dual: true } } });
  assert.equal(both.total, 230);
  assert.equal(summarize({ ...base, omit: { groups: { us: true } } }).total, 150);
});

test("a single holding inc flag still excludes that row, and old books count everything", () => {
  const base = book();
  assert.equal(summarize(base).total, 350);
  const legacy = plan(base.holds.map((item) => ({ ...item, section: undefined })));
  delete (legacy as { omit?: unknown }).omit;
  assert.equal(summarize(legacy).total, 350);
  const priced = plan([
    hold({ id: "a", qty: "2", px: "3", section: "us" }),
    hold({ id: "blank", qty: "9", px: "", section: "us", name: "未定价" }),
  ]);
  assert.equal(summarize(priced).total, null);
  assert.equal(summarize({ ...priced, omit: { groups: { us: true } } }).total, 0);
});

test("policies stay outside the total, and group switches do not change the return formula", () => {
  const base = book();
  const withPolicy = {
    ...base,
    policies: [
      {
        id: "p",
        holder: "示例甲",
        insured: "示例乙",
        beneficiary: "示例丙",
        name: "示例储蓄计划",
        type: "储蓄",
        coverage: "100000",
        cur: "USD" as const,
        annualPremium: "2000",
        termYears: "10",
        effective: "2020-03-15",
        paidOverride: "",
        unpaidOverride: "",
        note: "",
      },
    ],
  };
  assert.equal(summarize(withPolicy).total, summarize(base).total);
  const returns = portfolioReturns(base).pnl;
  assert.equal(portfolioReturns({ ...base, omit: { groups: { crypto: true } } }).pnl, returns);
});

test("a cash currency switch leaves the other currency in the total", () => {
  const base = plan([
    ...book().holds,
    hold({ id: "cny", qty: "70", px: "1", cur: "CNY", section: "cash", name: "示例人民币" }),
  ]);
  assert.equal(summarize(base).total, 360);
  assert.equal(summarize({ ...base, omit: { cash: { USD: true } } }).total, 350);
  assert.equal(summarize({ ...base, omit: { cash: { CNY: true } } }).total, 350);
  assert.equal(summarize({ ...base, omit: { groups: { cash: true } } }).total, 340);
  assert.equal(summarize({ ...base, omit: { groups: { cash: true }, cash: { CNY: true } } }).total, 340);
});

test("omit flags survive export and the document sync copies", () => {
  const doc: Doc = {
    app: "asset-plan",
    version: 3,
    asOf: "2020-06-01",
    plan: { ...book(), omit: { groups: { cash: true }, sections: { dual: true }, cash: { CNY: true } } },
  };
  const parsed = parseBackupText(exportDoc(doc, new Date("2020-06-02T00:00:00Z")));
  assert.deepEqual(parsed.doc.plan.omit, doc.plan.omit);
  const cloned = JSON.parse(JSON.stringify(doc)) as Doc;
  assert.deepEqual(cloned.plan.omit, doc.plan.omit);
});

test("a share link restores the read-only snapshot, shows real numbers, and does not write the opener's book", async () => {
  const doc: Doc = {
    app: "asset-plan",
    version: 3,
    asOf: "2020-06-01",
    plan: {
      ...book(),
      extra: { syncToken: "ghp_SHARETESTTOKEN", syncPassword: "sync-secret-password" },
    },
  };
  doc.plan.holds[0] = { ...doc.plan.holds[0]!, note: "可以留在账本里的备注" };
  const local: Doc = {
    app: "asset-plan",
    version: 3,
    asOf: "2019-01-01",
    plan: plan([hold({ id: "local", qty: "1", px: "1", name: "打开者原有账本" })]),
  };
  let writes = 0;
  const hash = await encodeShare(doc);
  assert.match(hash, /^share=/);
  assert.equal(hash.includes("ghp_SHARETESTTOKEN"), false);
  assert.equal(hash.includes("sync-secret-password"), false);
  const href = shareHref("https://dc-ethan.github.io/assets/", hash);
  assert.equal(href.includes("?"), false);
  assert.match(href, /#share=/);
  const session = await loadShare(href.slice(href.indexOf("#")), {
    maskMoney: true,
    write(next) {
      writes += 1;
      local.plan = next.plan;
    },
  });
  assert.ok(session);
  assert.equal(writes, 0);
  assert.equal(local.plan.holds[0]?.id, "local");
  assert.equal(session.readonly, true);
  assert.equal(session.maskMoney, false);
  assert.equal(summarize(session.doc.plan).total, 350);
  const text = money(summarize(session.doc.plan).total ?? 0, "USD");
  assert.equal(session.maskMoney, false);
  assert.equal(text.includes("****"), false);
  assert.match(text, /350/);
  const decoded = await decodeShare(hash);
  assert.equal(JSON.stringify(decoded).includes("ghp_SHARETESTTOKEN"), false);
  assert.equal(JSON.stringify(decoded).includes("sync-secret-password"), false);
  assert.equal(decoded?.plan.holds[0]?.note, "可以留在账本里的备注");
});

test("a full fictional sample book still fits in a share link", async () => {
  const doc: Doc = {
    app: "asset-plan",
    version: 3,
    asOf: "2020-06-01",
    plan: applyDemo(plan([]), "2020-06-01"),
  };
  const hash = await encodeShare(doc);
  const session = await loadShare(`#${hash}`, {
    maskMoney: true,
    write() {
      throw new Error("wrote");
    },
  });
  assert.ok(session);
  assert.equal(session.doc.plan.holds.length, doc.plan.holds.length);
  assert.equal(session.doc.plan.holds[0]?.name, "示例标普ETF");
  assert.equal(session.maskMoney, false);
});
