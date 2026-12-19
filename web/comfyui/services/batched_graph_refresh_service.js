import { app } from "../../../scripts/app.js";
import { watchGraphChanges } from "../utils_graph_change.js";
import { graphSubgraphs, onWorkflowGraphChanged } from "../comfy_compat.js";
export class BatchedGraphRefreshService {
    constructor() {
        this.graphSubscriptions = new Map();
        this.runScheduled = false;
        this.scheduleToken = 0;
        this.canvasGraphListenerAttached = false;
    }
    scheduleRun() {
        if (this.runScheduled || !this.hasTargets()) {
            return;
        }
        this.runScheduled = true;
        const token = ++this.scheduleToken;
        queueMicrotask(() => {
            if (token !== this.scheduleToken) {
                return;
            }
            this.runScheduled = false;
            this.run();
        });
    }
    clearScheduledRun() {
        this.scheduleToken++;
        this.runScheduled = false;
    }
    onGraphSwitched() { }
    activeGraphs() {
        const graphs = new Set();
        const root = app.graph;
        if (!root) {
            return graphs;
        }
        graphs.add(root);
        for (const sub of graphSubgraphs(root))
            graphs.add(sub);
        return graphs;
    }
    subscribeGraphChanges() {
        const wanted = this.activeGraphs();
        for (const [graph, off] of [...this.graphSubscriptions]) {
            if (wanted.has(graph))
                continue;
            this.graphSubscriptions.delete(graph);
            this.disposeSubscription(off);
        }
        for (const graph of wanted) {
            if (this.graphSubscriptions.has(graph))
                continue;
            this.graphSubscriptions.set(graph, watchGraphChanges(graph, () => this.scheduleRun()));
        }
    }
    unsubscribeGraphChanges() {
        for (const off of this.graphSubscriptions.values()) {
            this.disposeSubscription(off);
        }
        this.graphSubscriptions.clear();
    }
    disposeSubscription(off) {
        try {
            off();
        }
        catch (e) {
            console.error(e);
        }
    }
    attachGraphSwitchListener() {
        var _a;
        if (this.canvasGraphListenerAttached) {
            return;
        }
        const canvasElement = (_a = app.canvas) === null || _a === void 0 ? void 0 : _a.canvas;
        if (!canvasElement) {
            return;
        }
        canvasElement.addEventListener("litegraph:set-graph", () => {
            this.onGraphSwitched();
            this.subscribeGraphChanges();
            this.scheduleRun();
        });
        onWorkflowGraphChanged(app, () => {
            this.subscribeGraphChanges();
            this.scheduleRun();
        });
        this.canvasGraphListenerAttached = true;
    }
}
