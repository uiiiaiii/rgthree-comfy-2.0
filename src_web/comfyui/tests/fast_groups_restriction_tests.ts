import {app} from "scripts/app.js";
import {NodeTypesString} from "../constants.js";
import {describe, expect, should} from "../testing/runner.js";

describe("TestFastGroupsRestrictions", async () => {
  for (const {nodeType, modeOff} of [
    {nodeType: NodeTypesString.FAST_GROUPS_MUTER, modeOff: 2},
    {nodeType: NodeTypesString.FAST_GROUPS_BYPASSER, modeOff: 4},
  ]) {
    for (const {restriction, afterEnable, afterDisable} of [
      {restriction: "default", afterEnable: [true, true], afterDisable: [true, false]},
      {restriction: "max one", afterEnable: [false, true], afterDisable: [false, false]},
      {restriction: "always one", afterEnable: [false, true], afterDisable: [false, true]},
    ]) {
      await should(`${nodeType} enforce ${restriction} after widget adoption`, async () => {
        app.graph.clear();
        const controller = LiteGraph.createNode(nodeType);
        if (
          !controller ||
          !("refreshWidgets" in controller) ||
          typeof controller.refreshWidgets !== "function"
        ) {
          throw new Error(`${nodeType} is not registered`);
        }
        controller.properties.toggleRestriction = restriction;

        const nodes = [0, 500].map((x, index) => {
          const node = new LGraphNode(`Member ${index}`);
          app.graph.add(node);
          node.pos = [x + 50, 100];
          node.mode = modeOff;
          const group = new LGraphGroup(`Group ${index}`);
          app.graph.add(group);
          group.pos = [x, 0];
          group.size = [400, 300];
          group.recomputeInsideNodes();
          return node;
        });

        try {
          app.graph.add(controller);
          controller.pos = [0, 400];
          await new Promise(requestAnimationFrame);
          controller.refreshWidgets();
          expect(controller.widgets.length).toBe("group toggle count", 2);
          const [first, second] = controller.widgets;
          if (
            !first ||
            !second ||
            typeof first.setValue !== "function" ||
            typeof second.setValue !== "function" ||
            typeof first.doModeChange !== "function" ||
            typeof second.doModeChange !== "function"
          ) {
            throw new Error("Group native toggle rows were not created");
          }
          // Exercise the native widget interaction path (setValue invokes the callback).
          first.setValue(true, {node: controller});
          second.setValue(true, {node: controller});
          expect(JSON.stringify(nodes.map((node) => node.mode))).toBe(
            "modes after enabling two groups",
            JSON.stringify(afterEnable.map((active) => (active ? 0 : modeOff))),
          );
          second.setValue(false, {node: controller});
          expect(JSON.stringify(nodes.map((node) => node.mode))).toBe(
            "modes after toggling the second group off",
            JSON.stringify(afterDisable.map((active) => (active ? 0 : modeOff))),
          );
        } finally {
          app.graph.clear();
        }
      });
    }
  }

  await should("Fast Groups measures subgraph members before computing membership", async () => {
    app.graph.clear();
    const controller: any = LiteGraph.createNode(NodeTypesString.FAST_GROUPS_BYPASSER);
    if (!controller || typeof controller.refreshWidgets !== "function") {
      throw new Error("Fast Groups Bypasser is not registered");
    }
    const first = new LGraphNode("Member One");
    app.graph.add(first);
    first.pos = [50, 100];
    first.size = [200, 80];
    const group = new LGraphGroup("Group One");
    app.graph.add(group);
    group.pos = [0, 0];
    group.size = [400, 300];
    group.recomputeInsideNodes();
    try {
      app.graph.add(controller);
      controller.pos = [0, 400];
      await new Promise((resolve) => queueMicrotask(resolve));
      await new Promise(requestAnimationFrame);
      controller.refreshWidgets();
      expect(controller.widgets.length).toBe("group row created", 1);
      const row = controller.widgets[0];
      if (!row || typeof row.doModeChange !== "function") {
        throw new Error("Group row has no action");
      }
      // A group whose member rects have not been measured yet still toggles real members.
      first._boundingRect[0] = first._boundingRect[1] = first._boundingRect[2] = first._boundingRect[3] = 0;
      first._measuredPos = undefined;
      row.doModeChange(true);
      expect(first.mode).toBe("unmeasured member is toggled through official measurement", 0);
      row.doModeChange(false);
      expect(first.mode).toBe("member is disabled again", controller.modeOff);
    } finally {
      app.graph.clear();
    }
  });

  await should("Fast Groups controllers discover groups across root and subgraph graphs", async () => {
    app.graph.clear();
    const rootGroup = new LGraphGroup("Root Group");
    app.graph.add(rootGroup);
    rootGroup.pos = [0, 0];
    rootGroup.size = [300, 200];
    const rootMember = new LGraphNode("Root Member");
    app.graph.add(rootMember);
    rootMember.pos = [50, 50];
    rootGroup.recomputeInsideNodes();
    const rootController: any = LiteGraph.createNode(NodeTypesString.FAST_GROUPS_BYPASSER);
    const subgraphController: any = LiteGraph.createNode(NodeTypesString.FAST_GROUPS_BYPASSER);
    if (!rootController || !subgraphController) throw new Error("Fast Groups Bypasser is not registered");
    app.graph.add(rootController);
    const subgraph: any = {
      id: "subgraph-audit",
      rootGraph: app.graph,
      groups: [],
      _nodes: [subgraphController],
      nodes: [subgraphController],
      reroutes: new Map(),
      subgraphs: new Map(),
      links: new Map(),
      getNodeById: (id: any) => [subgraphController].find((n: any) => String(n.id) === String(id)),
      getLink: () => undefined,
      canvas: {setDirty: () => {}},
      canvasAction: (fn: any) => fn?.({setDirty: () => {}}),
      setDirtyCanvas: () => {},
      events: app.graph.events,
    };
    subgraph.subgraphs = new Map();
    app.graph.subgraphs.set(subgraph.id, subgraph);
    subgraphController.graph = subgraph;
    const subGroup = new LGraphGroup("Sub Group");
    subGroup.graph = subgraph;
    subGroup.pos = [0, 0];
    subGroup.size = [300, 200];
    subGroup._pos = [0, 0];
    subgraph.groups.push(subGroup);
    try {
      rootController.refreshWidgets();
      expect(rootController.widgets.some((w: any) => w.group === rootGroup)).toBe(
        "root controller lists root group",
        true,
      );
      subgraphController.refreshWidgets();
      expect(subgraphController.widgets.some((w: any) => w.group === rootGroup)).toBe(
        "subgraph controller discovers external root group",
        true,
      );
      expect(subgraphController.widgets.some((w: any) => w.group === subGroup)).toBe(
        "subgraph controller lists its own group",
        true,
      );
    } finally {
      try { subgraphController.onRemoved?.(); } catch {}
      try { rootController.onRemoved?.(); } catch {}
      app.graph.subgraphs.delete("subgraph-audit");
      app.graph.clear();
    }
  });

  await should("Fast Groups rows follow external member mode changes", async () => {
    app.graph.clear();
    const controller: any = LiteGraph.createNode(NodeTypesString.FAST_GROUPS_BYPASSER);
    if (!controller) throw new Error("Fast Groups Bypasser is not registered");
    if (!controller || typeof controller.refreshWidgets !== "function") {
      throw new Error("Fast Groups Bypasser is not registered");
    }
    const first = new LGraphNode("Member One");
    app.graph.add(first);
    first.pos = [80, 80];
    first.size = [200, 80];
    const second = new LGraphNode("Member Two");
    app.graph.add(second);
    second.pos = [500, 80];
    second.size = [200, 80];
    const group = new LGraphGroup("Group One");
    app.graph.add(group);
    group.pos = [50, 40];
    group.size = [300, 200];
    group.recomputeInsideNodes();
    try {
      app.graph.add(controller);
      controller.pos = [0, 400];
      await new Promise((resolve) => queueMicrotask(resolve));
      await new Promise(requestAnimationFrame);
      controller.refreshWidgets();
      const row = controller.widgets[0];
      expect(row.value).toBe("row starts active", true);
      first.mode = controller.modeOff;
      second.mode = controller.modeOff;
      expect(row.value).toBe("row turns off when all members are disabled", false);
      first.mode = controller.modeOn;
      expect(row.value).toBe("row turns on when a member is re-enabled", true);
    } finally {
      app.graph.clear();
    }
  });

  await should("Fast Groups waits for the synchronous configure pass before creating rows", async () => {
    app.graph.clear();
    const controller: any = LiteGraph.createNode(NodeTypesString.FAST_GROUPS_BYPASSER);
    if (!controller || typeof controller.onAdded !== "function" || typeof controller.refreshWidgets !== "function") {
      throw new Error("Fast Groups Bypasser is not registered");
    }
    const first = new LGraphNode("Member One");
    app.graph.add(first);
    first.pos = [50, 100];
    const group = new LGraphGroup("Group One");
    app.graph.add(group);
    group.pos = [0, 0];
    group.size = [400, 300];
    group.recomputeInsideNodes();
    try {
      // Adding a freshly created controller during graph configuration must not build rows
      // from the still-populated old root before its native configure restores saved slots.
      app.graph.add(controller);
      expect(controller.widgets.length).toBe("rows are deferred during the synchronous add", 0);
      await new Promise((resolve) => queueMicrotask(resolve));
      expect(controller.widgets.length).toBe("rows are built after the synchronous add", 1);
      expect(controller.widgets[0]?.fastGroupKey).toBe(
        "group key follows the controller graph",
        `${app.graph.id}:${group.id}`,
      );
    } finally {
      app.graph.clear();
    }
  });
});
