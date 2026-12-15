/**
 * Flushes every visual representation of a controller once, after its source state changed.
 *
 * Rows are native widgets, so assigning `widget.value` does not repaint them by itself, and a mode
 * change made from a node's context menu does not go through the controller. Scheduling the
 * repaint here keeps the canvas switches, the Nodes 2.0 DOM switches and the navigation arrows in
 * step without every call site remembering to do it.
 */

import {syncNavArrows} from "./nav_support.js";

const pending = new WeakSet<object>();

export function scheduleControllerSync(controller: any): void {
  if (!controller || pending.has(controller)) {
    return;
  }
  pending.add(controller);

  const flush = () => {
    pending.delete(controller);
    controller.setDirtyCanvas?.(true, true);
    syncNavArrows(controller, !!controller.properties?.["showNav"]);
  };

  if (typeof queueMicrotask === "function") {
    queueMicrotask(flush);
  } else {
    Promise.resolve().then(flush);
  }
}
