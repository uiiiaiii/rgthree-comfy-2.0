export function graphNodes(graph) {
    var _a;
    const nodes = (_a = graph === null || graph === void 0 ? void 0 : graph._nodes) !== null && _a !== void 0 ? _a : graph === null || graph === void 0 ? void 0 : graph.nodes;
    return Array.isArray(nodes) ? nodes : [];
}
export function graphSubgraphs(graph) {
    const subgraphs = graph === null || graph === void 0 ? void 0 : graph.subgraphs;
    if (!subgraphs || typeof subgraphs.values !== "function")
        return [];
    try {
        return [...subgraphs.values()];
    }
    catch {
        return [];
    }
}
export function workflowGraphs(root) {
    return root ? [root, ...graphSubgraphs(root)] : [];
}
export function findGraphNode(graph, id) {
    if (!graph || id == null)
        return undefined;
    if (typeof graph.getNodeById === "function") {
        try {
            return graph.getNodeById(id);
        }
        catch {
        }
    }
    return graphNodes(graph).find((node) => String(node === null || node === void 0 ? void 0 : node.id) === String(id));
}
export function isSubgraphHost(node) {
    return typeof (node === null || node === void 0 ? void 0 : node.isSubgraphNode) === "function" && Boolean(node.isSubgraphNode());
}
export function subgraphSlotForHostInput(host, input) {
    var _a, _b;
    if (!host || !input)
        return undefined;
    if (input._subgraphSlot)
        return input._subgraphSlot;
    const target = resolvePromotedTarget(host, input.name);
    if (!target)
        return undefined;
    return (_b = (_a = host.subgraph) === null || _a === void 0 ? void 0 : _a.inputs) === null || _b === void 0 ? void 0 : _b.find((candidate) => {
        const resolved = resolvePromotedTarget(host, candidate === null || candidate === void 0 ? void 0 : candidate.name);
        return (resolved &&
            String(resolved.nodeId) === String(target.nodeId) &&
            resolved.widgetName === target.widgetName);
    });
}
export function resolvePromotedTarget(host, inputName) {
    if (typeof (host === null || host === void 0 ? void 0 : host.resolvePromotedTarget) !== "function")
        return undefined;
    try {
        return host.resolvePromotedTarget(inputName);
    }
    catch {
        return undefined;
    }
}
export function hostWidgetFromSlot(host, input) {
    if (typeof (host === null || host === void 0 ? void 0 : host.getWidgetFromSlot) !== "function")
        return undefined;
    try {
        return host.getWidgetFromSlot(input);
    }
    catch {
        return undefined;
    }
}
export function resolveSubgraphLink(link, subgraph) {
    if (typeof (link === null || link === void 0 ? void 0 : link.resolve) !== "function")
        return undefined;
    try {
        return link.resolve(subgraph);
    }
    catch {
        return undefined;
    }
}
export function renameSubgraphInput(subgraph, slot, readable) {
    if (typeof (subgraph === null || subgraph === void 0 ? void 0 : subgraph.renameInput) !== "function")
        return false;
    try {
        subgraph.renameInput(slot, readable);
        return true;
    }
    catch {
        return false;
    }
}
export function rebuildHostInputWidgetBindings(host) {
    if (typeof (host === null || host === void 0 ? void 0 : host.rebuildInputWidgetBindings) !== "function")
        return false;
    try {
        host.rebuildInputWidgetBindings();
        return true;
    }
    catch {
        return false;
    }
}
export function captureActiveWorkflowState(app, rootGraph) {
    var _a, _b, _c, _d, _e;
    try {
        const activeWorkflow = (_b = (_a = app === null || app === void 0 ? void 0 : app.extensionManager) === null || _a === void 0 ? void 0 : _a.workflow) === null || _b === void 0 ? void 0 : _b.activeWorkflow;
        if (!activeWorkflow || ((_c = activeWorkflow.graph) === null || _c === void 0 ? void 0 : _c.rootGraph) !== rootGraph)
            return;
        (_e = (_d = activeWorkflow.changeTracker) === null || _d === void 0 ? void 0 : _d.captureCanvasState) === null || _e === void 0 ? void 0 : _e.call(_d);
    }
    catch {
    }
}
export function onWorkflowGraphChanged(app, listener) {
    const api = app === null || app === void 0 ? void 0 : app.api;
    if (typeof (api === null || api === void 0 ? void 0 : api.addEventListener) !== "function")
        return () => { };
    try {
        api.addEventListener("graphChanged", listener);
        return () => {
            var _a;
            try {
                (_a = api.removeEventListener) === null || _a === void 0 ? void 0 : _a.call(api, "graphChanged", listener);
            }
            catch {
            }
        };
    }
    catch {
        return () => { };
    }
}
export function savedNamedWidgetValues(info) {
    const values = info === null || info === void 0 ? void 0 : info.widgets_values_named;
    return values && typeof values === "object" ? values : null;
}
export function inputWidgetFor(input, widgets) {
    return (widgets !== null && widgets !== void 0 ? widgets : []).find((widget) => widget === (input === null || input === void 0 ? void 0 : input._widget));
}
export function inputBoundToWidget(input, widget) {
    return inputMatchesWidget(input, widget);
}
export function inputMatchesWidget(input, widget) {
    var _a;
    if (!input || !widget)
        return false;
    if (input._widget === widget)
        return true;
    if (widget.widgetId !== undefined && input.widgetId === widget.widgetId)
        return true;
    return Boolean(widget.name) && ((_a = input.widget) === null || _a === void 0 ? void 0 : _a.name) === widget.name;
}
export function hasBoundInputWidget(input) {
    return (input === null || input === void 0 ? void 0 : input._widget) != null;
}
export function syncInputWidgetLocator(input, widget) {
    if (!input || !widget)
        return;
    if (input.widget) {
        if (input.widget.name !== widget.name)
            input.widget.name = widget.name;
    }
    if (input.widgetId !== undefined && widget.widgetId !== undefined && input.widgetId !== widget.widgetId) {
        input.widgetId = widget.widgetId;
    }
}
export function setWidgetProperty(widget, property, value) {
    if (!widget || widget[property] === value)
        return false;
    try {
        widget[property] = value;
        return true;
    }
    catch {
        return false;
    }
}
export function measureUnmeasuredGraphNodes(graph, skip) {
    for (const node of graphNodes(graph)) {
        if (!node || node === skip)
            continue;
        if (node._measuredPos)
            continue;
        if (typeof node.updateArea !== "function")
            continue;
        try {
            node.updateArea();
        }
        catch {
        }
    }
}
export function recomputeGroupMembers(group) {
    if (typeof (group === null || group === void 0 ? void 0 : group.recomputeInsideNodes) !== "function")
        return;
    try {
        group.recomputeInsideNodes();
    }
    catch {
    }
}
export function groupMemberSet(group) {
    const children = group === null || group === void 0 ? void 0 : group._children;
    if (!children)
        return [];
    try {
        return Array.from(children);
    }
    catch {
        return [];
    }
}
