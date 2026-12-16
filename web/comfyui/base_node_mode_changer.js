import { app } from "../../scripts/app.js";
import { BaseAnyInputConnectedNode } from "./base_any_input_connected_node.js";
import { createNodeModeToggleRowWidget, formatRowLabel, hitTestRowArrow, installRowArrowOverlay, } from "./node_mode_toggle_row.js";
import { scheduleControllerSync } from "./controller_sync.js";
import { watchObjectProperty } from "./source_watch.js";
import { MATCH_COLORS, SORT_VALUES, TOGGLE_RESTRICTIONS } from "./node_properties.js";
import { PROPERTY_MATCH_COLORS, PROPERTY_MATCH_TITLE, PROPERTY_SHOW_ALL_GRAPHS, PROPERTY_SHOW_NAV, PROPERTY_SORT, PROPERTY_SORT_CUSTOM_ALPHA, PROPERTY_TOGGLE_RESTRICTION, filterByTitleAndColor, hookControllerProperties, normalizeColorList, planRowInputSlots, sortByProperty, } from "./mode_changer_shared.js";
import { PassThroughFollowing, SUBGRAPH_INPUT_ID, getConnectedInputNodesAndFilterPassThroughs, resolveSubgraphInputSource, } from "./utils.js";
import { NodeTypesString } from "./constants.js";
import { SubgraphPromotionBridge } from "./subgraph_promoted_controls.js";
import { rgthree } from "./rgthree.js";
import { SERVICE as NODE_MODE_CHANGER_SERVICE } from "./services/node_mode_changer_service.js";
import { wait } from "../../rgthree/common/shared_utils.js";
import { showWarning } from "../../rgthree/common/toast.js";
export class BaseNodeModeChanger extends BaseAnyInputConnectedNode {
    getEnabledTargets() {
        const enabled = [];
        for (const widget of this.widgets || []) {
            const target = widget.targetNode;
            if (widget.value === true && target)
                enabled.push(target);
        }
        return enabled;
    }
    getActiveTarget() {
        const enabled = this.getEnabledTargets();
        return enabled.length === 1 ? enabled[0] : null;
    }
    redirectOutputLinks() {
        var _a, _b;
        var _c, _d, _e;
        const restores = [];
        const active = this.getActiveTarget();
        if (!active)
            return restores;
        const previousMode = active.mode;
        if (previousMode === 2 || previousMode === 4) {
            active.mode = this.modeOn;
            restores.push(() => {
                active.mode = previousMode;
            });
        }
        const graph = (_c = this.graph) !== null && _c !== void 0 ? _c : app.graph;
        const resolveOrigin = (type) => {
            var _a, _b;
            var _c, _d, _e, _f, _g, _h, _j, _k, _l;
            const activeId = active.id;
            const candidates = [];
            for (const input of this.inputs || []) {
                const linkId = input === null || input === void 0 ? void 0 : input.link;
                if (linkId == null)
                    continue;
                const link = (_d = (_c = (_a = graph === null || graph === void 0 ? void 0 : graph.getLink) === null || _a === void 0 ? void 0 : _a.call(graph, linkId)) !== null && _c !== void 0 ? _c : (_b = graph === null || graph === void 0 ? void 0 : graph._links) === null || _b === void 0 ? void 0 : _b[linkId]) !== null && _d !== void 0 ? _d : null;
                if (!link)
                    continue;
                const originId = (_e = link.origin_id) !== null && _e !== void 0 ? _e : link.originNodeId;
                if (String(originId) === String(activeId)) {
                    candidates.push(link);
                    continue;
                }
                if (String(originId) === SUBGRAPH_INPUT_ID) {
                    const resolved = resolveSubgraphInputSource((graph !== null && graph !== void 0 ? graph : app.graph), Number((_g = (_f = link.origin_slot) !== null && _f !== void 0 ? _f : link.originSlot) !== null && _g !== void 0 ? _g : 0));
                    if (resolved.some((n) => String(n.id) === String(activeId))) {
                        candidates.push(link);
                    }
                }
            }
            if (!candidates.length)
                return null;
            const wanted = type == null || type === "*" ? null : type;
            const exact = (_j = (wanted
                ? (_h = candidates.find((l) => l.type === wanted)) !== null && _h !== void 0 ? _h : candidates.find((l) => l.type === "*") : candidates[0])) !== null && _j !== void 0 ? _j : candidates[0];
            if (!exact)
                return null;
            const slot = (_k = exact.origin_slot) !== null && _k !== void 0 ? _k : exact.originSlot;
            if (slot == null)
                return null;
            return { id: (_l = exact.origin_id) !== null && _l !== void 0 ? _l : exact.originNodeId, slot: Number(slot) };
        };
        for (const output of this.outputs || []) {
            const links = output === null || output === void 0 ? void 0 : output.links;
            if (!Array.isArray(links))
                continue;
            for (const linkId of links) {
                const link = (_e = (_d = (_a = graph === null || graph === void 0 ? void 0 : graph.getLink) === null || _a === void 0 ? void 0 : _a.call(graph, linkId)) !== null && _d !== void 0 ? _d : (_b = graph === null || graph === void 0 ? void 0 : graph._links) === null || _b === void 0 ? void 0 : _b[linkId]) !== null && _e !== void 0 ? _e : null;
                if (!link)
                    continue;
                const origin = resolveOrigin(link.type);
                if (!origin)
                    continue;
                const hadOriginId = link.origin_id;
                const hadOriginSlot = link.origin_slot;
                const hadOriginNodeId = link.originNodeId;
                const hadOriginSlotRef = link.originSlot;
                link.origin_id = origin.id;
                link.origin_slot = origin.slot;
                try {
                    if (hadOriginNodeId !== undefined)
                        link.originNodeId = origin.id;
                    if (hadOriginSlotRef !== undefined)
                        link.originSlot = origin.slot;
                }
                catch {
                }
                restores.push(() => {
                    link.origin_id = hadOriginId;
                    link.origin_slot = hadOriginSlot;
                    try {
                        if (hadOriginNodeId !== undefined)
                            link.originNodeId = hadOriginNodeId;
                        if (hadOriginSlotRef !== undefined)
                            link.originSlot = hadOriginSlotRef;
                    }
                    catch {
                    }
                });
            }
        }
        return restores;
    }
    beginPromptRedirect() {
        var _a;
        if ((_a = this.__rgthreePromptRestores) === null || _a === void 0 ? void 0 : _a.length)
            return;
        try {
            this.__rgthreePromptRestores = this.redirectOutputLinks();
        }
        catch (e) {
            console.error(e);
            this.__rgthreePromptRestores = [];
        }
    }
    endPromptRedirect() {
        const restores = this.__rgthreePromptRestores;
        this.__rgthreePromptRestores = null;
        if (!(restores === null || restores === void 0 ? void 0 : restores.length))
            return;
        for (const restore of restores) {
            try {
                restore();
            }
            catch (e) {
                console.error(e);
            }
        }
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
        this.sourceWatchers = new Map();
        this.pendingToggleValues = null;
        this.pendingToggleNamed = null;
        this.subgraphBridge = new SubgraphPromotionBridge(this, (widget) => !!(widget === null || widget === void 0 ? void 0 : widget.nodeKey));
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
        this.hookPromptEvents();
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
    syncPromotedWidgetsFromSource(sourceWidget) {
        this.subgraphBridge.syncFromRow(sourceWidget);
    }
    hookPromptEvents() {
        const begin = () => this.beginPromptRedirect();
        const end = () => this.endPromptRedirect();
        this.__rgthreeOnGraphToPrompt = begin;
        this.__rgthreeOnGraphToPromptEnd = end;
        rgthree.addEventListener("graph-to-prompt", begin);
        rgthree.addEventListener("graph-to-prompt-end", end);
    }
    onRemoved() {
        var _a;
        NODE_MODE_CHANGER_SERVICE.remove(this);
        this.subgraphBridge.dispose();
        for (const unwatch of this.sourceWatchers.values()) {
            unwatch();
        }
        this.sourceWatchers.clear();
        const begin = this.__rgthreeOnGraphToPrompt;
        const end = this.__rgthreeOnGraphToPromptEnd;
        if (begin)
            rgthree.removeEventListener("graph-to-prompt", begin);
        if (end)
            rgthree.removeEventListener("graph-to-prompt-end", end);
        this.endPromptRedirect();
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
        this.subgraphBridge.hook(graph);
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
        var _b, _c;
        super.configure(info);
        const colors = String((_b = (_a = this.properties) === null || _a === void 0 ? void 0 : _a[PROPERTY_MATCH_COLORS]) !== null && _b !== void 0 ? _b : "").trim();
        if (!colors || colors.toLowerCase() === "none") {
            this.properties[PROPERTY_MATCH_COLORS] = "none";
        }
        this.pendingToggleValues = Array.isArray(info === null || info === void 0 ? void 0 : info.widgets_values)
            ? info.widgets_values.filter((v) => typeof v === "boolean")
            : null;
        this.pendingToggleNamed = (_c = info === null || info === void 0 ? void 0 : info.widgets_values_named) !== null && _c !== void 0 ? _c : null;
        this.buildRowsNow(false);
        queueMicrotask(() => this.buildRowsNow());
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
    handleLinkedNodesStabilization(linkedNodes, prune = true) {
        var _a, _b, _c, _d, _e, _f;
        var _g;
        const candidates = linkedNodes.length
            ? linkedNodes
            : this.hasMatchCondition()
                ? this.collectAutomaticNodes()
                : [];
        this.watchFilterSources(candidates);
        let changed = false;
        const nodes = this.getTargetNodes(linkedNodes);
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
            const graphId = (_g = (_a = node.graph) === null || _a === void 0 ? void 0 : _a.id) !== null && _g !== void 0 ? _g : app.graph.id;
            const nodeKey = `${graphId}:${node.id}`;
            let widget = this.widgets.find((w) => w.nodeKey === nodeKey);
            const label = formatRowLabel(node);
            const namedValue = (_b = this.pendingToggleNamed) === null || _b === void 0 ? void 0 : _b[label];
            const indexedValue = (_c = this.pendingToggleValues) === null || _c === void 0 ? void 0 : _c[index];
            const pending = typeof namedValue === "boolean" ? namedValue : indexedValue;
            if (!widget) {
                widget = createNodeModeToggleRowWidget(node, this, nodeKey, plannedSlots.get(node));
                if (!widget) {
                    continue;
                }
                widget.value = typeof pending === "boolean" ? pending : node.mode === this.modeOn;
                changed = true;
            }
            const row = widget;
            row.targetNode = node;
            if (row.name !== label) {
                row.name = label;
                changed = true;
            }
            const shouldBeOn = node.mode === this.modeOn;
            if (!((_d = row.isDrivenByLink) === null || _d === void 0 ? void 0 : _d.call(row)) && row.value !== shouldBeOn) {
                row.value = shouldBeOn;
                changed = true;
            }
            if (this.widgets[index] !== widget) {
                const oldIndex = this.widgets.findIndex((w) => w === widget);
                this.widgets.splice(index, 0, this.widgets.splice(oldIndex, 1)[0]);
                changed = true;
            }
            index++;
        }
        if (prune) {
            while (this.widgets.length > index) {
                this.removeWidget(index);
                changed = true;
            }
            if (this.inputs) {
                for (let i = this.inputs.length - 1; i >= 0; i--) {
                    const input = this.inputs[i];
                    const isRowSlot = this.widgets.some((w) => w.inputSlot === input);
                    if (!isRowSlot && input.type === "BOOLEAN") {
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
        this.pendingToggleValues = null;
        this.pendingToggleNamed = null;
        (_f = (_e = this).updateComputedDisabled) === null || _f === void 0 ? void 0 : _f.call(_e);
        this.subgraphBridge.refreshHostBindings();
        this.subgraphBridge.bindRows();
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
