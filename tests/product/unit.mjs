// Loads the built rgthree unit test modules in a live ComfyUI page and reports assertion totals.
// Requires a build with tests: python .\__build__.py (without --no-tests).
import {launch} from "./cdp.mjs";
import {dismissDialogs, wait, waitReady} from "./fixtures.mjs";

const c = await launch();
try {
  await waitReady(c);
  await dismissDialogs(c);
  await c.evaluate(`(()=>{
    const button = [...document.querySelectorAll('button')].find((b) => ['暂时跳过', 'Skip for now'].includes(b.textContent.trim()));
    if (button) button.click();
    app.extensionManager.setting.set('ComfyUI.VueNodes.Enabled', false);
    LiteGraph.vueNodesMode = false;
    return true;
  })()`);
  const imported = await c.evaluate(`(async()=>{
    try {
      await import('/extensions/rgthree-comfy-2.0/tests/subgraph_promoted_controls_tests.js');
      await import('/extensions/rgthree-comfy-2.0/tests/fast_groups_restriction_tests.js');
      return 'ok';
    } catch (error) {
      return 'ERR ' + error + ' ' + error.stack;
    }
  })()`);
  if (imported !== "ok") throw new Error("Could not load unit test modules: " + imported);
  for (const test of ["TestPromotedRowActions", "TestFastGroupsRestrictions"]) {
    const result = await c.evaluate(`(async()=>{
      try { await window.rgthree_tests.${test}(); return 'ok'; }
      catch (error) { return 'ERR ' + error + ' ' + error.stack; }
    })()`);
    if (result !== "ok") throw new Error(`${test} failed to run: ${result}`);
    await wait(250);
  }
  const logs = c.events
    .filter((event) => event.method === "Runtime.consoleAPICalled")
    .map((event) => event.params.args.map((arg) => arg.value ?? arg.description ?? "").join(" "));
  const passes = logs.filter((line) => /Expected\b.*\bto (be|contain|match)/.test(line) && !line.includes("X Expected")).length;
  const failures = logs.filter((line) => line.includes("X Expected") || line.includes("X Failure"));
  for (const failure of failures) console.log(failure.slice(0, 500));
  console.log(`\nUnit assertions: ${passes} passed, ${failures.length} failed`);
  if (failures.length) process.exitCode = 1;
  const exceptions = c.errors().filter((entry) => entry.exception);
  if (exceptions.length) {
    console.log("Page exceptions:", JSON.stringify(exceptions.slice(-3)));
    process.exitCode = 1;
  }
} catch (error) {
  console.error("Unit suite failed:", error);
  process.exitCode = 1;
} finally {
  await c.close();
}
