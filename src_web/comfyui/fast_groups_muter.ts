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
import {changeModeOfNodes, getGroupNodes, isDrivenByExternalLink} from "./utils.js";
import {hitTestRowArrow, installRowArrowOverlay, isOnNavArrow} from "./node_mode_toggle_row.js";
import {scheduleNavButton} from "./nav_button.js";
import {scheduleControllerSync} from "./controller_sync.js";
import {watchObjectProperty} from "./source_watch.js";
import {MATCH_COLORS, SORT_VALUES, TOGGLE_RESTRICTIONS} from "./node_properties.js";
import {NodeModeActionBridge} from "./node_mode_action_bridge.js";
import {watchNodeMode} from "./mode_watch.js";
import {
  graphNodes,
  inputBoundToWidget as inputBoundToRowCompat,
  inputMatchesWidget,
  measureUnmeasuredGraphNodes,
  recomputeGroupMembers,
  savedNamedWidgetValues,
  setWidgetProperty,
  syncInputWidgetLocator,
} from "./comfy_compat.js";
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
  bindRowInputSlot,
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


  // Native widgets serialize their own row values; real group member modes stay authoritative.
  override serialize_widgets = true;

  protected helpActions = "mute and unmute";

  /** Groups whose color/title changes should rebuild the filtered rows. */
  private groupSourceWatchers = new Map<LGraphGroup, () => void>();

  /** Temporary load guard: configuration must not reinterpret the mode stored in the file. */
  private restoringWorkflow = false;

  /** One-time saved native row values for rows constructed after configure. Never live state. */
  private savedRowValues: Record<string, boolean> | null = null;
  private savedPositionalValues: boolean[] | null = null;

  /** Official graph-lifecycle listener for nodes/groups added after load; removed on detach. */
  private graphLifecycle: AbortController | null = null;

  /**
   * True between `onAdded` and the end of the synchronous configure pass that added this
   * controller. Native graph loading adds a node before calling its `configure()` and adds
   * groups only after every node is configured. Refreshing from `node:added` in that window
   * would build rows from the previous root graph (for example during Convert to Subgraph)
   * before native configure restores the saved slots.
   */
  private awaitingConfiguration = false;

  readonly actionBridge = new NodeModeActionBridge(this, (widget) =>
    widget?.fastGroupKey ? (value: boolean) => widget.doModeChange?.(value) : null,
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
    this.restoringWorkflow = true;
    try {
      super.configure(info);
      const colors = String(this.properties?.[PROPERTY_MATCH_COLORS] ?? "").trim();
      if (!colors || colors.toLowerCase() === "none") {
        this.properties[PROPERTY_MATCH_COLORS] = "none";
      }
      // Native configure could only restore widgets that already existed. Keep its saved row values
      // until the native widget factory creates those rows, then reconcile with actual members.
      this.savedRowValues = savedNamedWidgetValues(info);
      this.savedPositionalValues = Array.isArray(info?.widgets_values)
        ? info.widgets_values.filter((value: unknown) => typeof value === "boolean")
        : null;
      this.refreshWidgets(false);
    } finally {
      this.restoringWorkflow = false;
    }
  }

  override onAdded(graph: TLGraph): void {
    this.awaitingConfiguration = true;
    // Let native configure (if this add is part of a graph load or subgraph conversion) run
    // first. Live additions have no configure call and simply refresh on this microtask.
    queueMicrotask(() => {
      this.awaitingConfiguration = false;
      if (this.graph && !this.removed) this.refreshWidgets();
    });
    FAST_GROUPS_SERVICE.addFastGroupNode(this);
    this.actionBridge.hook(graph);
    this.graphLifecycle?.abort();
    this.graphLifecycle = new AbortController();
    const {signal} = this.graphLifecycle;
    // Groups are configured after nodes in a workflow load. Refresh only when the official
    // lifecycle says their membership is ready, not on a guessed timer or our own geometry pass.
    graph.events.addEventListener("configured", () => {
      if (this.graph && !this.removed && !this.awaitingConfiguration) this.refreshWidgets();
    }, {signal});
    graph.events.addEventListener("node:added", () => {
      if (this.graph && !this.removed && !this.awaitingConfiguration) this.refreshWidgets();
    }, {signal});
    this.updateComputedDisabled();
    this.actionBridge.bindRows();
  }

  override onRemoved(graph?: any): void {
    this.graphLifecycle?.abort();
    this.graphLifecycle = null;
    for (const unwatch of this.groupSourceWatchers.values()) unwatch();
    this.groupSourceWatchers.clear();
    for (const row of [...this.memberWatchers.keys()]) this.unwatchGroupMembers(row);
    this.actionBridge.dispose();
    FAST_GROUPS_SERVICE.removeFastGroupNode(this);
    super.onRemoved();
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
      if (this.groupSourceWatchers.has(group)) continue;
      // Native LiteGraph groups use plain fields; ComfyUI's reactive group properties are
      // accessors. Watch the source accessor first, falling back to the field setter.
      const unwatchTitle = watchObjectProperty(group, "title", () => this.requestRefresh());
      const unwatchColor = watchObjectProperty(group, "color", () => this.requestRefresh());
      this.groupSourceWatchers.set(group, () => {
        unwatchTitle();
        unwatchColor();
      });
    }
  }

  private requestRefresh(): void {
    if (this.graph && !this.restoringWorkflow) FAST_GROUPS_SERVICE.refreshNow();
  }

  /** Per-row watchers for the actual members; nothing is stored on the graph's group objects. */
  private readonly memberWatchers = new Map<
    FastGroupsToggleRowWidget,
    Map<LGraphNode, () => void>
  >();

  /** Reconciles a native row from the current real members' modes, never the reverse. */
  private syncRow(row: FastGroupsToggleRowWidget): void {
    if (!row?.group || row.isDrivenByLink?.() || this.restoringWorkflow) return;
    const active = getGroupNodes(row.group).some((member) => member.mode === this.modeOn);
    if (Boolean(row.value) !== active) this.actionBridge.reflect(row, active);
  }

  watchGroupMembers(row: FastGroupsToggleRowWidget): void {
    let watched = this.memberWatchers.get(row);
    if (!watched) {
      watched = new Map();
      this.memberWatchers.set(row, watched);
    }
    const members = new Set(getGroupNodes(row.group));
    for (const [member, off] of watched) {
      if (members.has(member)) continue;
      off();
      watched.delete(member);
    }
    for (const member of members) {
      if (watched.has(member)) continue;
      watched.set(member as LGraphNode, watchNodeMode(member as LGraphNode, () => this.syncRow(row)));
    }
  }

  unwatchGroupMembers(row: FastGroupsToggleRowWidget): void {
    const watched = this.memberWatchers.get(row);
    if (!watched) return;
    for (const off of watched.values()) off();
    this.memberWatchers.delete(row);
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
    // A workflow may store a controller before the groups it controls. Resolve the node from
    // the live root graph while configuring; the instance's graph is attached after configure.
    const controller = this.graph ? this : (root?.getNodeById?.(this.id) ?? this);
    const ownGraph = (controller as any).graph ?? root;
    // Fast Groups intentionally shows groups across the workflow: root groups plus groups in
    // every subgraph definition. The controller's own graph is used only for the showAllGraphs
    // filter and for measuring member geometry when a row belongs to another graph.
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
    const visibleGroups = filterByTitleAndColor(
      groups,
      matchTitle,
      filterColors,
      (group) => group.title,
      (group) => group.color,
    ).filter((group) => showAllGraphs || group.graph === ownGraph);

    // Rows already attached to a widget keep that widget (including its native unique name).
    // Only existing, still-unbound BOOLEAN inputs are candidates for restoring a legacy row.
    const groupsNeedingRows = visibleGroups.filter((group) => {
      const groupKey = getFastGroupKey(group);
      return !controller.widgets.some((w: any) => w?.fastGroupKey === groupKey);
    });
    const plannedSlots = planRowInputSlots(
      controller,
      groupsNeedingRows.map((group) => ({
        target: group,
        nodeKey: getFastGroupKey(group),
        identity: (group as any).id ?? group.title,
        label: `Enable ${group.title}`,
      })),
    );

    // Native configure creates rows only for saved widget values, using the names stored with
    // them. The stored widget name is the row's identity here. If the saved widget name carries
    // an old key or a #1 suffix, match it to the real group by the native BOOLEAN input locator
    // instead of creating a second row for the same group. This is how a stale saved row
    // (Enable Group pointing at a removed group) is recovered without duplicating slots.
    if (this.restoringWorkflow) {
      for (const widget of [...(controller.widgets ?? [])]) {
        if (!widget || widget.fastGroupKey) continue;
        const input = (controller.inputs ?? []).find(
          (candidate: any) => candidate?.type === "BOOLEAN" && this.inputMatchesRow(controller, candidate, widget),
        );
        const label = String(widget.label ?? widget.name ?? "");
        const exact = groups.find((candidate) => getFastGroupKey(candidate) === label);
        const byLabel = groups.find(
          (candidate) => label === `Enable ${candidate.title}` || label === `启用 ${candidate.title}`,
        );
        const suffixNumber = /\(#\d+\)$/.exec(label)?.[1] ?? /#\d+$/.exec(label)?.[0];
        const bySuffix = suffixNumber
          ? groups.find((candidate) => `Enable ${candidate.title}${suffixNumber}` === label)
          : undefined;
        const byInputName = input
          ? groups.find((candidate) => getFastGroupKey(candidate) === String(input.name ?? ""))
          : undefined;
        const group = exact ?? bySuffix ?? byLabel ?? byInputName;
        if (!group) continue;
        const key = getFastGroupKey(group);
        widget.fastGroupKey = key;
        widget.group = group;
        widget.name = `Enable ${group.title}`;
        if (input) {
          if (!input.widget) input.widget = {name: widget.name};
          input.widget.name = widget.name;
          input.label = widget.label = `Enable ${group.title}`;
        }
      }
    }

    let index = 0;
    for (const group of visibleGroups) {
      let isDirty = false;
      const widgetLabel = `Enable ${group.title}`;
      const groupKey = getFastGroupKey(group);
      let widget = controller.widgets.find(
        (w: any) => w.fastGroupKey === groupKey,
      ) as FastGroupsToggleRowWidget;
      if (!widget) {
        const saved = this.savedRowValues?.[widgetLabel];
        const initialValue = typeof saved === "boolean" ? saved : this.savedPositionalValues?.[index];
        widget = createFastGroupsToggleRowWidget(
          group,
          controller,
          groupKey,
          plannedSlots.get(group),
          typeof initialValue === "boolean" ? initialValue : undefined,
        );
        if (!widget) continue;
        const needed = controller.computeSize();
        controller.setSize([controller.size[0], Math.max(controller.size[1], needed[1])]);
        isDirty = true;
      }
      widget.group = group;
      // The group's stable identity is its graph id/key, not its title. Update the native widget
      // name through its official setter (which moves the widget-store entry); the slot locator
      // and saved link stay unchanged. Never write a second copy to the store.
      if (widget.name !== widgetLabel) {
        const boundInput = (controller.inputs ?? []).find((candidate: any) =>
          inputMatchesWidget(candidate, widget),
        );
        widget.name = widgetLabel;
        if (boundInput) {
          // The slot name is the stable target key. Only refresh its native widget locator and
          // visible label so native cleanup still finds the renamed row. Never overwrite a
          // user-visible interface label (or the controller's own translated label) here.
          boundInput.widget ??= {name: widget.name};
          syncInputWidgetLocator(boundInput, widget);
          if (!boundInput.label || /^[0-9a-f-]{36}:[^:]+$/i.test(String(boundInput.label))) {
            boundInput.label = widgetLabel;
          }
        }
        isDirty = true;
      }
      if (widget.label !== widgetLabel) {
        if (setWidgetProperty(widget, "label", widgetLabel)) isDirty = true;
      }
      // Official groups compute membership from the nodes' measured bounding rects. A subgraph
      // definition is not drawn until the user enters it, so its freshly configured nodes have
      // never been measured (boundingRect is still [0,0,0,0]) even though pos/size are restored.
      // Measure those nodes through the platform layout hook before asking the group to recompute,
      // otherwise a root-graph click on a promoted switch sees an empty group and does nothing.
      const membershipGraph = (group as any).graph ?? controller.graph;
      measureUnmeasuredGraphNodes(membershipGraph, controller);
      recomputeGroupMembers(group);
      // A group's title may change in place. Update native identity and rebuild watchers from
      // the live official membership; saved values never override actual members after load.
      controller.watchGroupMembers(widget);
      if (widget.label !== widgetLabel) widget.label = widgetLabel;
      this.actionBridge.bindRows();
      if (!this.restoringWorkflow) controller.syncRow(widget);
      if (controller.widgets[index] !== widget) {
        const oldIndex = controller.widgets.findIndex((w: any) => w === widget);
        controller.widgets.splice(index, 0, controller.widgets.splice(oldIndex, 1)[0]!);
      }
      // Native widgets repaint themselves; nothing to touch here.
      if (isDirty) {
        controller.setDirtyCanvas(true, false);
      }
      index++;
    }

    // While a subgraph definition is being configured its parent host does not exist yet. The
    // configure pass is guarded by restoringWorkflow; once the workflow is live, a controller
    // inside a subgraph must prune removed groups just like a root-graph controller.
    if (prune && !this.restoringWorkflow) {
      this.savedRowValues = null;
      this.savedPositionalValues = null;
      // Remove everything past the rows we just kept. `index` must not advance here:
      // each removal shifts the array left, so a post-increment would skip entries.
      while (controller.widgets[index]) {
        controller.removeWidget(index);
      }

      // A remaining unbound BOOLEAN input no longer belongs to any row.
      for (let i = controller.inputs.length - 1; i >= 0; i--) {
        const input = controller.inputs[i] as any;
        if (input.type === "BOOLEAN" && !this.inputBoundToRow(controller, input)) {
          controller.removeInput(i);
        }
      }
    }

    // Official widgets supply the linked-row presentation; renew only the action entry points.
    controller.updateComputedDisabled();
    this.actionBridge.bindRows();
    scheduleControllerSync(controller);
  }

  private inputMatchesRow(controller: BaseFastGroupsModeChanger, input: any, row: any): boolean {
    return (
      inputMatchesWidget(input, row) ||
      (!!row?.fastGroupKey && input?.name === row.fastGroupKey)
    );
  }

  private inputBoundToRow(controller: BaseFastGroupsModeChanger, input: any): boolean {
    return controller.widgets.some((row: any) => inputBoundToRowCompat(input, row));
  }

  override removeWidget(widget: any): void {
    const row = typeof widget === "number" ? this.widgets[widget] : widget;
    if (row) this.unwatchGroupMembers(row);
    if (row && typeof (globalThis as any).LGraphNode?.prototype?.removeWidget === "function") {
      (globalThis as any).LGraphNode.prototype.removeWidget.call(this, row);
    } else {
      super.removeWidget(widget);
    }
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
  savedValue?: boolean,
  savedName?: string,
): FastGroupsToggleRowWidget {
  const label = `Enable ${group.title}`;
  const widget: any = node.addWidget(
    "toggle",
    savedName ?? label,
    // The saved view seeds the native widget only while it is created; actual members win after load.
    typeof savedValue === "boolean"
      ? savedValue
      : getGroupNodes(group).some((member) => member.mode === node.modeOn),
    (value: boolean) => widget.doModeChange(value),
    {serialize: true},
  );
  if (!widget || !node.widgets.includes(widget) || widget.type !== "toggle") return null;
  if (savedName && widget.label !== label) widget.label = label;

  widget.fastGroupKey = fastGroupKey;
  widget.group = group;
  // The native input is the switch's real socket. Promoted subgraph inputs reuse this same slot.
  bindRowInputSlot(node, widget, label, reusableSlot, fastGroupKey);
  widget.jumpToTarget = () => jumpToGroup(node, group);
  widget.isDrivenByLink = () => {
    const input = (node.inputs ?? []).find(
      (candidate: any) => candidate?.type === "BOOLEAN" && candidate?.widget?.name === widget.name,
    );
    return !!input && isDrivenByExternalLink(node as unknown as LGraphNode, input);
  };
  widget.doModeChange = (force?: boolean, skipOtherNodeCheck?: boolean) => {
    // Ask the official group model to refresh its membership from the current canvas geometry.
    recomputeGroupMembers(group);
    const members = getGroupNodes(group);
    node.watchGroupMembers(widget);
    const hasAnyActiveNodes = members.some((member) => member.mode === node.modeOn);
    let newValue = force != null ? Boolean(force) : !hasAnyActiveNodes;
    newValue = applyToggleRestriction(node, widget, newValue, skipOtherNodeCheck);
    // An empty group cannot turn anything on.
    if (!members.length) newValue = false;
    changeModeOfNodes(members, newValue ? node.modeOn : node.modeOff);
    // The real member modes are authoritative, including an empty group or a restriction.
    node.actionBridge.reflect(widget, members.some((member) => member.mode === node.modeOn));
  };

  scheduleNavButton(node, widget, () => !!node.properties?.[PROPERTY_SHOW_NAV]);
  const previousOnRemove = widget.onRemove;
  widget.onRemove = () => {
    node.unwatchGroupMembers(widget);
    previousOnRemove?.call(widget);
  };

  widget.onPointerDown = (pointer: any, host: any, canvas: any): boolean => {
    if (!node.properties?.[PROPERTY_SHOW_NAV]) return false;
    const graphMouse = canvas?.graph_mouse;
    if (!Array.isArray(graphMouse) || graphMouse.length < 2) return false;
    const nodePos = host?.pos ?? [0, 0];
    const pos: [number, number] = [graphMouse[0] - nodePos[0], graphMouse[1] - nodePos[1]];
    const width = host?.size?.[0] ?? node.size[0];
    const height = (globalThis as any).LiteGraph?.NODE_WIDGET_HEIGHT ?? 20;
    if (!isOnNavArrow(pos, width, widget.last_y ?? 0, height)) return false;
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
