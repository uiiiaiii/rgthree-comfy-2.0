/**
 * Shared row helpers for the controllers.
 *
 * A controller is a node whose widgets are rows, each standing for another node (Fast Muter,
 * Fast Bypasser) or a group (Fast Groups Muter, Fast Groups Bypasser).
 *
 * Rendering is the platform's: both renderers draw their own switch and pill. What is left here
 * is finding the rows, and re-applying the Nodes 2.0 arrow after the renderer rebuilds them.
 */

import type {LGraphNode} from "@comfyorg/frontend";
import {syncNavButton} from "./nav_button.js";

/** Anything that exposes the parts of a controller this module touches. */
type NavController = LGraphNode & {
  widgets?: any[];
  properties?: Record<string, any>;
  graph?: any;
};

/** True for a widget that represents a row rather than a node-level control. */
export function isNavRow(widget: any): boolean {
  return !!(widget?.nodeKey ?? widget?.fastGroupKey);
}

/** Every widget of `controller` that is a row. */
export function getNavRows(controller: NavController): any[] {
  return (controller.widgets ?? []).filter(isNavRow);
}

/** Height of one widget row, in graph units. */
export function getRowHeight(): number {
  return (globalThis as any).LiteGraph?.NODE_WIDGET_HEIGHT ?? 20;
}

/**
 * Re-applies the Nodes 2.0 arrows for every row of `controller`.
 *
 * Nodes 2.0 renders rows as DOM and rebuilds them freely, so the arrow has to be re-installed
 * after each pass. The classic canvas paints its own arrow on the foreground pass and needs
 * nothing here.
 */
export function syncNavArrows(controller: NavController, enabled: boolean): void {
  const apply = () => {
    if (!controller.graph) {
      return;
    }
    for (const row of getNavRows(controller)) {
      syncNavButton(controller, row, enabled);
    }
  };

  apply();
  requestAnimationFrame(apply);
  setTimeout(apply, 120);
}
