import { app } from "../../scripts/app.js";
import { captureActiveWorkflowState, findGraphNode, graphNodes, graphSubgraphs, hostWidgetFromSlot, inputMatchesWidget, isSubgraphHost, rebuildHostInputWidgetBindings, renameSubgraphInput, resolvePromotedTarget, resolveSubgraphLink, subgraphSlotForHostInput, syncInputWidgetLocator, workflowGraphs, } from "./comfy_compat.js";
export class NodeModeActionBridge {
    constructor(controller, getAction) {
        this.controller = controller;
        this.getAction = getAction;
        this.promotionController = null;
        this.wrapped = new Map();
        this.refreshingHostBindings = false;
    }
    hook(graph) {
        var _a, _b;
        var _c;
        this.dispose();
        const root = (_c = graph === null || graph === void 0 ? void 0 : graph.rootGraph) !== null && _c !== void 0 ? _c : app.graph;
        if (!((_a = graph === null || graph === void 0 ? void 0 : graph.events) === null || _a === void 0 ? void 0 : _a.addEventListener) || !((_b = root === null || root === void 0 ? void 0 : root.events) === null || _b === void 0 ? void 0 : _b.addEventListener))
            return;
        const promotionController = new AbortController();
        this.promotionController = promotionController;
        const { signal } = promotionController;
        const watched = new WeakSet();
        const onPromoted = () => {
            if (signal.aborted)
                return;
            this.bindRows();
            this.captureWorkflowState();
        };
        const watchDefinition = (definition) => {
            var _a;
            if (!((_a = definition === null || definition === void 0 ? void 0 : definition.events) === null || _a === void 0 ? void 0 : _a.addEventListener) || watched.has(definition))
                return;
            watched.add(definition);
            definition.events.addEventListener("widget-promoted", onPromoted, { signal });
        };
        watchDefinition(graph);
        for (const definition of graphSubgraphs(root))
            watchDefinition(definition);
        root.events.addEventListener("subgraph-created", (event) => {
            var _a;
            var _b;
            watchDefinition((_b = (_a = event === null || event === void 0 ? void 0 : event.detail) === null || _a === void 0 ? void 0 : _a.subgraph) !== null && _b !== void 0 ? _b : event === null || event === void 0 ? void 0 : event.detail);
            this.bindRows();
        }, { signal });
    }
    captureWorkflowState() {
        var _a, _b;
        captureActiveWorkflowState(app, (_b = (_a = this.controller) === null || _a === void 0 ? void 0 : _a.graph) === null || _b === void 0 ? void 0 : _b.rootGraph);
    }
    dispose() {
        var _a;
        (_a = this.promotionController) === null || _a === void 0 ? void 0 : _a.abort();
        this.promotionController = null;
        for (const [widget, wrapper] of this.wrapped) {
            if (widget.callback === wrapper.wrapped) {
                widget.callback = wrapper.original;
            }
        }
        this.wrapped.clear();
    }
    readableRowLabel(row) {
        var _a;
        var _b, _c, _d, _e;
        const rawKey = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[^:]+$/i;
        const name = String((_b = row === null || row === void 0 ? void 0 : row.name) !== null && _b !== void 0 ? _b : "");
        if (name && !rawKey.test(name))
            return name;
        if (row === null || row === void 0 ? void 0 : row.targetNode) {
            return `Enable ${String((_c = row.targetNode.title) !== null && _c !== void 0 ? _c : "").trim()}`.trim();
        }
        if (((_a = row === null || row === void 0 ? void 0 : row.group) === null || _a === void 0 ? void 0 : _a.title) != null)
            return `Enable ${row.group.title}`;
        const fallback = String((_e = (_d = row === null || row === void 0 ? void 0 : row.label) !== null && _d !== void 0 ? _d : row === null || row === void 0 ? void 0 : row.name) !== null && _e !== void 0 ? _e : "").trim();
        return rawKey.test(fallback) ? "" : fallback;
    }
    normalizeLegacyHostLabels() {
        var _a, _b, _c, _d;
        var _e, _f, _g, _h, _j, _k, _l, _m, _o, _p, _q, _r, _s, _t, _u, _v, _w, _x, _y, _z;
        const graph = (_a = this.controller) === null || _a === void 0 ? void 0 : _a.graph;
        const root = graph === null || graph === void 0 ? void 0 : graph.rootGraph;
        if (!graph || !root)
            return;
        const graphs = workflowGraphs(root);
        const rawKey = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[^:]+$/i;
        for (const definition of graphs) {
            for (const host of graphNodes(definition)) {
                if (host === this.controller || !isSubgraphHost(host))
                    continue;
                for (const input of (_e = host.inputs) !== null && _e !== void 0 ? _e : []) {
                    const target = resolvePromotedTarget(host, input.name);
                    if (!target || String(target.nodeId) !== String(this.controller.id))
                        continue;
                    const row = ((_f = this.controller.widgets) !== null && _f !== void 0 ? _f : []).find((candidate) => (candidate === null || candidate === void 0 ? void 0 : candidate.name) === target.widgetName);
                    if (!row)
                        continue;
                    const readable = this.readableRowLabel(row);
                    if (!readable)
                        continue;
                    const legacyHostLabel = rawKey.test(String((_h = (_g = input.label) !== null && _g !== void 0 ? _g : input.name) !== null && _h !== void 0 ? _h : ""));
                    if (legacyHostLabel)
                        input.label = readable;
                    const widget = hostWidgetFromSlot(host, input);
                    if (widget && rawKey.test(String((_k = (_j = widget.label) !== null && _j !== void 0 ? _j : widget.name) !== null && _k !== void 0 ? _k : "")))
                        widget.label = readable;
                    const rowInput = ((_l = this.controller.inputs) !== null && _l !== void 0 ? _l : []).find((candidate) => { var _a; return (candidate === null || candidate === void 0 ? void 0 : candidate.type) === "BOOLEAN" &&
                        (inputMatchesWidget(candidate, row) || ((_a = candidate.widget) === null || _a === void 0 ? void 0 : _a.name) === row.name); });
                    if (rowInput && rawKey.test(String((_o = (_m = rowInput.label) !== null && _m !== void 0 ? _m : rowInput.name) !== null && _o !== void 0 ? _o : ""))) {
                        rowInput.label = readable;
                    }
                    if (row && rawKey.test(String((_p = row.name) !== null && _p !== void 0 ? _p : ""))) {
                        try {
                            row.name = readable;
                            if (rowInput === null || rowInput === void 0 ? void 0 : rowInput.widget)
                                rowInput.widget.name = row.name;
                            if (rowInput)
                                syncInputWidgetLocator(rowInput, row);
                        }
                        catch {
                        }
                    }
                    if (row && rawKey.test(String((_q = row.label) !== null && _q !== void 0 ? _q : "")))
                        row.label = readable;
                    const slot = subgraphSlotForHostInput(host, input);
                    if (slot) {
                        const slotDisplayName = String((_t = (_s = (_r = slot.label) !== null && _r !== void 0 ? _r : slot.localized_name) !== null && _s !== void 0 ? _s : slot.name) !== null && _t !== void 0 ? _t : "");
                        const legacySlotLabel = !slotDisplayName || rawKey.test(slotDisplayName);
                        if (legacySlotLabel && slotDisplayName !== readable) {
                            const renamed = renameSubgraphInput(host.subgraph, slot, readable);
                            if (!renamed && rawKey.test(String((_v = (_u = slot.label) !== null && _u !== void 0 ? _u : slot.name) !== null && _v !== void 0 ? _v : ""))) {
                                slot.label = readable;
                            }
                        }
                    }
                }
            }
        }
        for (const row of (_w = (_b = this.controller) === null || _b === void 0 ? void 0 : _b.widgets) !== null && _w !== void 0 ? _w : []) {
            const rowName = String((_x = row === null || row === void 0 ? void 0 : row.name) !== null && _x !== void 0 ? _x : "");
            if (!rowName || rawKey.test(rowName))
                continue;
            for (const input of (_y = (_c = this.controller) === null || _c === void 0 ? void 0 : _c.inputs) !== null && _y !== void 0 ? _y : []) {
                if ((input === null || input === void 0 ? void 0 : input.type) !== "BOOLEAN")
                    continue;
                if ((input === null || input === void 0 ? void 0 : input._widget) !== row &&
                    (input === null || input === void 0 ? void 0 : input.widgetId) !== (row === null || row === void 0 ? void 0 : row.widgetId) &&
                    ((_d = input === null || input === void 0 ? void 0 : input.widget) === null || _d === void 0 ? void 0 : _d.name) !== rowName &&
                    (input === null || input === void 0 ? void 0 : input.name) !== row.name) {
                    continue;
                }
                if (input.widget && input.widget.name !== rowName)
                    input.widget.name = rowName;
                (_z = input.widget) !== null && _z !== void 0 ? _z : (input.widget = { name: rowName });
                syncInputWidgetLocator(input, row);
            }
        }
    }
    refreshHostBindings() {
        var _a;
        if (this.refreshingHostBindings)
            return;
        const graph = (_a = this.controller) === null || _a === void 0 ? void 0 : _a.graph;
        const root = graph === null || graph === void 0 ? void 0 : graph.rootGraph;
        if (!graph || !root || graph === root)
            return;
        this.refreshingHostBindings = true;
        try {
            const seen = new Set();
            const visit = (current) => {
                var _a;
                if (!current || seen.has(current))
                    return;
                seen.add(current);
                for (const node of graphNodes(current)) {
                    if (!(node === null || node === void 0 ? void 0 : node.subgraph))
                        continue;
                    visit(node.subgraph);
                    const input = ((_a = node.inputs) !== null && _a !== void 0 ? _a : []).find((candidate) => {
                        var _a;
                        if (!(candidate === null || candidate === void 0 ? void 0 : candidate._subgraphSlot) || candidate.widgetId)
                            return false;
                        return ((_a = candidate._subgraphSlot.linkIds) !== null && _a !== void 0 ? _a : []).some((linkId) => {
                            var _a, _b, _c;
                            const link = (_b = (_a = node.subgraph).getLink) === null || _b === void 0 ? void 0 : _b.call(_a, linkId);
                            const resolved = resolveSubgraphLink(link, node.subgraph);
                            return (resolved === null || resolved === void 0 ? void 0 : resolved.inputNode) === this.controller && !!((_c = resolved === null || resolved === void 0 ? void 0 : resolved.input) === null || _c === void 0 ? void 0 : _c.widget);
                        });
                    });
                    if (input)
                        rebuildHostInputWidgetBindings(node);
                }
            };
            visit(root);
        }
        finally {
            this.refreshingHostBindings = false;
        }
    }
    resolvesSource(host, inputName, row) {
        let currentHost = host;
        let currentName = inputName;
        const visited = new Set();
        for (let depth = 0; depth < 100; depth++) {
            const key = `${currentHost.id}:${currentName}`;
            if (visited.has(key))
                return false;
            visited.add(key);
            const target = resolvePromotedTarget(currentHost, currentName);
            if (!target)
                return false;
            if (String(target.nodeId) === String(this.controller.id) &&
                target.widgetName === row.name) {
                return true;
            }
            const nestedHost = findGraphNode(currentHost.subgraph, target.nodeId);
            if (!isSubgraphHost(nestedHost))
                return false;
            currentHost = nestedHost;
            currentName = target.widgetName;
        }
        return false;
    }
    hostWidgets(row) {
        var _a, _b;
        const graph = this.controller.graph;
        const root = (_a = graph === null || graph === void 0 ? void 0 : graph.rootGraph) !== null && _a !== void 0 ? _a : app.graph;
        if (!root)
            return [];
        const graphs = workflowGraphs(root);
        const result = [];
        for (const definition of graphs) {
            for (const host of graphNodes(definition)) {
                if (host === this.controller || !isSubgraphHost(host))
                    continue;
                for (const input of (_b = host.inputs) !== null && _b !== void 0 ? _b : []) {
                    if (!this.resolvesSource(host, input.name, row))
                        continue;
                    const widget = hostWidgetFromSlot(host, input);
                    if (widget && widget !== row)
                        result.push({ widget, input, host });
                    break;
                }
            }
        }
        return result;
    }
    attach(row, action) {
        for (const { widget, input, host } of this.hostWidgets(row)) {
            const existing = this.wrapped.get(widget);
            if (existing && widget.callback === existing.wrapped)
                continue;
            const original = widget.callback;
            if (typeof original !== "function")
                continue;
            const controller = this.controller;
            const wrapped = function (value, ...args) {
                var _a;
                try {
                    return original.call(this, value, ...args);
                }
                finally {
                    if ((typeof value === "boolean" || value instanceof Boolean) &&
                        !((_a = controller.rowIsExternallyLinked) === null || _a === void 0 ? void 0 : _a.call(controller, row)) &&
                        (input === null || input === void 0 ? void 0 : input.link) == null) {
                        action(Boolean(value));
                    }
                }
            };
            widget.callback = wrapped;
            this.wrapped.set(widget, { original, wrapped });
        }
    }
    bindRows() {
        var _a, _b;
        var _c;
        if (!this.controller.graph)
            return;
        this.refreshHostBindings();
        this.normalizeLegacyHostLabels();
        (_b = (_a = this.controller).updateComputedDisabled) === null || _b === void 0 ? void 0 : _b.call(_a);
        const live = new Map();
        for (const row of (_c = this.controller.widgets) !== null && _c !== void 0 ? _c : []) {
            const action = this.getAction(row);
            if (!action)
                continue;
            this.reflect(row, Boolean(row.value));
            for (const { widget } of this.hostWidgets(row))
                live.set(widget, action);
            this.attach(row, action);
        }
        for (const [widget, wrapper] of this.wrapped) {
            if (live.has(widget))
                continue;
            if (widget.callback === wrapper.wrapped) {
                widget.callback = wrapper.original;
            }
            this.wrapped.delete(widget);
        }
    }
    reflect(row, value) {
        var _a;
        const linked = this.controller.rowIsExternallyLinked
            ? this.controller.rowIsExternallyLinked(row)
            : Boolean((_a = row === null || row === void 0 ? void 0 : row.isDrivenByLink) === null || _a === void 0 ? void 0 : _a.call(row));
        if (linked)
            return;
        if (Boolean(row === null || row === void 0 ? void 0 : row.value) !== value)
            row.value = value;
        for (const { widget, input } of this.hostWidgets(row)) {
            if ((input === null || input === void 0 ? void 0 : input.link) != null)
                continue;
            if (Boolean(widget.value) !== value)
                widget.value = value;
        }
    }
}
