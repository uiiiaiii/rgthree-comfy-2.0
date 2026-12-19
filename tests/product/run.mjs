// Runs the in-repo product regression suites against a live ComfyUI instance.
// Usage: node tests/product/run.mjs [--skip-core] [--skip-subgraph] [--skip-unit]
// Requirements: ComfyUI reachable (default http://127.0.0.1:8188), Edge/Chrome installed.
// The unit suite requires a build with tests: python .\__build__.py (without --no-tests).
import {spawnSync} from "node:child_process";
import path from "node:path";
import {fileURLToPath} from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = new Set(process.argv.slice(2));
const suites = [];
if (!args.has("--skip-unit")) suites.push(["unit (browser)", path.join(here, "unit.mjs")]);
if (!args.has("--skip-core")) suites.push(["core controllers", path.join(here, "core-controllers.mjs")]);
if (!args.has("--skip-subgraph")) suites.push(["subgraph and refresh", path.join(here, "subgraph-refresh.mjs")]);

const results = [];
for (const [name, script] of suites) {
  console.log(`\n=== ${name} ===`);
  const result = spawnSync(process.execPath, [script], {stdio: "inherit", env: process.env});
  results.push({name, status: result.status ?? 1});
}
console.log("\n=== Product regression summary ===");
for (const result of results) {
  console.log(`${result.status === 0 ? "PASS" : "FAIL"}  ${result.name}`);
}
if (results.some((result) => result.status !== 0)) process.exitCode = 1;
