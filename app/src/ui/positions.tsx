import { useState } from "react";
import { parseDec } from "../domain/decimal.ts";
import { money, qtyText, signedPct } from "../domain/money.ts";
import { assetReturn, nativeFigures, sectionLabel } from "../domain/returns.ts";
import type { Hold } from "../domain/types.ts";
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
  const { patchHold, readonly } = usePlan();
  const name = hold.ticker || hold.name || "这笔";
  return (
    <Toggle
      label={`${name}计入总资产`}
      checked={hold.inc !== false}
      onChange={(checked) => {
        if (!readonly) patchHold(hold.id, { inc: checked });
      }}
    />
  );
}

function AssetTable({ holds, price, rowToggle = false }: { holds: Hold[]; price: boolean; rowToggle?: boolean }) {
  const { openAsset, maskMoney } = usePlan();
  if (holds.length === 0) return <p className="card px-4 py-6 text-sm leading-6 text-muted">这一栏还是空的。添加之后，点一行可以看走势、逻辑和交易流水。</p>;
  const qtyLabel = holds[0]?.section === "cash" ? "金额" : price ? "数量" : "本金";
  return (
    <>
      <div className="card hidden lg:block">
        <table className="w-full table-fixed text-sm">
          <thead className="bg-paper text-left text-xs text-muted">
            <tr>
              <th className="w-[24%] px-3 py-3 font-medium">名称</th>
              <th className="px-2 py-3 text-right font-medium">{qtyLabel}</th>
              <th className="px-2 py-3 text-right font-medium">成本</th>
              {price ? <th className="px-2 py-3 text-right font-medium">现价</th> : null}
              <th className="px-2 py-3 text-right font-medium">市值</th>
              <th className="px-2 py-3 text-right font-medium">收益</th>
              <th className="px-2 py-3 text-right font-medium">收益率</th>
              {rowToggle ? <th className="w-24 px-2 py-3 text-center font-medium">计入总资产</th> : null}
            </tr>
          </thead>
          <tbody>
            {holds.map((hold) => (
              <tr key={hold.id} className="cursor-pointer border-t border-line hover:bg-paper" onClick={() => openAsset(hold.id)}>
                <th className="px-3 py-3 text-left font-medium" scope="row">
                  <span className="block truncate">{hold.ticker || hold.name || "未命名"}</span>
                  <span className="block truncate text-xs font-normal text-muted">{hold.name && hold.ticker ? hold.name : sectionLabel(hold.section ?? "other")}{hold.priceError ? ` · ${hold.priceError}` : ""}</span>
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
                  <span className="mt-1 block text-xs text-muted">{qtyLabel} {shown(qtyText(hold.qty), maskMoney)} · 成本 {shown(costText(hold), maskMoney)}{priced ? ` · 现价 ${money(Number(hold.px), hold.cur)}` : ""}</span>
                </button>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span className="tabular text-sm">{shown(native.market == null ? "—" : money(native.market, hold.cur), maskMoney)}</span>
                  {rowToggle ? <IncludeSwitch hold={hold} /> : null}
                </div>
              </div>
              <button type="button" className="mt-2 w-full text-left" onClick={() => openAsset(hold.id)}>
                <span className={`text-sm tabular ${tone(native.pnl)}`}>收益 {shown(native.pnl == null ? "—" : money(native.pnl, hold.cur), maskMoney)} · {shown(signedPct(native.rate), maskMoney)}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

export function UsPage() {
  const { doc, addPosition, readonly } = usePlan();
  const holds = doc.plan.holds.filter((hold) => hold.section === "us");
  return (
    <section className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-medium">美股</h2>
          <p className="mt-1 text-sm leading-6 text-muted">代码、数量、成本价、现价、平台和税后累计股息。数量可以是碎股，例如 0.137。常见代码用每天的公开收盘价；不在那份宽泛名单里的，超过 24 小时才现拉。</p>
        </div>
        {readonly ? null : <Button onClick={() => addPosition("us")}>添加股票</Button>}
      </div>
      <GroupCount group="us" label="美股" />
      <AssetTable holds={holds} price rowToggle />
    </section>
  );
}

function DualList({ holds }: { holds: Hold[] }) {
  const { openAsset, maskMoney } = usePlan();
  if (holds.length === 0) return <p className="card px-4 py-6 text-sm leading-6 text-muted">还没有双币。添加后可以手填行权价、行权日、年化和实际收益率。</p>;
  return (
    <>
      <div className="card hidden overflow-x-auto lg:block">
        <table className="w-full min-w-[860px] text-sm">
          <thead className="bg-paper text-left text-xs text-muted">
            <tr>
              <th className="px-3 py-3 font-medium">名称 / 标的</th>
              <th className="px-2 py-3 text-right font-medium">本金</th>
              <th className="px-2 py-3 font-medium">平台</th>
              <th className="px-2 py-3 text-right font-medium">行权价</th>
              <th className="px-2 py-3 font-medium">行权日</th>
              <th className="px-2 py-3 text-right font-medium">年化</th>
              <th className="px-2 py-3 text-right font-medium">实际收益率</th>
            </tr>
          </thead>
          <tbody>
            {holds.map((hold) => (
              <tr key={hold.id} className="cursor-pointer border-t border-line hover:bg-paper" onClick={() => openAsset(hold.id)}>
                <th className="px-3 py-3 text-left font-medium" scope="row">
                  <span className="block truncate">{hold.name || "未命名"}</span>
                  <span className="block truncate text-xs font-normal text-muted">{hold.dual?.underlying || "未填标的"}{hold.costPx?.trim() || hold.costBasis?.trim() ? ` · 成本 ${shown(costText(hold), maskMoney)}` : ""}</span>
                </th>
                <td className="px-2 py-3 text-right tabular">{shown(hold.qty.trim() ? money(Number(hold.qty), hold.cur) : "—", maskMoney)}</td>
                <td className="truncate px-2 py-3">{hold.dual?.platform || "—"}</td>
                <td className="px-2 py-3 text-right tabular">{hold.dual?.strike || "—"}</td>
                <td className="px-2 py-3 tabular">{hold.dual?.expiry || "—"}</td>
                <td className="px-2 py-3 text-right tabular">{hold.dual?.apr ? `${hold.dual.apr}%` : "—"}</td>
                <td className="px-2 py-3 text-right tabular">{hold.dual?.actual ? `${hold.dual.actual}%` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="grid gap-3 lg:hidden">
        {holds.map((hold) => (
          <li key={hold.id}>
            <button type="button" className="card w-full px-4 py-4 text-left" onClick={() => openAsset(hold.id)}>
              <div className="flex items-baseline justify-between gap-3">
                <span className="font-medium">{hold.name || hold.dual?.underlying || "未命名"}</span>
                <span className="tabular text-sm">{shown(hold.qty.trim() ? money(Number(hold.qty), hold.cur) : "—", maskMoney)}</span>
              </div>
              <p className="mt-1 text-xs text-muted">标的 {hold.dual?.underlying || "—"} · 平台 {hold.dual?.platform || "—"}{hold.costPx?.trim() || hold.costBasis?.trim() ? ` · 成本 ${shown(costText(hold), maskMoney)}` : ""}</p>
              <p className="mt-1 text-sm tabular">行权价 {hold.dual?.strike || "—"} · {hold.dual?.expiry || "未填日期"}</p>
              <p className="mt-1 text-sm tabular">年化 {hold.dual?.apr ? `${hold.dual.apr}%` : "—"} · 实际收益率 {hold.dual?.actual ? `${hold.dual.actual}%` : "—"}</p>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

export function CryptoPage() {
  const { doc, addPosition, readonly } = usePlan();
  const [tab, setTab] = useState<"btc" | "dual" | "stable">("btc");
  const holds = doc.plan.holds.filter((hold) => hold.section === tab);
  return (
    <section className="grid gap-4">
      <div>
        <h2 className="text-base font-medium">加密资产</h2>
        <p className="mt-1 text-sm leading-6 text-muted">比特币跟公开行情。双币和稳定币理财手工填写，调仓仍会写入变更记录。</p>
      </div>
      <GroupCount group="crypto" label="加密" />
      <div role="tablist" aria-label="加密分类" className="flex gap-2">
        {([["btc", "比特币"], ["dual", "双币"], ["stable", "稳定币"]] as const).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? "min-h-10 rounded-full bg-ink px-4 text-sm text-white" : "min-h-10 rounded-full bg-white px-4 text-sm"} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>
      {readonly ? null : (
        <div className="flex justify-end">
          <Button onClick={() => addPosition(tab)}>{tab === "btc" ? "添加比特币" : tab === "dual" ? "添加双币" : "添加稳定币"}</Button>
        </div>
      )}
      <SectionCount section={tab} label={tab === "btc" ? "比特币" : tab === "dual" ? "双币" : "稳定币"} />
      {tab === "dual" ? <DualList holds={holds} /> : <AssetTable holds={holds} price={tab === "btc"} />}
    </section>
  );
}

export function CashPage() {
  const { doc, addPosition, readonly } = usePlan();
  const [transfer, setTransfer] = useState(false);
  const holds = doc.plan.holds.filter((hold) => hold.section === "cash");
  const usd = holds.filter((hold) => hold.cur === "USD");
  const cny = holds.filter((hold) => hold.cur === "CNY");
  return (
    <section className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-medium">现金</h2>
          <p className="mt-1 text-sm leading-6 text-muted">美元和人民币记在一起。汇率在页顶，可以锁定。默认成本等于面额，收益是 0，直到你改成本。</p>
        </div>
        {readonly ? null : (
          <div className="flex gap-2">
            <Button variant="outline" disabled={doc.plan.holds.length < 2} onClick={() => setTransfer(true)}>换汇 / 出金</Button>
            <Button onClick={() => addPosition("cash")}>添加现金</Button>
          </div>
        )}
      </div>
      <GroupCount group="cash" label="现金" />
      <CashCurCount cur="USD" label="美元" />
      <AssetTable holds={usd} price={false} />
      <CashCurCount cur="CNY" label="人民币" />
      <AssetTable holds={cny} price={false} />
      {transfer ? <TransferSheet onClose={() => setTransfer(false)} /> : null}
    </section>
  );
}

export function OtherPage() {
  const { doc, addPosition, readonly } = usePlan();
  const holds = doc.plan.holds.filter((hold) => (hold.section ?? "other") === "other");
  return (
    <section className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-medium">其他</h2>
          <p className="mt-1 text-sm leading-6 text-muted">黄金和没有归到美股、加密、现金、港险的旧持仓留在这里，数量和记录都还在。</p>
        </div>
        {readonly ? null : <Button onClick={() => addPosition("other")}>添加一笔</Button>}
      </div>
      <GroupCount group="other" label="其他" />
      <AssetTable holds={holds} price rowToggle />
    </section>
  );
}
