import { useEffect, useRef, useState } from "react";
import { usePlan } from "../plan-context.tsx";
import { TextInput } from "./bits.tsx";

/** Quantity and principal stay as a draft until blur or Enter. Archive membership uses the finished value. */
export function QtyInput({ holdId, value, disabled }: { holdId: string; value: string; disabled?: boolean }) {
  const { finishQty } = usePlan();
  const [draft, setDraft] = useState(value);
  const [focused, setFocused] = useState(false);
  const fromRef = useRef(value);

  useEffect(() => {
    if (!focused) setDraft(value);
  }, [value, focused]);

  return (
    <TextInput
      inputMode="decimal"
      value={focused ? draft : value}
      disabled={disabled}
      onFocus={() => {
        fromRef.current = value;
        setDraft(value);
        setFocused(true);
      }}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={(event) => {
        setFocused(false);
        finishQty(holdId, fromRef.current, event.target.value);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          (event.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}
