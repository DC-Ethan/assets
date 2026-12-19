const SCALE = 12;
const BASE = 10n ** BigInt(SCALE);

/** Parse a decimal string into a fixed-scale integer. Null when it is not a number. */
export function parseDec(raw: string): bigint | null {
  const t = String(raw ?? "")
    .trim()
    .replace(/[,，\s]/g, "");
  if (!/^[+-]?\d+(\.\d+)?$/.test(t)) return null;
  const neg = t.startsWith("-");
  const body = t.replace(/^[+-]/, "");
  const [whole, frac = ""] = body.split(".");
  const fracFixed = (frac + "0".repeat(SCALE)).slice(0, SCALE);
  const value = BigInt(whole) * BASE + BigInt(fracFixed || "0");
  return neg ? -value : value;
}

export function formatDec(value: bigint): string {
  const neg = value < 0n;
  const abs = neg ? -value : value;
  const whole = abs / BASE;
  const frac = (abs % BASE).toString().padStart(SCALE, "0").replace(/0+$/, "");
  const text = frac ? `${whole}.${frac}` : `${whole}`;
  return neg ? `-${text}` : text;
}

export function addDec(a: bigint, b: bigint): bigint {
  return a + b;
}

export function mulDec(a: bigint, b: bigint): bigint {
  const neg = (a < 0n) !== (b < 0n);
  const product = (a < 0n ? -a : a) * (b < 0n ? -b : b);
  const half = BASE / 2n;
  const rounded = (product + half) / BASE;
  return neg ? -rounded : rounded;
}

/** Divide two fixed-scale integers. Null when the divisor is 0. Half away from zero. */
export function divDec(a: bigint, b: bigint): bigint | null {
  if (b === 0n) return null;
  const neg = (a < 0n) !== (b < 0n);
  const dividend = (a < 0n ? -a : a) * BASE;
  const divisor = b < 0n ? -b : b;
  const rounded = (dividend + divisor / 2n) / divisor;
  return neg ? -rounded : rounded;
}

export function cmpDec(a: bigint, b: bigint): number {
  return a === b ? 0 : a > b ? 1 : -1;
}

/** Round a fixed-scale integer to `places` decimal places, half away from zero. */
export function roundDec(value: bigint, places: number): bigint {
  if (places >= SCALE) return value;
  const drop = SCALE - places;
  const unit = 10n ** BigInt(drop);
  const neg = value < 0n;
  const abs = neg ? -value : value;
  const rounded = ((abs + unit / 2n) / unit) * unit;
  return neg ? -rounded : rounded;
}
