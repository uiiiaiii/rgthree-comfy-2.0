import { app } from "../../scripts/app.js";
const activeBridges = new Set();
let clickReconcilerInstalled = false;
let reconcileScheduled = false;
function installClickReconciler() {
    if (clickReconcilerInstalled || typeof document === "undefined") {
        return;
    }
    clickReconcilerInstalled = true;
    document.addEventListener("click", () => {
        if (reconcileScheduled) {
            return;
        }
        reconcileScheduled = true;
        setTimeout(() => {
            reconcileScheduled = false;
            for (const bridge of [...activeBridges]) {
                bridge.reconcileFromHosts();
            }
        }, 0);
    }, { capture: true });
}
export class SubgraphPromotionBridge {
    constructor(controller, isRow) {
        this.controller = controller;
        this.isRow = isRow;
        this.hosts = new Set();
        this.bindings = new WeakMap();
        this.promotionController = null;
    }
    hook(graph) {
        var _a, _b, _c, _d, _e;
        var _f;
        (_a = this.promotionController) === null || _a === void 0 ? void 0 : _a.abort();
        this.promotionController = null;
        if (!(graph === null || graph === void 0 ? void 0 : graph.inputNode) || !((_b = graph.events) === null || _b === void 0 ? void 0 : _b.addEventListener)) {
            return;
        }
        const controller = new AbortController();
        this.promotionController = controller;
        const definitions = new Set([graph]);
        const rootGraph = (_f = graph.rootGraph) !== null && _f !== void 0 ? _f : app.graph;
        if ((_c = rootGraph.subgraphs) === null || _c === void 0 ? void 0 : _c.values) {
            for (const definition of rootGraph.subgraphs.values()) {
                definitions.add(definition);
            }
        }
        for (const definition of definitions) {
            (_d = definition.events) === null || _d === void 0 ? void 0 : _d.addEventListener("widget-promoted", (event) => {
                var _a, _b;
                const subgraphNode = (_a = event.detail) === null || _a === void 0 ? void 0 : _a.subgraphNode;
                if (subgraphNode) {
                    this.hosts.add(subgraphNode);
                }
                this.bindHost((_b = event.detail) === null || _b === void 0 ? void 0 : _b.widget, subgraphNode);
            }, { signal: controller.signal });
        }
        activeBridges.add(this);
        installClickReconciler();
        this.bindRows();
        const refresh = () => {
            queueMicrotask(() => {
                if (controller.signal.aborted) {
                    return;
                }
                this.hook(graph);
            });
        };
        const canvasElement = (_e = app.canvas) === null || _e === void 0 ? void 0 : _e.canvas;
        canvasElement === null || canvasElement === void 0 ? void 0 : canvasElement.addEventListener("subgraph-opened", refresh, { signal: controller.signal });
        canvasElement === null || canvasElement === void 0 ? void 0 : canvasElement.addEventListener("litegraph:set-graph", refresh, { signal: controller.signal });
    }
    dispose() {
        var _a;
        activeBridges.delete(this);
        (_a = this.promotionController) === null || _a === void 0 ? void 0 : _a.abort();
        this.promotionController = null;
        this.hosts.clear();
    }
    bindRows() {
        var _a;
        if (!this.hosts.size) {
            return;
        }
        for (const sourceWidget of ((_a = this.controller.widgets) !== null && _a !== void 0 ? _a : [])) {
            if (!this.isRow(sourceWidget)) {
                continue;
            }
            for (const subgraphNode of [...this.hosts]) {
                this.bindHost(sourceWidget, subgraphNode);
            }
        }
        this.pruneHosts();
    }
    refreshHostBindings() {
        var _a;
        var _b, _c;
        const graph = (_a = this.controller) === null || _a === void 0 ? void 0 : _a.graph;
        const rootGraph = (_b = graph === null || graph === void 0 ? void 0 : graph.rootGraph) !== null && _b !== void 0 ? _b : app.graph;
        if (!graph || !rootGraph || graph === rootGraph) {
            return;
        }
        const hosts = [];
        const seen = new Set();
        const walk = (current) => {
            var _a;
            if (!current || seen.has(current)) {
                return false;
            }
            seen.add(current);
            let contains = false;
            for (const node of (_a = current.nodes) !== null && _a !== void 0 ? _a : []) {
                if (node === this.controller) {
                    contains = true;
                }
                if ((node === null || node === void 0 ? void 0 : node.subgraph) && walk(node.subgraph)) {
                    hosts.push(node);
                    contains = true;
                }
            }
            return contains;
        };
        walk(rootGraph);
        for (const host of hosts) {
            const subgraph = host === null || host === void 0 ? void 0 : host.subgraph;
            const needsRebuild = ((_c = host.inputs) !== null && _c !== void 0 ? _c : []).some((input) => {
                var _a;
                if (!(input === null || input === void 0 ? void 0 : input._subgraphSlot) || input.widgetId) {
                    return false;
                }
                return ((_a = input._subgraphSlot.linkIds) !== null && _a !== void 0 ? _a : []).some((linkId) => {
                    var _a, _b, _c;
                    const link = (_a = subgraph === null || subgraph === void 0 ? void 0 : subgraph.getLink) === null || _a === void 0 ? void 0 : _a.call(subgraph, linkId);
                    const resolved = (_b = link === null || link === void 0 ? void 0 : link.resolve) === null || _b === void 0 ? void 0 : _b.call(link, subgraph);
                    return (resolved === null || resolved === void 0 ? void 0 : resolved.inputNode) === this.controller && !!((_c = resolved === null || resolved === void 0 ? void 0 : resolved.input) === null || _c === void 0 ? void 0 : _c.widget);
                });
            });
            if (needsRebuild && typeof host.rebuildInputWidgetBindings === "function") {
                host.rebuildInputWidgetBindings();
            }
        }
    }
    syncFromRow(sourceWidget) {
        for (const subgraphNode of [...this.hosts]) {
            if (!(subgraphNode === null || subgraphNode === void 0 ? void 0 : subgraphNode.graph)) {
                this.hosts.delete(subgraphNode);
                continue;
            }
            const hostWidget = this.bindHost(sourceWidget, subgraphNode);
            if (hostWidget && hostWidget.value !== sourceWidget.value) {
                hostWidget.value = sourceWidget.value;
            }
        }
    }
    reconcileFromHosts() {
        var _a;
        var _b;
        if (!this.hosts.size) {
            return;
        }
        this.pruneHosts();
        for (const sourceWidget of ((_b = this.controller.widgets) !== null && _b !== void 0 ? _b : [])) {
            if (!this.isRow(sourceWidget) || typeof sourceWidget.doModeChange !== "function") {
                continue;
            }
            if ((_a = sourceWidget.isDrivenByLink) === null || _a === void 0 ? void 0 : _a.call(sourceWidget)) {
                continue;
            }
            for (const subgraphNode of [...this.hosts]) {
                const hostWidget = this.bindHost(sourceWidget, subgraphNode);
                if (!hostWidget) {
                    continue;
                }
                const promotedValue = hostWidget.value;
                if (typeof promotedValue !== "boolean" || promotedValue === sourceWidget.value) {
                    continue;
                }
                sourceWidget.doModeChange(promotedValue);
                break;
            }
        }
    }
    resolvesSource(subgraphNode, inputName, sourceWidget) {
        var _a, _b, _c, _d;
        let currentHost = subgraphNode;
        let currentName = inputName;
        const visited = new Set();
        for (let depth = 0; depth < 100; depth++) {
            const key = `${currentHost.id}:${currentName}`;
            if (visited.has(key)) {
                return false;
            }
            visited.add(key);
            const target = (_a = currentHost.resolvePromotedTarget) === null || _a === void 0 ? void 0 : _a.call(currentHost, currentName);
            if (!target) {
                return false;
            }
            if (String(target.nodeId) === String(this.controller.id) &&
                target.widgetName === sourceWidget.name) {
                return true;
            }
            const nestedHost = (_c = (_b = currentHost.subgraph) === null || _b === void 0 ? void 0 : _b.getNodeById) === null || _c === void 0 ? void 0 : _c.call(_b, target.nodeId);
            if (!((_d = nestedHost === null || nestedHost === void 0 ? void 0 : nestedHost.isSubgraphNode) === null || _d === void 0 ? void 0 : _d.call(nestedHost))) {
                return false;
            }
            currentHost = nestedHost;
            currentName = target.widgetName;
        }
        return false;
    }
    findPromotedInput(subgraphNode, sourceWidget) {
        var _a;
        return ((_a = subgraphNode.inputs) !== null && _a !== void 0 ? _a : []).find((candidate) => this.resolvesSource(subgraphNode, candidate.name, sourceWidget));
    }
    pruneHosts() {
        var _a;
        const rows = ((_a = this.controller.widgets) !== null && _a !== void 0 ? _a : []).filter((row) => this.isRow(row));
        if (!rows.length) {
            return;
        }
        for (const subgraphNode of [...this.hosts]) {
            if (!(subgraphNode === null || subgraphNode === void 0 ? void 0 : subgraphNode.graph)) {
                this.hosts.delete(subgraphNode);
                continue;
            }
            if (!rows.some((row) => !!this.findPromotedInput(subgraphNode, row))) {
                this.hosts.delete(subgraphNode);
            }
        }
    }
    bindHost(sourceWidget, subgraphNode) {
        var _a;
        var _b, _c, _d;
        if (!this.isRow(sourceWidget) ||
            typeof sourceWidget.doModeChange !== "function" ||
            !((_b = this.controller.widgets) !== null && _b !== void 0 ? _b : []).includes(sourceWidget) ||
            !subgraphNode) {
            return null;
        }
        const input = this.findPromotedInput(subgraphNode, sourceWidget);
        if (!input) {
            return null;
        }
        const hostWidget = (_c = (_a = subgraphNode.getWidgetFromSlot) === null || _a === void 0 ? void 0 : _a.call(subgraphNode, input)) !== null && _c !== void 0 ? _c : input._widget;
        if (!hostWidget || hostWidget === sourceWidget) {
            return null;
        }
        this.hosts.add(subgraphNode);
        const previous = this.bindings.get(hostWidget);
        if (previous) {
            previous.sourceWidget = sourceWidget;
            if (previous.wrappedCallback !== hostWidget.callback) {
                previous.downstreamCallback = (_d = hostWidget.callback) !== null && _d !== void 0 ? _d : previous.storeCallback;
                hostWidget.callback = previous.wrappedCallback;
            }
            return hostWidget;
        }
        const storeCallback = hostWidget.callback;
        const binding = {
            sourceWidget,
            storeCallback,
            downstreamCallback: storeCallback,
            wrappedCallback: null,
            active: false,
        };
        binding.wrappedCallback = (value, ...args) => {
            var _a, _b;
            const currentSource = binding.sourceWidget;
            if (binding.active) {
                return (_a = binding.storeCallback) === null || _a === void 0 ? void 0 : _a.call(hostWidget, currentSource.value, ...args);
            }
            binding.active = true;
            try {
                currentSource.doModeChange(!!value);
                return (_b = binding.downstreamCallback) === null || _b === void 0 ? void 0 : _b.call(hostWidget, currentSource.value, ...args);
            }
            finally {
                binding.active = false;
            }
        };
        hostWidget.callback = binding.wrappedCallback;
        this.bindings.set(hostWidget, binding);
        return hostWidget;
    }
}
