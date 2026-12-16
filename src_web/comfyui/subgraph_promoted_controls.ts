/**
 * Shared subgraph support for controller rows.
 *
 * A row is a native widget paired with a BOOLEAN input slot, which lets ComfyUI promote it onto
 * a SubgraphNode. That promotion does not make the controlled node follow the promoted value:
 * promoted widgets are rendered from the widget value store, so interacting with the host node
 * (or the subgraph's internal IO panel) only writes the store and never invokes the row's
 * callback. This module connects those controls back to the row's own mode-changing action, and
 * keeps the store in step when the row changes from the inside.
 */

import {app} from "scripts/app.js";

/** The widget that stands for a controlled node or group. */
type ControllerRow = any;

/** Bridges that currently want promoted-widget interactions reconciled. */
const activeBridges = new Set<SubgraphPromotionBridge>();
let clickReconcilerInstalled = false;
let reconcileScheduled = false;

/**
 * Installs one shared click listener for every bridge.
 *
 * Each host and IO-panel control writes ComfyUI's widget value store, which has no change event,
 * so the store can only be read back after a user interaction. A single listener coalesced into
 * one timer keeps that read-back from scaling with the number of controllers on the canvas.
 */
function installClickReconciler(): void {
  if (clickReconcilerInstalled || typeof document === "undefined") {
    return;
  }
  clickReconcilerInstalled = true;
  document.addEventListener(
    "click",
    () => {
      if (reconcileScheduled) {
        return;
      }
      reconcileScheduled = true;
      setTimeout(() => {
        reconcileScheduled = false;
        for (const bridge of [...activeBridges]) {
          bridge.reconcileFromHosts();
        }
      }, 0);
    },
    {capture: true},
  );
}

export class SubgraphPromotionBridge {
  /** Host nodes whose input already promoted one of this controller's rows. */
  private readonly hosts = new Set<any>();
  /** Per host widget bindings, keyed by the widget object the platform hands out. */
  private readonly bindings = new WeakMap<
    object,
    {
      sourceWidget: any;
      storeCallback: any;
      downstreamCallback: any;
      wrappedCallback: any;
      active: boolean;
    }
  >();
  private promotionController: AbortController | null = null;

  constructor(
    private readonly controller: any,
    /** True for the widgets that represent a controllable row on this controller. */
    private readonly isRow: (widget: any) => boolean,
  ) {}

  /**
   * Listens for rows being promoted through ComfyUI's native subgraph API.
   *
   * The graph may not have an input interface (plain graphs), in which case nothing can be
   * promoted and there is nothing to hook.
   */
  hook(graph: any): void {
    this.promotionController?.abort();
    this.promotionController = null;
    if (!graph?.inputNode || !graph.events?.addEventListener) {
      return;
    }

    const controller = new AbortController();
    this.promotionController = controller;

    // A nested promotion is dispatched on the ancestor subgraph, not necessarily on the graph
    // containing this controller. Listen to every definition and let the source-resolution check
    // below discard unrelated hosts.
    const definitions = new Set<any>([graph]);
    const rootGraph = graph.rootGraph ?? app.graph;
    if (rootGraph.subgraphs?.values) {
      for (const definition of rootGraph.subgraphs.values()) {
        definitions.add(definition);
      }
    }
    for (const definition of definitions) {
      definition.events?.addEventListener(
        "widget-promoted",
        (event: any) => {
          const subgraphNode = event.detail?.subgraphNode;
          // Record the host even when its row does not exist yet. During a workflow load the
          // promotion event fires while the graph is still configuring, before this controller's
          // rows are built, and a dropped event is never re-dispatched.
          if (subgraphNode) {
            this.hosts.add(subgraphNode);
          }
          this.bindHost(event.detail?.widget, subgraphNode);
        },
        {signal: controller.signal},
      );
    }

    // The subgraph's internal IO panel and Nodes 2.0 render promoted widgets from ComfyUI's widget
    // value store, so clicking them writes the store and never reaches a row's callback. The shared
    // click reconciler reads it back after any interaction, for the host node and the IO panel
    // alike.
    activeBridges.add(this);
    installClickReconciler();

    // Attach the bindings that already exist (a loaded workflow promotes widgets before or while
    // this controller is configured), and refresh the listener set as well, covering definitions
    // created after this controller was first added.
    this.bindRows();
    const refresh = () => {
      queueMicrotask(() => {
        if (controller.signal.aborted) {
          return;
        }
        this.hook(graph);
      });
    };
    const canvasElement = app.canvas?.canvas;
    canvasElement?.addEventListener("subgraph-opened", refresh, {signal: controller.signal});
    canvasElement?.addEventListener("litegraph:set-graph", refresh, {signal: controller.signal});
  }

  /** Stops listening and forgets every host. */
  dispose(): void {
    activeBridges.delete(this);
    this.promotionController?.abort();
    this.promotionController = null;
    this.hosts.clear();
  }

  /**
   * Re-binds every known host to the current rows.
   *
   * Binding only — it must not write the store. Pushing a row's value into the store here would
   * race a click on a promoted widget (the store write happens first, this pass would undo it
   * before the click reconciliation reads it).
   */
  bindRows(): void {
    if (!this.hosts.size) {
      return;
    }
    for (const sourceWidget of (this.controller.widgets ?? []) as ControllerRow[]) {
      if (!this.isRow(sourceWidget)) {
        continue;
      }
      for (const subgraphNode of [...this.hosts]) {
        this.bindHost(sourceWidget, subgraphNode);
      }
    }
    this.pruneHosts();
  }

  /**
   * Re-resolves host input widgets that were left unbound during graph load.
   *
   * ComfyUI configures subgraphs before the root graph's nodes exist, and configures the root's
   * SubgraphNode before this controller has rebuilt its rows. At that moment the platform cannot
   * match the subgraph input link to a source widget, so the host input gets no `widgetId` and
   * stops driving the inner switch even though the link itself survives. Calling the host's
   * rebuild hook once our rows exist restores that binding.
   */
  refreshHostBindings(): void {
    const graph = this.controller?.graph;
    const rootGraph = graph?.rootGraph ?? app.graph;
    if (!graph || !rootGraph || graph === rootGraph) {
      return;
    }

    const hosts: any[] = [];
    const seen = new Set<any>();
    const walk = (current: any): boolean => {
      if (!current || seen.has(current)) {
        return false;
      }
      seen.add(current);
      let contains = false;
      for (const node of current.nodes ?? []) {
        if (node === this.controller) {
          contains = true;
        }
        if (node?.subgraph && walk(node.subgraph)) {
          hosts.push(node);
          contains = true;
        }
      }
      return contains;
    };
    walk(rootGraph);

    for (const host of hosts) {
      const subgraph = host?.subgraph;
      const needsRebuild = (host.inputs ?? []).some((input: any) => {
        if (!input?._subgraphSlot || input.widgetId) {
          return false;
        }
        return (input._subgraphSlot.linkIds ?? []).some((linkId: any) => {
          const link = subgraph?.getLink?.(linkId);
          const resolved = link?.resolve?.(subgraph);
          return resolved?.inputNode === this.controller && !!resolved?.input?.widget;
        });
      });
      if (needsRebuild && typeof host.rebuildInputWidgetBindings === "function") {
        host.rebuildInputWidgetBindings();
      }
    }
  }

  /** Mirrors a row's value into every promoted host after the row's own action changed it. */
  syncFromRow(sourceWidget: ControllerRow): void {
    for (const subgraphNode of [...this.hosts]) {
      if (!subgraphNode?.graph) {
        this.hosts.delete(subgraphNode);
        continue;
      }
      const hostWidget = this.bindHost(sourceWidget, subgraphNode);
      if (hostWidget && hostWidget.value !== sourceWidget.value) {
        hostWidget.value = sourceWidget.value;
      }
    }
  }

  /**
   * Applies a promoted widget's stored value to its row.
   *
   * This is what connects a click on the host node or the subgraph's internal IO panel to the
   * same `doModeChange` action a direct row click uses.
   */
  reconcileFromHosts(): void {
    if (!this.hosts.size) {
      return;
    }
    this.pruneHosts();
    for (const sourceWidget of (this.controller.widgets ?? []) as ControllerRow[]) {
      if (!this.isRow(sourceWidget) || typeof sourceWidget.doModeChange !== "function") {
        continue;
      }
      // Only a real upstream link owns the row's value; a promoted boundary link is handled here.
      if (sourceWidget.isDrivenByLink?.()) {
        continue;
      }
      for (const subgraphNode of [...this.hosts]) {
        const hostWidget = this.bindHost(sourceWidget, subgraphNode);
        if (!hostWidget) {
          continue;
        }
        const promotedValue = hostWidget.value;
        if (typeof promotedValue !== "boolean" || promotedValue === sourceWidget.value) {
          continue;
        }
        sourceWidget.doModeChange(promotedValue);
        break;
      }
    }
  }

  /** Follows a promoted input through nested hosts to see whether it reaches this row. */
  private resolvesSource(subgraphNode: any, inputName: string, sourceWidget: ControllerRow): boolean {
    let currentHost = subgraphNode;
    let currentName = inputName;
    const visited = new Set<string>();

    for (let depth = 0; depth < 100; depth++) {
      const key = `${currentHost.id}:${currentName}`;
      if (visited.has(key)) {
        return false;
      }
      visited.add(key);

      const target = currentHost.resolvePromotedTarget?.(currentName);
      if (!target) {
        return false;
      }
      if (
        String(target.nodeId) === String(this.controller.id) &&
        target.widgetName === sourceWidget.name
      ) {
        return true;
      }

      const nestedHost = currentHost.subgraph?.getNodeById?.(target.nodeId);
      if (!nestedHost?.isSubgraphNode?.()) {
        return false;
      }
      currentHost = nestedHost;
      currentName = target.widgetName;
    }
    return false;
  }

  /** The host input that promotes `sourceWidget`, if this host belongs to this controller. */
  private findPromotedInput(subgraphNode: any, sourceWidget: ControllerRow): any {
    return (subgraphNode.inputs ?? []).find((candidate: any) =>
      this.resolvesSource(subgraphNode, candidate.name, sourceWidget),
    );
  }

  /**
   * Drops hosts that promote none of this controller's rows.
   *
   * Every `widget-promoted` event is recorded before its row exists, so unrelated hosts can be
   * picked up while a workflow loads. Once rows exist, a host that resolves to none of them can
   * never become relevant and would otherwise be scanned on every interaction.
   */
  private pruneHosts(): void {
    const rows = (this.controller.widgets ?? []).filter((row: ControllerRow) => this.isRow(row));
    if (!rows.length) {
      return;
    }
    for (const subgraphNode of [...this.hosts]) {
      if (!subgraphNode?.graph) {
        this.hosts.delete(subgraphNode);
        continue;
      }
      if (!rows.some((row: ControllerRow) => !!this.findPromotedInput(subgraphNode, row))) {
        this.hosts.delete(subgraphNode);
      }
    }
  }

  /** Connects one promoted host widget to its row without replacing the store write. */
  private bindHost(sourceWidget: ControllerRow, subgraphNode: any): any {
    if (
      !this.isRow(sourceWidget) ||
      typeof sourceWidget.doModeChange !== "function" ||
      !(this.controller.widgets ?? []).includes(sourceWidget) ||
      !subgraphNode
    ) {
      return null;
    }

    // The promoted target is the controller and the row, not the node or group behind it.
    const input = this.findPromotedInput(subgraphNode, sourceWidget);
    if (!input) {
      return null;
    }

    const hostWidget = subgraphNode.getWidgetFromSlot?.(input) ?? input._widget;
    if (!hostWidget || hostWidget === sourceWidget) {
      return null;
    }
    this.hosts.add(subgraphNode);

    const previous = this.bindings.get(hostWidget);
    if (previous) {
      previous.sourceWidget = sourceWidget;
      if (previous.wrappedCallback !== hostWidget.callback) {
        // Keep one stable wrapper. A renderer may have replaced the callback since the last pass.
        previous.downstreamCallback = hostWidget.callback ?? previous.storeCallback;
        hostWidget.callback = previous.wrappedCallback;
      }
      return hostWidget;
    }

    const storeCallback = hostWidget.callback;
    const binding = {
      sourceWidget,
      storeCallback,
      downstreamCallback: storeCallback,
      wrappedCallback: null as any,
      active: false,
    };
    binding.wrappedCallback = (value: boolean, ...args: any[]) => {
      const currentSource = binding.sourceWidget;
      if (binding.active) {
        // A renderer's callback chain may contain this same wrapper. Only write the store on the
        // nested call; running the action or downstream chain again would recurse indefinitely.
        return binding.storeCallback?.call(hostWidget, currentSource.value, ...args);
      }
      binding.active = true;
      try {
        currentSource.doModeChange(!!value);
        return binding.downstreamCallback?.call(hostWidget, currentSource.value, ...args);
      } finally {
        binding.active = false;
      }
    };
    hostWidget.callback = binding.wrappedCallback;
    this.bindings.set(hostWidget, binding);
    return hostWidget;
  }
}
