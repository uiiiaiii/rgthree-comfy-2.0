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
import { changeModeOfNodes, getGroupNodes } from "./utils.js";
import {syncNavArrows} from "./nav_support.js";
import {drawNavArrow, isOnNavArrow} from "./node_mode_toggle_row.js";
import {scheduleNavButton} from "./nav_button.js";
import {watchNodeMode} from "./mode_watch.js";
const PROPERTY_SORT = "sort";
const PROPERTY_SORT_CUSTOM_ALPHA = "customSortAlphabet";
const PROPERTY_MATCH_COLORS = "matchColors";
const PROPERTY_MATCH_TITLE = "matchTitle";
const PROPERTY_SHOW_NAV = "showNav";
const PROPERTY_SHOW_ALL_GRAPHS = "showAllGraphs";
const PROPERTY_RESTRICTION = "toggleRestriction";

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
  static "@sort" = {
    type: "combo",
    values: ["position", "alphanumeric", "custom alphabet"],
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
    values: ["default", "max one", "always one"],
  };

  constructor(title = FastGroupsMuter.title) {
    super(title);
    this.installArrowOverlay();
    this.properties[PROPERTY_MATCH_COLORS] = "";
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
    const watched = new Set([
      PROPERTY_MATCH_COLORS,
      PROPERTY_MATCH_TITLE,
      PROPERTY_SHOW_NAV,
      PROPERTY_SHOW_ALL_GRAPHS,
      PROPERTY_SORT,
      PROPERTY_SORT_CUSTOM_ALPHA,
      PROPERTY_RESTRICTION,
    ]);
    const original = (this as any).setProperty;
    if (typeof original !== "function" || (this as any).__rgthreePropsHooked) return;
    (this as any).__rgthreePropsHooked = true;
    (this as any).setProperty = (name: string, value: unknown) => {
      const result = original.call(this, name, value);
      if (watched.has(name)) {
        FAST_GROUPS_SERVICE.refreshNow();
      }
      return result;
    };
  }

  override configure(info: any): void {
    super.configure(info);
    // Same reasoning as the per-node controller: build before first paint, and again in a
    // microtask so groups added later in the same synchronous load are picked up too.
    this.refreshWidgets();
    queueMicrotask(() => this.refreshWidgets());
  }

  override onAdded(graph: TLGraph): void {
    FAST_GROUPS_SERVICE.addFastGroupNode(this);
  }

  override onRemoved(): void {
    FAST_GROUPS_SERVICE.removeFastGroupNode(this);
  }

  refreshWidgets() {
    const canvas = app.canvas as TLGraphCanvas;
    let sort = this.getPropString(PROPERTY_SORT, '') || "position";
    let customAlphabet: string[] | null = null;
    if (sort === "custom alphabet") {
      const customAlphaStr = this.getPropString(PROPERTY_SORT_CUSTOM_ALPHA, '').replace(/\n/g, "");
      if (customAlphaStr && customAlphaStr.trim()) {
        customAlphabet = customAlphaStr.includes(",")
          ? customAlphaStr.toLocaleLowerCase().split(",")
          : customAlphaStr.toLocaleLowerCase().trim().split("");
      }
      if (!customAlphabet?.length) {
        sort = "alphanumeric";
        customAlphabet = null;
      }
    }

    const groups = [...FAST_GROUPS_SERVICE.getGroups(sort)];
    // The service will return pre-sorted groups for alphanumeric and position. If this node has a
    // custom sort, then we need to sort it manually.
    if (customAlphabet?.length) {
      groups.sort((a, b) => {
        let aIndex = -1;
        let bIndex = -1;
        // Loop and find indexes. As we're finding multiple, a single for loop is more efficient.
        for (const [index, alpha] of customAlphabet!.entries()) {
          aIndex =
            aIndex < 0 ? (a.title.toLocaleLowerCase().startsWith(alpha) ? index : -1) : aIndex;
          bIndex =
            bIndex < 0 ? (b.title.toLocaleLowerCase().startsWith(alpha) ? index : -1) : bIndex;
          if (aIndex > -1 && bIndex > -1) {
            break;
          }
        }
        // Now compare.
        if (aIndex > -1 && bIndex > -1) {
          const ret = aIndex - bIndex;
          if (ret === 0) {
            return a.title.localeCompare(b.title);
          }
          return ret;
        } else if (aIndex > -1) {
          return -1;
        } else if (bIndex > -1) {
          return 1;
        }
        return a.title.localeCompare(b.title);
      });
    }

    // See if we're filtering by colors, and match against the built-in keywords and actuial hex
    // values.
    let filterColors = (
      (this.properties?.[PROPERTY_MATCH_COLORS] as string)?.split(",") || []
    ).filter((c) => c.trim());
    if (filterColors.length) {
      filterColors = filterColors.map((color) => {
        color = color.trim().toLocaleLowerCase();
        if (LGraphCanvas.node_colors[color]) {
          color = LGraphCanvas.node_colors[color]!.groupcolor;
        }
        color = color.replace("#", "").toLocaleLowerCase();
        if (color.length === 3) {
          color = color.replace(/(.)(.)(.)/, "$1$1$2$2$3$3");
        }
        return `#${color}`;
      });
    }

    // Go over the groups
    let index = 0;
    for (const group of groups) {
      if (filterColors.length) {
        let groupColor = group.color?.replace("#", "").trim().toLocaleLowerCase();
        if (!groupColor) {
          continue;
        }
        if (groupColor.length === 3) {
          groupColor = groupColor.replace(/(.)(.)(.)/, "$1$1$2$2$3$3");
        }
        groupColor = `#${groupColor}`;
        if (!filterColors.includes(groupColor)) {
          continue;
        }
      }
      const matchTitle = this.getPropString(PROPERTY_MATCH_TITLE, '').trim();
      if (matchTitle) {
        try {
          if (!new RegExp(matchTitle, "i").exec(group.title)) {
            continue;
          }
        } catch (e) {
          console.error(e);
          continue;
        }
      }
      const showAllGraphs = this.properties?.[PROPERTY_SHOW_ALL_GRAPHS];
      if (!showAllGraphs && group.graph !== app.canvas.getCurrentGraph()) {
        continue;
      }
      let isDirty = false;
      const widgetLabel = `Enable ${group.title}`;
      const groupKey = getFastGroupKey(group);
      let widget = this.widgets.find(
        (w) => (w as FastGroupsToggleRowWidget).fastGroupKey === groupKey,
      ) as FastGroupsToggleRowWidget;
      if (!widget) {
        widget = createFastGroupsToggleRowWidget(group, this, groupKey);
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

    // Remove everything past the rows we just kept. `index` must not advance here:
    // each removal shifts the array left, so a post-increment would skip entries.
    while ((this.widgets || [])[index]) {
      this.removeWidget(index);
    }

    // Re-apply the Nodes 2.0 arrows; the classic canvas draws its own.
    syncNavArrows(this, !!this.properties?.[PROPERTY_SHOW_NAV]);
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
  widget.inputSlot = node.addInput(fastGroupKey, "BOOLEAN", {widget, label}) ?? null;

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
    if (skipOtherNodeCheck !== true) {
      if (newValue && node.getPropString(PROPERTY_RESTRICTION, "").includes(" one")) {
        for (const other of node.widgets) {
          if (other !== widget && typeof (other as any).doModeChange === "function") {
            (other as any).doModeChange(false, true);
          }
        }
      } else if (!newValue && node.properties?.[PROPERTY_RESTRICTION] === "always one") {
        newValue = node.widgets.every(
          (other) => other === widget || !(other as any).value,
        );
      }
    }
    changeModeOfNodes(
      getGroupNodes(widget.group),
      newValue ? node.modeOn : node.modeOff,
    );
    widget.group.rgthree_hasAnyActiveNode = newValue;
    // Native row; it repaints itself.
    widget.value = newValue;
  };

  /** True when a link drives this switch instead of the user. */
  widget.isDrivenByLink = () => {
    const index = node.inputs?.indexOf(widget.inputSlot);
    if (index == null || index < 0) return false;
    return node.getInputLink?.(index) != null;
  };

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
  };
  widget.watchGroupMembers = () => {
    for (const member of getGroupNodes(group)) {
      watchNodeMode(member, syncFromGroup);
    }
  };
  widget.watchGroupMembers();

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
