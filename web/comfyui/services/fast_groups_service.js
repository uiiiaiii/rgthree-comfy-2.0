import { app } from "../../../scripts/app.js";
import { getGraphDependantNodeKey, getGroupNodes, reduceNodesDepthFirst } from "../utils.js";
import { BatchedGraphRefreshService } from "./batched_graph_refresh_service.js";
class FastGroupsService extends BatchedGraphRefreshService {
    constructor() {
        super(...arguments);
        this.msThreshold = 400;
        this.msLastUnsorted = 0;
        this.msLastAlpha = 0;
        this.msLastPosition = 0;
        this.groupsUnsorted = [];
        this.groupsSortedAlpha = [];
        this.groupsSortedPosition = [];
        this.fastGroupNodes = [];
        this.cachedNodeBoundings = null;
        this.cachedNodeBoundingsRoot = null;
        this.groupsGraph = null;
    }
    refreshNow() {
        if (!this.fastGroupNodes.length)
            return;
        this.invalidateGroups();
        this.scheduleRun();
    }
    addFastGroupNode(node) {
        this.fastGroupNodes.push(node);
        this.invalidateGroups();
        this.attachGraphSwitchListener();
        this.subscribeGraphChanges();
        this.scheduleRun();
    }
    removeFastGroupNode(node) {
        var _a;
        const index = this.fastGroupNodes.indexOf(node);
        if (index > -1) {
            this.fastGroupNodes.splice(index, 1);
        }
        if (!((_a = this.fastGroupNodes) === null || _a === void 0 ? void 0 : _a.length)) {
            this.clearScheduledRun();
            this.unsubscribeGraphChanges();
        }
        this.invalidateGroups();
        this.scheduleRun();
    }
    invalidateGroups() {
        this.groupsUnsorted = [];
        this.groupsSortedAlpha = [];
        this.groupsSortedPosition = [];
        this.cachedNodeBoundings = null;
        this.cachedNodeBoundingsRoot = null;
        this.msLastUnsorted = 0;
        this.msLastAlpha = 0;
        this.msLastPosition = 0;
    }
    isAttached(node) {
        var _a;
        const graph = node.graph;
        if (!graph)
            return true;
        const nodes = (_a = graph._nodes) !== null && _a !== void 0 ? _a : graph.nodes;
        return !Array.isArray(nodes) || nodes.includes(node);
    }
    hasTargets() {
        return this.fastGroupNodes.length > 0;
    }
    run() {
        var _a;
        var _b;
        if (!this.fastGroupNodes.length) {
            return;
        }
        for (let i = this.fastGroupNodes.length - 1; i >= 0; i--) {
            if (!this.isAttached(this.fastGroupNodes[i])) {
                this.fastGroupNodes.splice(i, 1);
            }
        }
        if (!this.fastGroupNodes.length) {
            return;
        }
        this.subscribeGraphChanges();
        this.invalidateGroups();
        const activeRoot = app.graph;
        for (const node of [...this.fastGroupNodes]) {
            const nodeRoot = (_b = (_a = node.graph) === null || _a === void 0 ? void 0 : _a.rootGraph) !== null && _b !== void 0 ? _b : activeRoot;
            if (activeRoot && nodeRoot !== activeRoot)
                continue;
            node.refreshWidgets();
        }
    }
    onGraphSwitched() {
        this.invalidateGroups();
    }
    getBoundingsForAllNodes(root = app.graph) {
        var _a;
        if (!this.cachedNodeBoundings || this.cachedNodeBoundingsRoot !== root) {
            this.cachedNodeBoundingsRoot = root;
            this.cachedNodeBoundings = reduceNodesDepthFirst((_a = root._nodes) !== null && _a !== void 0 ? _a : [], (node, acc) => {
                var _a, _b;
                let bounds = node.getBounding();
                if (bounds[0] === 0 && bounds[1] === 0 && bounds[2] === 0 && bounds[3] === 0) {
                    const ctx = (_b = (_a = node.graph) === null || _a === void 0 ? void 0 : _a.primaryCanvas) === null || _b === void 0 ? void 0 : _b.canvas.getContext("2d");
                    if (ctx) {
                        node.updateArea(ctx);
                        bounds = node.getBounding();
                    }
                }
                acc[getGraphDependantNodeKey(node)] = bounds;
            }, {});
            setTimeout(() => {
                this.cachedNodeBoundings = null;
            }, 50);
        }
        return this.cachedNodeBoundings;
    }
    recomputeInsideNodesForGroup(group) {
        var _a;
        var _b;
        if (app.canvas.isDragging)
            return;
        const root = (_b = (_a = group.graph) === null || _a === void 0 ? void 0 : _a.rootGraph) !== null && _b !== void 0 ? _b : app.graph;
        const cachedBoundings = this.getBoundingsForAllNodes(root);
        const nodes = group.graph.nodes;
        group._children.clear();
        group.nodes.length = 0;
        for (const node of nodes) {
            const nodeBounding = cachedBoundings[getGraphDependantNodeKey(node)];
            const nodeCenter = nodeBounding &&
                [nodeBounding[0] + nodeBounding[2] * 0.5, nodeBounding[1] + nodeBounding[3] * 0.5];
            if (nodeCenter) {
                const grouBounds = group._bounding;
                if (nodeCenter[0] >= grouBounds[0] &&
                    nodeCenter[0] < grouBounds[0] + grouBounds[2] &&
                    nodeCenter[1] >= grouBounds[1] &&
                    nodeCenter[1] < grouBounds[1] + grouBounds[3]) {
                    group._children.add(node);
                    group.nodes.push(node);
                }
            }
        }
    }
    getGroupsUnsorted(now, graph = app.graph) {
        var _a;
        var _b, _c;
        const canvas = app.canvas;
        if (!canvas.selected_group_moving &&
            (!this.groupsUnsorted.length || now - this.msLastUnsorted > this.msThreshold)) {
            this.groupsUnsorted = [...((_b = graph._groups) !== null && _b !== void 0 ? _b : [])];
            const subgraphs = (_a = graph.subgraphs) === null || _a === void 0 ? void 0 : _a.values();
            if (subgraphs) {
                let s;
                while ((s = subgraphs.next().value))
                    this.groupsUnsorted.push(...((_c = s.groups) !== null && _c !== void 0 ? _c : []));
            }
            for (const group of this.groupsUnsorted) {
                this.recomputeInsideNodesForGroup(group);
                group.rgthree_hasAnyActiveNode = getGroupNodes(group).some((n) => n.mode === LiteGraph.ALWAYS);
            }
            this.msLastUnsorted = now;
        }
        return this.groupsUnsorted;
    }
    getGroupsAlpha(now, graph = app.graph) {
        if (!this.groupsSortedAlpha.length || now - this.msLastAlpha > this.msThreshold) {
            this.groupsSortedAlpha = [...this.getGroupsUnsorted(now, graph)].sort((a, b) => {
                return a.title.localeCompare(b.title);
            });
            this.msLastAlpha = now;
        }
        return this.groupsSortedAlpha;
    }
    getGroupsPosition(now, graph = app.graph) {
        if (!this.groupsSortedPosition.length || now - this.msLastPosition > this.msThreshold) {
            this.groupsSortedPosition = [...this.getGroupsUnsorted(now, graph)].sort((a, b) => {
                const aY = Math.floor(a._pos[1] / 30);
                const bY = Math.floor(b._pos[1] / 30);
                if (aY == bY) {
                    const aX = Math.floor(a._pos[0] / 30);
                    const bX = Math.floor(b._pos[0] / 30);
                    return aX - bX;
                }
                return aY - bY;
            });
            this.msLastPosition = now;
        }
        return this.groupsSortedPosition;
    }
    getGroups(sort, graph = app.graph) {
        if (this.groupsGraph !== graph) {
            this.groupsGraph = graph;
            this.invalidateGroups();
        }
        const now = +new Date();
        if (sort === "alphanumeric") {
            return this.getGroupsAlpha(now, graph);
        }
        if (sort === "position") {
            return this.getGroupsPosition(now, graph);
        }
        return this.getGroupsUnsorted(now, graph);
    }
}
export const SERVICE = new FastGroupsService();
