/**
 * Compatibility boundary for ComfyUI frontend internals used by the mode controllers.
 *
 * The controller behaviour depends on a few frontend fields and lifecycle hooks that are not all
 * part of ComfyUI's long-term public API (native widget locators, subgraph slot projection,
 * geometry measurement and the change-tracker event). Keeping those accesses here gives future
 * frontend upgrades one small file to audit and adapt instead of searching every controller.
 *
 * Every helper is defensive: when a frontend build removes or renames a field, it returns a safe
 * fallback instead of throwing during controller setup or a graph refresh.
 */

type AnyRecord = Record<string, any>;

/** Internal graph node list (`_nodes` on older builds, `nodes` on newer graph models). */
export function graphNodes(graph: any): any[] {
  const nodes = graph?._nodes ?? graph?.nodes;
  return Array.isArray(nodes) ? nodes : [];
}

/** All subgraph definitions owned by a root/workflow graph. */
export function graphSubgraphs(graph: any): any[] {
  const subgraphs = graph?.subgraphs;
  if (!subgraphs || typeof subgraphs.values !== "function") return [];
  try {
    return [...subgraphs.values()];
  } catch {
    return [];
  }
}

/** Root graph plus every subgraph definition, in the order the bridge expects. */
export function workflowGraphs(root: any): any[] {
  return root ? [root, ...graphSubgraphs(root)] : [];
}

/** Looks up a node on a graph without assuming a particular graph class. */
export function findGraphNode(graph: any, id: any): any {
  if (!graph || id == null) return undefined;
  if (typeof graph.getNodeById === "function") {
    try {
      return graph.getNodeById(id);
    } catch {
      // Fall through to the node-list lookup for partial/mock graphs.
    }
  }
  return graphNodes(graph).find((node) => String(node?.id) === String(id));
}

/** Whether a node is a host node that projects subgraph inputs onto the parent canvas. */
export function isSubgraphHost(node: any): boolean {
  return typeof node?.isSubgraphNode === "function" && Boolean(node.isSubgraphNode());
}

/**
 * Subgraph input that owns a host input slot. Newer builds expose it as `_subgraphSlot`; older
 * or reconstructed slots are resolved through the host's promoted target mapping.
 */
export function subgraphSlotForHostInput(host: any, input: any): any {
  if (!host || !input) return undefined;
  if (input._subgraphSlot) return input._subgraphSlot;
  const target = resolvePromotedTarget(host, input.name);
  if (!target) return undefined;
  return host.subgraph?.inputs?.find((candidate: any) => {
    const resolved = resolvePromotedTarget(host, candidate?.name);
    return (
      resolved &&
      String(resolved.nodeId) === String(target.nodeId) &&
      resolved.widgetName === target.widgetName
    );
  });
}

/** Native host target resolution for a promoted input name. */
export function resolvePromotedTarget(host: any, inputName: any): any {
  if (typeof host?.resolvePromotedTarget !== "function") return undefined;
  try {
    return host.resolvePromotedTarget(inputName);
  } catch {
    return undefined;
  }
}

/** Native host widget view projected from a subgraph input slot. */
export function hostWidgetFromSlot(host: any, input: any): any {
  if (typeof host?.getWidgetFromSlot !== "function") return undefined;
  try {
    return host.getWidgetFromSlot(input);
  } catch {
    return undefined;
  }
}

/** Resolves a subgraph boundary link against its owning subgraph definition. */
export function resolveSubgraphLink(link: any, subgraph: any): any {
  if (typeof link?.resolve !== "function") return undefined;
  try {
    return link.resolve(subgraph);
  } catch {
    return undefined;
  }
}

/**
 * Renames a subgraph interface input through the official method so every host input and the
 * widget value store follow the new label. Returns false when this build has no usable method.
 */
export function renameSubgraphInput(subgraph: any, slot: any, readable: string): boolean {
  if (typeof subgraph?.renameInput !== "function") return false;
  try {
    subgraph.renameInput(slot, readable);
    return true;
  } catch {
    return false;
  }
}

/** Asks a host node to rebuild input widget bindings after a refresh/restore mismatch. */
export function rebuildHostInputWidgetBindings(host: any): boolean {
  if (typeof host?.rebuildInputWidgetBindings !== "function") return false;
  try {
    host.rebuildInputWidgetBindings();
    return true;
  } catch {
    return false;
  }
}

/**
 * Captures the active workflow state through the official change tracker. Native promotion does
 * not emit a canvas mouse-up or graph.change, so the recovery snapshot must be captured here.
 */
export function captureActiveWorkflowState(app: any, rootGraph: any): void {
  try {
    const activeWorkflow = app?.extensionManager?.workflow?.activeWorkflow;
    if (!activeWorkflow || activeWorkflow.graph?.rootGraph !== rootGraph) return;
    activeWorkflow.changeTracker?.captureCanvasState?.();
  } catch {
    // Tracking is optional when the workflow is still loading or not managed by the app.
  }
}

/** Subscribes to the official workflow-changed broadcast. Returns an unsubscribe function. */
export function onWorkflowGraphChanged(app: any, listener: () => void): () => void {
  const api = app?.api;
  if (typeof api?.addEventListener !== "function") return () => {};
  try {
    api.addEventListener("graphChanged", listener);
    return () => {
      try {
        api.removeEventListener?.("graphChanged", listener);
      } catch {
        // Nothing to clean up on partial app mocks.
      }
    };
  } catch {
    return () => {};
  }
}

/** Named saved widget values from a native configure payload. */
export function savedNamedWidgetValues(info: any): Record<string, any> | null {
  const values = info?.widgets_values_named;
  return values && typeof values === "object" ? values : null;
}

/** Native row widget currently bound to an input slot (the live object locator). */
export function inputWidgetFor(input: any, widgets: any[]): any {
  return (widgets ?? []).find((widget: any) => widget === input?._widget);
}

/** Native input bound to the given row widget, matching live object first, then locator fields. */
export function inputBoundToWidget(input: any, widget: any): boolean {
  return inputMatchesWidget(input, widget);
}

/** Native input -> widget locator, preferring the live object and falling back to widgetId/name. */
export function inputMatchesWidget(input: any, widget: any): boolean {
  if (!input || !widget) return false;
  if (input._widget === widget) return true;
  if (widget.widgetId !== undefined && input.widgetId === widget.widgetId) return true;
  return Boolean(widget.name) && input.widget?.name === widget.name;
}

/** Whether an input already has a live widget binding (the `_widget` locator is unset). */
export function hasBoundInputWidget(input: any): boolean {
  return input?._widget != null;
}

/**
 * Keeps a native input's serialized widget locator aligned with its row widget after a rename
 * or legacy-label repair. The stable slot name and any user-visible label are left untouched.
 */
export function syncInputWidgetLocator(input: any, widget: any): void {
  if (!input || !widget) return;
  if (input.widget) {
    if (input.widget.name !== widget.name) input.widget.name = widget.name;
  }
  if (input.widgetId !== undefined && widget.widgetId !== undefined && input.widgetId !== widget.widgetId) {
    input.widgetId = widget.widgetId;
  }
}

/** Assigns a native widget name/label through the platform's own property setters. */
export function setWidgetProperty(widget: AnyRecord, property: "name" | "label", value: string): boolean {
  if (!widget || widget[property] === value) return false;
  try {
    widget[property] = value;
    return true;
  } catch {
    return false;
  }
}

/**
 * Ensures a graph's nodes have measured geometry before a native group recomputes membership.
 * A subgraph definition is not drawn until entered, so freshly configured nodes can still have
 * an all-zero bounding rect. `updateArea` is the platform's own measurement pass; nodes that
 * already have a measured position are skipped.
 */
export function measureUnmeasuredGraphNodes(graph: any, skip?: any): void {
  for (const node of graphNodes(graph)) {
    if (!node || node === skip) continue;
    if (node._measuredPos) continue;
    if (typeof node.updateArea !== "function") continue;
    try {
      node.updateArea();
    } catch {
      // A custom node that cannot be measured yet keeps its last official geometry.
    }
  }
}

/** Recomputes a group's native member lists from current node geometry. */
export function recomputeGroupMembers(group: any): void {
  if (typeof group?.recomputeInsideNodes !== "function") return;
  try {
    group.recomputeInsideNodes();
  } catch {
    // A detached group is refreshed on its next official render.
  }
}
