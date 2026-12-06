import { app } from "../../scripts/app.js";
import { BaseAnyInputConnectedNode } from "./base_any_input_connected_node.js";
import { createNodeModeToggleRowWidget } from "./node_mode_toggle_row.js";
import { PassThroughFollowing, SUBGRAPH_INPUT_ID, resolveSubgraphInputSource, } from "./utils.js";
import { NodeTypesString } from "./constants.js";
import { rgthree } from "./rgthree.js";
import { watchGraphChanges } from "./utils_graph_change.js";
import { wait } from "../../rgthree/common/shared_utils.js";
import { showWarning } from "../../rgthree/common/toast.js";
const PROPERTY_MATCH_COLORS = "matchColors";
const PROPERTY_MATCH_TITLE = "matchTitle";
const PROPERTY_SHOW_NAV = "showNav";
const PROPERTY_SHOW_ALL_GRAPHS = "showAllGraphs";
const PROPERTY_SORT = "sort";
const PROPERTY_SORT_CUSTOM_ALPHA = "customSortAlphabet";
export class BaseNodeModeChanger extends BaseAnyInputConnectedNode {
    getEnabledTargets() {
        var _a;
        const enabled = [];
        for (const widget of this.widgets || []) {
            const api = (_a = widget.element) === null || _a === void 0 ? void 0 : _a.rgthreeApi;
            const target = widget.targetNode;
            if ((api === null || api === void 0 ? void 0 : api.toggled) && target)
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
        var _a, _b;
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
        (_b = (_a = this.graph) === null || _a === void 0 ? void 0 : _a.setDirtyCanvas) === null || _b === void 0 ? void 0 : _b.call(_a, true, false);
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
        this.pendingToggleValues = null;
        this.pendingToggleNamed = null;
        this.properties[PROPERTY_MATCH_COLORS] = "";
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
        this.hookGraphChanges();
        return super.onConstructed();
    }
    hookGraphChanges() {
        var _a;
        const graph = (_a = this.graph) !== null && _a !== void 0 ? _a : app.graph;
        if (!graph)
            return;
        this.__rgthreeGraphOff = watchGraphChanges(graph, () => {
            if (this.__rgthreeGraphTimer)
                return;
            this.__rgthreeGraphTimer = setTimeout(() => {
                this.__rgthreeGraphTimer = null;
                this.scheduleStabilizeWidgets(0);
            }, 30);
        });
    }
    hookPropertyChanges() {
        const watched = new Set([
            PROPERTY_MATCH_COLORS,
            PROPERTY_MATCH_TITLE,
            PROPERTY_SHOW_NAV,
            PROPERTY_SHOW_ALL_GRAPHS,
            PROPERTY_SORT,
            PROPERTY_SORT_CUSTOM_ALPHA,
            "toggleRestriction",
        ]);
        const original = this.setProperty;
        if (typeof original !== "function" || this.__rgthreePropsHooked)
            return;
        this.__rgthreePropsHooked = true;
        this.setProperty = (name, value) => {
            const result = original.call(this, name, value);
            if (watched.has(name)) {
                this.scheduleStabilizeWidgets(0);
            }
            return result;
        };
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
        const begin = this.__rgthreeOnGraphToPrompt;
        const end = this.__rgthreeOnGraphToPromptEnd;
        if (begin)
            rgthree.removeEventListener("graph-to-prompt", begin);
        if (end)
            rgthree.removeEventListener("graph-to-prompt-end", end);
        const off = this.__rgthreeGraphOff;
        if (off)
            off();
        this.__rgthreeGraphOff = null;
        clearTimeout(this.__rgthreeGraphTimer);
        this.__rgthreeGraphTimer = null;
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
        this.scheduleStabilizeWidgets(100);
    }
    collectAutomaticNodes() {
        var _a, _b;
        const controllerTypes = new Set([
            NodeTypesString.FAST_MUTER,
            NodeTypesString.FAST_BYPASSER,
            NodeTypesString.FAST_GROUPS_MUTER,
            NodeTypesString.FAST_GROUPS_BYPASSER,
            NodeTypesString.FAST_ACTIONS_BUTTON,
        ]);
        const graphs = [app.graph];
        if (((_a = this.properties) === null || _a === void 0 ? void 0 : _a[PROPERTY_SHOW_ALL_GRAPHS]) !== false && ((_b = app.graph.subgraphs) === null || _b === void 0 ? void 0 : _b.values)) {
            for (const subgraph of app.graph.subgraphs.values())
                graphs.push(subgraph);
        }
        const nodes = [];
        for (const graph of graphs) {
            for (const node of graph._nodes) {
                if (node === this || controllerTypes.has(node.type))
                    continue;
                nodes.push(node);
            }
        }
        return nodes;
    }
    hasMatchCondition() {
        var _a, _b;
        var _c, _d;
        const title = String((_c = (_a = this.properties) === null || _a === void 0 ? void 0 : _a[PROPERTY_MATCH_TITLE]) !== null && _c !== void 0 ? _c : "").trim();
        const colors = String((_d = (_b = this.properties) === null || _b === void 0 ? void 0 : _b[PROPERTY_MATCH_COLORS]) !== null && _d !== void 0 ? _d : "").trim();
        return Boolean(title || colors);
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
        super.configure(info);
        this.pendingToggleValues = Array.isArray(info === null || info === void 0 ? void 0 : info.widgets_values)
            ? info.widgets_values.filter((v) => typeof v === "boolean")
            : null;
        this.pendingToggleNamed = (_a = info === null || info === void 0 ? void 0 : info.widgets_values_named) !== null && _a !== void 0 ? _a : null;
    }
    filterAndSortNodes(linkedNodes) {
        var _a, _b, _c, _d;
        var _e, _f, _g, _h;
        let nodes = [...linkedNodes];
        const matchTitle = String((_e = (_a = this.properties) === null || _a === void 0 ? void 0 : _a[PROPERTY_MATCH_TITLE]) !== null && _e !== void 0 ? _e : "").trim();
        if (matchTitle) {
            try {
                const regex = new RegExp(matchTitle, "i");
                nodes = nodes.filter((node) => regex.test(node.title));
            }
            catch (e) {
                console.error(e);
            }
        }
        const filterColors = String((_f = (_b = this.properties) === null || _b === void 0 ? void 0 : _b[PROPERTY_MATCH_COLORS]) !== null && _f !== void 0 ? _f : "")
            .split(",")
            .map((c) => c.trim().toLocaleLowerCase())
            .filter(Boolean)
            .map((color) => {
            var _a;
            const palette = (_a = globalThis.LGraphCanvas) === null || _a === void 0 ? void 0 : _a.node_colors;
            if (palette === null || palette === void 0 ? void 0 : palette[color])
                color = palette[color].color;
            color = color.replace("#", "").toLocaleLowerCase();
            if (color.length === 3)
                color = color.replace(/(.)(.)(.)/g, "$1$1$2$2$3$3");
            return `#${color}`;
        });
        if (filterColors.length) {
            nodes = nodes.filter((node) => {
                var _a;
                let color = (_a = node.color) === null || _a === void 0 ? void 0 : _a.replace("#", "").trim().toLocaleLowerCase();
                if (!color)
                    return false;
                if (color.length === 3)
                    color = color.replace(/(.)(.)(.)/g, "$1$1$2$2$3$3");
                return filterColors.includes(`#${color}`);
            });
        }
        const sort = String((_g = (_c = this.properties) === null || _c === void 0 ? void 0 : _c[PROPERTY_SORT]) !== null && _g !== void 0 ? _g : "position");
        if (sort === "alphanumeric") {
            nodes.sort((a, b) => a.title.localeCompare(b.title));
        }
        else if (sort === "position") {
            nodes.sort((a, b) => {
                const aY = Math.floor(a.pos[1] / 30);
                const bY = Math.floor(b.pos[1] / 30);
                return aY === bY ? Math.floor(a.pos[0] / 30) - Math.floor(b.pos[0] / 30) : aY - bY;
            });
        }
        else if (sort === "custom alphabet") {
            const customAlphaStr = String((_h = (_d = this.properties) === null || _d === void 0 ? void 0 : _d[PROPERTY_SORT_CUSTOM_ALPHA]) !== null && _h !== void 0 ? _h : "")
                .replace(/\n/g, "")
                .toLocaleLowerCase()
                .trim();
            const alphabet = customAlphaStr.includes(",")
                ? customAlphaStr.split(",").map((s) => s.trim()).filter(Boolean)
                : [...customAlphaStr];
            if (alphabet.length) {
                nodes.sort((a, b) => {
                    const aIndex = alphabet.findIndex((alpha) => a.title.toLocaleLowerCase().startsWith(alpha));
                    const bIndex = alphabet.findIndex((alpha) => b.title.toLocaleLowerCase().startsWith(alpha));
                    if (aIndex < 0 && bIndex < 0)
                        return a.title.localeCompare(b.title);
                    if (aIndex < 0)
                        return 1;
                    if (bIndex < 0)
                        return -1;
                    return aIndex === bIndex ? a.title.localeCompare(b.title) : aIndex - bIndex;
                });
            }
        }
        return nodes;
    }
    handleLinkedNodesStabilization(linkedNodes) {
        var _a, _b, _c;
        var _d;
        let changed = false;
        const nodes = this.getTargetNodes(linkedNodes);
        let index = 0;
        for (const node of nodes) {
            const graphId = (_d = (_a = node.graph) === null || _a === void 0 ? void 0 : _a.id) !== null && _d !== void 0 ? _d : app.graph.id;
            const nodeKey = `${graphId}:${node.id}`;
            let widget = this.widgets.find((w) => w.nodeKey === nodeKey);
            const label = `Enable ${node.title}`;
            const namedValue = (_b = this.pendingToggleNamed) === null || _b === void 0 ? void 0 : _b[label];
            const indexedValue = (_c = this.pendingToggleValues) === null || _c === void 0 ? void 0 : _c[index];
            const pending = typeof namedValue === "boolean" ? namedValue : indexedValue;
            if (!widget) {
                this._tempWidth = this.size[0];
                widget = createNodeModeToggleRowWidget(node, this, nodeKey);
                const api = widget.element.rgthreeApi;
                api.label = label;
                api.toggled = typeof pending === "boolean" ? pending : node.mode === this.modeOn;
                changed = true;
            }
            const api = widget.element.rgthreeApi;
            widget.targetNode = node;
            if (api.label !== label) {
                api.label = label;
                changed = true;
            }
            const shouldBeOn = node.mode === this.modeOn;
            if (api.toggled !== shouldBeOn) {
                api.toggled = shouldBeOn;
                changed = true;
            }
            if (this.widgets[index] !== widget) {
                const oldIndex = this.widgets.findIndex((w) => w === widget);
                this.widgets.splice(index, 0, this.widgets.splice(oldIndex, 1)[0]);
                changed = true;
            }
            api.updateView();
            index++;
        }
        while (this.widgets.length > index) {
            this.removeWidget(index);
            changed = true;
        }
        if (changed) {
            this._tempWidth = this.size[0];
            this.setSize(this.computeSize(undefined));
        }
        this.pendingToggleValues = null;
        this.pendingToggleNamed = null;
        return changed;
    }
    forceWidgetOff(widget, skipOtherNodeCheck) {
        var _a, _b;
        (_b = (_a = widget.element) === null || _a === void 0 ? void 0 : _a.rgthreeApi) === null || _b === void 0 ? void 0 : _b.doModeChange(false, skipOtherNodeCheck);
    }
    forceWidgetOn(widget, skipOtherNodeCheck) {
        var _a, _b;
        (_b = (_a = widget.element) === null || _a === void 0 ? void 0 : _a.rgthreeApi) === null || _b === void 0 ? void 0 : _b.doModeChange(true, skipOtherNodeCheck);
    }
    forceWidgetToggle(widget, skipOtherNodeCheck) {
        var _a;
        const api = (_a = widget.element) === null || _a === void 0 ? void 0 : _a.rgthreeApi;
        api === null || api === void 0 ? void 0 : api.doModeChange(!api.toggled, skipOtherNodeCheck);
    }
}
BaseNodeModeChanger.collapsible = false;
BaseNodeModeChanger["@matchColors"] = {
    type: "combo",
    values: ["red", "brown", "green", "blue", "pale_blue", "cyan", "purple", "yellow", "black"],
    multi_select: true,
};
BaseNodeModeChanger["@matchTitle"] = { type: "string" };
BaseNodeModeChanger["@showNav"] = { type: "boolean" };
BaseNodeModeChanger["@showAllGraphs"] = { type: "boolean" };
BaseNodeModeChanger["@sort"] = { type: "combo", values: ["position", "alphanumeric", "custom alphabet"] };
BaseNodeModeChanger["@customSortAlphabet"] = { type: "string" };
BaseNodeModeChanger["@toggleRestriction"] = {
    type: "combo",
    values: ["default", "max one", "always one"],
};
