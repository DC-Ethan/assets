/**
 * A wide public list of ETFs and large-cap names.
 * The daily price file quotes all of them so the file does not reveal which tickers this device holds.
 * BRK-B and BRK.B are the same listing; quotes are stored as BRK.B.
 */
export const PUBLIC_EQUITIES = [
  "VOO",
  "SPY",
  "QQQ",
  "QQQM",
  "SGOV",
  "BIL",
  "IVV",
  "VTI",
  "VEA",
  "VWO",
  "IWM",
  "EFA",
  "EEM",
  "AGG",
  "BND",
  "TLT",
  "GLD",
  "VNQ",
  "SCHD",
  "VIG",
  "DIA",
  "IJH",
  "IJR",
  "VXUS",
  "BNDX",
  "AAPL",
  "MSFT",
  "NVDA",
  "GOOG",
  "GOOGL",
  "AMZN",
  "META",
  "TSLA",
  "BRK.B",
  "JPM",
  "V",
  "UNH",
  "XOM",
  "AVGO",
  "LLY",
  "MA",
] as const;

const LISTED = new Set<string>(PUBLIC_EQUITIES);

export function canonicalTicker(raw: string | null): string | null {
  if (!raw) return null;
  if (raw === "BRK-B" || raw === "BRK.B") return "BRK.B";
  return raw;
}

export function isListedEquity(ticker: string | null): boolean {
  const key = canonicalTicker(ticker);
  return !!key && LISTED.has(key);
}
