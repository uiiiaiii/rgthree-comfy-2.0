/**
 * Keeps controller rows in step with nodes whose mode was changed outside our switches.
 *
 * A row mirrors the mode of the node or group it stands for, but nothing announces that mode
 * changing: the platform's `changeMode` only assigns `this.mode`, and `graph.change` — which the
 * controllers already watch — is not raised for a field write. So a node muted or bypassed from
 * the node's own context menu left its row showing the previous state.
 *
 * The fix is to observe the assignment itself. `mode` is an accessor on `LGraphNode`, so an own
 * accessor on the instance can forward to it while also notifying us. That covers every route —
 * `changeMode()`, the context menu, a direct `node.mode = …` — because they all end in the same
 * assignment.
 */

/** Marks a node as already observed, so the accessor is installed only once. */
const OBSERVED = Symbol("rgthreeModeObserved");

/** Callbacks per node, so several controllers can watch the same node. */
const watchers = new WeakMap<object, Set<() => void>>();

/**
 * Reads `mode` through whichever accessor actually owns it.
 *
 * It lives on `LGraphNode`, not on the concrete node class, so the lookup walks the prototype
 * chain instead of assuming one level.
 */
function findModeAccessor(node: any): PropertyDescriptor | null {
  let proto = Object.getPrototypeOf(node);
  for (let depth = 0; depth < 8 && proto; depth++) {
    const desc = Object.getOwnPropertyDescriptor(proto, "mode");
    if (desc?.get && desc?.set) {
      return desc;
    }
    proto = Object.getPrototypeOf(proto);
  }
  return null;
}

/**
 * Calls `listener` whenever `node`'s mode is assigned.
 *
 * Returns an unsubscribe function. Installing is idempotent per node: the accessor is added once
 * and further callers just join the same watcher set.
 */
export function watchNodeMode(node: any, listener: () => void): () => void {
  if (!node) {
    return () => {};
  }

  let set = watchers.get(node);
  if (!set) {
    set = new Set();
    watchers.set(node, set);
  }
  set.add(listener);

  if (!(node as any)[OBSERVED]) {
    const desc = findModeAccessor(node);
    if (desc) {
      try {
        Object.defineProperty(node, "mode", {
          configurable: true,
          get() {
            return desc.get!.call(this);
          },
          set(value: any) {
            desc.set!.call(this, value);
            // Notify after the value is in place, so a listener reading `node.mode` sees the
            // new state rather than the old one.
            for (const cb of watchers.get(this) ?? []) {
              try {
                cb();
              } catch {
                // A listener that throws must not break the assignment others depend on.
              }
            }
          },
        });
        (node as any)[OBSERVED] = true;
      } catch {
        // Not overridable on this platform build; the row simply keeps its last known value.
      }
    }
  }

  return () => {
    watchers.get(node)?.delete(listener);
  };
}
