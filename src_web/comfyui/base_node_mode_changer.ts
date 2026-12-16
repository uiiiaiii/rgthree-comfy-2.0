import type {LGraphNode, IWidget} from "@comfyorg/frontend";
import {app} from "scripts/app.js";

import {BaseAnyInputConnectedNode} from "./base_any_input_connected_node.js";
import {
  createNodeModeToggleRowWidget,
  formatRowLabel,
  hitTestRowArrow,
  installRowArrowOverlay,
} from "./node_mode_toggle_row.js";
import {scheduleControllerSync} from "./controller_sync.js";
import {watchObjectProperty} from "./source_watch.js";
import {MATCH_COLORS, SORT_VALUES, TOGGLE_RESTRICTIONS} from "./node_properties.js";
import {
  PROPERTY_MATCH_COLORS,
  PROPERTY_MATCH_TITLE,
  PROPERTY_SHOW_ALL_GRAPHS,
  PROPERTY_SHOW_NAV,
  PROPERTY_SORT,
  PROPERTY_SORT_CUSTOM_ALPHA,
  PROPERTY_TOGGLE_RESTRICTION,
  filterByTitleAndColor,
  hookControllerProperties,
  normalizeColorList,
  planRowInputSlots,
  sortByProperty,
} from "./mode_changer_shared.js";
import {
  PassThroughFollowing,
  SUBGRAPH_INPUT_ID,
  getConnectedInputNodesAndFilterPassThroughs,
  resolveSubgraphInputSource,
} from "./utils.js";
import {NodeTypesString} from "./constants.js";
import {SubgraphPromotionBridge} from "./subgraph_promoted_controls.js";
import {rgthree} from "./rgthree.js";
import {SERVICE as NODE_MODE_CHANGER_SERVICE} from "./services/node_mode_changer_service.js";
import {wait} from "rgthree/common/shared_utils.js";
import {showWarning} from "rgthree/common/toast.js";

/**
 * Marks a widget as a settings editor so row cleanup leaves it alone.
 * @see createPropertyWidget
 */

export class BaseNodeModeChanger extends BaseAnyInputConnectedNode {
  override readonly inputsPassThroughFollowing = PassThroughFollowing.ALL;

  static collapsible = false;
  override isVirtualNode = true;
  // Keep the original per-node boolean serialization format for compatibility.
  override serialize_widgets = true;

  readonly modeOn: number = -1;
  readonly modeOff: number = -1;

  /** Filter sources (color/title) currently observed; rebuilt on each stabilization. */
  private sourceWatchers = new Map<LGraphNode, () => void>();

  /**
   * Rows ticked "yes". The controller behaves like a one-of-N switch: when more
   * than one target is enabled the config is ambiguous, so downstream linking is
   * rejected instead of silently picking one.
   */
  getEnabledTargets(): LGraphNode[] {
    const enabled: LGraphNode[] = [];
    for (const widget of this.widgets || []) {
      const target = (widget as any).targetNode as LGraphNode | undefined;
      if ((widget as any).value === true && target) enabled.push(target);
    }
    return enabled;
  }

  /** The single node the output slot should forward right now, if unambiguous. */
  getActiveTarget(): LGraphNode | null {
    const enabled = this.getEnabledTargets();
    return enabled.length === 1 ? enabled[0]! : null;
  }

  /**
   * The controller is a virtual node, so it never appears in the prompt. When it
   * forwards a single enabled node, rewrite each outgoing link to originate from
   * that node instead, and restore the original topology afterwards.
   */
  private redirectOutputLinks(): Array<() => void> {
    const restores: Array<() => void> = [];
    const active = this.getActiveTarget();
    if (!active) return restores;

    // A bypassed/muted target is dropped from the prompt entirely, so the
    // downstream input would resolve to nothing. Force it active for this run and
    // put the original mode back afterwards. Muting stays the user's setting.
    const previousMode = (active as any).mode;
    if (previousMode === 2 || previousMode === 4) {
      (active as any).mode = this.modeOn;
      restores.push(() => {
        (active as any).mode = previousMode;
      });
    }

    const graph = this.graph ?? app.graph;

    /** Origin of the input link that belongs to `active`, matching `type` when possible. */
    const resolveOrigin = (type: unknown): {id: any; slot: number} | null => {
      const activeId = (active as any).id;
      const candidates: any[] = [];
      for (const input of this.inputs || []) {
        const linkId = (input as any)?.link;
        if (linkId == null) continue;
        const link =
          graph?.getLink?.(linkId) ??
          (graph as any)?._links?.[linkId] ??
          null;
        if (!link) continue;
        const originId = link.origin_id ?? (link as any).originNodeId;
        if (String(originId) === String(activeId)) {
          candidates.push(link);
          continue;
        }
        // The input may arrive through a subgraph interface, where the link's origin is the
        // virtual I/O node rather than the real node. Follow the interface outward to see
        // whether `active` is what feeds it.
        if (String(originId) === SUBGRAPH_INPUT_ID) {
          const resolved = resolveSubgraphInputSource(
            (graph ?? app.graph) as any,
            Number(link.origin_slot ?? (link as any).originSlot ?? 0),
          );
          if (resolved.some((n) => String((n as any).id) === String(activeId))) {
            candidates.push(link);
          }
        }
      }
      if (!candidates.length) return null;
      // The controller's own slots are "*", so the wanted type comes from the
      // outgoing link being rewritten. Match the upstream link whose type equals
      // it, otherwise the first one.
      const wanted = type == null || type === "*" ? null : type;
      const exact =
        (wanted
          ? candidates.find((l) => l.type === wanted) ??
            candidates.find((l) => l.type === "*")
          : candidates[0]) ?? candidates[0];
      if (!exact) return null;
      const slot = exact.origin_slot ?? (exact as any).originSlot;
      if (slot == null) return null;
      // Keep the link's own origin. When the input comes through a subgraph interface that
      // origin is the interface itself, which is exactly what the downstream node should
      // read from: the interface already carries the parent graph's data and resolves inside
      // this graph, unlike a parent-graph node id.
      return {id: exact.origin_id ?? (exact as any).originNodeId, slot: Number(slot)};
    };

    for (const output of this.outputs || []) {
      const links = (output as any)?.links;
      if (!Array.isArray(links)) continue;
      for (const linkId of links) {
        const link =
          graph?.getLink?.(linkId) ??
          (graph as any)?._links?.[linkId] ??
          null;
        if (!link) continue;
        // Match by the type the downstream slot expects, not the "*" wildcard.
        const origin = resolveOrigin(link.type);
        if (!origin) continue;
        const hadOriginId = link.origin_id;
        const hadOriginSlot = link.origin_slot;
        const hadOriginNodeId = (link as any).originNodeId;
        const hadOriginSlotRef = (link as any).originSlot;
        link.origin_id = origin.id;
        link.origin_slot = origin.slot;
        try {
          if (hadOriginNodeId !== undefined) (link as any).originNodeId = origin.id;
          if (hadOriginSlotRef !== undefined) (link as any).originSlot = origin.slot;
        } catch {
          // Read-only facades: the public fields above already took effect.
        }
        restores.push(() => {
          link.origin_id = hadOriginId;
          link.origin_slot = hadOriginSlot;
          try {
            if (hadOriginNodeId !== undefined) (link as any).originNodeId = hadOriginNodeId;
            if (hadOriginSlotRef !== undefined) (link as any).originSlot = hadOriginSlotRef;
          } catch {
            // Ignore; nothing else to restore.
          }
        });
      }
    }
    return restores;
  }

  /** Rewrites outgoing links for the duration of one prompt build. */
  private beginPromptRedirect() {
    if ((this as any).__rgthreePromptRestores?.length) return;
    try {
      (this as any).__rgthreePromptRestores = this.redirectOutputLinks();
    } catch (e) {
      console.error(e);
      (this as any).__rgthreePromptRestores = [];
    }
  }

  private endPromptRedirect() {
    const restores = (this as any).__rgthreePromptRestores as Array<() => void> | undefined;
    (this as any).__rgthreePromptRestores = null;
    if (!restores?.length) return;
    for (const restore of restores) {
      try {
        restore();
      } catch (e) {
        console.error(e);
      }
    }
  }

  /** Rejects linking this controller downstream when the target set is ambiguous. */
  private validateDownstreamLink(): boolean {
    const enabled = this.getEnabledTargets();
    if (enabled.length <= 1) return true;
    const names = enabled.map((n) => n.title || "(unnamed)").join(", ");
    showWarning(
      "Only one node may be enabled before linking downstream",
      `Currently enabled (${enabled.length}): ${names}\nTurn off all but one, then connect again.`,
    );
    return false;
  }

  static "@matchColors" = {
    type: "combo",
    values: MATCH_COLORS,
    // ComfyUI's combo widget supports multi-select; the value stays a string so
    // existing workflows (comma-separated hex or names) keep working.
    multi_select: true,
  };
  static "@matchTitle" = {type: "string"};
  static "@showNav" = {type: "boolean"};
  static "@showAllGraphs" = {type: "boolean"};
  static "@sort" = {type: "combo", values: SORT_VALUES};
  static "@customSortAlphabet" = {type: "string"};
  static "@toggleRestriction" = {
    type: "combo",
    values: TOGGLE_RESTRICTIONS,
  };

  private pendingToggleValues: boolean[] | null = null;
  private pendingToggleNamed: Record<string, boolean> | null = null;
  private readonly subgraphBridge = new SubgraphPromotionBridge(this, (widget) => !!widget?.nodeKey);

  constructor(title?: string) {
    super(title);
    this.installArrowOverlay();
    this.properties[PROPERTY_MATCH_COLORS] = "none";
    this.properties[PROPERTY_MATCH_TITLE] = "";
    this.properties[PROPERTY_SHOW_NAV] = true;
    this.properties[PROPERTY_SHOW_ALL_GRAPHS] = true;
    this.properties[PROPERTY_SORT] = "position";
    this.properties[PROPERTY_SORT_CUSTOM_ALPHA] = "";
    this.properties["toggleRestriction"] = "default";
  }

  override onConstructed(): boolean {
    wait(10).then(() => {
      if (this.modeOn < 0 || this.modeOff < 0) {
        throw new Error("modeOn and modeOff must be overridden.");
      }
    });
    this.addOutput("OPT_CONNECTION", "*");
    this.hookPromptEvents();
    this.hookPropertyChanges();
    return super.onConstructed();
  }

  /**
   * Re-render as soon as a relevant property changes. The properties panel writes
   * through `setProperty`, so that is where the notification comes from; a plain
   * `properties.x = y` assignment fires nothing in this LiteGraph build.
   */
  private hookPropertyChanges() {
    hookControllerProperties(
      this,
      new Set([
        PROPERTY_MATCH_COLORS,
        PROPERTY_MATCH_TITLE,
        PROPERTY_SHOW_NAV,
        PROPERTY_SHOW_ALL_GRAPHS,
        PROPERTY_SORT,
        PROPERTY_SORT_CUSTOM_ALPHA,
        PROPERTY_TOGGLE_RESTRICTION,
      ]),
      (name) => {
        if (name === PROPERTY_TOGGLE_RESTRICTION) {
          this.enforceToggleRestriction();
        }
        NODE_MODE_CHANGER_SERVICE.scheduleRun();
      },
    );
  }

  /** Applies a newly selected one-of-N restriction immediately instead of waiting for a click. */
  private enforceToggleRestriction(): void {
    const restriction = String(this.properties?.[PROPERTY_TOGGLE_RESTRICTION] ?? "default");
    if (!restriction.includes(" one")) {
      return;
    }

    const rows: any[] = (this.widgets ?? []).filter(
      (widget: any) =>
        widget?.nodeKey && widget.targetNode && typeof widget.doModeChange === "function",
    );
    if (!rows.length) {
      return;
    }

    // "max one" permits zero enabled rows. "always one" additionally selects the first row when
    // every row is off. In either mode, the first currently enabled row is the one retained.
    const retained =
      rows.find((widget: any) => !!widget.value) ?? (restriction === "always one" ? rows[0] : null);
    let changed = false;
    for (const widget of rows) {
      const shouldBeOn = widget === retained;
      const targetIsOn = widget.targetNode.mode === this.modeOn;
      if (!!widget.value === shouldBeOn && targetIsOn === shouldBeOn) {
        continue;
      }
      widget.doModeChange(shouldBeOn, true);
      changed = true;
    }
    if (changed) {
      this.setDirtyCanvas(true, true);
    }
  }

  /**
   * Mirrors a source row's value into every promoted host without invoking a callback. The host
   * callback is deliberately bypassed: this direction must update only the store, never re-apply
   * the mode change that produced the source value.
   */
  syncPromotedWidgetsFromSource(sourceWidget: any): void {
    this.subgraphBridge.syncFromRow(sourceWidget);
  }

  /** Redirect outgoing links only while a prompt is being built. */
  private hookPromptEvents() {
    const begin = () => this.beginPromptRedirect();
    const end = () => this.endPromptRedirect();
    (this as any).__rgthreeOnGraphToPrompt = begin;
    (this as any).__rgthreeOnGraphToPromptEnd = end;
    rgthree.addEventListener("graph-to-prompt", begin);
    rgthree.addEventListener("graph-to-prompt-end", end);
  }

  override onRemoved(): void {
    NODE_MODE_CHANGER_SERVICE.remove(this);
    this.subgraphBridge.dispose();
    for (const unwatch of this.sourceWatchers.values()) {
      unwatch();
    }
    this.sourceWatchers.clear();
    const begin = (this as any).__rgthreeOnGraphToPrompt;
    const end = (this as any).__rgthreeOnGraphToPromptEnd;
    if (begin) rgthree.removeEventListener("graph-to-prompt", begin);
    if (end) rgthree.removeEventListener("graph-to-prompt-end", end);
    this.endPromptRedirect();
    super.onRemoved?.();
  }

  override onConnectionsChange(...args: any[]): void {
    const [slotType, slotIndex, connected] = args;
    (super.onConnectionsChange as any)?.apply(this, args);
    // Only validate when this controller is being linked downstream, so the
    // input-side connections stay untouched.
    if (connected && slotType === 2) {
      if (!this.validateDownstreamLink()) {
        const graph = this.graph ?? app.graph;
        const outIndex = Number(slotIndex);
        // Drop the link that was just created on this output slot.
        graph?.setDirtyCanvas?.(true, true);
        setTimeout(() => {
          try {
            this.disconnectOutput(outIndex);
          } catch (e) {
            console.error(e);
          }
          graph?.setDirtyCanvas?.(true, true);
        }, 0);
      }
    }
  }

  override onAdded(graph: any): void {
    super.onAdded?.(graph);
    // The service watches graph changes and schedules the catch-up pass; rows are already built
    // synchronously in `configure`, so a newly added controller refreshes in the same frame.
    NODE_MODE_CHANGER_SERVICE.add(this);
    this.subgraphBridge.hook(graph);
  }

  private collectAutomaticNodes() {
    const controllerTypes = new Set<string>([
      NodeTypesString.FAST_MUTER,
      NodeTypesString.FAST_BYPASSER,
      NodeTypesString.FAST_GROUPS_MUTER,
      NodeTypesString.FAST_GROUPS_BYPASSER,
      NodeTypesString.FAST_ACTIONS_BUTTON,
    ]);
    const showAllGraphs = this.properties?.[PROPERTY_SHOW_ALL_GRAPHS] !== false;
    const root = (this.graph as any)?.rootGraph ?? (app.graph as any);
    const nodes: LGraphNode[] = [];
    // One shared snapshot per refresh pass, so every controller filters the same list instead of
    // walking the whole graph on its own.
    for (const node of NODE_MODE_CHANGER_SERVICE.getGraphNodes(root)) {
      if (node === this || controllerTypes.has(node.type)) continue;
      if (!showAllGraphs && node.graph !== root) continue;
      nodes.push(node);
    }
    return nodes;
  }

  private hasMatchCondition() {
    // Require an explicit filter before enumerating the graph. Listing every node
    // by default would create a huge number of rows.
    const title = String(this.properties?.[PROPERTY_MATCH_TITLE] ?? "").trim();
    const colors = String(this.properties?.[PROPERTY_MATCH_COLORS] ?? "").trim();
    // `none` is the stored form of "no colour filter", so it must not count as a condition; the
    // explicit `none` entry in the combo relies on this to keep the default row list empty.
    return Boolean(title || normalizeColorList(colors).length);
  }

  private getTargetNodes(linkedNodes: LGraphNode[]) {
    // Connections are the precise manual override and always win. Without links,
    // only auto-match when a condition is configured; otherwise stay empty.
    if (linkedNodes.length) return this.filterAndSortNodes(linkedNodes);
    if (!this.hasMatchCondition()) return [];
    return this.filterAndSortNodes(this.collectAutomaticNodes());
  }

  override configure(info: any): void {
    super.configure(info);
    // Normalize older "no filter" spellings (`""`, `None`) to the explicit `none` value so both
    // the classic properties panel and the Nodes 2.0 dialog show a single option.
    const colors = String(this.properties?.[PROPERTY_MATCH_COLORS] ?? "").trim();
    if (!colors || colors.toLowerCase() === "none") {
      this.properties[PROPERTY_MATCH_COLORS] = "none";
    }
    // Widgets are created after links are restored, so retain the original boolean
    // values until the first stabilization pass.
    this.pendingToggleValues = Array.isArray(info?.widgets_values)
      ? info.widgets_values.filter((v: unknown) => typeof v === "boolean")
      : null;
    this.pendingToggleNamed = info?.widgets_values_named ?? null;

    // Build the rows before the node is first painted, so it appears complete — the way a node
    // with native widgets does — instead of gaining its rows a frame or two later.
    //
    // Rows depend on the nodes this controller matches, and those may be configured after it, so
    // building here alone is not enough. `graph.configure` is synchronous, so a microtask queued
    // now runs once the whole graph is loaded, yet still before the browser paints: that second
    // pass is what actually closes the gap. The debounced stabilisation pass stays as a safety
    // net for anything neither pass could resolve.
    this.buildRowsNow(false);
    queueMicrotask(() => this.buildRowsNow());
  }

  /**
   * Creates the rows immediately, without waiting for the debounced stabilisation pass.
   *
   * `prune` is false for the synchronous `configure` pass: when this controller lives inside a
   * subgraph it is configured before the root graph's nodes exist, so matched nodes (and rows)
   * are temporarily missing. Deleting their input slots then would disconnect promoted subgraph
   * inputs before the post-configure pass gets a chance to rebuild the rows.
   */
  private buildRowsNow(prune = true): void {
    if (!this.graph) {
      return;
    }
    this.handleLinkedNodesStabilization(getConnectedInputNodesAndFilterPassThroughs(this), prune);
  }

  private filterAndSortNodes(linkedNodes: LGraphNode[]) {
    let nodes = [...linkedNodes];
    const filterColors = normalizeColorList(
      String(this.properties?.[PROPERTY_MATCH_COLORS] ?? ""),
      (color) => (globalThis as any).LGraphCanvas?.node_colors?.[color]?.color,
    );
    nodes = filterByTitleAndColor(
      nodes,
      String(this.properties?.[PROPERTY_MATCH_TITLE] ?? "").trim(),
      filterColors,
      (node) => node.title,
      (node) => node.color,
    );
    return sortByProperty(
      nodes,
      String(this.properties?.[PROPERTY_SORT] ?? "position"),
      String(this.properties?.[PROPERTY_SORT_CUSTOM_ALPHA] ?? ""),
      (node) => node.title,
      (node) => node.pos as [number, number],
    );
  }

  /**
   * Observes the nodes the filters read, not just the ones that survived them.
   *
   * A node hidden by `matchColors`/`matchTitle` has no row, so watching rows would never notice
   * its color/title changing back into range. Watching the candidate list lets the next
   * stabilization rebuild the rows.
   */
  private watchFilterSources(nodes: LGraphNode[]) {
    const keep = new Set(nodes);
    for (const [node, unwatch] of this.sourceWatchers) {
      if (!keep.has(node)) {
        unwatch();
        this.sourceWatchers.delete(node);
      }
    }
    for (const node of nodes) {
      if (this.sourceWatchers.has(node)) {
        continue;
      }
      const unwatchColor = watchObjectProperty(node, "color", () => {
        NODE_MODE_CHANGER_SERVICE.scheduleRun();
      });
      const unwatchTitle = watchObjectProperty(node, "title", () => {
        NODE_MODE_CHANGER_SERVICE.scheduleRun();
      });
      this.sourceWatchers.set(node, () => {
        unwatchColor();
        unwatchTitle();
      });
    }
  }

  override handleLinkedNodesStabilization(linkedNodes: LGraphNode[], prune = true) {
    const candidates = linkedNodes.length
      ? linkedNodes
      : this.hasMatchCondition()
        ? this.collectAutomaticNodes()
        : [];
    this.watchFilterSources(candidates);

    let changed = false;
    const nodes = this.getTargetNodes(linkedNodes);

    const plannedSlots = planRowInputSlots(
      this,
      nodes
        .filter((node) => {
          const graphId = node.graph?.id ?? app.graph.id;
          const nodeKey = `${graphId}:${node.id}`;
          return !this.widgets.some((w) => (w as any).nodeKey === nodeKey);
        })
        .map((node) => {
          const graphId = node.graph?.id ?? app.graph.id;
          return {
            target: node,
            nodeKey: `${graphId}:${node.id}`,
            identity: node.id,
            label: formatRowLabel(node),
          };
        }),
    );

    let index = 0;
    for (const node of nodes) {
      const graphId = node.graph?.id ?? app.graph.id;
      const nodeKey = `${graphId}:${node.id}`;
      let widget = this.widgets.find((w) => (w as any).nodeKey === nodeKey) as IWidget | undefined;
      // Same label the row factory uses, so the two never fight over the widget's name.
      const label = formatRowLabel(node);
      const namedValue = this.pendingToggleNamed?.[label];
      const indexedValue = this.pendingToggleValues?.[index];
      const pending = typeof namedValue === "boolean" ? namedValue : indexedValue;

      if (!widget) {
        widget = createNodeModeToggleRowWidget(node, this, nodeKey, plannedSlots.get(node));
        if (!widget) {
          continue;
        }
        widget.value = typeof pending === "boolean" ? pending : node.mode === this.modeOn;
        changed = true;
      }

      const row = widget as any;
      row.targetNode = node;
      if (row.name !== label) {
        row.name = label;
        changed = true;
      }
      // A linked switch is driven by its upstream value, so mirroring the node's mode into
      // it would fight the link. Only local (unlinked) rows track the node.
      const shouldBeOn = node.mode === this.modeOn;
      if (!row.isDrivenByLink?.() && row.value !== shouldBeOn) {
        row.value = shouldBeOn;
        changed = true;
      }
      if (this.widgets[index] !== widget) {
        const oldIndex = this.widgets.findIndex((w) => w === widget);
        this.widgets.splice(index, 0, this.widgets.splice(oldIndex, 1)[0]!);
        changed = true;
      }
      index++;
    }

    if (prune) {
      while (this.widgets.length > index) {
        this.removeWidget(index);
        changed = true;
      }

      // Drop BOOLEAN input slots whose row is gone. This runs after the widgets are trimmed,
      // so `inputSlot` no longer matches anything for a deleted row.
      if (this.inputs) {
        for (let i = this.inputs.length - 1; i >= 0; i--) {
          const input = this.inputs[i] as any;
          const isRowSlot = this.widgets.some((w) => (w as any).inputSlot === input);
          if (!isRowSlot && input.type === "BOOLEAN") {
            this.removeInput(i);
            changed = true;
          }
        }
      }
    }
    // Rows changing changes the *height* a node needs, so that is all this adjusts. Passing
    // `computeSize`'s width through here would overwrite the width the user chose — and the
    // platform already persists that width in the node's `size`, so it must be left alone.
    if (changed) {
      const needed = this.computeSize(undefined as any);
      this.setSize([this.size[0], Math.max(this.size[1], needed[1])]);
    }
    this.pendingToggleValues = null;
    this.pendingToggleNamed = null;
    // Rows may have been created (or rebuilt) after the graph's own link pass ran, so this node's
    // connection-suppressed flags were computed while `widgets` was still empty. Recompute them
    // with the official method so linked rows collapse to plain sockets (no duplicate switch on
    // the controller) and then repair host interface widget bindings that failed during load.
    (this as any).updateComputedDisabled?.();
    this.subgraphBridge.refreshHostBindings();
    this.subgraphBridge.bindRows();
    // Re-apply the Nodes 2.0 arrows; the classic canvas draws its own.
    scheduleControllerSync(this);
    return changed;
  }

  forceWidgetOff(widget: IWidget, skipOtherNodeCheck?: boolean) {
    (widget as any)?.doModeChange?.(false, skipOtherNodeCheck);
  }
  forceWidgetOn(widget: IWidget, skipOtherNodeCheck?: boolean) {
    (widget as any)?.doModeChange?.(true, skipOtherNodeCheck);
  }
  forceWidgetToggle(widget: IWidget, skipOtherNodeCheck?: boolean) {
    (widget as any)?.doModeChange?.(!(widget as any).value, skipOtherNodeCheck);
  }

  /**
   * Intercepts clicks on an arrow before the row's own toggle handler sees them.
   *
   * Returning `true` for a hit stops the widget underneath from also toggling — the arrow and
   * the switch share a row, and one click must do exactly one thing.
   *
   * Uses `onPointerDown` rather than `onMouseDown` because the latter's inherited signature
   * does not match what the platform calls it with on this node type.
   */
  onPointerDown(pointer: any, node: any, canvas: any): boolean {
    return hitTestRowArrow(
      this,
      node,
      canvas,
      (row) => !!(row?.nodeKey ?? row?.fastGroupKey),
      () => !!this.properties?.[PROPERTY_SHOW_NAV],
    );
  }
  /**
   * Draws the rows' arrows after the platform has drawn the widgets.
   *
   * The canvas paints a node's widgets *after* `onDrawForeground`, so drawing there would put
   * the arrow under the pill. Wrapping `drawWidgets` is the only place that runs after the
   * widgets are on screen. Nodes 2.0 paints rows as DOM and never reaches this, so the arrow
   * there is an element instead (`nav_button.ts`).
   */
  private installArrowOverlay() {
    installRowArrowOverlay(
      this,
      (row) => !!(row?.nodeKey ?? row?.fastGroupKey),
      () => !!this.properties?.[PROPERTY_SHOW_NAV],
    );
  }


}
