import { app } from "../../../scripts/app.js";
import { BatchedGraphRefreshService } from "./batched_graph_refresh_service.js";
class NodeModeChangerService extends BatchedGraphRefreshService {
    constructor() {
        super(...arguments);
        this.controllers = [];
        this.graphNodes = null;
        this.graphNodesGraph = null;
        this.graphNodesCount = -1;
    }
    add(controller) {
        if (this.controllers.includes(controller)) {
            return;
        }
        this.controllers.push(controller);
        this.attachGraphSwitchListener();
        this.subscribeGraphChanges();
        this.invalidateNodeCache();
        this.scheduleRun();
    }
    remove(controller) {
        const index = this.controllers.indexOf(controller);
        if (index > -1) {
            this.controllers.splice(index, 1);
        }
        if (!this.controllers.length) {
            this.clearScheduledRun();
            this.unsubscribeGraphChanges();
        }
        this.invalidateNodeCache();
        this.scheduleRun();
    }
    hasTargets() {
        return this.controllers.length > 0;
    }
    run() {
        if (!this.controllers.length) {
            return;
        }
        this.subscribeGraphChanges();
        this.invalidateNodeCache();
        for (const controller of [...this.controllers]) {
            controller.stabilizeNow();
        }
    }
    onGraphSwitched() {
        this.invalidateNodeCache();
    }
    getGraphNodes() {
        var _a, _b;
        var _c, _d, _e, _f;
        const graph = app.graph;
        const subgraphs = graph === null || graph === void 0 ? void 0 : graph.subgraphs;
        let count = (_c = (_a = graph === null || graph === void 0 ? void 0 : graph._nodes) === null || _a === void 0 ? void 0 : _a.length) !== null && _c !== void 0 ? _c : 0;
        if (subgraphs === null || subgraphs === void 0 ? void 0 : subgraphs.values) {
            for (const sub of subgraphs.values()) {
                count += (_d = (_b = sub._nodes) === null || _b === void 0 ? void 0 : _b.length) !== null && _d !== void 0 ? _d : 0;
            }
        }
        if (this.graphNodesGraph !== graph || this.graphNodesCount !== count) {
            this.graphNodes = null;
            this.graphNodesGraph = graph;
            this.graphNodesCount = count;
        }
        if (!this.graphNodes) {
            const nodes = [...((_e = graph === null || graph === void 0 ? void 0 : graph._nodes) !== null && _e !== void 0 ? _e : [])];
            if (subgraphs === null || subgraphs === void 0 ? void 0 : subgraphs.values) {
                for (const sub of subgraphs.values()) {
                    nodes.push(...((_f = sub._nodes) !== null && _f !== void 0 ? _f : []));
                }
            }
            this.graphNodes = nodes;
        }
        return this.graphNodes;
    }
    invalidateNodeCache() {
        this.graphNodes = null;
        this.graphNodesCount = -1;
    }
}
export const SERVICE = new NodeModeChangerService();
