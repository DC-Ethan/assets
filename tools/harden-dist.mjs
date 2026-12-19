import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const dist = path.resolve("dist");
const htmlPath = path.join(dist, "index.html");
const csp = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "connect-src 'self' https://quote.cnbc.com https://qt.gtimg.cn https://api.coingecko.com https://api.coinbase.com https://api.exchange.coinbase.com https://www.bitstamp.net https://open.er-api.com https://api.frankfurter.app https://api.gold-api.com https://www.sge.com.cn https://api.github.com",
  "object-src 'none'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

function integrity(file) {
  const hash = createHash("sha384").update(readFileSync(file)).digest("base64");
  return `sha384-${hash}`;
}

let html = readFileSync(htmlPath, "utf8");
html = html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/i, "");
if (!html.includes('<meta charset="UTF-8"')) throw new Error("built index.html is missing charset");
html = html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />`);
if (!html.includes('<meta charset="UTF-8" />')) {
  html = html.replace('<meta charset="UTF-8">', `<meta charset="UTF-8">\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />`);
}

html = html.replace(/<(script|link)\b([^>]*?)>/gi, (tag, name, attrs) => {
  const source = attrs.match(/\s(?:src|href)="(\.\/[^"]+)"/);
  if (!source) return tag;
  const rel = `${attrs}`.includes('rel="stylesheet"') || name.toLowerCase() === "script";
  if (!rel) return tag;
  const file = path.join(dist, source[1].replace(/^\.\//, ""));
  let next = attrs.replace(/\s+integrity="[^"]*"/, "").replace(/\s+crossorigin(?:=(?:"[^"]*"|[^\s>]+))?/gi, "");
  if (!/\scrossorigin/i.test(next)) next += ' crossorigin="anonymous"';
  next += ` integrity="${integrity(file)}"`;
  return `<${name}${next}>`;
});

writeFileSync(htmlPath, html);
const head = html.slice(html.indexOf("<head>"), html.indexOf("</head>"));
const tags = [...head.matchAll(/<meta\b[^>]*>|<script\b|<link\b/gi)].map((match) => match[0]);
if (!/charset/i.test(tags[0] ?? "")) throw new Error("charset is not the first head tag");
if (!/Content-Security-Policy/i.test(tags[1] ?? "")) throw new Error("CSP is not the second head tag");
if (!html.includes("object-src 'none'")) throw new Error("CSP is missing object-src none");
if (!/integrity="sha384-/.test(html)) throw new Error("SRI hash was not written");
console.log("hardened dist/index.html");
