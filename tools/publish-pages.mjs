import { cpSync, readdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";

const dist = path.resolve("dist");
const root = path.resolve(".");

for (const name of readdirSync(dist)) {
  const from = path.join(dist, name);
  const to = path.join(root, name);
  rmSync(to, { recursive: true, force: true });
  cpSync(from, to, { recursive: true });
  const kind = statSync(from).isDirectory() ? "dir" : "file";
  console.log(`published ${kind} ${name}`);
}
