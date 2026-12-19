import type {LGraphNode} from "@comfyorg/frontend";
import {applyToggleRestriction, bindRowInputSlot} from "./mode_changer_shared.js";
import {changeModeOfNodes} from "./utils.js";
import {scheduleNavButton} from "./nav_button.js";
import {scheduleControllerSync} from "./controller_sync.js";
import {watchNodeMode} from "./mode_watch.js";

/** A controller row: one ComfyUI toggle widget paired with a BOOLEAN input slot. */
export type NodeModeToggleRowWidget = any;

/** Centres the canvas on `node`, shared by both row implementations. */
export function jumpToNode(controller: any, node: LGraphNode): void {
  const canvas: any = controller.graph?.canvas ?? (globalThis as any).app?.canvas;
  if (!canvas?.centerOnNode) {
    return;
  }
  canvas.centerOnNode(node);
  canvas.setDirty?.(true, true);
}

/**
 * Row label: "Enable <node title>", the wording this controller has always used.
 *
 * Shared by the row factory and the controller's stabilisation pass so the two never fight
 * over the widget's name.
 */
export function formatRowLabel(node: LGraphNode): string {
  return `Enable ${String(node.title ?? "").trim()}`.trim();
}

/**
 * Geometry of the navigation arrow, which shares the row's pill with the switch.
 *
 * One pill holds both controls, with a divider between them — that is what makes the row read
 * as a single control instead of a switch plus a stray glyph.
 */
export const NAV_ARROW = {
  /** Radius of the arrow's clickable circle. */
  hitRadius: 7,
  /**
   * Distance from the node's right edge to the arrow's centre.
   *
   * The arrow sits *on* the switch's knob rather than beside it: it marks the row as jumpable and
   * reads as part of the control. `BooleanWidget` draws the knob at `width - margin * 2`
   * (`width - 30`), so this has to match that to land on the dot instead of overlapping its rim.
   */
  rightOffset: 30,
  /** Inset of the pill from the node's edges; matches the platform's own widget margin. */
  margin: 15,
} as const;

/**
 * Centre (node-local x) of the navigation arrow.
 *
 * The arrow sits just outside the pill's right edge, clear of the switch knob.
 */
export function getNavArrowCenterX(nodeWidth: number): number {
  return nodeWidth - NAV_ARROW.rightOffset;
}

/**
 * Draws just the navigation arrow, at the right edge of a row drawn `width` wide.
 *
 * The pill itself, its switch and its text are left to the platform: drawing them here would
 * mean re-implementing `BooleanWidget`'s geometry and palette, which is how the row ended up
 * looking foreign next to ComfyUI's own controls. Only the arrow is ours, so only the arrow is
 * painted.
 *
 * On the classic canvas this runs from the node's foreground pass. Nodes 2.0 renders rows as
 * DOM and never reaches it, so the arrow there is an element instead (`nav_button.ts`).
 *
 * `ctx` is already translated to the node's origin, so `top` is the row's top edge in
 * node-local coordinates.
 */
export function drawNavArrow(
  ctx: CanvasRenderingContext2D,
  widget: any,
  nodeWidth: number,
  top: number,
  height: number,
): void {
  const lowQuality = (globalThis as any).app?.canvas?.ds?.scale <= 0.5;
  if (lowQuality) {
    return;
  }

  const centerX = getNavArrowCenterX(nodeWidth);
  const centerY = top + height / 2;
  const half = NAV_ARROW.hitRadius * 0.62;
  const head = NAV_ARROW.hitRadius * 0.45;

  // Same colours the platform gives the row's own value text, so the arrow reads as part of the
  // switch: bright when it is on, muted when it is off.
  const color = widget?.value
    ? (widget.text_color ?? "#fff")
    : (widget.secondary_text_color ?? "#999");

  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.75;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(centerX - half, centerY);
  ctx.lineTo(centerX + half, centerY);
  ctx.moveTo(centerX + half - head, centerY - head);
  ctx.lineTo(centerX + half, centerY);
  ctx.lineTo(centerX + half - head, centerY + head);
  ctx.stroke();
  ctx.restore();
}

/**
 * True when `pos` (node-local) falls on the arrow of a row drawn `width` wide at `top`.
 *
 * Mirrors {@link drawNavArrow}'s geometry, so what the user clicks is what they see.
 */
export function isOnNavArrow(pos: [number, number], nodeWidth: number, top: number, height: number): boolean {
  const centerX = getNavArrowCenterX(nodeWidth);
  const centerY = top + height / 2;
  const dx = pos[0] - centerX;
  const dy = pos[1] - centerY;
  return dx * dx + dy * dy <= NAV_ARROW.hitRadius * NAV_ARROW.hitRadius;
}

/**
 * Builds one toggle row for a controlled node.
 *
 * The row is a native ComfyUI `toggle` widget rather than a hand-built DOM element. That
 * matters for more than looks: a native widget is drawn by the platform's own BooleanWidget,
 * and pairing it with a `BOOLEAN` input slot makes the switch a real socket. A real socket
 * can be driven by a link, promoted to a subgraph parameter, and serialised like any other
 * input — none of which a custom DOM widget can do.
 *
 * Widget names are owned by the native widget registry, which makes repeated labels unique.
 * The input slot uses that actual widget name; the readable label lives on `label`.
 */
export function createNodeModeToggleRowWidget(
  targetNode: LGraphNode,
  controller: any,
  nodeKey: string,
  reusableSlot?: any,
  savedValue?: boolean,
  savedName?: string,
): NodeModeToggleRowWidget {
  // The label is display text. The native widget owns its name. Do not rename it on refresh:
  // saved values and promoted inputs are keyed by that name.
  const label = formatRowLabel(targetNode);

  const widget: any = controller.addWidget(
    "toggle",
    savedName ?? label,
    // Native addWidget creates the official widget state. Saved values are only initial seeds for
    // rows that did not exist during configure; once loaded, the target's real mode is authoritative.
    typeof savedValue === "boolean" ? savedValue : targetNode.mode === controller.modeOn,
    (value: boolean) => {
      // User click only; programmatic writes set `.value` directly. Routed through
      // `doModeChange` so the toggle restriction is applied on a click too — calling
      // `changeModeOfNodes` here directly would skip it and let every row switch freely.
      widget.doModeChange(value);
    },
    // Mirrors ComfyUI's own `useBooleanWidget`: only `label_on`/`label_off` from a node
    // definition are passed through, and neither is set here, so both stay undefined and
    // each renderer draws its native appearance.
    {serialize: true},
  );

  if (!widget) {
    return null;
  }
  // Never adopt a refused or already existing widget object. The native registry owns names;
  // the next pass finds this row by its actual name.
  if (!controller.widgets.includes(widget) || widget.type !== "toggle") {
    return null;
  }
  // Native widget names are unique within a node. A reloaded boundary row keeps the saved native
  // name supplied by the factory; the readable label is presentation only.
  if (savedName && widget.label !== label) widget.label = label;

  widget.nodeKey = nodeKey;
  widget.targetNode = targetNode;

  // Bind the input to the name the native widget actually received (duplicate labels get a
  // numeric suffix). A restored legacy slot keeps its saved name and receives the new locator.
  const slot = bindRowInputSlot(controller, widget, label, reusableSlot, nodeKey);

  /** Applies a mode to the controlled node and reflects its actual state on the native view. */
  widget.doModeChange = (force?: boolean, skipOtherNodeCheck?: boolean) => {
    let turnOn = force != null ? Boolean(force) : !Boolean(widget.value);
    turnOn = applyToggleRestriction(controller, widget, turnOn, skipOtherNodeCheck);
    changeModeOfNodes(targetNode, turnOn ? controller.modeOn : controller.modeOff);
    // The target's real mode is authoritative, including when a restriction blocks a toggle.
    controller.actionBridge?.reflect(widget, targetNode.mode === controller.modeOn);
  };

  /** True when a link is driving this switch instead of the user. */
  widget.isDrivenByLink = () => controller.rowIsExternallyLinked(widget);

  /**
   * Centres the canvas on the node this row controls.
   *
   * Reached from the arrow drawn at the row's right edge; see {@link drawNavArrow}.
   */
  widget.jumpToTarget = () => jumpToNode(controller, targetNode);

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
  scheduleNavButton(controller, widget, () => !!controller.properties?.["showNav"]);

  /**
   * Mirrors a mode change made outside this switch — the node's own context menu, or any other
   * code assigning `node.mode` — back onto the row.
   *
   * Without this the row keeps showing whatever it last set, which makes a manually bypassed
   * node look enabled here.
   */
  const unwatchMode = watchNodeMode(targetNode, () => {
    controller.actionBridge?.reflect(widget, targetNode.mode === controller.modeOn);
    scheduleControllerSync(controller);
  });
  const previousOnRemove = widget.onRemove;
  widget.onRemove = () => {
    unwatchMode();
    previousOnRemove?.call(widget);
  };

  widget.onPointerDown = (pointer: any, node: any, canvas: any): boolean => {
    if (!controller.properties?.["showNav"]) {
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
    const width = node?.size?.[0] ?? controller.size[0];
    const height = (globalThis as any).LiteGraph?.NODE_WIDGET_HEIGHT ?? 20;

    if (!isOnNavArrow(pos, width, widget.last_y ?? 0, height)) {
      return false;
    }
    widget.jumpToTarget();
    return true;
  };

  return widget;
}

/**
 * Draws row arrows after the platform has drawn the widgets.
 *
 * The canvas paints a node's widgets *after* `onDrawForeground`, so drawing there would put the
 * arrow under the pill. Wrapping `drawWidgets` is the only place that runs after the widgets are
 * on screen. Nodes 2.0 paints rows as DOM and never reaches this; its arrow is an element instead.
 */
export function installRowArrowOverlay(
  controller: any,
  isRow: (widget: any) => boolean,
  showNav: () => boolean,
): void {
  const base = controller.drawWidgets?.bind(controller);
  if (!base) {
    return;
  }
  controller.drawWidgets = (ctx: CanvasRenderingContext2D, options: any) => {
    base(ctx, options);
    if (!showNav() || (globalThis as any).LiteGraph?.vueNodesMode) {
      return;
    }
    const width = controller.size[0];
    const height = (globalThis as any).LiteGraph?.NODE_WIDGET_HEIGHT ?? 20;
    for (const row of controller.widgets ?? []) {
      if (!isRow(row)) {
        continue;
      }
      const top = typeof row.last_y === "number" ? row.last_y : null;
      if (top == null) {
        continue;
      }
      drawNavArrow(ctx, row, width, top, height);
    }
  };
}

/**
 * Claims a click on a row's arrow before the toggle widget sees it.
 *
 * Returning `true` stops the switch underneath from also toggling. `onPointerDown` is the hook
 * the platform consults before handing the event to the widget's own handler.
 */
export function hitTestRowArrow(
  controller: any,
  node: any,
  canvas: any,
  isRow: (widget: any) => boolean,
  showNav: () => boolean,
): boolean {
  if (!showNav()) {
    return false;
  }
  const graphMouse = canvas?.graph_mouse;
  if (!Array.isArray(graphMouse) || graphMouse.length < 2) {
    return false;
  }
  const nodePos = node?.pos ?? [0, 0];
  const pos: [number, number] = [graphMouse[0] - nodePos[0], graphMouse[1] - nodePos[1]];
  const width = node?.size?.[0] ?? controller.size[0];
  const height = (globalThis as any).LiteGraph?.NODE_WIDGET_HEIGHT ?? 20;
  for (const row of controller.widgets ?? []) {
    if (!isRow(row)) {
      continue;
    }
    const top = typeof row.last_y === "number" ? row.last_y : null;
    if (top == null) {
      continue;
    }
    if (!isOnNavArrow(pos, width, top, height)) {
      continue;
    }
    row.jumpToTarget?.();
    return true;
  }
  return false;
}
