import type {LGraphNode, IWidget} from "@comfyorg/frontend";
import {app} from "scripts/app.js";

import {BaseAnyInputConnectedNode} from "./base_any_input_connected_node.js";
import {createNodeModeToggleRowWidget, drawNavArrow, formatRowLabel, isOnNavArrow} from "./node_mode_toggle_row.js";
import {syncNavArrows} from "./nav_support.js";
import {
  PassThroughFollowing,
  SUBGRAPH_INPUT_ID,
  getConnectedInputNodesAndFilterPassThroughs,
  resolveSubgraphInputSource,
} from "./utils.js";
import {NodeTypesString} from "./constants.js";
import {rgthree} from "./rgthree.js";
import {watchGraphChanges} from "./utils_graph_change.js";
import {wait} from "rgthree/common/shared_utils.js";
import {showWarning} from "rgthree/common/toast.js";

const PROPERTY_MATCH_COLORS = "matchColors";
const PROPERTY_MATCH_TITLE = "matchTitle";
const PROPERTY_SHOW_NAV = "showNav";
const PROPERTY_SHOW_ALL_GRAPHS = "showAllGraphs";
const PROPERTY_SORT = "sort";
const PROPERTY_SORT_CUSTOM_ALPHA = "customSortAlphabet";
const PROPERTY_TOGGLE_RESTRICTION = "toggleRestriction";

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

  /**
   * Rows ticked "yes". The controller behaves like a one-of-N switch: when more
   * than one target is enabled the config is ambiguous, so downstream linking is
   * rejected instead of silently picking one.
   */
  getEnabledTargets(): LGraphNode[] {
    const enabled: LGraphNode[] = [];
    for (const widget of this.widgets || []) {
      const api = (widget as any).element?.rgthreeApi;
      const target = (widget as any).targetNode as LGraphNode | undefined;
      if (api?.toggled && target) enabled.push(target);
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
    values: ["red", "brown", "green", "blue", "pale_blue", "cyan", "purple", "yellow", "black"],
    // ComfyUI's combo widget supports multi-select; the value stays a string so
    // existing workflows (comma-separated hex or names) keep working.
    multi_select: true,
  };
  static "@matchTitle" = {type: "string"};
  static "@showNav" = {type: "boolean"};
  static "@showAllGraphs" = {type: "boolean"};
  static "@sort" = {type: "combo", values: ["position", "alphanumeric", "custom alphabet"]};
  static "@customSortAlphabet" = {type: "string"};
  static "@toggleRestriction" = {
    type: "combo",
    values: ["default", "max one", "always one"],
  };

  private pendingToggleValues: boolean[] | null = null;
  private pendingToggleNamed: Record<string, boolean> | null = null;

  constructor(title?: string) {
    super(title);
    this.installArrowOverlay();
    this.properties[PROPERTY_MATCH_COLORS] = "";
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
    this.hookGraphChanges();
    return super.onConstructed();
  }

  /**
   * Refresh when the graph changes. `graph.change` covers node adds/removes,
   * links, moves and edits, so a newly added node that matches this controller's
   * filter appears without polling. Debounced to coalesce bursts.
   */
  private hookGraphChanges() {
    const graph = this.graph ?? app.graph;
    if (!graph) return;
    (this as any).__rgthreeGraphOff = watchGraphChanges(graph, () => {
      if ((this as any).__rgthreeGraphTimer) return;
      (this as any).__rgthreeGraphTimer = setTimeout(() => {
        (this as any).__rgthreeGraphTimer = null;
        this.scheduleStabilizeWidgets(0);
      }, 30);
    });
  }

  /**
   * Re-render as soon as a relevant property changes. The properties panel writes
   * through `setProperty`, so that is where the notification comes from; a plain
   * `properties.x = y` assignment fires nothing in this LiteGraph build.
   */
  private hookPropertyChanges() {    const watched = new Set([
      PROPERTY_MATCH_COLORS,
      PROPERTY_MATCH_TITLE,
      PROPERTY_SHOW_NAV,
      PROPERTY_SHOW_ALL_GRAPHS,
      PROPERTY_SORT,
      PROPERTY_SORT_CUSTOM_ALPHA,
      "toggleRestriction",
    ]);
    const original = (this as any).setProperty;
    if (typeof original !== "function" || (this as any).__rgthreePropsHooked) return;
    (this as any).__rgthreePropsHooked = true;
    (this as any).setProperty = (name: string, value: unknown) => {
      const result = original.call(this, name, value);
      if (watched.has(name)) {
        this.scheduleStabilizeWidgets(0);
      }
      return result;
    };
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
    const begin = (this as any).__rgthreeOnGraphToPrompt;
    const end = (this as any).__rgthreeOnGraphToPromptEnd;
    if (begin) rgthree.removeEventListener("graph-to-prompt", begin);
    if (end) rgthree.removeEventListener("graph-to-prompt-end", end);
    const off = (this as any).__rgthreeGraphOff;
    if (off) off();
    (this as any).__rgthreeGraphOff = null;
    clearTimeout((this as any).__rgthreeGraphTimer);
    (this as any).__rgthreeGraphTimer = null;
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
    // Unlike the connection-only version, keep refreshing so automatic matching
    // also reacts to nodes added/removed while the controller stays unlinked.
    //
    // No delay: rows are already built synchronously in `configure`, so this is only the catch-up
    // pass for a node added to a live graph. The old 100 ms wait dates from when rows were custom
    // DOM and needed the layout to settle first.
    this.scheduleStabilizeWidgets(0);
  }

  private collectAutomaticNodes() {
    const controllerTypes = new Set<string>([
      NodeTypesString.FAST_MUTER,
      NodeTypesString.FAST_BYPASSER,
      NodeTypesString.FAST_GROUPS_MUTER,
      NodeTypesString.FAST_GROUPS_BYPASSER,
      NodeTypesString.FAST_ACTIONS_BUTTON,
    ]);
    const graphs = [app.graph];
    if (this.properties?.[PROPERTY_SHOW_ALL_GRAPHS] !== false && app.graph.subgraphs?.values) {
      for (const subgraph of app.graph.subgraphs.values()) graphs.push(subgraph);
    }
    const nodes: LGraphNode[] = [];
    for (const graph of graphs) {
      for (const node of graph._nodes) {
        if (node === this || controllerTypes.has(node.type)) continue;
        nodes.push(node);
      }
    }
    return nodes;
  }

  private hasMatchCondition() {
    // Require an explicit filter before enumerating the graph. Listing every node
    // by default would create a huge number of rows.
    const title = String(this.properties?.[PROPERTY_MATCH_TITLE] ?? "").trim();
    const colors = String(this.properties?.[PROPERTY_MATCH_COLORS] ?? "").trim();
    return Boolean(title || colors);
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
    this.buildRowsNow();
    queueMicrotask(() => this.buildRowsNow());
  }

  /** Creates the rows immediately, without waiting for the debounced stabilisation pass. */
  private buildRowsNow(): void {
    if (!this.graph) {
      return;
    }
    this.handleLinkedNodesStabilization(getConnectedInputNodesAndFilterPassThroughs(this));
  }

  private filterAndSortNodes(linkedNodes: LGraphNode[]) {
    let nodes = [...linkedNodes];
    const matchTitle = String(this.properties?.[PROPERTY_MATCH_TITLE] ?? "").trim();
    if (matchTitle) {
      try {
        const regex = new RegExp(matchTitle, "i");
        nodes = nodes.filter((node) => regex.test(node.title));
      } catch (e) {
        console.error(e);
      }
    }

    const filterColors = String(this.properties?.[PROPERTY_MATCH_COLORS] ?? "")
      .split(",")
      .map((c) => c.trim().toLocaleLowerCase())
      .filter(Boolean)
      .map((color) => {
        const palette = (globalThis as any).LGraphCanvas?.node_colors;
        if (palette?.[color]) color = palette[color].color;
        color = color.replace("#", "").toLocaleLowerCase();
        if (color.length === 3) color = color.replace(/(.)(.)(.)/g, "$1$1$2$2$3$3");
        return `#${color}`;
      });
    if (filterColors.length) {
      nodes = nodes.filter((node) => {
        let color = node.color?.replace("#", "").trim().toLocaleLowerCase();
        if (!color) return false;
        if (color.length === 3) color = color.replace(/(.)(.)(.)/g, "$1$1$2$2$3$3");
        return filterColors.includes(`#${color}`);
      });
    }

    const sort = String(this.properties?.[PROPERTY_SORT] ?? "position");
    if (sort === "alphanumeric") {
      nodes.sort((a, b) => a.title.localeCompare(b.title));
    } else if (sort === "position") {
      nodes.sort((a, b) => {
        const aY = Math.floor(a.pos[1] / 30);
        const bY = Math.floor(b.pos[1] / 30);
        return aY === bY ? Math.floor(a.pos[0] / 30) - Math.floor(b.pos[0] / 30) : aY - bY;
      });
    } else if (sort === "custom alphabet") {
      const customAlphaStr = String(this.properties?.[PROPERTY_SORT_CUSTOM_ALPHA] ?? "")
        .replace(/\n/g, "")
        .toLocaleLowerCase()
        .trim();
      const alphabet = customAlphaStr.includes(",")
        ? customAlphaStr.split(",").map((s) => s.trim()).filter(Boolean)
        : [...customAlphaStr];
      if (alphabet.length) {
        nodes.sort((a, b) => {
          const aIndex = alphabet.findIndex((alpha) => a.title.toLocaleLowerCase().startsWith(alpha));
          const bIndex = alphabet.findIndex((alpha) => b.title.toLocaleLowerCase().startsWith(alpha));
          if (aIndex < 0 && bIndex < 0) return a.title.localeCompare(b.title);
          if (aIndex < 0) return 1;
          if (bIndex < 0) return -1;
          return aIndex === bIndex ? a.title.localeCompare(b.title) : aIndex - bIndex;
        });
      }
    }
    return nodes;
  }

  override handleLinkedNodesStabilization(linkedNodes: LGraphNode[]) {
    let changed = false;
    const nodes = this.getTargetNodes(linkedNodes);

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
        widget = createNodeModeToggleRowWidget(node, this, nodeKey);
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
    // Rows changing changes the *height* a node needs, so that is all this adjusts. Passing
    // `computeSize`'s width through here would overwrite the width the user chose — and the
    // platform already persists that width in the node's `size`, so it must be left alone.
    if (changed) {
      const needed = this.computeSize(undefined as any);
      this.setSize([this.size[0], Math.max(this.size[1], needed[1])]);
    }
    this.pendingToggleValues = null;
    this.pendingToggleNamed = null;
    // Re-apply the Nodes 2.0 arrows; the classic canvas draws its own.
    syncNavArrows(this, !!this.properties?.[PROPERTY_SHOW_NAV]);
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
    if (!this.properties?.[PROPERTY_SHOW_NAV]) {
      return false;
    }

    const graphMouse = canvas?.graph_mouse;
    if (!Array.isArray(graphMouse) || graphMouse.length < 2) {
      return false;
    }

    const nodePos = node?.pos ?? [0, 0];
    const pos: [number, number] = [
      graphMouse[0] - nodePos[0],
      graphMouse[1] - nodePos[1],
    ];
    const width = node?.size?.[0] ?? this.size[0];
    const height = (globalThis as any).LiteGraph?.NODE_WIDGET_HEIGHT ?? 20;

    for (const row of this.widgets ?? []) {
      const widget = row as any;
      if (!(widget.nodeKey ?? widget.fastGroupKey)) continue;
      const top = typeof widget.last_y === "number" ? widget.last_y : null;
      if (top == null) continue;
      if (!isOnNavArrow(pos, width, top, height)) continue;
      widget.jumpToTarget?.();
      return true;
    }
    return false;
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
    const base = this.drawWidgets?.bind(this);
    if (!base) {
      return;
    }
    (this as any).drawWidgets = (ctx: CanvasRenderingContext2D, options: any) => {
      base(ctx, options);
      if (!this.properties?.[PROPERTY_SHOW_NAV] || (globalThis as any).LiteGraph?.vueNodesMode) {
        return;
      }
      const width = this.size[0];
      const height = (globalThis as any).LiteGraph?.NODE_WIDGET_HEIGHT ?? 20;
      for (const row of this.widgets ?? []) {
        const widget = row as any;
        if (!(widget.nodeKey ?? widget.fastGroupKey)) continue;
        const top = typeof widget.last_y === "number" ? widget.last_y : null;
        if (top == null) continue;
        drawNavArrow(ctx, widget, width, top, height);
      }
    };
  }


}
