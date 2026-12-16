import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";

const buttonBase = "inline-flex items-center justify-center gap-2 rounded-xl text-base font-medium transition-colors disabled:pointer-events-none disabled:opacity-50";
const variants = {
  default: "bg-pine text-white hover:bg-pine-2",
  outline: "border border-line bg-card text-ink hover:bg-cream",
  ghost: "text-ink hover:bg-black/5",
  danger: "text-clay hover:bg-clay/10",
};
const sizes = {
  default: "min-h-11 px-4",
  block: "min-h-12 w-full px-4",
  sm: "min-h-9 px-3 text-sm",
};

export function Button({
  variant = "default",
  size = "default",
  className = "",
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof variants; size?: keyof typeof sizes }) {
  return <button type={type} className={`${buttonBase} ${variants[variant]} ${sizes[size]} ${className}`} {...props} />;
}

export function Field({ label, hint, children, className = "" }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <label className={`grid gap-1 text-sm ${className}`}>
      <span className="text-muted">{label}</span>
      {children}
      {hint ? <span className="text-xs leading-5 text-muted">{hint}</span> : null}
    </label>
  );
}

export function TextInput({ className = "", ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={`h-11 w-full rounded-xl border border-line bg-card px-3 text-base text-ink tabular outline-none placeholder:text-muted/70 ${className}`} {...props} />;
}

export function SelectInput({ className = "", ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={`h-11 w-full rounded-xl border border-line bg-card px-3 text-base text-ink outline-none ${className}`} {...props} />;
}

export function Area({ className = "", ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={`min-h-20 w-full rounded-xl border border-line bg-card px-3 py-2 text-base text-ink outline-none placeholder:text-muted/70 ${className}`} {...props} />;
}

export function Segmented<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (value: T) => void; options: { value: T; label: string }[] }) {
  return (
    <div role="radiogroup" aria-label={label} className="grid auto-cols-fr grid-flow-col rounded-full bg-cream p-1">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          className={value === option.value ? "min-h-9 rounded-full bg-pine px-3 text-sm text-white" : "min-h-9 rounded-full px-3 text-sm text-muted"}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (checked: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className="relative inline-flex h-8 w-14 shrink-0 rounded-full border border-line"
      style={{ backgroundColor: checked ? "#16803c" : "#ddd4c6" }}
      onClick={(event) => {
        event.stopPropagation();
        onChange(!checked);
      }}
    >
      <span
        className="pointer-events-none absolute top-0.5 size-6 rounded-full bg-white shadow-sm"
        style={{ left: checked ? "1.625rem" : "0.25rem" }}
      />
    </button>
  );
}

export function Check({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <button type="button" role="checkbox" aria-checked={checked} className={`inline-flex size-6 items-center justify-center rounded-md border ${checked ? "border-pine bg-pine text-cream" : "border-line bg-card"}`} onClick={() => onChange(!checked)}>
      {checked ? "✓" : ""}
    </button>
  );
}
