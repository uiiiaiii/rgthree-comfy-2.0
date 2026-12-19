/**
 * Delivers a promoted switch click to a controller's own action.
 *
 * ComfyUI owns the row widget, the subgraph input, the widget store and the promoted host view.
 * Its Vue renderer writes those values without calling the source widget's callback on a host
 * edit, so a controller that changes other nodes' modes needs this small action adapter.
 *
 * This bridge owns no row values: it hooks actions on live native host widgets and reflects the
 * result of an actual mode change back into the official row and host views. It never mirrors
 * changes between copies, stores a host list, or polls the page.
 */

import {app} from "scripts/app.js";
import {
  captureActiveWorkflowState,
  findGraphNode,
  graphNodes,
  graphSubgraphs,
  hostWidgetFromSlot,
  inputMatchesWidget,
  isSubgraphHost,
  rebuildHostInputWidgetBindings,
  renameSubgraphInput,
  resolvePromotedTarget,
  resolveSubgraphLink,
  subgraphSlotForHostInput,
  syncInputWidgetLocator,
  workflowGraphs,
} from "./comfy_compat.js";

type Action = (value: boolean) => void;
type Wrapper = {
  original: ((value: any, ...args: any[]) => unknown) | undefined;
  wrapped: (this: any, value: any, ...args: any[]) => unknown;
};

export class NodeModeActionBridge {
  private promotionController: AbortController | null = null;
  /** Only live host views with a matching row are wrapped. Removed views are unwrapped. */
  private readonly wrapped = new Map<object, Wrapper>();

  constructor(
    private readonly controller: any,
    private readonly getAction: (row: any) => Action | null,
  ) {}

  hook(graph: any): void {
    this.dispose();
    const root = graph?.rootGraph ?? app.graph;
    if (!graph?.events?.addEventListener || !root?.events?.addEventListener) return;

    const promotionController = new AbortController();
    this.promotionController = promotionController;
    const {signal} = promotionController;
    const watched = new WeakSet<object>();
    const onPromoted = () => {
      if (signal.aborted) return;
      this.bindRows();
      // Native promotion creates the boundary link without going through a canvas mouse-up or
      // graph mutation hook that the workflow change tracker observes. Capture the final,
      // normalized row/interface state through the official tracker so the recovery draft and
      // saved workflow contain the promoted input instead of the stale pre-promotion snapshot.
      this.captureWorkflowState();
    };
    const watchDefinition = (definition: any) => {
      if (!definition?.events?.addEventListener || watched.has(definition)) return;
      watched.add(definition);
      // Hosts dispatch widget-promoted on their subgraph definition, not on the canvas list.
      definition.events.addEventListener("widget-promoted", onPromoted, {signal});
    };
    // Listen on the controller's own graph as well as the root so hosts in either location
    // rebind rows. `watched` keeps this single even when the root also lists this definition.
    watchDefinition(graph);
    for (const definition of graphSubgraphs(root)) watchDefinition(definition);
    // New definitions created while the controller is alive need their own event listener.
    root.events.addEventListener(
      "subgraph-created",
      (event: any) => {
        watchDefinition(event?.detail?.subgraph ?? event?.detail);
        this.bindRows();
      },
      {signal},
    );
  }


  /**
   * Persists a native promotion through the app's official workflow change tracker. Promotion
   * creates a subgraph boundary link without a graph-level change notification, so the tracker
   * would otherwise keep its pre-promotion recovery snapshot until the next unrelated edit.
   */
  private captureWorkflowState(): void {
    captureActiveWorkflowState(app, this.controller?.graph?.rootGraph);
  }

  dispose(): void {
    this.promotionController?.abort();
    this.promotionController = null;
    for (const [widget, wrapper] of this.wrapped) {
      if ((widget as any).callback === wrapper.wrapped) {
        (widget as any).callback = wrapper.original;
      }
    }
    this.wrapped.clear();
  }

  /**
   * Earlier saves can store the internal target key as the native widget name and label. The
   * native host projection reads the widget label, so present that row's readable label while
   * keeping the internal slot key for resolution. Deliberate custom labels are left untouched.
   */
  private readableRowLabel(row: any): string {
    const rawKey = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[^:]+$/i;
    const name = String(row?.name ?? "");
    if (name && !rawKey.test(name)) return name;
    if (row?.targetNode) {
      return `Enable ${String(row.targetNode.title ?? "").trim()}`.trim();
    }
    if (row?.group?.title != null) return `Enable ${row.group.title}`;
    const fallback = String(row?.label ?? row?.name ?? "").trim();
    return rawKey.test(fallback) ? "" : fallback;
  }

  private normalizeLegacyHostLabels(): void {
    const graph = this.controller?.graph;
    const root = graph?.rootGraph;
    if (!graph || !root) return;
    const graphs = workflowGraphs(root);
    const rawKey = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[^:]+$/i;
    for (const definition of graphs) {
      for (const host of graphNodes(definition)) {
        if (host === this.controller || !isSubgraphHost(host)) continue;
        for (const input of host.inputs ?? []) {
          const target = resolvePromotedTarget(host, input.name);
          if (!target || String(target.nodeId) !== String(this.controller.id)) continue;
          const row = (this.controller.widgets ?? []).find(
            (candidate: any) => candidate?.name === target.widgetName,
          );
          if (!row) continue;
          // Prefer the stable raw name over a translated display label so legacy normalization
          // writes the same readable text regardless of the active UI language. Rows saved by
          // older versions may still use the raw target key as their native name; derive the
          // readable label from the actual target or group in that case.
          const readable = this.readableRowLabel(row);
          if (!readable) continue;
          const legacyHostLabel = rawKey.test(String(input.label ?? input.name ?? ""));
          if (legacyHostLabel) input.label = readable;
          const widget = hostWidgetFromSlot(host, input);
          if (widget && rawKey.test(String(widget.label ?? widget.name ?? ""))) widget.label = readable;
          const rowInput = (this.controller.inputs ?? []).find(
            (candidate: any) =>
              candidate?.type === "BOOLEAN" &&
              (inputMatchesWidget(candidate, row) || candidate.widget?.name === row.name),
          );
          if (rowInput && rawKey.test(String(rowInput.label ?? rowInput.name ?? ""))) {
            rowInput.label = readable;
          }
          // Older saves may also use the raw target key as the native row widget's name. Move the
          // row to its readable name through the official widget-name setter and keep its own
          // input locator in sync, so a later save/reload restores the row without relying on a
          // browser refresh. The stable host input name and interface key remain unchanged.
          if (row && rawKey.test(String(row.name ?? ""))) {
            try {
              row.name = readable;
              if (rowInput?.widget) rowInput.widget.name = row.name;
              if (rowInput) syncInputWidgetLocator(rowInput, row);
            } catch {
              // Keep the stable raw name when the platform cannot rename the widget.
            }
          }
          if (row && rawKey.test(String(row.label ?? ""))) row.label = readable;
          // The native SubgraphNode rename handler only updates its host input when the host label
          // still equals the subgraph input's old display name. Normalize the interface definition
          // too so a later native Rename Slot updates both sides instead of being ignored.
          const slot = subgraphSlotForHostInput(host, input);
          if (slot) {
            const slotDisplayName = String(slot.label ?? slot.localized_name ?? slot.name ?? "");
            const legacySlotLabel = !slotDisplayName || rawKey.test(slotDisplayName);
            if (legacySlotLabel && slotDisplayName !== readable) {
              // Use the official rename path so the subgraph updates every host input and
              // the widget value store (the Vue renderer reads its label from the store).
              // Assigning slot.label alone leaves the rendered host/IO row on the raw key.
              const renamed = renameSubgraphInput(host.subgraph, slot, readable);
              if (!renamed && rawKey.test(String(slot.label ?? slot.name ?? ""))) {
                slot.label = readable;
              }
            }
          }
        }
      }
    }
    // Repair legacy controller input locators whose widget name is still a raw target key even
    // when the row itself has already been normalized. Native promotion copies widget.name into
    // the new host widget state, so a stale name would surface as the raw UUID until refresh.
    for (const row of this.controller?.widgets ?? []) {
      const rowName = String(row?.name ?? "");
      if (!rowName || rawKey.test(rowName)) continue;
      for (const input of this.controller?.inputs ?? []) {
        if (input?.type !== "BOOLEAN") continue;
        if (
          input?._widget !== row &&
          input?.widgetId !== row?.widgetId &&
          input?.widget?.name !== rowName &&
          input?.name !== row.name
        ) {
          continue;
        }
        if (input.widget && input.widget.name !== rowName) input.widget.name = rowName;
        input.widget ??= {name: rowName};
        syncInputWidgetLocator(input, row);
      }
    }
  }

  /** Prevents native rebuildInputWidgetBindings -> widget-promoted -> bindRows recursion. */
  private refreshingHostBindings = false;

  /** Re-resolves a host input whose promoted widget was not bound during native graph load. */
  refreshHostBindings(): void {
    if (this.refreshingHostBindings) return;
    const graph = this.controller?.graph;
    const root = graph?.rootGraph;
    if (!graph || !root || graph === root) return;
    this.refreshingHostBindings = true;
    try {
      const seen = new Set<any>();
      const visit = (current: any): void => {
        if (!current || seen.has(current)) return;
        seen.add(current);
        for (const node of graphNodes(current)) {
          if (!node?.subgraph) continue;
          visit(node.subgraph);
          const input = (node.inputs ?? []).find((candidate: any) => {
            if (!candidate?._subgraphSlot || candidate.widgetId) return false;
            return (candidate._subgraphSlot.linkIds ?? []).some((linkId: any) => {
              const link = node.subgraph.getLink?.(linkId);
              const resolved = resolveSubgraphLink(link, node.subgraph);
              return resolved?.inputNode === this.controller && !!resolved?.input?.widget;
            });
          });
          if (input) rebuildHostInputWidgetBindings(node);
        }
      };
      visit(root);
    } finally {
      this.refreshingHostBindings = false;
    }
  }

  /** Follows a promoted input through nested hosts to the row it ultimately exposes. */
  private resolvesSource(host: any, inputName: string, row: any): boolean {
    let currentHost = host;
    let currentName = inputName;
    const visited = new Set<string>();
    for (let depth = 0; depth < 100; depth++) {
      const key = `${currentHost.id}:${currentName}`;
      if (visited.has(key)) return false;
      visited.add(key);
      const target = resolvePromotedTarget(currentHost, currentName);
      if (!target) return false;
      if (
        String(target.nodeId) === String(this.controller.id) &&
        target.widgetName === row.name
      ) {
        return true;
      }
      const nestedHost = findGraphNode(currentHost.subgraph, target.nodeId);
      if (!isSubgraphHost(nestedHost)) return false;
      currentHost = nestedHost;
      currentName = target.widgetName;
    }
    return false;
  }

  private hostWidgets(row: any): Array<{widget: any; input: any; host: any}> {
    const graph = this.controller.graph;
    const root = graph?.rootGraph ?? app.graph;
    if (!root) return [];
    const graphs = workflowGraphs(root);
    const result: Array<{widget: any; input: any; host: any}> = [];
    for (const definition of graphs) {
      for (const host of graphNodes(definition)) {
        if (host === this.controller || !isSubgraphHost(host)) continue;
        for (const input of host.inputs ?? []) {
          if (!this.resolvesSource(host, input.name, row)) continue;
          const widget = hostWidgetFromSlot(host, input);
          if (widget && widget !== row) result.push({widget, input, host});
          break;
        }
      }
    }
    return result;
  }

  /**
   * Hooks only the business action after the official projection has stored the new value.
   * The wrapper is idempotent and never writes a value or calls the source callback.
   */
  private attach(row: any, action: Action): void {
    for (const {widget, input, host} of this.hostWidgets(row)) {
      const existing = this.wrapped.get(widget);
      if (existing && widget.callback === existing.wrapped) continue;
      const original = widget.callback;
      if (typeof original !== "function") continue;
      const controller = this.controller;
      const wrapped: Wrapper["wrapped"] = function (this: any, value: any, ...args: any[]) {
        try {
          return original.call(this, value, ...args);
        } finally {
          // The projected widget can carry a native boxed boolean. Only callable callbacks are
          // hooked; unrelated value shapes are left to the platform.
          if (
            (typeof value === "boolean" || value instanceof Boolean) &&
            !controller.rowIsExternallyLinked?.(row) &&
            input?.link == null
          ) {
            action(Boolean(value));
          }
        }
      };
      widget.callback = wrapped;
      this.wrapped.set(widget, {original, wrapped});
    }
  }

  /** Connects current native host views to their rows' action closures. */
  bindRows(): void {
    if (!this.controller.graph) return;
    this.refreshHostBindings();
    this.normalizeLegacyHostLabels();
    (this.controller as any).updateComputedDisabled?.();
    const live = new Map<object, Action>();
    for (const row of this.controller.widgets ?? []) {
      const action = this.getAction(row);
      if (!action) continue;
      this.reflect(row, Boolean(row.value));
      for (const {widget} of this.hostWidgets(row)) live.set(widget, action);
      this.attach(row, action);
    }
    for (const [widget, wrapper] of this.wrapped) {
      if (live.has(widget)) continue;
      if ((widget as any).callback === wrapper.wrapped) {
        (widget as any).callback = wrapper.original;
      }
      this.wrapped.delete(widget);
    }
  }

  /**
   * Reflects an actual controller result into every native presentation of the same row.
   * These are writes to official views, not a separate value store or an action trigger.
   */
  reflect(row: any, value: boolean): void {
    // A real upstream link owns the displayed value according to the official widget model.
    // Promoted boundary links are not external and are handled below like local rows.
    const linked = this.controller.rowIsExternallyLinked
      ? this.controller.rowIsExternallyLinked(row)
      : Boolean(row?.isDrivenByLink?.());
    if (linked) return;
    if (Boolean(row?.value) !== value) row.value = value;
    for (const {widget, input} of this.hostWidgets(row)) {
      // A real upstream link owns the displayed value. Promoted boundary links are not external.
      // Only an actual connected host input blocks reflection; the projected host widget is an
      // official store-backed view, so updating its value never invokes its callback.
      if (input?.link != null) continue;
      if (Boolean(widget.value) !== value) widget.value = value;
    }
  }
}
