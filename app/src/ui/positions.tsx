import { useState, type ReactNode } from "react";
import { isArchived, partitionHoldings } from "../domain/archive.ts";
import { parseDec } from "../domain/decimal.ts";
import { BLOCK_LABEL, dualView } from "../domain/dual.ts";
import { curLabel, money, qtyText, signedPct } from "../domain/money.ts";
import { assetReturn, nativeFigures, sectionLabel } from "../domain/returns.ts";
import type { AssetGroup, AssetSection, Hold } from "../domain/types.ts";
import { usePlan } from "../plan-context.tsx";
import { TransferSheet } from "./holdings.tsx";
import { CashCurCount, GroupCount, SectionCount } from "./count.tsx";
import { Button, Toggle } from "./bits.tsx";
import { shown, tone } from "./show.tsx";

function finiteMoney(raw: string, cur: Hold["cur"]): string | null {
  const value = Number(raw);
  if (!raw.trim() || !Number.isFinite(value)) return null;
  return money(value, cur);
}

function costText(hold: Hold): string {
  const qty = parseDec(hold.qty);
  if (qty === 0n) return finiteMoney(hold.costPx ?? "", hold.cur) ?? "—";
  const unit = finiteMoney(hold.costPx ?? "", hold.cur);
  if (unit && (hold.section === "us" || hold.section === "btc" || hold.section === "other" || hold.section === "insurance" || !hold.section)) return unit;
  const total = finiteMoney(hold.costBasis ?? "", hold.cur);
  if (total) return total;
  if (unit) return unit;
  if ((hold.section === "dual" || hold.section === "stable") && hold.qty.trim()) return finiteMoney(hold.qty, hold.cur) ?? "—";
  return "—";
}

function RowFigures({ hold }: { hold: Hold }) {
  const { doc, summary, maskMoney } = usePlan();
  const row = assetReturn(doc.plan, hold);
  const native = nativeFigures(hold);
  const market = row.market == null ? (native.market == null ? "—" : "缺汇率") : money(row.market, summary.disp);
  return (
    <>
      <td className="px-3 py-3 text-right tabular">{shown(native.market == null ? "—" : money(native.market, hold.cur), maskMoney)}</td>
      <td className={`px-3 py-3 text-right tabular ${tone(row.pnl)}`}>{shown(market === "缺汇率" ? market : row.pnl == null ? "—" : money(row.pnl, summary.disp), maskMoney)}</td>
      <td className={`px-3 py-3 text-right tabular ${tone(row.rate)}`}>{shown(signedPct(row.rate), maskMoney)}</td>
    </>
  );
}

function IncludeSwitch({ hold }: { hold: Hold }) {
  const { doc, patchHold, readonly } = usePlan();
  const source = hold.settledFrom ? (doc.plan.holds.find((item) => item.id === hold.settledFrom) ?? hold) : hold;
  const name = source.ticker || source.name || "这笔";
  return (
    <Toggle
      label={`${name}计入总资产`}
      checked={source.inc !== false}
      onChange={(checked) => {
        if (!readonly) patchHold(source.id, { inc: checked });
      }}
    />
  );
}

function amountText(raw: string, cur: Hold["cur"]): string {
  if (!raw.trim() || !Number.isFinite(Number(raw))) return "—";
  if (cur === "BTC") return `${qtyText(raw)} BTC`;
  return money(Number(raw), cur);
}

function placeOf(hold: Hold): string {
  if (hold.section === "stable") return hold.stable?.platform.trim() ?? "";
  if (hold.section === "btc") return hold.platform?.trim() ?? "";
  return "";
}

function rowMeta(hold: Hold): string {
  const head = `${hold.settledFrom ? "双币结算 · " : ""}${hold.name && hold.ticker ? hold.name : sectionLabel(hold.section ?? "other")}`;
  return [head, placeOf(hold), hold.priceError?.trim() ?? ""].filter(Boolean).join(" · ");
}

function ArchivedSection({ holds, children }: { holds: Hold[]; children: ReactNode }) {
  if (holds.length === 0) return null;
  return (
    <details className="card px-4 py-3">
      <summary className="cursor-pointer text-sm font-medium">已归档</summary>
      <p className="mt-2 text-xs leading-5 text-muted">数量为 0，或手动归档的持仓，没有删除。展开后可以查看、修改或删除。改完后数量大于 0，才会回到上面的列表。手动归档的要用「取消归档」，数量保持不变。流水还在。</p>
      <div className="mt-3 grid gap-3">{children}</div>
    </details>
  );
}

function ArchiveHoldButton({ hold }: { hold: Hold }) {
  const { archiveHold, unarchiveHold, readonly } = usePlan();
  if (readonly || hold.section === "insurance") return null;
  if (hold.manualArchive) {
    return (
      <Button
        variant="outline"
        size="sm"
        className="whitespace-nowrap"
        onClick={(event) => {
          event.stopPropagation();
          unarchiveHold(hold.id);
        }}
      >
        取消归档
      </Button>
    );
  }
  if (isArchived(hold)) return null;
  return (
    <Button
      variant="outline"
      size="sm"
      className="whitespace-nowrap"
      onClick={(event) => {
        event.stopPropagation();
        archiveHold(hold.id);
      }}
    >
      归档
    </Button>
  );
}

function ArchiveGroupButton({ group, disabled }: { group: AssetGroup; disabled: boolean }) {
  const { archiveAssetGroup, readonly } = usePlan();
  if (readonly) return null;
  return (
    <Button variant="outline" size="sm" disabled={disabled} onClick={() => archiveAssetGroup(group)}>
      归档
    </Button>
  );
}

function ArchiveSectionButton({ section, disabled }: { section: AssetSection; disabled: boolean }) {
  const { archiveAssetSection, readonly } = usePlan();
  if (readonly) return null;
  return (
    <Button variant="outline" size="sm" disabled={disabled} onClick={() => archiveAssetSection(section)}>
      归档
    </Button>
  );
}

function ArchiveCashButton({ cur, disabled }: { cur: "USD" | "CNY"; disabled: boolean }) {
  const { archiveCashCur, readonly } = usePlan();
  if (readonly) return null;
  return (
    <Button variant="outline" size="sm" disabled={disabled} onClick={() => archiveCashCur(cur)}>
      归档
    </Button>
  );
}

function AssetTable({ holds, price, rowToggle = false }: { holds: Hold[]; price: boolean; rowToggle?: boolean }) {
  const { openAsset, maskMoney, readonly } = usePlan();
  if (holds.length === 0) return <p className="card px-4 py-6 text-sm leading-6 text-muted">这一栏还是空的。添加之后，点一行可以看走势、逻辑和交易流水。</p>;
  const qtyLabel = holds[0]?.section === "cash" ? "金额" : price ? "数量" : "本金";
  return (
    <>
      <div className="card hidden lg:block">
        <table className="w-full table-fixed text-sm">
          <thead className="bg-paper text-left text-xs text-muted">
            <tr>
              <th className="w-[22%] px-3 py-3 font-medium">名称</th>
              <th className="px-2 py-3 text-right font-medium">{qtyLabel}</th>
              <th className="px-2 py-3 text-right font-medium">成本</th>
              {price ? <th className="px-2 py-3 text-right font-medium">现价</th> : null}
              <th className="px-2 py-3 text-right font-medium">市值</th>
              <th className="px-2 py-3 text-right font-medium">收益</th>
              <th className="px-2 py-3 text-right font-medium">收益率</th>
              {rowToggle ? <th className="w-24 px-2 py-3 text-center font-medium">计入总资产</th> : null}
              {readonly ? null : <th className="w-28 px-2 py-3 text-center font-medium">归档</th>}
            </tr>
          </thead>
          <tbody>
            {holds.map((hold) => (
              <tr key={hold.id} className="cursor-pointer border-t border-line hover:bg-paper" onClick={() => openAsset(hold.id)}>
                <th className="px-3 py-3 text-left font-medium" scope="row">
                  <span className="block truncate">{hold.ticker || hold.name || "未命名"}</span>
                  <span className="block whitespace-normal text-xs font-normal leading-5 text-muted">{rowMeta(hold)}</span>
                </th>
                <td className="px-2 py-3 text-right tabular">{shown(qtyText(hold.qty), maskMoney)}</td>
                <td className="px-2 py-3 text-right tabular">{shown(costText(hold), maskMoney)}</td>
                {price ? <td className="px-2 py-3 text-right tabular">{hold.px.trim() ? money(Number(hold.px), hold.cur) : "—"}</td> : null}
                <RowFigures hold={hold} />
                {rowToggle ? (
                  <td className="px-2 py-3 text-center" onClick={(event) => event.stopPropagation()}>
                    <IncludeSwitch hold={hold} />
                  </td>
                ) : null}
                {readonly ? null : (
                  <td className="px-2 py-3 text-center" onClick={(event) => event.stopPropagation()}>
                    <ArchiveHoldButton hold={hold} />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="grid gap-3 lg:hidden">
        {holds.map((hold) => {
          const native = nativeFigures(hold);
          const priced = price && hold.px.trim();
          return (
            <li key={hold.id} className="card px-4 py-4">
              <div className="flex items-start justify-between gap-3">
                <button type="button" className="min-w-0 flex-1 text-left" onClick={() => openAsset(hold.id)}>
                  <span className="block font-medium">{hold.ticker || hold.name || "未命名"}</span>
                  <span className="mt-1 block text-xs text-muted">{rowMeta(hold)} · {qtyLabel} {shown(qtyText(hold.qty), maskMoney)} · 成本 {shown(costText(hold), maskMoney)}{priced ? ` · 现价 ${money(Number(hold.px), hold.cur)}` : ""}</span>
                </button>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span className="tabular text-sm">{shown(native.market == null ? "—" : money(native.market, hold.cur), maskMoney)}</span>
                  {rowToggle ? <IncludeSwitch hold={hold} /> : null}
                </div>
              </div>
              <button type="button" className="mt-2 w-full text-left" onClick={() => openAsset(hold.id)}>
                <span className={`text-sm tabular ${tone(native.pnl)}`}>收益 {shown(native.pnl == null ? "—" : money(native.pnl, hold.cur), maskMoney)} · {shown(signedPct(native.rate), maskMoney)}</span>
              </button>
              {readonly ? null : (
                <div className="mt-3 flex justify-end">
                  <ArchiveHoldButton hold={hold} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

export function UsPage() {
  const { doc, addPosition, readonly } = usePlan();
  const { active, archived } = partitionHoldings(doc.plan.holds.filter((hold) => hold.section === "us"));
  return (
    <section className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-medium">美股</h2>
          <p className="mt-1 text-sm leading-6 text-muted">代码、数量、成本价、现价、平台和税后累计股息。数量可以是碎股，例如 0.137。常见代码用每天的公开收盘价；不在那份宽泛名单里的，超过 24 小时才现拉。</p>
        </div>
        <div className="flex gap-2">
          <ArchiveGroupButton group="us" disabled={active.length === 0} />
          {readonly ? null : <Button onClick={() => addPosition("us")}>添加股票</Button>}
        </div>
      </div>
      <GroupCount group="us" label="美股" />
      {active.length === 0 && archived.length > 0 ? <p className="text-sm leading-6 text-muted">美股都在下面的「已归档」。记录还在。</p> : <AssetTable holds={active} price rowToggle />}
      <ArchivedSection holds={archived}>
        <AssetTable holds={archived} price rowToggle />
      </ArchivedSection>
    </section>
  );
}

function classifiedText(hold: Hold): string {
  const settlement = hold.dual?.settlement;
  if (!settlement) {
    const view = dualView(hold);
    if (view.phase === "blocked") return view.reasons.map((reason) => BLOCK_LABEL[reason]).join("、");
    return "—";
  }
  const where = settlement.section === "btc" ? "比特币" : "稳定币";
  const amount = settlement.cur === "BTC" ? `${qtyText(settlement.qty)} BTC` : money(Number(settlement.qty), settlement.cur);
  return `${settlement.exercised ? "行权" : "未行权"} → ${where} ${amount}`;
}

function DualList({ holds, empty }: { holds: Hold[]; empty: string }) {
  const { openAsset, maskMoney, readonly } = usePlan();
  if (holds.length === 0) return <p className="card px-4 py-6 text-sm leading-6 text-muted">{empty}</p>;
  return (
    <>
      <div className="card hidden overflow-x-auto lg:block">
        <table className="w-full min-w-[980px] text-sm">
          <thead className="bg-paper text-left text-xs text-muted">
            <tr>
              <th className="px-3 py-3 font-medium">名称 / 标的</th>
              <th className="px-2 py-3 font-medium">币种</th>
              <th className="px-2 py-3 text-right font-medium">本金</th>
              <th className="px-2 py-3 font-medium">平台</th>
              <th className="px-2 py-3 text-right font-medium">行权价</th>
              <th className="px-2 py-3 font-medium">行权日</th>
              <th className="px-2 py-3 text-right font-medium">年化</th>
              <th className="px-2 py-3 text-right font-medium">实际收益率</th>
              <th className="px-2 py-3 font-medium">结算</th>
              {readonly ? null : <th className="px-2 py-3 text-center font-medium">归档</th>}
            </tr>
          </thead>
          <tbody>
            {holds.map((hold) => {
              const view = dualView(hold);
              return (
                <tr key={hold.id} className="cursor-pointer border-t border-line hover:bg-paper" onClick={() => openAsset(hold.id)}>
                  <th className="px-3 py-3 text-left font-medium" scope="row">
                    <span className="block truncate">{hold.name || "未命名"}</span>
                    <span className="block truncate text-xs font-normal text-muted">{hold.dual?.underlying || "未填标的"}{view.settlement ? ` · 16:00 ${view.settlement.price}` : ""}</span>
                  </th>
                  <td className="px-2 py-3">{curLabel(hold.cur)}</td>
                  <td className="px-2 py-3 text-right tabular">{shown(amountText(hold.qty, hold.cur), maskMoney)}</td>
                  <td className="truncate px-2 py-3">{hold.dual?.platform || "—"}</td>
                  <td className="px-2 py-3 text-right tabular">{hold.dual?.strike || "—"}</td>
                  <td className="px-2 py-3 tabular">{hold.dual?.expiry || "—"}</td>
                  <td className="px-2 py-3 text-right tabular">{hold.dual?.apr ? `${hold.dual.apr}%` : "—"}</td>
                  <td className="px-2 py-3 text-right tabular">{hold.dual?.actual ? `${hold.dual.actual}%` : "—"}</td>
                  <td className="px-2 py-3">{classifiedText(hold)}</td>
                  {readonly ? null : (
                    <td className="px-2 py-3 text-center" onClick={(event) => event.stopPropagation()}>
                      <ArchiveHoldButton hold={hold} />
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <ul className="grid gap-3 lg:hidden">
        {holds.map((hold) => (
          <li key={hold.id} className="card px-4 py-4">
            <button type="button" className="w-full text-left" onClick={() => openAsset(hold.id)}>
              <div className="flex items-baseline justify-between gap-3">
                <span className="font-medium">{hold.name || hold.dual?.underlying || "未命名"}</span>
                <span className="tabular text-sm">{shown(amountText(hold.qty, hold.cur), maskMoney)}</span>
              </div>
              <p className="mt-1 text-xs text-muted">{curLabel(hold.cur)} · 标的 {hold.dual?.underlying || "—"} · 平台 {hold.dual?.platform || "—"}</p>
              <p className="mt-1 text-sm tabular">行权价 {hold.dual?.strike || "—"} · {hold.dual?.expiry || "未填日期"}</p>
              <p className="mt-1 text-sm tabular">年化 {hold.dual?.apr ? `${hold.dual.apr}%` : "—"} · 实际收益率 {hold.dual?.actual ? `${hold.dual.actual}%` : "—"}</p>
              <p className="mt-1 text-sm">{classifiedText(hold)}</p>
            </button>
            {readonly ? null : (
              <div className="mt-3 flex justify-end">
                <ArchiveHoldButton hold={hold} />
              </div>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

export function CryptoPage() {
  const { doc, addPosition, readonly, cryptoTab, setCryptoTab } = usePlan();
  const tab = cryptoTab;
  const { active, archived } = partitionHoldings(doc.plan.holds.filter((hold) => hold.section === tab));
  const openDuals = active.filter((hold) => dualView(hold).phase === "open");
  const blockedDuals = active.filter((hold) => dualView(hold).phase === "blocked");
  const archivedDuals = active.filter((hold) => dualView(hold).phase === "settled");
  return (
    <section className="grid gap-4">
      <div>
        <h2 className="text-base font-medium">加密资产</h2>
        <p className="mt-1 text-sm leading-6 text-muted">比特币跟公开行情。双币持有期间用手填收益率。到期日香港时间 16:00 后才按那一刻的比特币价格判断行权，并归入稳定币或比特币。归入的那一笔叫「比特币」或「USDC」，平台默认「交易所活期理财」。数量为 0 的收在「已归档」，记录还在。</p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <GroupCount group="crypto" label="加密" />
        </div>
        <ArchiveGroupButton group="crypto" disabled={partitionHoldings(doc.plan.holds.filter((hold) => hold.section === "btc" || hold.section === "dual" || hold.section === "stable")).active.length === 0} />
      </div>
      <div role="tablist" aria-label="加密分类" className="flex gap-2">
        {([["btc", "比特币"], ["dual", "双币"], ["stable", "稳定币"]] as const).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? "min-h-10 rounded-full bg-ink px-4 text-sm text-white" : "min-h-10 rounded-full bg-white px-4 text-sm"} onClick={() => setCryptoTab(id)}>
            {label}
          </button>
        ))}
      </div>
      <div className="flex justify-end gap-2">
        <ArchiveSectionButton section={tab} disabled={active.length === 0} />
        {readonly ? null : <Button onClick={() => addPosition(tab)}>{tab === "btc" ? "添加比特币" : tab === "dual" ? "添加双币" : "添加稳定币"}</Button>}
      </div>
      <SectionCount section={tab} label={tab === "btc" ? "比特币" : tab === "dual" ? "双币" : "稳定币"} />
      {tab === "dual" ? (
        <div className="grid gap-4">
          <div className="grid gap-2">
            <h3 className="text-sm font-medium">进行中</h3>
            <DualList holds={openDuals} empty="进行中的双币是空的。未到期的记在这里。" />
          </div>
          {blockedDuals.length > 0 ? (
            <div className="grid gap-2">
              <h3 className="text-sm font-medium">待结算</h3>
              <p className="text-xs leading-5 text-muted">已经过了行权日 16:00，但还缺实际收益率或 16:00 价格。这些仍算在双币里，不会猜一个数归到稳定币或比特币。</p>
              <DualList holds={blockedDuals} empty="" />
            </div>
          ) : null}
          <div className="grid gap-2">
            <h3 className="text-sm font-medium">归档</h3>
            <p className="text-xs leading-5 text-muted">结算过的双币留在这里查看，不再计入进行中的双币。金额在归入的稳定币或比特币里。</p>
            <DualList holds={archivedDuals} empty="还没有归档的双币。" />
          </div>
          <ArchivedSection holds={archived}>
            <DualList holds={archived} empty="" />
          </ArchivedSection>
        </div>
      ) : (
        <>
          {active.length === 0 && archived.length > 0 ? <p className="text-sm leading-6 text-muted">{tab === "btc" ? "比特币" : "稳定币"}都在下面的「已归档」。记录还在。</p> : <AssetTable holds={active} price={tab === "btc"} />}
          <ArchivedSection key={tab} holds={archived}>
            <AssetTable holds={archived} price={tab === "btc"} />
          </ArchivedSection>
        </>
      )}
    </section>
  );
}

export function CashPage() {
  const { doc, addPosition, readonly } = usePlan();
  const [transfer, setTransfer] = useState(false);
  const { active, archived } = partitionHoldings(doc.plan.holds.filter((hold) => hold.section === "cash"));
  const usd = active.filter((hold) => hold.cur === "USD");
  const cny = active.filter((hold) => hold.cur === "CNY");
  const archivedUsd = archived.filter((hold) => hold.cur === "USD");
  const archivedCny = archived.filter((hold) => hold.cur === "CNY");
  return (
    <section className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-medium">现金</h2>
          <p className="mt-1 text-sm leading-6 text-muted">美元和人民币记在一起。汇率在页顶，可以锁定。默认成本等于面额，收益是 0，直到你改成本。</p>
        </div>
        <div className="flex gap-2">
          <ArchiveGroupButton group="cash" disabled={active.length === 0} />
          {readonly ? null : (
            <>
              <Button variant="outline" disabled={doc.plan.holds.length < 2} onClick={() => setTransfer(true)}>换汇 / 出金</Button>
              <Button onClick={() => addPosition("cash")}>添加现金</Button>
            </>
          )}
        </div>
      </div>
      <GroupCount group="cash" label="现金" />
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <CashCurCount cur="USD" label="美元" />
        </div>
        <ArchiveCashButton cur="USD" disabled={usd.length === 0} />
      </div>
      {usd.length === 0 && archivedUsd.length > 0 ? <p className="text-sm leading-6 text-muted">美元现金都在下面的「已归档」。记录还在。</p> : <AssetTable holds={usd} price={false} />}
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <CashCurCount cur="CNY" label="人民币" />
        </div>
        <ArchiveCashButton cur="CNY" disabled={cny.length === 0} />
      </div>
      {cny.length === 0 && archivedCny.length > 0 ? <p className="text-sm leading-6 text-muted">人民币现金都在下面的「已归档」。记录还在。</p> : <AssetTable holds={cny} price={false} />}
      <ArchivedSection holds={archived}>
        {archivedUsd.length > 0 ? (
          <div className="grid gap-2">
            <p className="text-xs text-muted">美元</p>
            <AssetTable holds={archivedUsd} price={false} />
          </div>
        ) : null}
        {archivedCny.length > 0 ? (
          <div className="grid gap-2">
            <p className="text-xs text-muted">人民币</p>
            <AssetTable holds={archivedCny} price={false} />
          </div>
        ) : null}
      </ArchivedSection>
      {transfer ? <TransferSheet onClose={() => setTransfer(false)} /> : null}
    </section>
  );
}

export function OtherPage() {
  const { doc, addPosition, readonly } = usePlan();
  const { active, archived } = partitionHoldings(doc.plan.holds.filter((hold) => (hold.section ?? "other") === "other"));
  return (
    <section className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-medium">其他</h2>
          <p className="mt-1 text-sm leading-6 text-muted">黄金和没有归到美股、加密、现金、港险的旧持仓留在这里，数量和记录都还在。</p>
        </div>
        <div className="flex gap-2">
          <ArchiveGroupButton group="other" disabled={active.length === 0} />
          {readonly ? null : <Button onClick={() => addPosition("other")}>添加一笔</Button>}
        </div>
      </div>
      <GroupCount group="other" label="其他" />
      {active.length === 0 && archived.length > 0 ? <p className="text-sm leading-6 text-muted">其他持仓都在下面的「已归档」。记录还在。</p> : <AssetTable holds={active} price rowToggle />}
      <ArchivedSection holds={archived}>
        <AssetTable holds={archived} price rowToggle />
      </ArchivedSection>
    </section>
  );
}
