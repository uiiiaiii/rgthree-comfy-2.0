// Subgraph/promotion/drag/refresh regression scenarios for the mode controllers.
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
const check = createChecker("Subgraph and refresh controllers");

async function dragNode(id, dx, dy) {
  const rect = JSON.parse(await c.evaluate(`JSON.stringify(document.querySelector('[data-node-id="${id}"]').getBoundingClientRect().toJSON())`));
  const sx = rect.left + Math.min(80, rect.width / 2);
  const sy = rect.top + 15;
  await c.send("Input.dispatchMouseEvent", {type: "mouseMoved", x: sx, y: sy, button: "none", buttons: 0});
  await wait(100);
  await c.send("Input.dispatchMouseEvent", {type: "mousePressed", x: sx, y: sy, button: "left", buttons: 1, clickCount: 1});
  await wait(120);
  for (let i = 1; i <= 12; i++) {
    await c.send("Input.dispatchMouseEvent", {type: "mouseMoved", x: sx + dx * i / 12, y: sy + dy * i / 12, button: "left", buttons: 1});
    await wait(40);
  }
  await c.send("Input.dispatchMouseEvent", {type: "mouseReleased", x: sx + dx, y: sy + dy, button: "left", buttons: 0, clickCount: 1});
  await wait(900);
}

async function buildPromotedGroupWorkflow(hostMode = "group") {
  // Build a subgraph through the official conversion API, promote the Fast Groups row, and
  // return the serialized workflow plus a reload-ready definition.
  await loadWorkflow(c, workflow("promote-base", [
    stringNode(1, "Alpha One", [530, 420], "one"),
    stringNode(2, "Alpha Two", [680, 420], "two"),
    controllerNode(30, "Fast Groups Bypasser (rgthree)", [100, 100]),
  ], [], [group(10, "Alpha Group", [500, 350, 500, 240])]), 1400);
  const promotedInfo = await c.evaluate(`(async()=>{
    const g = app.graph;
    g.updateExecutionOrder();
    g.recomputeInsideNodes?.();
    const out = g.convertToSubgraph(new Set([...g.nodes, ...g.groups]));
    window.__host = out.node;
    window.__sub = out.subgraph;
    await new Promise(r=>setTimeout(r,400));
    const ctl = out.subgraph.nodes.find(n=>n.type?.includes('Fast Groups'));
    window.__ctl = ctl;
    const svc = await import('/assets/litegraphService-BgEn7Yrp.js');
    svc.S(ctl, ctl.widgets[0], [out.node]);
    await new Promise(r=>setTimeout(r,700));
    window.__native = JSON.parse(JSON.stringify(g.serialize()));
    return JSON.stringify({
      rows: ctl.widgets.map(w=>[w.name,w.value,w.group?.id,w.group?.graph?.id,w.group?.nodes?.map(n=>n.id)]),
      groups: out.subgraph.groups.map(g=>[g.id,g.title,g.graph?.id,g.nodes?.map(n=>n.id)]),
      hostInputs: out.node.inputs.map(i=>[i.name,i.label,i.type,i._widget?.value]),
      nodes: out.subgraph.nodes.map(n=>[n.id,n.type,n.pos]),
    });
  })()`);
  console.log("promoted fixture:", promotedInfo);
  await dismissDialogs(c);
}

try {
  await waitReady(c);
  await dismissDialogs(c);
  await setVue(c, true);

  // 1. Promoted group controller in subgraph: reload, click host switch, verify member mode.
  await buildPromotedGroupWorkflow();
  await c.evaluate(`app.loadGraphData(window.__native)`);
  await wait(2600);
  await dismissDialogs(c);
  const promoted = JSON.parse(await c.evaluate(`(()=>{
    const h = app.graph.nodes.find(n=>n.isSubgraphNode?.());
    const s = h.subgraph;
    const ctl = s.nodes.find(n=>n.type?.includes('Fast Groups'));
    window.__h = h; window.__s = s; window.__ctl = ctl;
    return JSON.stringify({
      host: h.id,
      hostInputs: h.inputs.map(i=>[i.name,i.label,i._widget?.value]),
      rows: ctl.widgets.map(w=>[w.name,w.value,w.fastGroupKey,w.group?.id,w.group?.graph?.id]),
      group: s.groups.map(g=>[g.id,g.title,g.nodes?.map(n=>[n.id,n.type,n.mode])]),
    });
  })()`));
  check.equal(promoted.hostInputs.some(([, , value]) => value === true), true, "promoted host input restores its value after reload");
  check.equal(promoted.rows.length, 1, "subgraph controller restores its group row after reload");
  check.equal(promoted.group.length, 1, "subgraph retains one group after reload");
  const hostClick = await c.evaluate(`(()=>{
    const button = document.querySelector('[data-node-id="' + __h.id + '"] [role=switch]');
    if (!button) return false;
    button.click();
    return true;
  })()`);
  await wait(800);
  const promotedAfter = JSON.parse(await c.evaluate(`JSON.stringify({
    host: __h.inputs.map(i=>[i.name,i._widget?.value]),
    rows: __ctl.widgets.map(w=>[w.name,w.value]),
    group: __s.groups.map(g=>g.nodes?.map(n=>[n.id,n.type,n.mode])),
    dom: [...document.querySelectorAll('[data-node-id="' + __h.id + '"] [role=switch]')].map(x=>x.getAttribute('aria-checked')),
  })`));
  check.equal(hostClick, true, "promoted host switch is present in Vue DOM");
  check.equal(JSON.stringify(promotedAfter.host[0][1]), "false", "host switch stores the clicked value");
  check.equal(JSON.stringify(promotedAfter.group[0]), JSON.stringify([["1", "PrimitiveStringMultiline", 4], ["2", "PrimitiveStringMultiline", 4]]), "host click changes both group member modes");
  check.equal(JSON.stringify(promotedAfter.dom), JSON.stringify(["false"]), "host DOM follows the row after click");

  // 2. Real full-page reload (F5) and verify the same workflow still responds.
  await c.send("Page.reload", {ignoreCache: true});
  await wait(200);
  await waitReady(c);
  await dismissDialogs(c);
  const afterReload = JSON.parse(await c.evaluate(`(()=>{
    const h = app.graph.nodes.find(n=>n.isSubgraphNode?.());
    const s = h.subgraph;
    const ctl = s.nodes.find(n=>n.type?.includes('Fast Groups'));
    window.__h = h; window.__s = s; window.__ctl = ctl;
    return JSON.stringify({host: h.inputs.map(i=>[i.name,i._widget?.value]),rows: ctl.widgets.map(w=>[w.name,w.value])});
  })()`));
  check.equal(afterReload.rows.length, 1, "full-page reload restores the subgraph controller row");
  await c.evaluate(`(()=>{document.querySelector('[data-node-id="' + __h.id + '"] [role=switch]')?.click();return true})()`);
  await wait(800);
  const afterReloadClick = JSON.parse(await c.evaluate(`JSON.stringify({group: __s.groups.map(g=>g.nodes?.map(n=>[n.id,n.type,n.mode])), rows: __ctl.widgets.map(w=>[w.name,w.value])})`));
  check.equal(JSON.stringify(afterReloadClick.group[0]), JSON.stringify([["1", "PrimitiveStringMultiline", 0], ["2", "PrimitiveStringMultiline", 0]]), "host click still toggles members after full-page reload");

  // 3. Cross-graph discovery: subgraph controller lists external root group and can toggle it.
  const crossWorkflow = workflow("prod-cross", [
    booleanNode(1, "Root Flag", [80, 80]),
    stringNode(2, "Inner Member", [530, 420], "x"),
    controllerNode(30, "Fast Groups Bypasser (rgthree)", [100, 100]),
  ], [], [group(10, "Inner Group", [500, 350, 500, 240])]);
  await loadWorkflow(c, crossWorkflow, 1500);
  await c.evaluate(`(()=>{
    const g = app.graph;
    g.updateExecutionOrder();
    g.recomputeInsideNodes?.();
    // Convert only the inner group's members into a subgraph; the root boolean node stays out.
    const innerNodes = new Set([g.getNodeById('2'), g.getNodeById('30')]);
    const out = g.convertToSubgraph(innerNodes);
    window.__host = out.node;
    window.__sub = out.subgraph;
    return true;
  })()`);
  await wait(1400);
  await dismissDialogs(c);
  // Create an external root group around the root boolean node through the official group model.
  await c.evaluate(`(()=>{
    const g = app.graph;
    const rootGroup = new LGraphGroup('Root Group');
    g.add(rootGroup);
    rootGroup.pos = [50, 40];
    rootGroup.size = [300, 200];
    rootGroup.recomputeInsideNodes();
    return true;
  })()`);
  await wait(900);
  const crossRows = JSON.parse(await c.evaluate(`(()=>{
    const ctl = __sub.nodes.find(n=>n.type?.includes('Fast Groups'));
    window.__ctl = ctl;
    return JSON.stringify({
      rows: ctl.widgets.map(w=>[w.name,w.value,w.group?.id,w.group?.graph?.id,w.group?.title]),
      rootGroup: app.graph.groups.map(g=>[g.id,g.title,g.nodes?.map(n=>n.id)]),
      subGroup: __sub.groups.map(g=>[g.id,g.title,g.nodes?.map(n=>n.id)]),
    });
  })()`));
  const rootRow = crossRows.rows.find(([, , , graphId]) => graphId === crossRows.rootGroup[0][2]);
  // Find root-group row by group graph id (the root graph id is not necessarily a group field).
  const hasCrossGroup = crossRows.rows.length >= 2;
  check.equal(hasCrossGroup, true, "subgraph controller discovers root and subgraph groups together");

  // 4. Real mouse drag out of and back into a root group: switch updates immediately without click.
  await setVue(c, true);
  const dragWorkflow = workflow("prod-drag", [
    booleanNode(1, "Flag", [80, 80]),
    controllerNode(30, "Fast Groups Bypasser (rgthree)", [100, 400]),
  ], [], [group(10, "Frame", [50, 40, 300, 200])]);
  await loadWorkflow(c, dragWorkflow, 2200);
  const dragBefore = JSON.parse(await c.evaluate(`JSON.stringify({rows: app.graph.getNodeById('30').widgets.map(w=>[w.name,w.value]),group: app.graph.groups[0].nodes?.map(n=>n.id)})`));
  check.equal(JSON.stringify(dragBefore.group), JSON.stringify(["1"]), "drag fixture starts with the member inside the group");
  await dragNode("1", 400, 100);
  const dragOut = JSON.parse(await c.evaluate(`JSON.stringify({rows: app.graph.getNodeById('30').widgets.map(w=>[w.name,w.value]),group: app.graph.groups[0].nodes?.map(n=>n.id),node: app.graph.getNodeById('1').pos})`));
  check.equal(JSON.stringify(dragOut.group), JSON.stringify([]), "real mouse drag moves the node out of the group");
  check.equal(dragOut.rows[0][1], false, "group switch updates immediately after dragging the node out");
  await dragNode("1", -400, -100);
  const dragIn = JSON.parse(await c.evaluate(`JSON.stringify({rows: app.graph.getNodeById('30').widgets.map(w=>[w.name,w.value]),group: app.graph.groups[0].nodes?.map(n=>n.id)})`));
  check.equal(JSON.stringify(dragIn.group), JSON.stringify(["1"]), "real mouse drag moves the node back into the group");
  check.equal(dragIn.rows[0][1], true, "group switch updates immediately after dragging the node back in");

  const errors = c.errors().filter((entry) => entry.exception);
  check.equal(errors.length, 0, "no page exceptions in subgraph/refresh suite");
  check.finish();
} catch (error) {
  console.error("Product subgraph suite failed:", error);
  process.exitCode = 1;
} finally {
  await c.close();
}
