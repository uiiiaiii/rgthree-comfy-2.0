// Core product regression scenarios for the four mode controllers.
// Run against a live ComfyUI: node tests/product/run.mjs
import {launch} from "./cdp.mjs";
import {
  booleanNode,
  controllerNode,
  createChecker,
  dismissDialogs,
  group,
  loadWorkflow,
  setVue,
  stringNode,
  wait,
  waitReady,
  workflow,
} from "./fixtures.mjs";

const c = await launch();
const check = createChecker("Core controllers");
const clickHostSwitch = async (hostId) => c.evaluate(`(()=>{
  const button = document.querySelector('[data-node-id="${hostId}"] [role=switch]');
  if (!button) return false;
  button.click();
  return true;
})()`);

try {
  await waitReady(c);
  await dismissDialogs(c);

  // 1. Four controllers on one classic canvas: Fast Muter/Bypasser + Fast Groups Muter/Bypasser.
  await setVue(c, false);
  const four = workflow("prod-four", [
    booleanNode(1, "A", [80, 100]),
    booleanNode(2, "B", [80, 260]),
    controllerNode(3, "Fast Muter (rgthree)", [450, 70]),
    controllerNode(4, "Fast Bypasser (rgthree)", [450, 310]),
    stringNode(5, "Member", [530, 720]),
    controllerNode(6, "Fast Groups Muter (rgthree)", [80, 550]),
    controllerNode(7, "Fast Groups Bypasser (rgthree)", [80, 800]),
  ], [
    [10, 1, 0, 3, 0, "BOOLEAN"],
    [11, 2, 0, 3, 1, "BOOLEAN"],
    [12, 1, 0, 4, 0, "BOOLEAN"],
    [13, 2, 0, 4, 1, "BOOLEAN"],
  ], [group(10, "G", [500, 680, 500, 220])]);
  await loadWorkflow(c, four, 1500);
  const initial = JSON.parse(await c.evaluate(`JSON.stringify({
    rows: app.graph.nodes.filter(n=>n.widgets?.length).map(n=>[n.id,n.widgets.map(w=>[w.name,w.value])]),
    modes: app.graph.nodes.map(n=>[n.id,n.mode]),
    group: app.graph.groups[0]._children?.size,
  })`));
  check.equal(initial.group, 1, "group membership computes for classic canvas");
  check.equal(initial.modes.find(([id]) => id === "5")[1], 0, "group member starts enabled");

  const fourResult = JSON.parse(await c.evaluate(`(()=>{
    const g = app.graph;
    const ctl = (id) => g.getNodeById(id);
    const set = (id, value) => ctl(id).widgets[0].setValue(value, {node: ctl(id)});
    const snapshot = () => ({
      modes: g.nodes.map(n=>[n.id,n.mode]),
      rows: g.nodes.filter(n=>n.widgets?.length).map(n=>[n.id,n.widgets.map(w=>[w.name,w.value])]),
    });
    set(3, false); set(4, false); set(6, false); set(7, false);
    const off = snapshot();
    set(3, true); set(4, true); set(6, true); set(7, true);
    const on = snapshot();
    return JSON.stringify({off, on});
  })()`));
  // Fast Muter disables boolean producers to NEVER(2), Fast Bypasser uses BYPASS(4) on its
  // own target only; node 1 is shared by both controllers so the last applied action (node 4's
  // Bypasser = 4) is authoritative. The group member is controlled by both Fast Groups controllers
  // (Muter NEVER=2, then Bypasser BYPASS=4), so the final member mode is 4.
  check.equal(JSON.stringify(fourResult.off.modes), JSON.stringify([["1", 4], ["2", 0], ["3", 0], ["4", 0], ["5", 2], ["6", 0], ["7", 0]]), "all four controllers disable their targets");
  check.equal(JSON.stringify(fourResult.on.modes), JSON.stringify([["1", 0], ["2", 0], ["3", 0], ["4", 0], ["5", 0], ["6", 0], ["7", 0]]), "all four controllers enable their targets");

  // 2. Vue mode: real DOM switch click on a Fast Groups controller row.
  await setVue(c, true);
  const vueGroups = workflow("prod-group-ui", [
    stringNode(1, "A", [80, 80], "a"),
    stringNode(2, "B", [500, 80], "b"),
    controllerNode(30, "Fast Groups Bypasser (rgthree)", [100, 400]),
  ], [], [group(10, "GA", [50, 40, 300, 200]), group(11, "GB", [470, 40, 300, 200])]);
  await loadWorkflow(c, vueGroups);
  const vueBefore = JSON.parse(await c.evaluate(`JSON.stringify({
    rows: app.graph.getNodeById('30').widgets.map(w=>[w.name,w.value]),
    dom: [...document.querySelectorAll('[data-node-id="30"] [role=switch]')].map(s=>[s.getAttribute('aria-label'),s.getAttribute('aria-checked')]),
  })`));
  check.equal(vueBefore.rows.length, 2, "Vue Fast Groups renders one row per group");
  check.equal(vueBefore.dom.length, 2, "Vue Fast Groups exposes native switches");
  const clicked = await c.evaluate(`(()=>{
    const switches = [...document.querySelectorAll('[data-node-id="30"] [role=switch]')];
    switches[1]?.click();
    return !!switches[1];
  })()`);
  await wait(700);
  const vueAfter = JSON.parse(await c.evaluate(`JSON.stringify({
    rows: app.graph.getNodeById('30').widgets.map(w=>[w.name,w.value]),
    modes: app.graph.nodes.filter(n=>n.type==='PrimitiveStringMultiline').map(n=>[n.id,n.mode]),
    dom: [...document.querySelectorAll('[data-node-id="30"] [role=switch]')].map(s=>[s.getAttribute('aria-checked')]),
  })`));
  check.equal(clicked, true, "Vue group switch can be clicked");
  check.equal(JSON.stringify(vueAfter.rows), JSON.stringify([["Enable GA", true], ["Enable GB", false]]), "Vue row reflects the click");
  check.equal(JSON.stringify(vueAfter.modes), JSON.stringify([["1", 0], ["2", 4]]), "Vue click toggles only the target group member");
  check.equal(JSON.stringify(vueAfter.dom), JSON.stringify([["true"], ["false"]]), "Vue DOM follows row state");

  // 3. Fast Groups restrictions: default / max one / always one.
  const restrictions = {
    default: [[[1, 4], [2, 0]], [[1, 4], [2, 4]], [[1, 0], [2, 4]], [[1, 0], [2, 0]]],
    "max one": [[[1, 4], [2, 0]], [[1, 4], [2, 4]], [[1, 0], [2, 4]], [[1, 4], [2, 0]]],
    "always one": [[[1, 4], [2, 0]], [[1, 4], [2, 0]], [[1, 0], [2, 4]], [[1, 4], [2, 0]]],
  };
  for (const [restriction, expected] of Object.entries(restrictions)) {
    const restrictionWorkflow = workflow(`prod-restrict-${restriction.replace(/ /g, "-")}`, [
      stringNode(1, "A", [80, 80], "a"),
      stringNode(2, "B", [500, 80], "b"),
      controllerNode(30, "Fast Groups Bypasser (rgthree)", [100, 400], {toggleRestriction: restriction}),
    ], [], [group(10, "GA", [50, 40, 300, 200]), group(11, "GB", [470, 40, 300, 200])]);
    await loadWorkflow(c, restrictionWorkflow, 1600);
    const sequence = JSON.parse(await c.evaluate(`(()=>{
      const ctl = app.graph.getNodeById('30');
      const out = [];
      const snap = () => app.graph.nodes.filter(n=>n.type==='PrimitiveStringMultiline').map(n=>[Number(n.id),n.mode]);
      ctl.widgets[0].doModeChange(false); out.push(snap());
      ctl.widgets[1].doModeChange(false); out.push(snap());
      ctl.widgets[0].doModeChange(true); out.push(snap());
      ctl.widgets[1].doModeChange(true); out.push(snap());
      return JSON.stringify(out);
    })()`));
    check.equal(JSON.stringify(sequence), JSON.stringify(expected), `Fast Groups ${restriction} restriction`);
  }

  // 4. Group row reflects mode changes made outside the controller.
  await loadWorkflow(c, workflow("prod-reflect", [
    stringNode(1, "Alpha One", [530, 420], "one"),
    stringNode(2, "Alpha Two", [680, 420], "two"),
    controllerNode(30, "Fast Groups Bypasser (rgthree)", [100, 100]),
  ], [], [group(10, "Alpha Group", [500, 350, 500, 240])]));
  const reflect = JSON.parse(await c.evaluate(`(()=>{
    const ctl = app.graph.getNodeById('30');
    app.graph.getNodeById('1').mode = 2;
    app.graph.getNodeById('2').mode = 2;
    const off = ctl.widgets[0].value;
    app.graph.getNodeById('1').mode = 0;
    const on = ctl.widgets[0].value;
    return JSON.stringify({off, on});
  })()`));
  check.equal(reflect.off, false, "group row turns off when all members are disabled");
  check.equal(reflect.on, true, "group row turns on when a member is re-enabled");

  // 5. Sort/filter properties and filtered row toggling.
  const propsWorkflow = workflow("prod-props", [
    booleanNode(1, "One", [80, 80]),
    booleanNode(2, "Two", [500, 80]),
    controllerNode(30, "Fast Groups Muter (rgthree)", [100, 400]),
  ], [], [group(10, "Zeta Red", [50, 40, 300, 200], "#A88"), group(11, "Alpha Blue", [470, 40, 300, 200])]);
  await loadWorkflow(c, propsWorkflow, 1600);
  const propsResult = JSON.parse(await c.evaluate(`(()=>{
    const ctl = app.graph.getNodeById('30');
    const names = () => ctl.widgets.map(w=>w.name);
    ctl.properties.sort='alphanumeric'; ctl.refreshWidgets();
    const alpha = names();
    ctl.properties.sort='position'; ctl.properties.matchColors='red'; ctl.refreshWidgets();
    const red = names();
    ctl.properties.matchColors='none'; ctl.properties.matchTitle='Alpha'; ctl.refreshWidgets();
    const title = names();
    ctl.widgets[0].doModeChange(false);
    const modes = app.graph.nodes.filter(n=>n.type==='PrimitiveBoolean').map(n=>[Number(n.id),n.mode]);
    return JSON.stringify({alpha, red, title, modes});
  })()`));
  check.equal(JSON.stringify(propsResult.alpha), JSON.stringify(["Enable Alpha Blue", "Enable Zeta Red"]), "alphanumeric sort orders rows");
  check.equal(JSON.stringify(propsResult.red), JSON.stringify(["Enable Zeta Red"]), "color filter keeps only matching group");
  check.equal(JSON.stringify(propsResult.title), JSON.stringify(["Enable Alpha Blue"]), "title filter keeps only matching group");
  check.equal(JSON.stringify(propsResult.modes), JSON.stringify([[1, 0], [2, 2]]), "filtered row toggles its own group member");

  const errors = c.errors().filter((entry) => entry.exception);
  check.equal(errors.length, 0, "no page exceptions in core product suite");
  check.finish();
} catch (error) {
  console.error("Product core suite failed:", error);
  process.exitCode = 1;
} finally {
  await c.close();
}
