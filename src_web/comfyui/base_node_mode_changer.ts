import type {LGraphNode, IWidget, IBaseWidget} from "@comfyorg/frontend";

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
import {inputWidgetFor, savedNamedWidgetValues} from "./comfy_compat.js";
import {MATCH_COLORS, SORT_VALUES, TOGGLE_RESTRICTIONS} from "./node_properties.js";
import {
  PROPERTY_MATCH_COLORS,
  PROPERTY_MATCH_TITLE,
  PROPERTY_SHOW_ALL_GRAPHS,
  PROPERTY_SHOW_NAV,
  PROPERTY_SORT,
  PROPERTY_SORT_CUSTOM_ALPHA,
  PROPERTY_TOGGLE_RESTRICTION,
  applyToggleRestriction,
  bindRowInputSlot,
  filterByTitleAndColor,
  hookControllerProperties,
  normalizeColorList,
  planRowInputSlots,
  sortByProperty,
} from "./mode_changer_shared.js";
import {
  PassThroughFollowing,
  SUBGRAPH_INPUT_ID,
  changeModeOfNodes,
  getConnectedInputNodesAndFilterPassThroughs,
  isDrivenByExternalLink,
  resolveSubgraphInputSource,
} from "./utils.js";
import {NodeTypesString} from "./constants.js";
import {NodeModeActionBridge} from "./node_mode_action_bridge.js";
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
  // Official widget serialization stores row values; target modes remain stored by their own nodes.
  override serialize_widgets = true;

  readonly modeOn: number = -1;
  readonly modeOff: number = -1;

  /** One-time saved native row values for rows constructed after configure. Never live state. */
  private savedRowValues: Record<string, boolean> | null = null;
  private savedPositionalValues: boolean[] | null = null;

  /** Set only while native configure runs; saved views reconcile with real modes after load. */
  restoringWorkflow = false;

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
      if ((widget as any).nodeKey && Boolean(widget.value) && target) enabled.push(target);
    }
    return enabled;
  }

  /** The single enabled target, or null when no target or more than one is selected. */
  getActiveTarget(): LGraphNode | null {
    const enabled = this.getEnabledTargets();
    return enabled.length === 1 ? enabled[0]! : null;
  }

  /** Whether a real incoming link, rather than a promoted boundary, drives this row. */
  rowIsExternallyLinked(widget: IWidget): boolean {
    return isDrivenByExternalLink(this as unknown as LGraphNode, this.slotForWidget(widget));
  }

  /** Returns the current native input slot for a row, never a cached slot object. */
  slotForWidget(widget: IWidget): any {
    return (this.inputs ?? []).find(
      (input: any) => input?.type === "BOOLEAN" && input?.widget?.name === widget?.name,
    );
  }

  /**
   * Official cleanup for rows: removes the slot bound to this row and the shared value entry.
   * RgthreeBaseNode keeps an old compatibility implementation for other node families.
   */
  override removeWidget(widget: IBaseWidget | IWidget | number | undefined): void {
    const row = typeof widget === "number" ? this.widgets[widget] : widget;
    if (row && typeof (globalThis as any).LGraphNode?.prototype?.removeWidget === "function") {
      (globalThis as any).LGraphNode.prototype.removeWidget.call(this, row);
    } else {
      super.removeWidget(widget);
    }
  }

  /**
   * Supplies a read-only routing hint to ComfyUI's prompt builder. With exactly one active target,
   * the controller's outgoing links read the target output that feeds this controller. The target
   * supplies its own value and the platform applies its real mode. Nothing in the graph is rewritten.
   *
   * With no active target, or an ambiguous selection, this returns undefined and the platform's
   * native virtual-node fallback applies. A target that is muted or bypassed is left in that mode.
   */
  override resolveVirtualOutput(outputSlot: number): {node: LGraphNode; slot: number} | undefined {
    const target = this.getActiveTarget();
    const graph = this.graph;
    if (!target || !graph) return undefined;

    const outgoingTypes = [...(graph.links?.values?.() ?? [])]
      .filter(
        (link: any) =>
          String(link.origin_id) === String(this.id) && Number(link.origin_slot) === Number(outputSlot),
      )
      .map((link: any) => link.type)
      .filter((type: any) => type != null);
    const wanted = outgoingTypes.find((type) => type !== "*");

    // Only a real incoming link from the active target is a source. The spare empty input socket
    // is not connected and never participates in routing.
    const candidates: Array<{type: any; slot: number}> = [];
    for (const input of this.inputs ?? []) {
      if (input?.link == null) continue;
      const link: any = graph.getLink?.(input.link);
      if (!link || link.origin_slot == null) continue;
      let originId = link.origin_id;
      let originSlot = Number(link.origin_slot);
      if (String(originId) === SUBGRAPH_INPUT_ID) {
        // An externally linked subgraph boundary can still ultimately carry this target's data.
        // Route via the actual upstream node only; never forward a boundary sentinel as a node.
        const resolved = resolveSubgraphInputSource(graph, originSlot);
        const source = resolved.find((node) => String(node.id) === String(target.id));
        if (!source) continue;
        const upstreamLink = [...(graph.links?.values?.() ?? [])].find(
          (candidate: any) =>
            String(candidate.target_id) === String(target.id) &&
            String(candidate.origin_id) !== SUBGRAPH_INPUT_ID &&
            (candidate.target_slot === originSlot || candidate.type === link.type),
        );
        if (!upstreamLink || upstreamLink.origin_slot == null) continue;
        originId = upstreamLink.origin_id;
        originSlot = Number(upstreamLink.origin_slot);
      }
      if (String(originId) !== String(target.id)) continue;
      candidates.push({type: link.type, slot: originSlot});
    }
    if (!candidates.length) return undefined;
    // Match the downstream link's concrete type, as the previous switch did. A wildcard input can
    // supply any type; otherwise use the active target's first incoming link.
    const chosen =
      (wanted
        ? (candidates.find((candidate) => candidate.type === wanted) ??
          candidates.find((candidate) => candidate.type === "*"))
        : candidates[0]) ?? candidates[0];
    return chosen ? {node: target, slot: chosen.slot} : undefined;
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

  private readonly actionBridge = new NodeModeActionBridge(this, (widget) =>
    widget?.nodeKey ? (value: boolean) => widget.doModeChange?.(value) : null,
  );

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

  override onRemoved(): void {
    NODE_MODE_CHANGER_SERVICE.remove(this);
    this.actionBridge.dispose();
    for (const unwatch of this.sourceWatchers.values()) {
      unwatch();
    }
    this.sourceWatchers.clear();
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
    this.actionBridge.hook(graph);
    this.updateComputedDisabled();
    this.actionBridge.bindRows();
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
    this.restoringWorkflow = true;
    try {
      super.configure(info);
      // Normalize older "no filter" spellings (`""`, `None`) to the explicit `none` value so both
      // the classic properties panel and the Nodes 2.0 dialog show a single option.
      const colors = String(this.properties?.[PROPERTY_MATCH_COLORS] ?? "").trim();
      if (!colors || colors.toLowerCase() === "none") {
        this.properties[PROPERTY_MATCH_COLORS] = "none";
      }
      // Native configure could only restore widgets that already existed. Keep its saved row values
      // until the native widget factory creates those rows, then reconcile with real target modes.
      this.savedRowValues = savedNamedWidgetValues(info);
      this.savedPositionalValues = Array.isArray(info?.widgets_values)
        ? info.widgets_values.filter((value: unknown) => typeof value === "boolean")
        : null;
      this.buildRowsNow(false);
    } finally {
      this.restoringWorkflow = false;
    }
    queueMicrotask(() => {
      if (this.graph && !this.removed) this.buildRowsNow();
    });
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
    this.handleLinkedNodesStabilization(
      getConnectedInputNodesAndFilterPassThroughs(this as unknown as LGraphNode),
      prune,
    );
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

  /**
   * Native rows saved inside a subgraph keep their promoted inputs while the host is still being
   * configured. The native input locator gives each row's identity; the real target is restored
   * after load from the actual graph nodes and modes.
   */
  private boundaryRows(): Array<{name: string; input: any}> {
    const rows: Array<{name: string; input: any}> = [];
    for (const input of this.inputs ?? []) {
      if (String(input?.type) !== "BOOLEAN" || !input?.widget?.name) continue;
      // On load the link may be restored after native configure has run; the promoted widget
      // locator on the native BOOLEAN slot is the stable indication that this is a saved row.
      rows.push({name: input.widget.name, input});
    }
    return rows;
  }

  /**
   * Actual targets feeding the controller, including rows already promoted to a subgraph input.
   * Native promotion replaces a row's incoming link with a boundary link back from the host; that
   * boundary is not an upstream user connection, so the row keeps its real target.
   */
  private explicitTargetsFromInputs(linkedNodes: LGraphNode[] = []): LGraphNode[] {
    const targets: LGraphNode[] = [];
    const graph = this.graph as any;
    const exists = (node: LGraphNode | undefined) =>
      !!node && (graph?.getNodeById?.(node.id) === node || graph?.nodes?.includes?.(node));
    const add = (node: LGraphNode | undefined) => {
      if (node && !targets.includes(node)) targets.push(node);
    };
    for (const input of this.inputs ?? []) {
      const link: any = (input as any)?.link != null ? graph?.getLink?.((input as any).link) : null;
      if (!link) continue;
      if (String(link.origin_id) === SUBGRAPH_INPUT_ID) {
        // A native promoted row is driven by its host, not by a different target. Keep the target
        // recorded on that row while its real upstream connection still exists. A native BOOLEAN
        // producer is represented by the boundary link alone after promotion; other targets
        // (for example a STRING node feeding a wildcard controller input) keep their real data
        // link alongside the promoted BOOLEAN row. Removing that data link must drop the row even
        // while the promoted boundary link is still present.
        const row =
          inputWidgetFor(input, this.widgets ?? []) ??
          (this.widgets ?? []).find((candidate: any) => this.slotForWidget(candidate) === input);
        const target = (row as any)?.targetNode as LGraphNode | undefined;
        if (!exists(target)) continue;
        const linked = linkedNodes.includes(target!);
        const booleanProducer = (target!.outputs ?? []).some((output: any) => {
          const type = String(output?.type ?? "").toUpperCase();
          return type === "BOOLEAN" || type === "*";
        });
        if (linked || booleanProducer) add(target);
        continue;
      }
      add(graph?.getNodeById?.(link.origin_id));
    }
    return targets;
  }

  override handleLinkedNodesStabilization(linkedNodes: LGraphNode[], prune = true) {
    // Official promotion rewrites a row's incoming link to the subgraph interface. The visible
    // boundary is still the controller's own promoted row, so use the actual sources behind it.
    const explicitTargets = this.explicitTargetsFromInputs(linkedNodes);
    const effectiveLinked = explicitTargets.length ? explicitTargets : linkedNodes;
    const candidates = linkedNodes.length
      ? linkedNodes
      : this.hasMatchCondition()
        ? this.collectAutomaticNodes()
        : [];
    this.watchFilterSources(candidates);

    let changed = false;
    const nodes = this.getTargetNodes(effectiveLinked);

    // A controller loaded inside a subgraph is configured before its host exists. Its native
    // promoted inputs are evidence that rows were saved. Recreate those rows with the same native
    // names and stable slot keys, then let the normal target pass attach them to real nodes.
    if (!this.widgets.length && this.restoringWorkflow) {
      const graphNodes: any[] = this.graph?.nodes ?? [];
      for (const {name, input} of this.boundaryRows()) {
        const nodeKey = String(input.name ?? "");
        // The original slot name may be a target key or a human title; resolve it against the
        // actual live nodes. A saved row's native widget name is the identity, not a target guess.
        const target =
          graphNodes.find((node) => `${node.graph?.id}:${node.id}` === nodeKey) ??
          graphNodes.find((node) => formatRowLabel(node) === name);
        if (!target || target === this) continue;
        const saved = this.savedRowValues?.[name];
        const row = createNodeModeToggleRowWidget(
          target,
          this,
          `${target.graph?.id}:${target.id}`,
          input,
          typeof saved === "boolean" ? saved : undefined,
          name,
        );
        if (row) changed = true;
      }
    }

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
      if (!widget) {
        // A boundary-restored native row has its original widget name (which may have a native
        // duplicate suffix). Reattach it to the real target once the host interface is resolvable.
        const restored = this.widgets.find((w: any) => !w.nodeKey && w.name === label);
        if (restored) widget = restored;
      }
      if (!widget) {
        const saved = this.savedRowValues?.[label];
        const initialValue = typeof saved === "boolean" ? saved : this.savedPositionalValues?.[index];
        widget = createNodeModeToggleRowWidget(
          node,
          this,
          nodeKey,
          plannedSlots.get(node),
          typeof initialValue === "boolean" ? initialValue : undefined,
        );
        if (!widget) continue;
        changed = true;
      }

      const row = widget as any;
      row.nodeKey = nodeKey;
      row.targetNode = node;
      if (row.label !== label) {
        row.label = label;
        changed = true;
      }
      // A linked switch is driven by its upstream value. Once the workflow has configured, an
      // ordinary row mirrors the target's real mode rather than a stale saved value.
      if (!this.restoringWorkflow) {
        const shouldBeOn = node.mode === this.modeOn;
        if (!row.isDrivenByLink?.() && Boolean(row.value) !== shouldBeOn) {
          row.value = shouldBeOn;
        }
      }
      if (this.widgets[index] !== widget) {
        const oldIndex = this.widgets.findIndex((w) => w === widget);
        this.widgets.splice(index, 0, this.widgets.splice(oldIndex, 1)[0]!);
      }
      index++;
    }

    // While a subgraph definition is being configured its parent host does not exist yet. The
    // configure pass is guarded by restoringWorkflow; once the workflow is live, a controller
    // inside a subgraph must prune disconnected rows just like a root-graph controller.
    if (prune && !this.restoringWorkflow) {
      this.savedRowValues = null;
      this.savedPositionalValues = null;
      while (this.widgets.length > index) {
        this.removeWidget(index);
        changed = true;
      }

      // Drop BOOLEAN input slots whose row is gone. This runs after the widgets are trimmed,
      // so no current row references a deleted slot.
      if (this.inputs) {
        for (let i = this.inputs.length - 1; i >= 0; i--) {
          const input = this.inputs[i] as any;
          const bound = (this.widgets ?? []).some(
            (row: any) =>
              input._widget === row || this.slotForWidget(row) === input,
          );
          if (input.type === "BOOLEAN" && !bound) {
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
    // Keep row presentation in the same state as official widgets after a rebuild.
    this.updateComputedDisabled();
    this.actionBridge.bindRows();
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
