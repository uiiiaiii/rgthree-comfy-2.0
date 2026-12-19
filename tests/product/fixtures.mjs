/** Shared workflow fixtures and small browser helpers for product regression tests. */

export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function waitReady(c) {
  await c.waitFor(
    "typeof window.app?.graph==='object' && !!window.app.loadGraphDataNow && !!window.app.canvas?.ctx && !!window.__COMFYUI_FRONTEND_VERSION__",
  );
  await wait(3200);
}

/** Dismiss optional onboarding/credit dialogs that can cover the headless canvas. */
export async function dismissDialogs(c) {
  await c.evaluate(`(()=>{
    const texts = new Set(['Skip for now', '暂时跳过', 'Later', '稍后']);
    for (const dialog of document.querySelectorAll('[role=dialog]')) {
      for (const button of dialog.querySelectorAll('button')) {
        if (texts.has(button.innerText.trim())) { button.click(); return true; }
      }
    }
    return false;
  })()`);
  await wait(600);
}

export async function setVue(c, enabled) {
  await c.evaluate(`(()=>{
    app.extensionManager.setting.set('ComfyUI.VueNodes.Enabled', ${enabled});
    return true;
  })()`);
  await wait(900);
  await dismissDialogs(c);
}

export async function loadWorkflow(c, workflow, settleMs = 2200) {
  await c.evaluate(`app.loadGraphData(${JSON.stringify(workflow)})`);
  await wait(settleMs);
  await dismissDialogs(c);
}

export const properties = (overrides = {}) => ({
  matchColors: "none",
  matchTitle: "",
  showNav: true,
  showAllGraphs: true,
  sort: "position",
  customSortAlphabet: "",
  toggleRestriction: "default",
  ...overrides,
});

export function booleanNode(id, title, pos, value = true) {
  return {
    id,
    type: "PrimitiveBoolean",
    title,
    pos,
    size: [300, 90],
    flags: {},
    order: id,
    mode: 0,
    properties: {},
    inputs: [{name: "value", type: "BOOLEAN", widget: {name: "value"}, link: null}],
    outputs: [{name: "BOOLEAN", type: "BOOLEAN", links: []}],
    widgets_values: [value],
  };
}

export function stringNode(id, title, pos, value = "x") {
  return {
    id,
    type: "PrimitiveStringMultiline",
    title,
    pos,
    size: [280, 90],
    flags: {},
    order: id,
    mode: 0,
    properties: {},
    inputs: [{name: "value", type: "STRING", widget: {name: "value"}, link: null}],
    outputs: [{name: "STRING", type: "STRING", links: []}],
    widgets_values: [value],
  };
}

export function controllerNode(id, type, pos = [100, 400], props = {}) {
  return {
    id,
    type,
    pos,
    size: [350, 190],
    flags: {},
    order: id,
    mode: 0,
    properties: properties(props),
    inputs: [],
    outputs: [{name: "OPT_CONNECTION", type: "*", links: []}],
    title: type,
  };
}

export function group(id, title, bounding, color = "#3f789e") {
  return {id, title, bounding, color, flags: {}};
}

export function workflow(id, nodes, links = [], groups = []) {
  return {
    id,
    revision: 0,
    last_node_id: Math.max(...nodes.map((node) => Number(node.id) || 0), 1),
    last_link_id: links.length,
    nodes,
    links,
    groups,
    config: {},
    extra: {},
    version: 0.4,
  };
}

/** Collects assertions and fails the process at the end with a readable list. */
export function createChecker(name) {
  const failures = [];
  let passed = 0;
  return {
    check(condition, label, detail = "") {
      if (condition) {
        passed++;
        console.log(`  PASS  ${label}`);
      } else {
        failures.push(label + (detail ? ` (${detail})` : ""));
        console.log(`  FAIL  ${label}${detail ? ` (${detail})` : ""}`);
      }
    },
    equal(actual, expected, label) {
      this.check(actual === expected, label, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    },
    finish() {
      console.log(`\n${name}: ${passed} passed, ${failures.length} failed`);
      if (failures.length) {
        for (const failure of failures) console.log(`  - ${failure}`);
        process.exitCode = 1;
      }
      return failures.length === 0;
    },
  };
}
