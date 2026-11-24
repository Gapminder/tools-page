import { readFileSync, writeFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const dependencies = Object.fromEntries(Object.keys(pkg.dependencies || {}).sort().map(name => {
  const installed = JSON.parse(readFileSync("node_modules/" + name + "/package.json", "utf8"));
  return [name, installed.version];
}));
writeFileSync("build/version.json", JSON.stringify({
  application: pkg.name,
  version: pkg.version,
  sourceRevision: process.env.SOURCE_REVISION || "working-tree",
  sourceDirty: process.env.SOURCE_DIRTY !== "false",
  builtAt: new Date().toISOString(),
  dependencies
}, null, 2) + "\n");
