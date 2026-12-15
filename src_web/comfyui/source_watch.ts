/**
 * Watches plain properties on graph objects (node/group color, title, ...).
 *
 * `mode` has an accessor that `mode_watch` can borrow, but `color` and `title` are plain fields:
 * assigning them raises no event, and the controllers only re-filter when something else happens
 * to refresh them. This installs an instance accessor once per object/property and notifies the
 * registered listeners, so a color-filtered controller can rebuild its rows immediately.
 */

const watchers = new WeakMap<object, Map<string, Set<() => void>>>();
const observed = new WeakMap<object, Set<string>>();

function findDescriptor(obj: any, prop: string): PropertyDescriptor | null {
  let target = obj;
  for (let depth = 0; depth < 8 && target; depth++) {
    const desc = Object.getOwnPropertyDescriptor(target, prop);
    if (desc) {
      return desc;
    }
    target = Object.getPrototypeOf(target);
  }
  return null;
}

/** Calls `listener` whenever `obj[prop]` is assigned. Returns an unsubscribe function. */
export function watchObjectProperty(
  obj: any,
  prop: string,
  listener: () => void,
): () => void {
  if (!obj) {
    return () => {};
  }

  let props = watchers.get(obj);
  if (!props) {
    props = new Map();
    watchers.set(obj, props);
  }
  let listeners = props.get(prop);
  if (!listeners) {
    listeners = new Set();
    props.set(prop, listeners);
  }
  listeners.add(listener);

  let seen = observed.get(obj);
  if (!seen) {
    seen = new Set();
    observed.set(obj, seen);
  }

  if (!seen.has(prop)) {
    seen.add(prop);
    const desc = findDescriptor(obj, prop);
    if (desc) {
      try {
        if (desc.get && desc.set) {
          Object.defineProperty(obj, prop, {
            configurable: true,
            enumerable: desc.enumerable ?? true,
            get(this: any) {
              return desc.get!.call(this);
            },
            set(this: any, value: unknown) {
              desc.set!.call(this, value);
              for (const cb of watchers.get(this)?.get(prop) ?? []) {
                cb();
              }
            },
          });
        } else {
          let current = obj[prop];
          Object.defineProperty(obj, prop, {
            configurable: true,
            enumerable: desc.enumerable ?? true,
            get(this: any) {
              return current;
            },
            set(this: any, value: unknown) {
              current = value;
              for (const cb of watchers.get(this)?.get(prop) ?? []) {
                cb();
              }
            },
          });
        }
      } catch {
        // Not overridable on this build; the controller keeps its previous filter result.
      }
    }
  }

  return () => {
    watchers.get(obj)?.get(prop)?.delete(listener);
  };
}
