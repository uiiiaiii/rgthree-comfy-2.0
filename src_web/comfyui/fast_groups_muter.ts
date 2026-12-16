import type {
  LGraphNode,
  LGraph as TLGraph,
  LGraphCanvas as TLGraphCanvas,
  Size,
  LGraphGroup,
  Point,
} from "@comfyorg/frontend";

import {app} from "scripts/app.js";
import {RgthreeBaseVirtualNode} from "./base_node.js";
import {rgthree} from "./rgthree.js";
import {NodeTypesString} from "./constants.js";
import {SERVICE as FAST_GROUPS_SERVICE} from "./services/fast_groups_service.js";
import { changeModeOfNodes, getGroupNodes, isDrivenByExternalLink } from "./utils.js";
import {hitTestRowArrow, installRowArrowOverlay, isOnNavArrow} from "./node_mode_toggle_row.js";
import {scheduleNavButton} from "./nav_button.js";
import {scheduleControllerSync} from "./controller_sync.js";
import {watchObjectProperty} from "./source_watch.js";
import {MATCH_COLORS, SORT_VALUES, TOGGLE_RESTRICTIONS} from "./node_properties.js";
import {watchNodeMode} from "./mode_watch.js";
import {SubgraphPromotionBridge} from "./subgraph_promoted_controls.js";
import {
  PROPERTY_MATCH_COLORS,
  PROPERTY_MATCH_TITLE,
  PROPERTY_SHOW_ALL_GRAPHS,
  PROPERTY_SHOW_NAV,
  PROPERTY_SORT,
  PROPERTY_SORT_CUSTOM_ALPHA,
  PROPERTY_TOGGLE_RESTRICTION as PROPERTY_RESTRICTION,
  applyToggleRestriction,
  filterByTitleAndColor,
  hookControllerProperties,
  normalizeColorList,
  planRowInputSlots,
  sortByProperty,
} from "./mode_changer_shared.js";
function getFastGroupKey(group: LGraphGroup) {
  const graphId = group.graph?.id ?? app.graph.id;
  return `${graphId}:${(group as any).id ?? group.title}`;
}

/**
 * Fast Muter implementation that looks for groups in the workflow and adds toggles to mute them.
 */
export abstract class BaseFastGroupsModeChanger extends RgthreeBaseVirtualNode {
  static override type = NodeTypesString.FAST_GROUPS_MUTER;
  static override title = NodeTypesString.FAST_GROUPS_MUTER;

  static override exposedActions = ["Mute all", "Enable all", "Toggle all"];

  readonly modeOn: number = LiteGraph.ALWAYS;
  readonly modeOff: number = LiteGraph.NEVER;


  // We don't need to serizalize since we'll just be checking group data on startup anyway
  override serialize_widgets = false;

  protected helpActions = "mute and unmute";

  /** Groups whose color/title changes should rebuild the filtered rows. */
  private groupSourceWatchers = new Map<LGraphGroup, () => void>();

  private readonly subgraphBridge = new SubgraphPromotionBridge(
    this,
    (widget) => !!widget?.fastGroupKey,
  );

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
  static "@sort" = {
    type: "combo",
    values: SORT_VALUES,
  };
  static "@customSortAlphabet" = {type: "string"};

  // 🤮 Can't define property types as override any longer.
  // override properties!: RgthreeBaseVirtualNode["properties"] & {
  //   [PROPERTY_MATCH_COLORS]: string;
  //   [PROPERTY_MATCH_TITLE]: string;
  //   [PROPERTY_SHOW_NAV]: boolean;
  //   [PROPERTY_SHOW_ALL_GRAPHS]: boolean;
  //   [PROPERTY_SORT]: string;
  //   [PROPERTY_SORT_CUSTOM_ALPHA]: string;
  //   [PROPERTY_RESTRICTION]: string;
  // };

  static "@toggleRestriction" = {
    type: "combo",
    values: TOGGLE_RESTRICTIONS,
  };

  constructor(title = FastGroupsMuter.title) {
    super(title);
    this.installArrowOverlay();
    this.properties[PROPERTY_MATCH_COLORS] = "none";
    this.properties[PROPERTY_MATCH_TITLE] = "";
    this.properties[PROPERTY_SHOW_NAV] = true;
    this.properties[PROPERTY_SHOW_ALL_GRAPHS] = true;
    this.properties[PROPERTY_SORT] = "position";
    this.properties[PROPERTY_SORT_CUSTOM_ALPHA] = "";
    this.properties[PROPERTY_RESTRICTION] = "default";
  }

  override onConstructed(): boolean {
    this.addOutput("OPT_CONNECTION", "*");
    this.hookPropertyChanges();
    return super.onConstructed();
  }

  /**
   * Re-render as soon as a relevant property changes. The properties panel writes
   * through `setProperty`; a plain `properties.x = y` assignment fires nothing in
   * this LiteGraph build, so that method is wrapped here.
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
        PROPERTY_RESTRICTION,
      ]),
      () => FAST_GROUPS_SERVICE.refreshNow(),
    );
  }

  override configure(info: any): void {
    super.configure(info);
    // Normalize older "no filter" spellings (`""`, `None`) to the explicit `none` value so both
    // the classic properties panel and the Nodes 2.0 dialog show a single option.
    const colors = String(this.properties?.[PROPERTY_MATCH_COLORS] ?? "").trim();
    if (!colors || colors.toLowerCase() === "none") {
      this.properties[PROPERTY_MATCH_COLORS] = "none";
    }
    // Same reasoning as the per-node controller: build before first paint, and again in a
    // microtask so groups added later in the same synchronous load are picked up too.
    // The synchronous pass must not prune: groups in the root graph are only added after
    // subgraphs are configured, so pruning here would delete linked row slots.
    this.refreshWidgets(false);
    queueMicrotask(() => this.refreshWidgets());
  }

  override onAdded(graph: TLGraph): void {
    FAST_GROUPS_SERVICE.addFastGroupNode(this);
    this.subgraphBridge.hook(graph);
  }

  override onRemoved(): void {
    for (const unwatch of this.groupSourceWatchers.values()) {
      unwatch();
    }
    this.groupSourceWatchers.clear();
    this.subgraphBridge.dispose();
    FAST_GROUPS_SERVICE.removeFastGroupNode(this);
  }

  /**
   * Watches every group the filters read, including ones currently filtered out, so a color or
   * title change brings a row back (or removes it) without waiting for another interaction.
   */
  private watchGroupSources(groups: LGraphGroup[]) {
    const keep = new Set(groups);
    for (const [group, unwatch] of this.groupSourceWatchers) {
      if (!keep.has(group)) {
        unwatch();
        this.groupSourceWatchers.delete(group);
      }
    }
    for (const group of groups) {
      if (this.groupSourceWatchers.has(group)) {
        continue;
      }
      const unwatchColor = watchObjectProperty(group, "color", () => {
        FAST_GROUPS_SERVICE.refreshNow();
      });
      const unwatchTitle = watchObjectProperty(group, "title", () => {
        FAST_GROUPS_SERVICE.refreshNow();
      });
      this.groupSourceWatchers.set(group, () => {
        unwatchColor();
        unwatchTitle();
      });
    }
  }

  refreshWidgets(prune = true) {
    let sort = this.getPropString(PROPERTY_SORT, '') || "position";
    let customAlpha = "";
    if (sort === "custom alphabet") {
      customAlpha = this.getPropString(PROPERTY_SORT_CUSTOM_ALPHA, '').replace(/\n/g, "");
      const hasAlpha = customAlpha.includes(",")
        ? customAlpha.split(",").some((entry) => entry.trim())
        : customAlpha.trim();
      if (!hasAlpha) {
        sort = "alphanumeric";
        customAlpha = "";
      }
    }

    const root = (this.graph as any)?.rootGraph ?? app.graph;
    let groups = [...FAST_GROUPS_SERVICE.getGroups(sort, root)];
    this.watchGroupSources(groups);
    // The service returns pre-sorted groups for alphanumeric and position; only the custom
    // alphabet has to be applied here.
    if (sort === "custom alphabet") {
      groups = sortByProperty(
        groups,
        sort,
        customAlpha,
        (group) => group.title,
        (group) => group._pos as [number, number],
      );
    }

    const filterColors = normalizeColorList(
      (this.properties?.[PROPERTY_MATCH_COLORS] as string) ?? "",
      (color) => LGraphCanvas.node_colors[color]?.groupcolor,
    );
    const matchTitle = this.getPropString(PROPERTY_MATCH_TITLE, '').trim();
    const showAllGraphs = this.properties?.[PROPERTY_SHOW_ALL_GRAPHS];
    const currentGraph = app.canvas.getCurrentGraph() ?? this.graph ?? root;
    const visibleGroups = filterByTitleAndColor(
      groups,
      matchTitle,
      filterColors,
      (group) => group.title,
      (group) => group.color,
    ).filter((group) => showAllGraphs || group.graph === currentGraph);

    // Go over the groups
    const plannedSlots = planRowInputSlots(
      this,
      visibleGroups
        .filter((group) => {
          const groupKey = getFastGroupKey(group);
          return !(this.widgets ?? []).some((w: any) => w?.fastGroupKey === groupKey);
        })
        .map((group) => ({
          target: group,
          nodeKey: getFastGroupKey(group),
          identity: (group as any).id ?? group.title,
          label: `Enable ${group.title}`,
        })),
    );

    let index = 0;
    for (const group of visibleGroups) {
      let isDirty = false;
      const widgetLabel = `Enable ${group.title}`;
      const groupKey = getFastGroupKey(group);
      let widget = this.widgets.find(
        (w) => (w as FastGroupsToggleRowWidget).fastGroupKey === groupKey,
      ) as FastGroupsToggleRowWidget;
      if (!widget) {
        widget = createFastGroupsToggleRowWidget(group, this, groupKey, plannedSlots.get(group));
        // Only the height changes when a row is added; see the node controller for why the
        // width must be left to the user and the platform's persisted `size`.
        const needed = this.computeSize();
        this.setSize([this.size[0], Math.max(this.size[1], needed[1])]);
        isDirty = true;
      }
      widget.group = group;
      if (widget.name != widgetLabel) {
        widget.name = widgetLabel;
        isDirty = true;
      }
      if (
        group.rgthree_hasAnyActiveNode != null &&
        widget.value != group.rgthree_hasAnyActiveNode
      ) {
        // A linked row is driven by its upstream value, so mirroring the group's state
        // into it would fight the link. Local rows keep tracking the group.
        if (!widget.isDrivenByLink?.()) {
          widget.value = group.rgthree_hasAnyActiveNode;
        }
        isDirty = true;
      }
      if (this.widgets[index] !== widget) {
        const oldIndex = this.widgets.findIndex((w) => w === widget);
        this.widgets.splice(index, 0, this.widgets.splice(oldIndex, 1)[0]!);
        isDirty = true;
      }
      // Native widgets repaint themselves; nothing to touch here.
      if (isDirty) {
        this.setDirtyCanvas(true, false);
      }
      index++;
    }

    if (prune) {
      // Remove everything past the rows we just kept. `index` must not advance here:
      // each removal shifts the array left, so a post-increment would skip entries.
      while ((this.widgets || [])[index]) {
        this.removeWidget(index);
      }

      // Drop BOOLEAN slots whose row is gone, mirroring the per-node controller. A slot restored by
      // configure() would otherwise outlive its row and keep a promoted input attached to a switch
      // that no longer exists.
      if (this.inputs) {
        for (let i = this.inputs.length - 1; i >= 0; i--) {
          const input = this.inputs[i] as any;
          const isRowSlot = (this.widgets ?? []).some((w: any) => w.inputSlot === input);
          if (!isRowSlot && input.type === "BOOLEAN") {
            this.removeInput(i);
          }
        }
      }
    }

    // Re-apply the Nodes 2.0 arrows; the classic canvas draws its own.
    // Rows built after the graph's link pass still need their official connection-suppressed state
    // recomputed, then any host interface bindings repaired.
    (this as any).updateComputedDisabled?.();
    this.subgraphBridge.refreshHostBindings();
    this.subgraphBridge.bindRows();
    scheduleControllerSync(this);
  }

  /**
   * Mirrors a row's value into its promoted hosts after the group's state changed from inside.
   * Called from the row and from the group-member watcher, so a manually muted or bypassed
   * member is reflected on the subgraph node and its IO panel as well.
   */
  syncPromotedWidgetsFromSource(sourceWidget: any): void {
    this.subgraphBridge.syncFromRow(sourceWidget);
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

  /** Reports only the space the content needs; see `BaseAnyInputConnectedNode.computeSize`. */
  override computeSize(out?: Point) {
    return super.computeSize(out) as [number, number];
  }

  override async handleAction(action: string) {
    if (action === "Mute all" || action === "Bypass all") {
      const alwaysOne = this.properties?.[PROPERTY_RESTRICTION] === "always one";
      for (const [index, widget] of this.widgets.entries()) {
        (widget as any)?.doModeChange?.(alwaysOne && !index ? true : false, true);
      }
    } else if (action === "Enable all") {
      const onlyOne = this.getPropString(PROPERTY_RESTRICTION,'').includes(" one");
      for (const [index, widget] of this.widgets.entries()) {
        (widget as any)?.doModeChange?.(onlyOne && index > 0 ? false : true, true);
      }
    } else if (action === "Toggle all") {
      const onlyOne = this.getPropString(PROPERTY_RESTRICTION,'').includes(" one");
      let foundOne = false;
      for (const [index, widget] of this.widgets.entries()) {
        // If you have only one, then we'll stop at the first.
        let newValue: boolean = onlyOne && foundOne ? false : !(widget as any).value;
        foundOne = foundOne || newValue;
        (widget as any)?.doModeChange?.(newValue, true);
      }
      // And if you have always one, then we'll flip the last
      if (!foundOne && this.properties?.[PROPERTY_RESTRICTION] === "always one") {
        (this.widgets[this.widgets.length - 1] as any)?.doModeChange?.(true, true);
      }
    }
  }

  override getHelp() {
    return `
      <p>The ${this.type!.replace(
        "(rgthree)",
        "",
      )} is an input-less node that automatically collects all groups in your current
      workflow and allows you to quickly ${this.helpActions} all nodes within the group.</p>
      <ul>
        <li>
          <p>
            <strong>Properties.</strong> You can change the following properties (by right-clicking
            on the node, and select "Properties" or "Properties Panel" from the menu):
          </p>
          <ul>
            <li><p>
              <code>${PROPERTY_MATCH_COLORS}</code> - Only add groups that match the provided
              colors. Can be ComfyUI colors (red, pale_blue) or hex codes (#a4d399). Multiple can be
              added, comma delimited.
            </p></li>
            <li><p>
              <code>${PROPERTY_MATCH_TITLE}</code> - Filter the list of toggles by title match
              (string match, or regular expression).
            </p></li>
            <li><p>
              <code>${PROPERTY_SHOW_NAV}</code> - Add / remove a quick navigation arrow to take you
              to the group. <i>(default: true)</i>
            </p></li>
            <li><p>
              <code>${PROPERTY_SHOW_ALL_GRAPHS}</code> - Show groups from all [sub]graphs in the
              workflow. <i>(default: true)</i>
            </p></li>
            <li><p>
              <code>${PROPERTY_SORT}</code> - Sort the toggles' order by "alphanumeric", graph
              "position", or "custom alphabet". <i>(default: "position")</i>
            </p></li>
            <li>
              <p>
                <code>${PROPERTY_SORT_CUSTOM_ALPHA}</code> - When the
                <code>${PROPERTY_SORT}</code> property is "custom alphabet" you can define the
                alphabet to use here, which will match the <i>beginning</i> of each group name and
                sort against it. If group titles do not match any custom alphabet entry, then they
                will be put after groups that do, ordered alphanumerically.
              </p>
              <p>
                This can be a list of single characters, like "zyxw..." or comma delimited strings
                for more control, like "sdxl,pro,sd,n,p".
              </p>
              <p>
                Note, when two group title match the same custom alphabet entry, the <i>normal
                alphanumeric alphabet</i> breaks the tie. For instance, a custom alphabet of
                "e,s,d" will order groups names like "SDXL, SEGS, Detailer" eventhough the custom
                alphabet has an "e" before "d" (where one may expect "SE" to be before "SD").
              </p>
              <p>
                To have "SEGS" appear before "SDXL" you can use longer strings. For instance, the
                custom alphabet value of "se,s,f" would work here.
              </p>
            </li>
            <li><p>
              <code>${PROPERTY_RESTRICTION}</code> - Optionally, attempt to restrict the number of
              widgets that can be enabled to a maximum of one, or always one.
              </p>
              <p><em><strong>Note:</strong> If using "max one" or "always one" then this is only
              enforced when clicking a toggle on this node; if nodes within groups are changed
              outside of the initial toggle click, then these restriction will not be enforced, and
              could result in a state where more than one toggle is enabled. This could also happen
              if nodes are overlapped with multiple groups.
            </p></li>

          </ul>
        </li>
      </ul>`;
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

/**
 * Fast Bypasser implementation that looks for groups in the workflow and adds toggles to mute them.
 */
export class FastGroupsMuter extends BaseFastGroupsModeChanger {
  static override type = NodeTypesString.FAST_GROUPS_MUTER;
  static override title = NodeTypesString.FAST_GROUPS_MUTER;
  override comfyClass = NodeTypesString.FAST_GROUPS_MUTER;

  static override exposedActions = ["Bypass all", "Enable all", "Toggle all"];

  protected override helpActions = "mute and unmute";

  override readonly modeOn: number = LiteGraph.ALWAYS;
  override readonly modeOff: number = LiteGraph.NEVER;

  constructor(title = FastGroupsMuter.title) {
    super(title);
    this.onConstructed();
  }
}

/**
 * The PowerLoraLoaderHeaderWidget that renders a toggle all switch, as well as some title info
 * (more necessary for the double model & clip strengths to label them).
 */
type FastGroupsToggleRowWidget = any;

/**
 * Centres the canvas on `group`.
 *
 * A row stands for a whole group rather than one node, so there is no single node to jump to;
 * centring on the group's bounding box is the equivalent move. Shared by the DOM row and the
 * classic canvas row.
 */
function jumpToGroup(node: any, group: LGraphGroup | undefined): void {
  const canvas: any = node?.graph?.canvas ?? (globalThis as any).app?.canvas;
  const bounds = group?._bounding as unknown as number[] | undefined;
  if (!canvas?.ds || !bounds || bounds.length < 4) {
    return;
  }

  const [x, y, width, height] = bounds as number[];
  if (![x, y, width, height].every((n) => Number.isFinite(n))) {
    return;
  }

  const scale = canvas.ds.scale ?? 1;
  canvas.ds.offset = [
    canvas.canvas.width / (2 * scale) - (x! + width! / 2),
    canvas.canvas.height / (2 * scale) - (y! + height! / 2),
  ];
  canvas.setDirty?.(true, true);
}

function createFastGroupsToggleRowWidget(
  group: LGraphGroup,
  node: BaseFastGroupsModeChanger,
  fastGroupKey: string,
  reusableSlot?: any,
): FastGroupsToggleRowWidget {  // Native `toggle` widget: ComfyUI's own BooleanWidget draws it, and pairing it with a
  // BOOLEAN input slot makes the switch a real socket — linkable, and promotable to a
  // subgraph parameter. A hand-built DOM row can do neither.
  const label = `Enable ${group.title}`;

  const widget: any = node.addWidget(
    "toggle",
    label,
    group.rgthree_hasAnyActiveNode ?? false,
    (value: boolean) => {
      // User click only; programmatic writes set `.value` directly.
      widget.doModeChange(value);
    },
    // Mirrors ComfyUI's own `useBooleanWidget`: no label_on/label_off, so each renderer
    // draws its native appearance.
    {serialize: false},
  );

  if (!widget) {
    return null;
  }

  widget.fastGroupKey = fastGroupKey;
  widget.group = group;
  // Reuse the slot restored by configure(), exactly like the per-node controller. A promoted
  // subgraph input stays attached to that original slot, so appending a duplicate would leave
  // the host switch bound to a row the platform no longer sees. The controller pre-assigns the
  // restored slots; keep the exact-name lookup as fallback for direct callers.
  const slot =
    reusableSlot ??
    node.inputs?.find(
      (input: any) => input?.name === fastGroupKey && input?.type === "BOOLEAN",
    ) ??
    node.addInput(fastGroupKey, "BOOLEAN", {widget, label});
  if (slot) {
    slot.widget = widget;
    slot.label = label;
  }
  widget.inputSlot = slot ?? null;

  /**
   * Applies this row's state to every node in the group, honouring the toggle
   * restriction property. Shared by the click handler and the controller's bulk actions.
   */
  widget.doModeChange = (force?: boolean, skipOtherNodeCheck?: boolean) => {
    widget.group.recomputeInsideNodes();
    const hasAnyActiveNodes = getGroupNodes(widget.group).some(
      (n) => n.mode === LiteGraph.ALWAYS,
    );
    let newValue = force != null ? force : !hasAnyActiveNodes;
    newValue = applyToggleRestriction(node, widget, newValue, skipOtherNodeCheck);
    changeModeOfNodes(
      getGroupNodes(widget.group),
      newValue ? node.modeOn : node.modeOff,
    );
    widget.group.rgthree_hasAnyActiveNode = newValue;
    // Native row; it repaints itself.
    widget.value = newValue;
    // Keep a promoted host / IO panel value in step even when the group was empty and no member
    // mode change fired the watcher.
    node.syncPromotedWidgetsFromSource?.(widget);
  };

  /** True when a link drives this switch instead of the user. */
  widget.isDrivenByLink = () => isDrivenByExternalLink(node, widget.inputSlot);

  /**
   * Centres the canvas on the group this row controls.
   *
   * A row stands for a whole group rather than one node, so there is no single node to jump
   * to; centring on the group's bounding box is the equivalent move.
   */
  widget.jumpToTarget = () => jumpToGroup(node, widget.group as LGraphGroup);

  /**
   * Routes a click on the arrow to the jump, instead of toggling the switch.
   *
   * `onPointerDown` is the only hook the platform consults before it hands the event to the
   * widget's own `onClick`. `mouse` looks like the natural fit but is unreachable here: the
   * platform only falls back to it when `toConcreteWidget` finds no implementation, and a
   * `toggle` always maps to `BooleanWidget`, so that branch never runs for a native row.
   *
   * Returning `true` claims the event, which is what stops the switch from also toggling.
   */
  // Nodes 2.0 renders rows as DOM and needs an element arrow; the classic canvas paints its own.
  scheduleNavButton(node, widget, () => !!node.properties?.[PROPERTY_SHOW_NAV]);

  /**
   * Mirrors mode changes made outside this switch back onto the row.
   *
   * A row stands for a whole group, so every member is watched and the row follows the group's
   * aggregate state: on when any member is active, matching what the switch itself sets.
   */
  const syncFromGroup = () => {
    const active = getGroupNodes(group).some((n) => n.mode === node.modeOn);
    group.rgthree_hasAnyActiveNode = active;
    if (widget.value === active) {
      return;
    }
    widget.value = active;
    // A member was muted/bypassed/restored outside this row; mirror the aggregate onto any
    // promoted host so the subgraph node and IO panel do not keep a stale switch.
    node.syncPromotedWidgetsFromSource?.(widget);
    scheduleControllerSync(node);
  };
  const unwatchMembers: Array<() => void> = [];
  widget.watchGroupMembers = () => {
    for (const member of getGroupNodes(group)) {
      unwatchMembers.push(watchNodeMode(member, syncFromGroup));
    }
  };
  widget.watchGroupMembers();

  // A group can disappear from the graph, which removes its row. Drop the member watchers with
  // it; otherwise every listener keeps firing for a row that is no longer on the canvas.
  const previousOnRemove = widget.onRemove;
  widget.onRemove = () => {
    for (const off of unwatchMembers.splice(0)) {
      off();
    }
    previousOnRemove?.call(widget);
  };

  widget.onPointerDown = (pointer: any, host: any, canvas: any): boolean => {
    if (!node.properties?.[PROPERTY_SHOW_NAV]) {
      return false;
    }

    const graphMouse = canvas?.graph_mouse;
    if (!Array.isArray(graphMouse) || graphMouse.length < 2) {
      return false;
    }

    const nodePos = host?.pos ?? [0, 0];
    const pos: [number, number] = [
      graphMouse[0] - nodePos[0],
      graphMouse[1] - nodePos[1],
    ];
    const width = host?.size?.[0] ?? node.size[0];
    const height = (globalThis as any).LiteGraph?.NODE_WIDGET_HEIGHT ?? 20;

    if (!isOnNavArrow(pos, width, widget.last_y ?? 0, height)) {
      return false;
    }
    widget.jumpToTarget();
    return true;
  };

  return widget;
}

app.registerExtension({
  name: "rgthree.FastGroupsMuter",
  registerCustomNodes() {
    FastGroupsMuter.setUp();
  },
});
