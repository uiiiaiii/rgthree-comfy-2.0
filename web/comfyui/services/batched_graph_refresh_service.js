import { app } from "../../../scripts/app.js";
import { watchGraphChanges } from "../utils_graph_change.js";
export class BatchedGraphRefreshService {
    constructor() {
        this.watchedGraphs = new Set();
        this.unsubscribers = [];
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
    subscribeGraphChanges() {
        var _a;
        const addGraph = (graph) => {
            if (!graph || this.watchedGraphs.has(graph))
                return;
            this.watchedGraphs.add(graph);
            this.unsubscribers.push(watchGraphChanges(graph, () => this.scheduleRun()));
        };
        addGraph(app.graph);
        const subgraphs = (_a = app.graph) === null || _a === void 0 ? void 0 : _a.subgraphs;
        if (subgraphs === null || subgraphs === void 0 ? void 0 : subgraphs.values) {
            for (const sub of subgraphs.values())
                addGraph(sub);
        }
    }
    unsubscribeGraphChanges() {
        for (const off of this.unsubscribers) {
            try {
                off();
            }
            catch (e) {
                console.error(e);
            }
        }
        this.unsubscribers.length = 0;
        this.watchedGraphs.clear();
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
        this.canvasGraphListenerAttached = true;
    }
}
