const graphChangeEntries = new Map();
export function watchGraphChanges(graph, listener) {
    if (!graph || typeof graph.change !== "function") {
        return () => { };
    }
    let entry = graphChangeEntries.get(graph);
    if (!entry) {
        const original = graph.change;
        const listeners = new Set();
        const wrapped = function (...args) {
            const result = original.apply(this, args);
            listeners.forEach((cb) => {
                try {
                    cb();
                }
                catch (e) {
                    console.error(e);
                }
            });
            return result;
        };
        entry = { original, wrapped, listeners };
        graphChangeEntries.set(graph, entry);
        try {
            graph.change = wrapped;
            if (graph.change !== wrapped) {
                graphChangeEntries.delete(graph);
                return () => { };
            }
        }
        catch (e) {
            graphChangeEntries.delete(graph);
            console.error(e);
            return () => { };
        }
    }
    entry.listeners.add(listener);
    return () => {
        const current = graphChangeEntries.get(graph);
        if (!current)
            return;
        current.listeners.delete(listener);
        if (!current.listeners.size && graph.change === current.wrapped) {
            try {
                graph.change = current.original;
            }
            catch {
            }
            graphChangeEntries.delete(graph);
        }
    };
}
