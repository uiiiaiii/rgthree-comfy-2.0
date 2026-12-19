import {app} from "scripts/app.js";
import {describe, expect, should} from "../testing/runner.js";
import {NodeModeActionBridge} from "../node_mode_action_bridge.js";
import {bindRowInputSlot, planRowInputSlots} from "../mode_changer_shared.js";
import {
  graphNodes,
  graphSubgraphs,
  inputMatchesWidget,
  measureUnmeasuredGraphNodes,
  onWorkflowGraphChanged,
  recomputeGroupMembers,
  syncInputWidgetLocator,
  workflowGraphs,
} from "../comfy_compat.js";

describe("TestPromotedRowActions", async () => {
  const fixture = () => {
    const actionLog: boolean[] = [];
    const row: any = {name: "Enable A", value: true};
    const widget: any = {
      name: "Enable A",
      value: true,
      callback(value: boolean) {
        this.value = value;
      },
    };
    const input: any = {name: "Enable A", type: "BOOLEAN"};
    const host: any = {
      id: "H",
      isSubgraphNode: () => true,
      inputs: [input],
      getWidgetFromSlot: () => widget,
      resolvePromotedTarget: (name: string) =>
        name === input.name ? {nodeId: "C", widgetName: "Enable A"} : undefined,
      subgraph: {getNodeById: () => undefined},
    };
    const controller: any = {
      id: "C",
      widgets: [row],
      inputs: [],
      rowIsExternallyLinked: () => false,
      graph: {id: "G", rootGraph: null as any, subgraphs: new Map(), nodes: [] as any[]},
    };
    controller.graph.rootGraph = controller.graph;
    controller.graph.nodes = [controller, host];
    const bridge = new NodeModeActionBridge(controller, () => (value: boolean) => {
      actionLog.push(value);
      // The real controller reflects its actual resulting mode into the official views. A mock
      // action must model that result; the bridge itself never guesses or writes it.
      row.value = value;
    });
    return {actionLog, row, widget, input, host, controller, bridge};
  };

  await should("runs the action once after the native host callback stores the value", async () => {
    const f = fixture();
    let nativeCalls = 0;
    f.widget.callback = function (value: boolean) {
      nativeCalls++;
      this.value = value;
    };
    try {
      f.bridge.bindRows();
      f.bridge.bindRows();
      f.widget.callback(false);
      expect(nativeCalls).toBe("native callback runs once", 1);
      expect(JSON.stringify(f.actionLog)).toBe("action receives native value", "[false]");
      expect(f.row.value).toBe("controller row is updated", false);
    } finally {
      f.bridge.dispose();
    }
  });

  await should("reflects actual state into native views without replaying an action", async () => {
    const f = fixture();
    let storeWrites = 0;
    const store = {value: true};
    Object.defineProperty(f.widget, "value", {
      get: () => store.value,
      set: (next: boolean) => {
        store.value = next;
        storeWrites++;
      },
    });
    try {
      f.bridge.bindRows();
      f.widget.callback(false);
      expect(f.actionLog.length).toBe("one click performs one action", 1);
      expect(storeWrites).toBe("native write happened once", 1);
      f.bridge.reflect(f.row, true);
      expect(f.row.value).toBe("row follows actual target state", true);
      expect(store.value).toBe("native host follows actual target state", true);
      expect(storeWrites).toBe("no extra store write when the value is already equal", 2);
      expect(f.actionLog.length).toBe("reflection never invokes the action", 1);
    } finally {
      f.bridge.dispose();
    }
  });

  await should("restores the original host callback when disposed", async () => {
    const f = fixture();
    const original = f.widget.callback;
    try {
      f.bridge.bindRows();
      expect(f.widget.callback === original).toBe("callback is hooked while active", false);
      f.bridge.dispose();
      expect(f.widget.callback === original).toBe("callback is restored on dispose", true);
      f.widget.callback(false);
      expect(f.actionLog.length).toBe("disposed bridge never runs the action", 0);
    } finally {
      f.bridge.dispose();
    }
  });

  await should("leaves a row driven by a real upstream link alone during reflection", async () => {
    const f = fixture();
    f.controller.rowIsExternallyLinked = () => true;
    try {
      f.bridge.reflect(f.row, false);
      expect(f.row.value).toBe("linked row value is owned by the upstream input", true);
      expect(f.widget.value).toBe("linked host value is owned by the upstream input", true);
    } finally {
      f.bridge.dispose();
    }
  });

  await should("reuses a legacy input and updates only its native widget locator", async () => {
    const legacy: any = {name: "G:1", type: "BOOLEAN", widget: {name: "Enable Group"}, label: "Enable Group"};
    const widget: any = {name: "Enable Group"};
    const controller: any = {
      inputs: [legacy],
      widgets: [widget],
      addInput: () => {
        throw new Error("unexpected new input");
      },
    };
    expect(bindRowInputSlot(controller, widget, "Enable Group", legacy)).toBe("existing slot reused", legacy);
    expect(legacy.name).toBe("slot name retained for serialized links", "G:1");
    expect(legacy.widget!.name).toBe("widget locator refreshed", "Enable Group");
    const rows = [{target: {}, nodeKey: "G:1", identity: 1, label: "Enable Group"}];
    expect(planRowInputSlots({inputs: [legacy], widgets: []}, rows).get(rows[0]!.target)).toBe(
      "legacy planned slot reused",
      legacy,
    );
  });

  await should("reconciles a stale saved host view with the actual row state without running an action", async () => {
    const f = fixture();
    f.row.value = false;
    f.widget.value = true;
    try {
      f.bridge.bindRows();
      expect(f.widget.value).toBe("host view follows actual row state", false);
      expect(f.row.value).toBe("actual row state is retained", false);
      expect(f.actionLog.length).toBe("reconciliation never invokes the action", 0);
    } finally {
      f.bridge.dispose();
    }
  });

  await should("repairs raw target-key host labels while keeping the stable slot name", async () => {
    const f = fixture();
    const rawKey = "f89eb049-c1e4-4c83-8c59-4e57bd0330f9:24";
    const interfaceSlot: any = {id: "slot-1", name: rawKey, label: rawKey, linkIds: [7]};
    f.host.subgraph.inputs = [interfaceSlot];
    f.input.name = rawKey;
    f.input.label = rawKey;
    f.input._subgraphSlot = interfaceSlot;
    f.input.widget = {name: rawKey};
    f.input.widgetId = "R:H:" + rawKey;
    f.widget.name = rawKey;
    f.widget.label = rawKey;
    f.row.name = "Enable A";
    f.row.label = "Enable A";
    try {
      f.bridge.bindRows();
      expect(f.input.label).toBe("host input label becomes readable", "Enable A");
      expect(f.widget.label).toBe("projected host label becomes readable", "Enable A");
      expect(f.input.name).toBe("internal slot key is preserved", rawKey);
      expect(interfaceSlot.label).toBe(
        "interface label is normalized with the host so native rename can update both",
        "Enable A",
      );
      expect(interfaceSlot.name).toBe("interface key is preserved", rawKey);

      f.input.label = "Custom label";
      f.widget.label = "Custom label";
      interfaceSlot.label = "Custom label";
      f.bridge.bindRows();
      expect(f.input.label).toBe("deliberate host label is preserved", "Custom label");
      expect(f.widget.label).toBe("deliberate projected label is preserved", "Custom label");
      expect(interfaceSlot.label).toBe("deliberate interface label is preserved", "Custom label");
    } finally {
      f.bridge.dispose();
    }
  });

  await should("derives readable labels immediately when a legacy row name is still the raw target key", async () => {
    const f = fixture();
    const rawKey = "f89eb049-c1e4-4c83-8c59-4e57bd0330f9:2";
    const interfaceSlot: any = {id: "slot-2", name: rawKey, label: rawKey, linkIds: [8]};
    const rowInput: any = {type: "BOOLEAN", name: rawKey, label: rawKey, widget: {name: rawKey}};
    f.host.subgraph.inputs = [interfaceSlot];
    f.input.name = rawKey;
    f.input.label = rawKey;
    f.input._subgraphSlot = interfaceSlot;
    f.input.widget = {name: rawKey};
    f.widget.name = rawKey;
    f.widget.label = rawKey;
    f.row.name = rawKey;
    f.row.label = "启用 布尔值";
    f.row.targetNode = {title: "Flag A"};
    f.controller.inputs = [rowInput];
    f.host.resolvePromotedTarget = (name: string) =>
      name === rawKey ? {nodeId: "C", widgetName: rawKey} : undefined;
    try {
      f.bridge.bindRows();
      expect(f.input.label).toBe("host input shows readable target label immediately", "Enable Flag A");
      expect(f.widget.label).toBe("projected host widget shows readable target label immediately", "Enable Flag A");
      expect(interfaceSlot.label).toBe("interface definition shows readable target label immediately", "Enable Flag A");
      expect(rowInput.label).toBe("controller input slot shows readable target label", "Enable Flag A");
      expect(f.row.name).toBe("row name is repaired for later save/reload", "Enable Flag A");
      expect(rowInput.widget.name).toBe("controller row locator follows repaired row name", "Enable Flag A");
      expect(f.input.name).toBe("host raw key remains stable", rawKey);
      expect(interfaceSlot.name).toBe("interface raw key remains stable", rawKey);
    } finally {
      f.bridge.dispose();
    }
  });

  await should("derives readable labels for a legacy Fast Groups row from its group title", async () => {
    const f = fixture();
    const rawKey = "f89eb049-c1e4-4c83-8c59-4e57bd0330f9:10";
    const interfaceSlot: any = {id: "slot-3", name: rawKey, label: rawKey, linkIds: [9]};
    const rowInput: any = {type: "BOOLEAN", name: rawKey, label: rawKey, widget: {name: rawKey}};
    f.host.subgraph.inputs = [interfaceSlot];
    f.input.name = rawKey;
    f.input.label = rawKey;
    f.input._subgraphSlot = interfaceSlot;
    f.input.widget = {name: rawKey};
    f.widget.name = rawKey;
    f.widget.label = rawKey;
    f.row.name = rawKey;
    f.row.label = rawKey;
    f.row.group = {title: "Alpha Group"};
    f.controller.inputs = [rowInput];
    f.host.resolvePromotedTarget = (name: string) =>
      name === rawKey ? {nodeId: "C", widgetName: rawKey} : undefined;
    try {
      f.bridge.bindRows();
      expect(f.input.label).toBe("host input shows readable group label immediately", "Enable Alpha Group");
      expect(f.widget.label).toBe("projected host widget shows readable group label immediately", "Enable Alpha Group");
      expect(interfaceSlot.label).toBe("interface definition shows readable group label immediately", "Enable Alpha Group");
      expect(rowInput.label).toBe("controller input slot shows readable group label", "Enable Alpha Group");
      expect(f.row.name).toBe("row name is repaired for later save/reload", "Enable Alpha Group");
      expect(rowInput.widget.name).toBe("controller row locator follows repaired row name", "Enable Alpha Group");
    } finally {
      f.bridge.dispose();
    }
  });

  await should("repairs legacy raw slot labels through the official subgraph rename path", async () => {
    const f = fixture();
    const rawKey = "f89eb049-c1e4-4c83-8c59-4e57bd0330f9:32";
    let storeLabel = rawKey;
    const interfaceSlot: any = {id: "slot-4", name: rawKey, label: rawKey, linkIds: [10]};
    f.host.subgraph.inputs = [interfaceSlot];
    f.host.subgraph.renameInput = (slot: any, next: string) => {
      const oldName = slot.label ?? slot.name;
      slot.label = next;
      f.input.label = next;
      storeLabel = next;
      return oldName;
    };
    f.input.name = rawKey;
    f.input.label = rawKey;
    f.input._subgraphSlot = interfaceSlot;
    f.input.widget = {name: rawKey};
    f.widget.name = rawKey;
    f.widget.label = rawKey;
    f.row.name = "Enable CLIP文本编码";
    f.row.label = "启用 CLIP文本编码";
    f.row.targetNode = {title: "CLIP文本编码"};
    f.controller.inputs = [{type: "BOOLEAN", name: rawKey, label: rawKey, widget: {name: rawKey}}];
    f.host.resolvePromotedTarget = (name: string) =>
      name === rawKey ? {nodeId: "C", widgetName: "Enable CLIP文本编码"} : undefined;
    try {
      f.bridge.bindRows();
      expect(interfaceSlot.label).toBe("interface slot is repaired to readable label", "Enable CLIP文本编码");
      expect(f.input.label).toBe("host slot label follows repair", "Enable CLIP文本编码");
      expect(storeLabel).toBe("rendered widget store label is repaired immediately", "Enable CLIP文本编码");
      expect(f.controller.inputs[0].widget.name).toBe(
        "controller input locator follows readable row name",
        "Enable CLIP文本编码",
      );
    } finally {
      f.bridge.dispose();
    }
  });

  await should("captures promoted rows in the active workflow recovery snapshot", async () => {
    const f = fixture();
    let captures = 0;
    const previous = (app as any).extensionManager;
    (app as any).extensionManager = {
      workflow: {
        activeWorkflow: {
          graph: f.controller.graph,
          changeTracker: {
            captureCanvasState() {
              captures++;
            },
          },
        },
      },
    };
    const handlers = new Map<string, Array<(event: any) => void>>();
    const events = {
      addEventListener(name: string, handler: (event: any) => void) {
        const list = handlers.get(name) ?? [];
        list.push(handler);
        handlers.set(name, list);
      },
    };
    (f.controller.graph as any).events = events;
    (f.controller.graph as any).rootGraph = f.controller.graph;
    try {
      f.bridge.hook(f.controller.graph);
      f.bridge.bindRows();
      expect(captures).toBe("ordinary binding does not capture workflow state", 0);
      for (const handler of handlers.get("widget-promoted") ?? []) handler({});
      expect(captures).toBe("promotion captures the final active workflow state", 1);
      (app as any).extensionManager.workflow.activeWorkflow.graph = {rootGraph: {}};
      for (const handler of handlers.get("widget-promoted") ?? []) handler({});
      expect(captures).toBe("another active workflow is never captured", 1);
    } finally {
      f.bridge.dispose();
      (app as any).extensionManager = previous;
    }
  });

  await should("restores an unbound host input through the official rebuild without recursing", async () => {
    const row: any = {name: "Enable A", label: "Enable A", value: true};
    const widget: any = {
      name: "Enable A",
      label: "Enable A",
      value: true,
      type: "toggle",
      callback(this: any, value: boolean) {
        this.value = value;
      },
    };
    const input: any = {
      name: "Enable A",
      label: "Enable A",
      type: "BOOLEAN",
      widget: {name: "Enable A"},
      _subgraphSlot: {linkIds: [7]},
    };
    const handlers = new Map<string, Array<(event: any) => void>>();
    const events = {
      addEventListener(name: string, handler: (event: any) => void) {
        const list = handlers.get(name) ?? [];
        list.push(handler);
        handlers.set(name, list);
      },
    };
    const root: any = {id: "R", nodes: [] as any[], events, subgraphs: new Map()};
    const subgraph: any = {
      id: "G",
      nodes: [] as any[],
      events,
      rootGraph: root,
      getLink: () => ({
        resolve: () => ({inputNode: controller, input: {widget: {name: "Enable A"}}}),
      }),
    };
    const controller: any = {
      id: "C",
      widgets: [row],
      inputs: [],
      rowIsExternallyLinked: () => false,
      graph: subgraph,
    };
    let rebuilds = 0;
    const host: any = {
      id: "H",
      isSubgraphNode: () => true,
      inputs: [input],
      subgraph,
      getWidgetFromSlot: () => input._widget,
      resolvePromotedTarget: () =>
        input.name === "Enable A" ? {nodeId: "C", widgetName: "Enable A"} : undefined,
      rebuildInputWidgetBindings() {
        rebuilds++;
        input.widgetId = "R:H:Enable A";
        input._widget = widget;
        for (const handler of handlers.get("widget-promoted") ?? []) handler({});
      },
    };
    root.nodes.push(host);
    root.subgraphs.set("G", subgraph);
    const bridge = new NodeModeActionBridge(controller, () => () => {});
    try {
      bridge.hook(subgraph);
      bridge.refreshHostBindings();
      expect(rebuilds).toBe("native rebuild runs once", 1);
      expect(input._widget === widget).toBe("native projected host widget is bound", true);
      bridge.refreshHostBindings();
      expect(rebuilds).toBe("already bound host is not rebuilt again", 1);
    } finally {
      bridge.dispose();
    }
  });

  await should("keeps controller compatibility helpers safe on partial or upgraded graphs", async () => {
    expect(graphNodes({nodes: [1, 2]}).length).toBe("reads public nodes array", 2);
    expect(graphNodes({_nodes: [3]}).length).toBe("falls back to legacy _nodes array", 1);
    expect(graphNodes(null).length).toBe("missing graph yields an empty node list", 0);
    const subgraph = {id: "S"};
    const root = {id: "R", subgraphs: new Map([["S", subgraph]])};
    expect(graphSubgraphs(root).length).toBe("lists subgraph definitions", 1);
    expect(workflowGraphs(root).length).toBe("workflow includes root and subgraphs", 2);
    expect(graphSubgraphs({subgraphs: undefined}).length).toBe("missing subgraph map is safe", 0);

    const widget: any = {name: "Enable A", widgetId: "W1"};
    expect(inputMatchesWidget({_widget: widget}, widget)).toBe("matches live widget object", true);
    expect(inputMatchesWidget({widgetId: "W1"}, widget)).toBe("matches widgetId locator", true);
    expect(inputMatchesWidget({widget: {name: "Enable A"}}, widget)).toBe("matches widget name locator", true);
    expect(inputMatchesWidget({widget: {name: "Other"}}, widget)).toBe("rejects unrelated input", false);
    const input: any = {widget: {name: "Old"}, widgetId: "W0"};
    syncInputWidgetLocator(input, widget);
    expect(input.widget.name).toBe("locator name follows widget", "Enable A");
    expect(input.widgetId).toBe("locator id follows widget", "W1");

    let measured = 0;
    const unmeasured: any = {updateArea: () => measured++};
    const measuredNode: any = {_measuredPos: [0, 0], updateArea: () => measured++};
    const throwing: any = {updateArea: () => { throw new Error("not ready"); }};
    measureUnmeasuredGraphNodes({nodes: [unmeasured, measuredNode, throwing]});
    expect(measured).toBe("only unmeasured nodes are measured", 1);

    let recomputed = 0;
    recomputeGroupMembers({recomputeInsideNodes: () => recomputed++});
    recomputeGroupMembers({recomputeInsideNodes: () => { throw new Error("detached"); }});
    recomputeGroupMembers(undefined);
    expect(recomputed).toBe("group recompute tolerates detached groups", 1);

    const listeners: Function[] = [];
    const api = {addEventListener: (_: string, cb: Function) => listeners.push(cb)};
    const off = onWorkflowGraphChanged({api}, () => {});
    expect(listeners.length).toBe("workflow listener is registered", 1);
    off();
    expect(typeof off).toBe("unsubscribe is callable", "function");
    expect(onWorkflowGraphChanged({}, () => {}) instanceof Function).toBe("missing api is safe", true);
  });
});
