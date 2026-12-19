import { app } from "../../../scripts/app.js";
import { BatchedGraphRefreshService } from "./batched_graph_refresh_service.js";
import { graphNodes, graphSubgraphs } from "../comfy_compat.js";
class FastGroupsService extends BatchedGraphRefreshService {
    constructor() {
        super(...arguments);
        this.fastGroupNodes = [];
    }
    refreshNow() {
        this.scheduleRun();
    }
    addFastGroupNode(node) {
        if (this.fastGroupNodes.includes(node))
            return;
        this.fastGroupNodes.push(node);
        this.attachGraphSwitchListener();
        this.subscribeGraphChanges();
        this.scheduleRun();
    }
    removeFastGroupNode(node) {
        const index = this.fastGroupNodes.indexOf(node);
        if (index > -1) {
            this.fastGroupNodes.splice(index, 1);
        }
        if (!this.fastGroupNodes.length) {
            this.clearScheduledRun();
            this.unsubscribeGraphChanges();
        }
        else {
            this.scheduleRun();
        }
    }
    isAttached(node) {
        const graph = node.graph;
        if (!graph)
            return true;
        const nodes = graphNodes(graph);
        return !Array.isArray(nodes) || nodes.includes(node);
    }
    hasTargets() {
        return this.fastGroupNodes.length > 0;
    }
    run() {
        var _a;
        var _b;
        for (let i = this.fastGroupNodes.length - 1; i >= 0; i--) {
            if (!this.isAttached(this.fastGroupNodes[i])) {
                this.fastGroupNodes.splice(i, 1);
            }
        }
        if (!this.fastGroupNodes.length) {
            this.unsubscribeGraphChanges();
            return;
        }
        this.subscribeGraphChanges();
        const activeRoot = app.graph;
        for (const node of [...this.fastGroupNodes]) {
            const nodeRoot = (_b = (_a = node.graph) === null || _a === void 0 ? void 0 : _a.rootGraph) !== null && _b !== void 0 ? _b : activeRoot;
            if (activeRoot && nodeRoot !== activeRoot)
                continue;
            node.refreshWidgets();
        }
    }
    getGroups(sort, graph = app.graph) {
        var _a, _b, _c, _d;
        const groups = [...((_b = (_a = graph === null || graph === void 0 ? void 0 : graph.groups) !== null && _a !== void 0 ? _a : graph === null || graph === void 0 ? void 0 : graph._groups) !== null && _b !== void 0 ? _b : [])];
        for (const definition of graphSubgraphs(graph)) {
            groups.push(...((_d = (_c = definition.groups) !== null && _c !== void 0 ? _c : definition._groups) !== null && _d !== void 0 ? _d : []));
        }
        if (sort === "alphanumeric") {
            return groups.sort((a, b) => a.title.localeCompare(b.title));
        }
        if (sort === "position") {
            return groups.sort((a, b) => {
                const aY = Math.floor(a._pos[1] / 30);
                const bY = Math.floor(b._pos[1] / 30);
                if (aY == bY) {
                    const aX = Math.floor(a._pos[0] / 30);
                    const bX = Math.floor(b._pos[0] / 30);
                    return aX - bX;
                }
                return aY - bY;
            });
        }
        return groups;
    }
}
export const SERVICE = new FastGroupsService();
