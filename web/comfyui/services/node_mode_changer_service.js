import { app } from "../../../scripts/app.js";
import { BatchedGraphRefreshService } from "./batched_graph_refresh_service.js";
class NodeModeChangerService extends BatchedGraphRefreshService {
    constructor() {
        super(...arguments);
        this.controllers = [];
        this.graphNodes = null;
        this.graphNodesRoot = null;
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
    isAttached(controller) {
        var _a;
        const graph = controller.graph;
        if (!graph)
            return true;
        const nodes = (_a = graph._nodes) !== null && _a !== void 0 ? _a : graph.nodes;
        return !Array.isArray(nodes) || nodes.includes(controller);
    }
    run() {
        var _a;
        var _b;
        if (!this.controllers.length) {
            return;
        }
        for (let i = this.controllers.length - 1; i >= 0; i--) {
            if (!this.isAttached(this.controllers[i])) {
                this.controllers.splice(i, 1);
            }
        }
        if (!this.controllers.length) {
            return;
        }
        this.subscribeGraphChanges();
        this.invalidateNodeCache();
        const activeRoot = app.graph;
        for (const controller of [...this.controllers]) {
            const controllerRoot = (_b = (_a = controller.graph) === null || _a === void 0 ? void 0 : _a.rootGraph) !== null && _b !== void 0 ? _b : activeRoot;
            if (activeRoot && controllerRoot !== activeRoot)
                continue;
            controller.stabilizeNow();
        }
        this.invalidateNodeCache();
    }
    onGraphSwitched() {
        this.invalidateNodeCache();
    }
    getGraphNodes(root = app.graph) {
        var _a, _b;
        var _c, _d, _e, _f;
        const subgraphs = root === null || root === void 0 ? void 0 : root.subgraphs;
        let count = (_c = (_a = root === null || root === void 0 ? void 0 : root._nodes) === null || _a === void 0 ? void 0 : _a.length) !== null && _c !== void 0 ? _c : 0;
        if (subgraphs === null || subgraphs === void 0 ? void 0 : subgraphs.values) {
            for (const sub of subgraphs.values()) {
                count += (_d = (_b = sub._nodes) === null || _b === void 0 ? void 0 : _b.length) !== null && _d !== void 0 ? _d : 0;
            }
        }
        if (this.graphNodesRoot !== root || this.graphNodesCount !== count) {
            this.graphNodes = null;
            this.graphNodesRoot = root;
            this.graphNodesCount = count;
        }
        if (!this.graphNodes) {
            const nodes = [...((_e = root === null || root === void 0 ? void 0 : root._nodes) !== null && _e !== void 0 ? _e : [])];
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
        this.graphNodesRoot = null;
        this.graphNodesCount = -1;
    }
}
export const SERVICE = new NodeModeChangerService();
