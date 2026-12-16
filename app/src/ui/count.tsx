import type { AssetGroup, AssetSection } from "../domain/types.ts";
import { usePlan } from "../plan-context.tsx";
import { Toggle } from "./bits.tsx";

export function CountToggle({
  label,
  counted,
  hint,
  onChange,
}: {
  label: string;
  counted: boolean;
  hint?: string;
  onChange: (counted: boolean) => void;
}) {
  const { readonly } = usePlan();
  return (
    <div className="flex min-h-11 items-center justify-between gap-3 rounded-2xl border border-line bg-card px-3 py-2">
      <div className="min-w-0">
        <p className="text-sm font-medium">{label}</p>
        {hint ? <p className="text-xs leading-5 text-muted">{hint}</p> : null}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <span className="text-xs text-muted">{counted ? "计入" : "不计入"}</span>
        <Toggle
          label={`${label}计入总资产`}
          checked={counted}
          onChange={(next) => {
            if (!readonly) onChange(next);
          }}
        />
      </div>
    </div>
  );
}

export function GroupCount({ group, label }: { group: AssetGroup; label: string }) {
  const { doc, setGroupCounted } = usePlan();
  const counted = doc.plan.omit?.groups?.[group] !== true;
  const hint = counted
    ? group === "crypto"
      ? "关掉后，比特币、双币和稳定币都不计入总资产。"
      : group === "cash"
        ? "关掉后，美元和人民币都不计入总资产。"
        : "关掉后，这一栏的持仓都不计入总资产。单笔仍可单独关掉。"
    : "这一栏已经不计入总资产。";
  return <CountToggle label={label} counted={counted} hint={hint} onChange={(next) => setGroupCounted(group, next)} />;
}

export function CashCurCount({ cur, label }: { cur: "USD" | "CNY"; label: string }) {
  const { doc, setCashCounted } = usePlan();
  const groupOff = doc.plan.omit?.groups?.cash === true;
  const counted = doc.plan.omit?.cash?.[cur] !== true;
  const hint = groupOff ? "现金已整体不计入，这一项也不会进入总资产。" : "只关掉这一项时，另一种货币仍计入。";
  return <CountToggle label={label} counted={counted} hint={hint} onChange={(next) => setCashCounted(cur, next)} />;
}

export function SectionCount({ section, label }: { section: AssetSection; label: string }) {
  const { doc, setSectionCounted } = usePlan();
  const groupOff = doc.plan.omit?.groups?.crypto === true;
  const counted = doc.plan.omit?.sections?.[section] !== true;
  const hint = groupOff ? "加密已整体不计入，这一项也不会进入总资产。" : "只关掉这一项时，同一大项里的其他小项仍计入。";
  return <CountToggle label={label} counted={counted} hint={hint} onChange={(next) => setSectionCounted(section, next)} />;
}
