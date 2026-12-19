/**
 * `graph.change` is LiteGraph's catch-all hook: it runs for every graph mutation
 * (nodes and groups added or removed, links, moves, resizes, edits). Watching it
 * gives a reliable refresh signal without polling, which matters for controller
 * rows because their filters match live node state that has no dedicated event.
 *
 * One wrapper per graph, shared by all subscribers, removed when the last one
 * leaves. The wrapper is installed at most once even when several nodes watch the
 * same graph.
 */
type GraphChangeEntry = {
  original: (...args: any[]) => any;
  wrapped: (...args: any[]) => any;
  listeners: Set<() => void>;
};

const graphChangeEntries = new Map<any, GraphChangeEntry>();

export function watchGraphChanges(graph: any, listener: () => void): () => void {
  if (!graph || typeof graph.change !== "function") {
    return () => {};
  }
  let entry = graphChangeEntries.get(graph);
  if (!entry) {
    const original = graph.change;
    const listeners = new Set<() => void>();
    const wrapped = function (this: any, ...args: any[]) {
      const result = original.apply(this, args);
      listeners.forEach((cb) => {
        try {
          cb();
        } catch (e) {
          console.error(e);
        }
      });
      return result;
    };
    entry = {original, wrapped, listeners};
    graphChangeEntries.set(graph, entry);
    try {
      graph.change = wrapped;
      if (graph.change !== wrapped) {
        // A frontend build may ignore assignment to graph.change; do not register a dead hook.
        graphChangeEntries.delete(graph);
        return () => {};
      }
    } catch (e) {
      // A frontend build that makes graph.change read-only still works without this hook;
      // the official graphChanged event and explicit refresh paths remain active.
      graphChangeEntries.delete(graph);
      console.error(e);
      return () => {};
    }
  }
  entry.listeners.add(listener);
  return () => {
    const current = graphChangeEntries.get(graph);
    if (!current) return;
    current.listeners.delete(listener);
    if (!current.listeners.size && graph.change === current.wrapped) {
      try {
        graph.change = current.original;
      } catch {
        // Leave the platform wrapper in place if this build no longer permits assignment.
      }
      graphChangeEntries.delete(graph);
    }
  };
}
