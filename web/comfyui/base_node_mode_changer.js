import { app } from "../../scripts/app.js";
import { BaseAnyInputConnectedNode } from "./base_any_input_connected_node.js";
import { createNodeModeToggleRowWidget, formatRowLabel, hitTestRowArrow, installRowArrowOverlay, } from "./node_mode_toggle_row.js";
import { scheduleControllerSync } from "./controller_sync.js";
import { watchObjectProperty } from "./source_watch.js";
import { inputWidgetFor, savedNamedWidgetValues } from "./comfy_compat.js";
import { MATCH_COLORS, SORT_VALUES, TOGGLE_RESTRICTIONS } from "./node_properties.js";
import { PROPERTY_MATCH_COLORS, PROPERTY_MATCH_TITLE, PROPERTY_SHOW_ALL_GRAPHS, PROPERTY_SHOW_NAV, PROPERTY_SORT, PROPERTY_SORT_CUSTOM_ALPHA, PROPERTY_TOGGLE_RESTRICTION, filterByTitleAndColor, hookControllerProperties, normalizeColorList, planRowInputSlots, sortByProperty, } from "./mode_changer_shared.js";
import { PassThroughFollowing, SUBGRAPH_INPUT_ID, getConnectedInputNodesAndFilterPassThroughs, isDrivenByExternalLink, resolveSubgraphInputSource, } from "./utils.js";
import { NodeTypesString } from "./constants.js";
import { NodeModeActionBridge } from "./node_mode_action_bridge.js";
import { SERVICE as NODE_MODE_CHANGER_SERVICE } from "./services/node_mode_changer_service.js";
import { wait } from "../../rgthree/common/shared_utils.js";
import { showWarning } from "../../rgthree/common/toast.js";
export class BaseNodeModeChanger extends BaseAnyInputConnectedNode {
    getEnabledTargets() {
        const enabled = [];
        for (const widget of this.widgets || []) {
            const target = widget.targetNode;
            if (widget.nodeKey && Boolean(widget.value) && target)
                enabled.push(target);
        }
        return enabled;
    }
    getActiveTarget() {
        const enabled = this.getEnabledTargets();
        return enabled.length === 1 ? enabled[0] : null;
    }
    rowIsExternallyLinked(widget) {
        return isDrivenByExternalLink(this, this.slotForWidget(widget));
    }
    slotForWidget(widget) {
        var _a;
        return ((_a = this.inputs) !== null && _a !== void 0 ? _a : []).find((input) => { var _a; return (input === null || input === void 0 ? void 0 : input.type) === "BOOLEAN" && ((_a = input === null || input === void 0 ? void 0 : input.widget) === null || _a === void 0 ? void 0 : _a.name) === (widget === null || widget === void 0 ? void 0 : widget.name); });
    }
    removeWidget(widget) {
        var _a, _b;
        const row = typeof widget === "number" ? this.widgets[widget] : widget;
        if (row && typeof ((_b = (_a = globalThis.LGraphNode) === null || _a === void 0 ? void 0 : _a.prototype) === null || _b === void 0 ? void 0 : _b.removeWidget) === "function") {
            globalThis.LGraphNode.prototype.removeWidget.call(this, row);
        }
        else {
            super.removeWidget(widget);
        }
    }
    resolveVirtualOutput(outputSlot) {
        var _a, _b, _c, _d, _e;
        var _f, _g, _h, _j, _k;
        const target = this.getActiveTarget();
        const graph = this.graph;
        if (!target || !graph)
            return undefined;
        const outgoingTypes = [...((_f = (_b = (_a = graph.links) === null || _a === void 0 ? void 0 : _a.values) === null || _b === void 0 ? void 0 : _b.call(_a)) !== null && _f !== void 0 ? _f : [])]
            .filter((link) => String(link.origin_id) === String(this.id) && Number(link.origin_slot) === Number(outputSlot))
            .map((link) => link.type)
            .filter((type) => type != null);
        const wanted = outgoingTypes.find((type) => type !== "*");
        const candidates = [];
        for (const input of (_g = this.inputs) !== null && _g !== void 0 ? _g : []) {
            if ((input === null || input === void 0 ? void 0 : input.link) == null)
                continue;
            const link = (_c = graph.getLink) === null || _c === void 0 ? void 0 : _c.call(graph, input.link);
            if (!link || link.origin_slot == null)
                continue;
            let originId = link.origin_id;
            let originSlot = Number(link.origin_slot);
            if (String(originId) === SUBGRAPH_INPUT_ID) {
                const resolved = resolveSubgraphInputSource(graph, originSlot);
                const source = resolved.find((node) => String(node.id) === String(target.id));
                if (!source)
                    continue;
                const upstreamLink = [...((_h = (_e = (_d = graph.links) === null || _d === void 0 ? void 0 : _d.values) === null || _e === void 0 ? void 0 : _e.call(_d)) !== null && _h !== void 0 ? _h : [])].find((candidate) => String(candidate.target_id) === String(target.id) &&
                    String(candidate.origin_id) !== SUBGRAPH_INPUT_ID &&
                    (candidate.target_slot === originSlot || candidate.type === link.type));
                if (!upstreamLink || upstreamLink.origin_slot == null)
                    continue;
                originId = upstreamLink.origin_id;
                originSlot = Number(upstreamLink.origin_slot);
            }
            if (String(originId) !== String(target.id))
                continue;
            candidates.push({ type: link.type, slot: originSlot });
        }
        if (!candidates.length)
            return undefined;
        const chosen = (_k = (wanted
            ? ((_j = candidates.find((candidate) => candidate.type === wanted)) !== null && _j !== void 0 ? _j : candidates.find((candidate) => candidate.type === "*"))
            : candidates[0])) !== null && _k !== void 0 ? _k : candidates[0];
        return chosen ? { node: target, slot: chosen.slot } : undefined;
    }
    validateDownstreamLink() {
        const enabled = this.getEnabledTargets();
        if (enabled.length <= 1)
            return true;
        const names = enabled.map((n) => n.title || "(unnamed)").join(", ");
        showWarning("Only one node may be enabled before linking downstream", `Currently enabled (${enabled.length}): ${names}\nTurn off all but one, then connect again.`);
        return false;
    }
    constructor(title) {
        super(title);
        this.inputsPassThroughFollowing = PassThroughFollowing.ALL;
        this.isVirtualNode = true;
        this.serialize_widgets = true;
        this.modeOn = -1;
        this.modeOff = -1;
        this.savedRowValues = null;
        this.savedPositionalValues = null;
        this.restoringWorkflow = false;
        this.sourceWatchers = new Map();
        this.actionBridge = new NodeModeActionBridge(this, (widget) => (widget === null || widget === void 0 ? void 0 : widget.nodeKey) ? (value) => { var _a; return (_a = widget.doModeChange) === null || _a === void 0 ? void 0 : _a.call(widget, value); } : null);
        this.installArrowOverlay();
        this.properties[PROPERTY_MATCH_COLORS] = "none";
        this.properties[PROPERTY_MATCH_TITLE] = "";
        this.properties[PROPERTY_SHOW_NAV] = true;
        this.properties[PROPERTY_SHOW_ALL_GRAPHS] = true;
        this.properties[PROPERTY_SORT] = "position";
        this.properties[PROPERTY_SORT_CUSTOM_ALPHA] = "";
        this.properties["toggleRestriction"] = "default";
    }
    onConstructed() {
        wait(10).then(() => {
            if (this.modeOn < 0 || this.modeOff < 0) {
                throw new Error("modeOn and modeOff must be overridden.");
            }
        });
        this.addOutput("OPT_CONNECTION", "*");
        this.hookPropertyChanges();
        return super.onConstructed();
    }
    hookPropertyChanges() {
        hookControllerProperties(this, new Set([
            PROPERTY_MATCH_COLORS,
            PROPERTY_MATCH_TITLE,
            PROPERTY_SHOW_NAV,
            PROPERTY_SHOW_ALL_GRAPHS,
            PROPERTY_SORT,
            PROPERTY_SORT_CUSTOM_ALPHA,
            PROPERTY_TOGGLE_RESTRICTION,
        ]), (name) => {
            if (name === PROPERTY_TOGGLE_RESTRICTION) {
                this.enforceToggleRestriction();
            }
            NODE_MODE_CHANGER_SERVICE.scheduleRun();
        });
    }
    enforceToggleRestriction() {
        var _a;
        var _b, _c, _d;
        const restriction = String((_b = (_a = this.properties) === null || _a === void 0 ? void 0 : _a[PROPERTY_TOGGLE_RESTRICTION]) !== null && _b !== void 0 ? _b : "default");
        if (!restriction.includes(" one")) {
            return;
        }
        const rows = ((_c = this.widgets) !== null && _c !== void 0 ? _c : []).filter((widget) => (widget === null || widget === void 0 ? void 0 : widget.nodeKey) && widget.targetNode && typeof widget.doModeChange === "function");
        if (!rows.length) {
            return;
        }
        const retained = (_d = rows.find((widget) => !!widget.value)) !== null && _d !== void 0 ? _d : (restriction === "always one" ? rows[0] : null);
        let changed = false;
        for (const widget of rows) {
            const shouldBeOn = widget === retained;
            const targetIsOn = widget.targetNode.mode === this.modeOn;
            if (!!widget.value === shouldBeOn && targetIsOn === shouldBeOn) {
                continue;
            }
            widget.doModeChange(shouldBeOn, true);
            changed = true;
        }
        if (changed) {
            this.setDirtyCanvas(true, true);
        }
    }
    onRemoved() {
        var _a;
        NODE_MODE_CHANGER_SERVICE.remove(this);
        this.actionBridge.dispose();
        for (const unwatch of this.sourceWatchers.values()) {
            unwatch();
        }
        this.sourceWatchers.clear();
        (_a = super.onRemoved) === null || _a === void 0 ? void 0 : _a.call(this);
    }
    onConnectionsChange(...args) {
        var _a, _b;
        var _c;
        const [slotType, slotIndex, connected] = args;
        (_a = super.onConnectionsChange) === null || _a === void 0 ? void 0 : _a.apply(this, args);
        if (connected && slotType === 2) {
            if (!this.validateDownstreamLink()) {
                const graph = (_c = this.graph) !== null && _c !== void 0 ? _c : app.graph;
                const outIndex = Number(slotIndex);
                (_b = graph === null || graph === void 0 ? void 0 : graph.setDirtyCanvas) === null || _b === void 0 ? void 0 : _b.call(graph, true, true);
                setTimeout(() => {
                    var _a;
                    try {
                        this.disconnectOutput(outIndex);
                    }
                    catch (e) {
                        console.error(e);
                    }
                    (_a = graph === null || graph === void 0 ? void 0 : graph.setDirtyCanvas) === null || _a === void 0 ? void 0 : _a.call(graph, true, true);
                }, 0);
            }
        }
    }
    onAdded(graph) {
        var _a;
        (_a = super.onAdded) === null || _a === void 0 ? void 0 : _a.call(this, graph);
        NODE_MODE_CHANGER_SERVICE.add(this);
        this.actionBridge.hook(graph);
        this.updateComputedDisabled();
        this.actionBridge.bindRows();
    }
    collectAutomaticNodes() {
        var _a, _b;
        var _c;
        const controllerTypes = new Set([
            NodeTypesString.FAST_MUTER,
            NodeTypesString.FAST_BYPASSER,
            NodeTypesString.FAST_GROUPS_MUTER,
            NodeTypesString.FAST_GROUPS_BYPASSER,
            NodeTypesString.FAST_ACTIONS_BUTTON,
        ]);
        const showAllGraphs = ((_a = this.properties) === null || _a === void 0 ? void 0 : _a[PROPERTY_SHOW_ALL_GRAPHS]) !== false;
        const root = (_c = (_b = this.graph) === null || _b === void 0 ? void 0 : _b.rootGraph) !== null && _c !== void 0 ? _c : app.graph;
        const nodes = [];
        for (const node of NODE_MODE_CHANGER_SERVICE.getGraphNodes(root)) {
            if (node === this || controllerTypes.has(node.type))
                continue;
            if (!showAllGraphs && node.graph !== root)
                continue;
            nodes.push(node);
        }
        return nodes;
    }
    hasMatchCondition() {
        var _a, _b;
        var _c, _d;
        const title = String((_c = (_a = this.properties) === null || _a === void 0 ? void 0 : _a[PROPERTY_MATCH_TITLE]) !== null && _c !== void 0 ? _c : "").trim();
        const colors = String((_d = (_b = this.properties) === null || _b === void 0 ? void 0 : _b[PROPERTY_MATCH_COLORS]) !== null && _d !== void 0 ? _d : "").trim();
        return Boolean(title || normalizeColorList(colors).length);
    }
    getTargetNodes(linkedNodes) {
        if (linkedNodes.length)
            return this.filterAndSortNodes(linkedNodes);
        if (!this.hasMatchCondition())
            return [];
        return this.filterAndSortNodes(this.collectAutomaticNodes());
    }
    configure(info) {
        var _a;
        var _b;
        this.restoringWorkflow = true;
        try {
            super.configure(info);
            const colors = String((_b = (_a = this.properties) === null || _a === void 0 ? void 0 : _a[PROPERTY_MATCH_COLORS]) !== null && _b !== void 0 ? _b : "").trim();
            if (!colors || colors.toLowerCase() === "none") {
                this.properties[PROPERTY_MATCH_COLORS] = "none";
            }
            this.savedRowValues = savedNamedWidgetValues(info);
            this.savedPositionalValues = Array.isArray(info === null || info === void 0 ? void 0 : info.widgets_values)
                ? info.widgets_values.filter((value) => typeof value === "boolean")
                : null;
            this.buildRowsNow(false);
        }
        finally {
            this.restoringWorkflow = false;
        }
        queueMicrotask(() => {
            if (this.graph && !this.removed)
                this.buildRowsNow();
        });
    }
    buildRowsNow(prune = true) {
        if (!this.graph) {
            return;
        }
        this.handleLinkedNodesStabilization(getConnectedInputNodesAndFilterPassThroughs(this), prune);
    }
    filterAndSortNodes(linkedNodes) {
        var _a, _b, _c, _d;
        var _e, _f, _g, _h;
        let nodes = [...linkedNodes];
        const filterColors = normalizeColorList(String((_e = (_a = this.properties) === null || _a === void 0 ? void 0 : _a[PROPERTY_MATCH_COLORS]) !== null && _e !== void 0 ? _e : ""), (color) => { var _a, _b, _c; return (_c = (_b = (_a = globalThis.LGraphCanvas) === null || _a === void 0 ? void 0 : _a.node_colors) === null || _b === void 0 ? void 0 : _b[color]) === null || _c === void 0 ? void 0 : _c.color; });
        nodes = filterByTitleAndColor(nodes, String((_f = (_b = this.properties) === null || _b === void 0 ? void 0 : _b[PROPERTY_MATCH_TITLE]) !== null && _f !== void 0 ? _f : "").trim(), filterColors, (node) => node.title, (node) => node.color);
        return sortByProperty(nodes, String((_g = (_c = this.properties) === null || _c === void 0 ? void 0 : _c[PROPERTY_SORT]) !== null && _g !== void 0 ? _g : "position"), String((_h = (_d = this.properties) === null || _d === void 0 ? void 0 : _d[PROPERTY_SORT_CUSTOM_ALPHA]) !== null && _h !== void 0 ? _h : ""), (node) => node.title, (node) => node.pos);
    }
    watchFilterSources(nodes) {
        const keep = new Set(nodes);
        for (const [node, unwatch] of this.sourceWatchers) {
            if (!keep.has(node)) {
                unwatch();
                this.sourceWatchers.delete(node);
            }
        }
        for (const node of nodes) {
            if (this.sourceWatchers.has(node)) {
                continue;
            }
            const unwatchColor = watchObjectProperty(node, "color", () => {
                NODE_MODE_CHANGER_SERVICE.scheduleRun();
            });
            const unwatchTitle = watchObjectProperty(node, "title", () => {
                NODE_MODE_CHANGER_SERVICE.scheduleRun();
            });
            this.sourceWatchers.set(node, () => {
                unwatchColor();
                unwatchTitle();
            });
        }
    }
    boundaryRows() {
        var _a;
        var _b;
        const rows = [];
        for (const input of (_b = this.inputs) !== null && _b !== void 0 ? _b : []) {
            if (String(input === null || input === void 0 ? void 0 : input.type) !== "BOOLEAN" || !((_a = input === null || input === void 0 ? void 0 : input.widget) === null || _a === void 0 ? void 0 : _a.name))
                continue;
            rows.push({ name: input.widget.name, input });
        }
        return rows;
    }
    explicitTargetsFromInputs(linkedNodes = []) {
        var _a, _b;
        var _c, _d, _e, _f, _g;
        const targets = [];
        const graph = this.graph;
        const exists = (node) => { var _a, _b, _c; return !!node && (((_a = graph === null || graph === void 0 ? void 0 : graph.getNodeById) === null || _a === void 0 ? void 0 : _a.call(graph, node.id)) === node || ((_c = (_b = graph === null || graph === void 0 ? void 0 : graph.nodes) === null || _b === void 0 ? void 0 : _b.includes) === null || _c === void 0 ? void 0 : _c.call(_b, node))); };
        const add = (node) => {
            if (node && !targets.includes(node))
                targets.push(node);
        };
        for (const input of (_c = this.inputs) !== null && _c !== void 0 ? _c : []) {
            const link = (input === null || input === void 0 ? void 0 : input.link) != null ? (_a = graph === null || graph === void 0 ? void 0 : graph.getLink) === null || _a === void 0 ? void 0 : _a.call(graph, input.link) : null;
            if (!link)
                continue;
            if (String(link.origin_id) === SUBGRAPH_INPUT_ID) {
                const row = (_e = inputWidgetFor(input, (_d = this.widgets) !== null && _d !== void 0 ? _d : [])) !== null && _e !== void 0 ? _e : ((_f = this.widgets) !== null && _f !== void 0 ? _f : []).find((candidate) => this.slotForWidget(candidate) === input);
                const target = row === null || row === void 0 ? void 0 : row.targetNode;
                if (!exists(target))
                    continue;
                const linked = linkedNodes.includes(target);
                const booleanProducer = ((_g = target.outputs) !== null && _g !== void 0 ? _g : []).some((output) => {
                    var _a;
                    const type = String((_a = output === null || output === void 0 ? void 0 : output.type) !== null && _a !== void 0 ? _a : "").toUpperCase();
                    return type === "BOOLEAN" || type === "*";
                });
                if (linked || booleanProducer)
                    add(target);
                continue;
            }
            add((_b = graph === null || graph === void 0 ? void 0 : graph.getNodeById) === null || _b === void 0 ? void 0 : _b.call(graph, link.origin_id));
        }
        return targets;
    }
    handleLinkedNodesStabilization(linkedNodes, prune = true) {
        var _a, _b, _c, _d, _e, _f, _g;
        var _h, _j, _k, _l, _m;
        const explicitTargets = this.explicitTargetsFromInputs(linkedNodes);
        const effectiveLinked = explicitTargets.length ? explicitTargets : linkedNodes;
        const candidates = linkedNodes.length
            ? linkedNodes
            : this.hasMatchCondition()
                ? this.collectAutomaticNodes()
                : [];
        this.watchFilterSources(candidates);
        let changed = false;
        const nodes = this.getTargetNodes(effectiveLinked);
        if (!this.widgets.length && this.restoringWorkflow) {
            const graphNodes = (_h = (_a = this.graph) === null || _a === void 0 ? void 0 : _a.nodes) !== null && _h !== void 0 ? _h : [];
            for (const { name, input } of this.boundaryRows()) {
                const nodeKey = String((_j = input.name) !== null && _j !== void 0 ? _j : "");
                const target = (_k = graphNodes.find((node) => { var _a; return `${(_a = node.graph) === null || _a === void 0 ? void 0 : _a.id}:${node.id}` === nodeKey; })) !== null && _k !== void 0 ? _k : graphNodes.find((node) => formatRowLabel(node) === name);
                if (!target || target === this)
                    continue;
                const saved = (_b = this.savedRowValues) === null || _b === void 0 ? void 0 : _b[name];
                const row = createNodeModeToggleRowWidget(target, this, `${(_c = target.graph) === null || _c === void 0 ? void 0 : _c.id}:${target.id}`, input, typeof saved === "boolean" ? saved : undefined, name);
                if (row)
                    changed = true;
            }
        }
        const plannedSlots = planRowInputSlots(this, nodes
            .filter((node) => {
            var _a;
            var _b;
            const graphId = (_b = (_a = node.graph) === null || _a === void 0 ? void 0 : _a.id) !== null && _b !== void 0 ? _b : app.graph.id;
            const nodeKey = `${graphId}:${node.id}`;
            return !this.widgets.some((w) => w.nodeKey === nodeKey);
        })
            .map((node) => {
            var _a;
            var _b;
            const graphId = (_b = (_a = node.graph) === null || _a === void 0 ? void 0 : _a.id) !== null && _b !== void 0 ? _b : app.graph.id;
            return {
                target: node,
                nodeKey: `${graphId}:${node.id}`,
                identity: node.id,
                label: formatRowLabel(node),
            };
        }));
        let index = 0;
        for (const node of nodes) {
            const graphId = (_l = (_d = node.graph) === null || _d === void 0 ? void 0 : _d.id) !== null && _l !== void 0 ? _l : app.graph.id;
            const nodeKey = `${graphId}:${node.id}`;
            let widget = this.widgets.find((w) => w.nodeKey === nodeKey);
            const label = formatRowLabel(node);
            if (!widget) {
                const restored = this.widgets.find((w) => !w.nodeKey && w.name === label);
                if (restored)
                    widget = restored;
            }
            if (!widget) {
                const saved = (_e = this.savedRowValues) === null || _e === void 0 ? void 0 : _e[label];
                const initialValue = typeof saved === "boolean" ? saved : (_f = this.savedPositionalValues) === null || _f === void 0 ? void 0 : _f[index];
                widget = createNodeModeToggleRowWidget(node, this, nodeKey, plannedSlots.get(node), typeof initialValue === "boolean" ? initialValue : undefined);
                if (!widget)
                    continue;
                changed = true;
            }
            const row = widget;
            row.nodeKey = nodeKey;
            row.targetNode = node;
            if (row.label !== label) {
                row.label = label;
                changed = true;
            }
            if (!this.restoringWorkflow) {
                const shouldBeOn = node.mode === this.modeOn;
                if (!((_g = row.isDrivenByLink) === null || _g === void 0 ? void 0 : _g.call(row)) && Boolean(row.value) !== shouldBeOn) {
                    row.value = shouldBeOn;
                }
            }
            if (this.widgets[index] !== widget) {
                const oldIndex = this.widgets.findIndex((w) => w === widget);
                this.widgets.splice(index, 0, this.widgets.splice(oldIndex, 1)[0]);
            }
            index++;
        }
        if (prune && !this.restoringWorkflow) {
            this.savedRowValues = null;
            this.savedPositionalValues = null;
            while (this.widgets.length > index) {
                this.removeWidget(index);
                changed = true;
            }
            if (this.inputs) {
                for (let i = this.inputs.length - 1; i >= 0; i--) {
                    const input = this.inputs[i];
                    const bound = ((_m = this.widgets) !== null && _m !== void 0 ? _m : []).some((row) => input._widget === row || this.slotForWidget(row) === input);
                    if (input.type === "BOOLEAN" && !bound) {
                        this.removeInput(i);
                        changed = true;
                    }
                }
            }
        }
        if (changed) {
            const needed = this.computeSize(undefined);
            this.setSize([this.size[0], Math.max(this.size[1], needed[1])]);
        }
        this.updateComputedDisabled();
        this.actionBridge.bindRows();
        scheduleControllerSync(this);
        return changed;
    }
    forceWidgetOff(widget, skipOtherNodeCheck) {
        var _a;
        (_a = widget === null || widget === void 0 ? void 0 : widget.doModeChange) === null || _a === void 0 ? void 0 : _a.call(widget, false, skipOtherNodeCheck);
    }
    forceWidgetOn(widget, skipOtherNodeCheck) {
        var _a;
        (_a = widget === null || widget === void 0 ? void 0 : widget.doModeChange) === null || _a === void 0 ? void 0 : _a.call(widget, true, skipOtherNodeCheck);
    }
    forceWidgetToggle(widget, skipOtherNodeCheck) {
        var _a;
        (_a = widget === null || widget === void 0 ? void 0 : widget.doModeChange) === null || _a === void 0 ? void 0 : _a.call(widget, !widget.value, skipOtherNodeCheck);
    }
    onPointerDown(pointer, node, canvas) {
        return hitTestRowArrow(this, node, canvas, (row) => { var _a; return !!((_a = row === null || row === void 0 ? void 0 : row.nodeKey) !== null && _a !== void 0 ? _a : row === null || row === void 0 ? void 0 : row.fastGroupKey); }, () => { var _a; return !!((_a = this.properties) === null || _a === void 0 ? void 0 : _a[PROPERTY_SHOW_NAV]); });
    }
    installArrowOverlay() {
        installRowArrowOverlay(this, (row) => { var _a; return !!((_a = row === null || row === void 0 ? void 0 : row.nodeKey) !== null && _a !== void 0 ? _a : row === null || row === void 0 ? void 0 : row.fastGroupKey); }, () => { var _a; return !!((_a = this.properties) === null || _a === void 0 ? void 0 : _a[PROPERTY_SHOW_NAV]); });
    }
}
BaseNodeModeChanger.collapsible = false;
BaseNodeModeChanger["@matchColors"] = {
    type: "combo",
    values: MATCH_COLORS,
    multi_select: true,
};
BaseNodeModeChanger["@matchTitle"] = { type: "string" };
BaseNodeModeChanger["@showNav"] = { type: "boolean" };
BaseNodeModeChanger["@showAllGraphs"] = { type: "boolean" };
BaseNodeModeChanger["@sort"] = { type: "combo", values: SORT_VALUES };
BaseNodeModeChanger["@customSortAlphabet"] = { type: "string" };
BaseNodeModeChanger["@toggleRestriction"] = {
    type: "combo",
    values: TOGGLE_RESTRICTIONS,
};
