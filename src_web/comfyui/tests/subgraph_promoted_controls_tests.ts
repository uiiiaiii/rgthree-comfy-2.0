import {describe, expect, should} from "../testing/runner.js";
import {SubgraphPromotionBridge} from "../subgraph_promoted_controls.js";
import {isDrivenByExternalLink} from "../utils.js";

type HostFixture = {
  row: any;
  hostWidget: any;
  host: any;
  controller: any;
  graph: any;
  listeners: Record<string, Function>;
  bridge: SubgraphPromotionBridge;
};

function makeHostFixture(rowOverrides: Record<string, any> = {}): HostFixture {
  const row: any = {
    name: "Enable A",
    nodeKey: "C:1",
    value: false,
    calls: [] as boolean[],
    doModeChange(value: boolean) {
      this.value = value;
      this.calls.push(value);
    },
    ...rowOverrides,
  };
  const controller: any = {id: "C", widgets: [row]};
  const hostWidget: any = {value: false, callback: null};
  const host: any = {
    id: "H",
    graph: {},
    inputs: [{name: row.name}],
    resolvePromotedTarget(name: string) {
      return name === row.name ? {nodeId: controller.id, widgetName: row.name} : undefined;
    },
    getWidgetFromSlot() {
      return hostWidget;
    },
  };
  const listeners: Record<string, Function> = {};
  const graph: any = {
    inputNode: {},
    events: {
      addEventListener(type: string, callback: Function) {
        listeners[type] = callback;
      },
    },
    rootGraph: {subgraphs: new Map()},
  };
  const bridge = new SubgraphPromotionBridge(controller, (widget) => {
    return !!(widget?.nodeKey || widget?.fastGroupKey);
  });
  return {row, hostWidget, host, controller, graph, listeners, bridge};
}

describe("TestSubgraphPromotedControls", async () => {
  await should("let a host click drive the row", async () => {
    const fixture = makeHostFixture();
    try {
      fixture.bridge.hook(fixture.graph);
      fixture.listeners["widget-promoted"]?.({
        detail: {widget: fixture.row, subgraphNode: fixture.host},
      });

      // A click on the host writes the store; the shared reconciler applies it to the row.
      fixture.hostWidget.value = true;
      fixture.bridge.reconcileFromHosts();

      expect(JSON.stringify(fixture.row.calls)).toBe(
        "host click drives doModeChange",
        JSON.stringify([true]),
      );
      expect(fixture.row.value).toBe("row value follows the host", true);
    } finally {
      fixture.bridge.dispose();
    }
  });

  await should("mirror a row change back into the host", async () => {
    const fixture = makeHostFixture();
    try {
      fixture.bridge.hook(fixture.graph);
      fixture.listeners["widget-promoted"]?.({
        detail: {widget: fixture.row, subgraphNode: fixture.host},
      });

      fixture.row.value = true;
      fixture.bridge.syncFromRow(fixture.row);

      expect(fixture.hostWidget.value).toBe("host store follows the row", true);
    } finally {
      fixture.bridge.dispose();
    }
  });

  await should("drive the row through the host callback", async () => {
    const fixture = makeHostFixture();
    try {
      fixture.bridge.hook(fixture.graph);
      fixture.listeners["widget-promoted"]?.({
        detail: {widget: fixture.row, subgraphNode: fixture.host},
      });

      // The wrapped callback is what makes a host switch act like a direct row click.
      fixture.hostWidget.callback?.(true);

      expect(JSON.stringify(fixture.row.calls)).toBe(
        "host callback drives doModeChange",
        JSON.stringify([true]),
      );
    } finally {
      fixture.bridge.dispose();
    }
  });

  await should("treat a subgraph boundary link as local", async () => {
    const node: any = {
      inputs: [{}],
      getInputLink: () => ({origin_id: "-10"}),
    };
    expect(isDrivenByExternalLink(node, node.inputs[0])).toBe(
      "promoted boundary link is not external",
      false,
    );

    node.getInputLink = () => ({origin_id: "42"});
    expect(isDrivenByExternalLink(node, node.inputs[0])).toBe(
      "real upstream link is external",
      true,
    );
  });
});
