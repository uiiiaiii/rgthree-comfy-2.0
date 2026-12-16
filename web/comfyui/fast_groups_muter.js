import { app } from "../../scripts/app.js";
import { RgthreeBaseVirtualNode } from "./base_node.js";
import { NodeTypesString } from "./constants.js";
import { SERVICE as FAST_GROUPS_SERVICE } from "./services/fast_groups_service.js";
import { changeModeOfNodes, getGroupNodes, isDrivenByExternalLink } from "./utils.js";
import { hitTestRowArrow, installRowArrowOverlay, isOnNavArrow } from "./node_mode_toggle_row.js";
import { scheduleNavButton } from "./nav_button.js";
import { scheduleControllerSync } from "./controller_sync.js";
import { watchObjectProperty } from "./source_watch.js";
import { MATCH_COLORS, SORT_VALUES, TOGGLE_RESTRICTIONS } from "./node_properties.js";
import { watchNodeMode } from "./mode_watch.js";
import { SubgraphPromotionBridge } from "./subgraph_promoted_controls.js";
import { PROPERTY_MATCH_COLORS, PROPERTY_MATCH_TITLE, PROPERTY_SHOW_ALL_GRAPHS, PROPERTY_SHOW_NAV, PROPERTY_SORT, PROPERTY_SORT_CUSTOM_ALPHA, PROPERTY_TOGGLE_RESTRICTION as PROPERTY_RESTRICTION, applyToggleRestriction, filterByTitleAndColor, hookControllerProperties, normalizeColorList, planRowInputSlots, sortByProperty, } from "./mode_changer_shared.js";
function getFastGroupKey(group) {
    var _a;
    var _b, _c;
    const graphId = (_b = (_a = group.graph) === null || _a === void 0 ? void 0 : _a.id) !== null && _b !== void 0 ? _b : app.graph.id;
    return `${graphId}:${(_c = group.id) !== null && _c !== void 0 ? _c : group.title}`;
}
export class BaseFastGroupsModeChanger extends RgthreeBaseVirtualNode {
    constructor(title = FastGroupsMuter.title) {
        super(title);
        this.modeOn = LiteGraph.ALWAYS;
        this.modeOff = LiteGraph.NEVER;
        this.serialize_widgets = false;
        this.helpActions = "mute and unmute";
        this.groupSourceWatchers = new Map();
        this.subgraphBridge = new SubgraphPromotionBridge(this, (widget) => !!(widget === null || widget === void 0 ? void 0 : widget.fastGroupKey));
        this.installArrowOverlay();
        this.properties[PROPERTY_MATCH_COLORS] = "none";
        this.properties[PROPERTY_MATCH_TITLE] = "";
        this.properties[PROPERTY_SHOW_NAV] = true;
        this.properties[PROPERTY_SHOW_ALL_GRAPHS] = true;
        this.properties[PROPERTY_SORT] = "position";
        this.properties[PROPERTY_SORT_CUSTOM_ALPHA] = "";
        this.properties[PROPERTY_RESTRICTION] = "default";
    }
    onConstructed() {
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
            PROPERTY_RESTRICTION,
        ]), () => FAST_GROUPS_SERVICE.refreshNow());
    }
    configure(info) {
        var _a;
        var _b;
        super.configure(info);
        const colors = String((_b = (_a = this.properties) === null || _a === void 0 ? void 0 : _a[PROPERTY_MATCH_COLORS]) !== null && _b !== void 0 ? _b : "").trim();
        if (!colors || colors.toLowerCase() === "none") {
            this.properties[PROPERTY_MATCH_COLORS] = "none";
        }
        this.refreshWidgets(false);
        queueMicrotask(() => this.refreshWidgets());
    }
    onAdded(graph) {
        FAST_GROUPS_SERVICE.addFastGroupNode(this);
        this.subgraphBridge.hook(graph);
    }
    onRemoved() {
        for (const unwatch of this.groupSourceWatchers.values()) {
            unwatch();
        }
        this.groupSourceWatchers.clear();
        this.subgraphBridge.dispose();
        FAST_GROUPS_SERVICE.removeFastGroupNode(this);
    }
    watchGroupSources(groups) {
        const keep = new Set(groups);
        for (const [group, unwatch] of this.groupSourceWatchers) {
            if (!keep.has(group)) {
                unwatch();
                this.groupSourceWatchers.delete(group);
            }
        }
        for (const group of groups) {
            if (this.groupSourceWatchers.has(group)) {
                continue;
            }
            const unwatchColor = watchObjectProperty(group, "color", () => {
                FAST_GROUPS_SERVICE.refreshNow();
            });
            const unwatchTitle = watchObjectProperty(group, "title", () => {
                FAST_GROUPS_SERVICE.refreshNow();
            });
            this.groupSourceWatchers.set(group, () => {
                unwatchColor();
                unwatchTitle();
            });
        }
    }
    refreshWidgets(prune = true) {
        var _a, _b, _c, _d, _e, _f;
        var _g, _h, _j, _k, _l;
        let sort = this.getPropString(PROPERTY_SORT, '') || "position";
        let customAlpha = "";
        if (sort === "custom alphabet") {
            customAlpha = this.getPropString(PROPERTY_SORT_CUSTOM_ALPHA, '').replace(/\n/g, "");
            const hasAlpha = customAlpha.includes(",")
                ? customAlpha.split(",").some((entry) => entry.trim())
                : customAlpha.trim();
            if (!hasAlpha) {
                sort = "alphanumeric";
                customAlpha = "";
            }
        }
        const root = (_g = (_a = this.graph) === null || _a === void 0 ? void 0 : _a.rootGraph) !== null && _g !== void 0 ? _g : app.graph;
        let groups = [...FAST_GROUPS_SERVICE.getGroups(sort, root)];
        this.watchGroupSources(groups);
        if (sort === "custom alphabet") {
            groups = sortByProperty(groups, sort, customAlpha, (group) => group.title, (group) => group._pos);
        }
        const filterColors = normalizeColorList((_h = (_b = this.properties) === null || _b === void 0 ? void 0 : _b[PROPERTY_MATCH_COLORS]) !== null && _h !== void 0 ? _h : "", (color) => { var _a; return (_a = LGraphCanvas.node_colors[color]) === null || _a === void 0 ? void 0 : _a.groupcolor; });
        const matchTitle = this.getPropString(PROPERTY_MATCH_TITLE, '').trim();
        const showAllGraphs = (_c = this.properties) === null || _c === void 0 ? void 0 : _c[PROPERTY_SHOW_ALL_GRAPHS];
        const currentGraph = (_k = (_j = app.canvas.getCurrentGraph()) !== null && _j !== void 0 ? _j : this.graph) !== null && _k !== void 0 ? _k : root;
        const visibleGroups = filterByTitleAndColor(groups, matchTitle, filterColors, (group) => group.title, (group) => group.color).filter((group) => showAllGraphs || group.graph === currentGraph);
        const plannedSlots = planRowInputSlots(this, visibleGroups
            .filter((group) => {
            var _a;
            const groupKey = getFastGroupKey(group);
            return !((_a = this.widgets) !== null && _a !== void 0 ? _a : []).some((w) => (w === null || w === void 0 ? void 0 : w.fastGroupKey) === groupKey);
        })
            .map((group) => { var _a; return ({
            target: group,
            nodeKey: getFastGroupKey(group),
            identity: (_a = group.id) !== null && _a !== void 0 ? _a : group.title,
            label: `Enable ${group.title}`,
        }); }));
        let index = 0;
        for (const group of visibleGroups) {
            let isDirty = false;
            const widgetLabel = `Enable ${group.title}`;
            const groupKey = getFastGroupKey(group);
            let widget = this.widgets.find((w) => w.fastGroupKey === groupKey);
            if (!widget) {
                widget = createFastGroupsToggleRowWidget(group, this, groupKey, plannedSlots.get(group));
                const needed = this.computeSize();
                this.setSize([this.size[0], Math.max(this.size[1], needed[1])]);
                isDirty = true;
            }
            widget.group = group;
            if (widget.name != widgetLabel) {
                widget.name = widgetLabel;
                isDirty = true;
            }
            if (group.rgthree_hasAnyActiveNode != null &&
                widget.value != group.rgthree_hasAnyActiveNode) {
                if (!((_d = widget.isDrivenByLink) === null || _d === void 0 ? void 0 : _d.call(widget))) {
                    widget.value = group.rgthree_hasAnyActiveNode;
                }
                isDirty = true;
            }
            if (this.widgets[index] !== widget) {
                const oldIndex = this.widgets.findIndex((w) => w === widget);
                this.widgets.splice(index, 0, this.widgets.splice(oldIndex, 1)[0]);
                isDirty = true;
            }
            if (isDirty) {
                this.setDirtyCanvas(true, false);
            }
            index++;
        }
        if (prune) {
            while ((this.widgets || [])[index]) {
                this.removeWidget(index);
            }
            if (this.inputs) {
                for (let i = this.inputs.length - 1; i >= 0; i--) {
                    const input = this.inputs[i];
                    const isRowSlot = ((_l = this.widgets) !== null && _l !== void 0 ? _l : []).some((w) => w.inputSlot === input);
                    if (!isRowSlot && input.type === "BOOLEAN") {
                        this.removeInput(i);
                    }
                }
            }
        }
        (_f = (_e = this).updateComputedDisabled) === null || _f === void 0 ? void 0 : _f.call(_e);
        this.subgraphBridge.refreshHostBindings();
        this.subgraphBridge.bindRows();
        scheduleControllerSync(this);
    }
    syncPromotedWidgetsFromSource(sourceWidget) {
        this.subgraphBridge.syncFromRow(sourceWidget);
    }
    onPointerDown(pointer, node, canvas) {
        return hitTestRowArrow(this, node, canvas, (row) => { var _a; return !!((_a = row === null || row === void 0 ? void 0 : row.nodeKey) !== null && _a !== void 0 ? _a : row === null || row === void 0 ? void 0 : row.fastGroupKey); }, () => { var _a; return !!((_a = this.properties) === null || _a === void 0 ? void 0 : _a[PROPERTY_SHOW_NAV]); });
    }
    computeSize(out) {
        return super.computeSize(out);
    }
    async handleAction(action) {
        var _a, _b, _c, _d, _e, _f, _g;
        if (action === "Mute all" || action === "Bypass all") {
            const alwaysOne = ((_a = this.properties) === null || _a === void 0 ? void 0 : _a[PROPERTY_RESTRICTION]) === "always one";
            for (const [index, widget] of this.widgets.entries()) {
                (_b = widget === null || widget === void 0 ? void 0 : widget.doModeChange) === null || _b === void 0 ? void 0 : _b.call(widget, alwaysOne && !index ? true : false, true);
            }
        }
        else if (action === "Enable all") {
            const onlyOne = this.getPropString(PROPERTY_RESTRICTION, '').includes(" one");
            for (const [index, widget] of this.widgets.entries()) {
                (_c = widget === null || widget === void 0 ? void 0 : widget.doModeChange) === null || _c === void 0 ? void 0 : _c.call(widget, onlyOne && index > 0 ? false : true, true);
            }
        }
        else if (action === "Toggle all") {
            const onlyOne = this.getPropString(PROPERTY_RESTRICTION, '').includes(" one");
            let foundOne = false;
            for (const [index, widget] of this.widgets.entries()) {
                let newValue = onlyOne && foundOne ? false : !widget.value;
                foundOne = foundOne || newValue;
                (_d = widget === null || widget === void 0 ? void 0 : widget.doModeChange) === null || _d === void 0 ? void 0 : _d.call(widget, newValue, true);
            }
            if (!foundOne && ((_e = this.properties) === null || _e === void 0 ? void 0 : _e[PROPERTY_RESTRICTION]) === "always one") {
                (_g = (_f = this.widgets[this.widgets.length - 1]) === null || _f === void 0 ? void 0 : _f.doModeChange) === null || _g === void 0 ? void 0 : _g.call(_f, true, true);
            }
        }
    }
    getHelp() {
        return `
      <p>The ${this.type.replace("(rgthree)", "")} is an input-less node that automatically collects all groups in your current
      workflow and allows you to quickly ${this.helpActions} all nodes within the group.</p>
      <ul>
        <li>
          <p>
            <strong>Properties.</strong> You can change the following properties (by right-clicking
            on the node, and select "Properties" or "Properties Panel" from the menu):
          </p>
          <ul>
            <li><p>
              <code>${PROPERTY_MATCH_COLORS}</code> - Only add groups that match the provided
              colors. Can be ComfyUI colors (red, pale_blue) or hex codes (#a4d399). Multiple can be
              added, comma delimited.
            </p></li>
            <li><p>
              <code>${PROPERTY_MATCH_TITLE}</code> - Filter the list of toggles by title match
              (string match, or regular expression).
            </p></li>
            <li><p>
              <code>${PROPERTY_SHOW_NAV}</code> - Add / remove a quick navigation arrow to take you
              to the group. <i>(default: true)</i>
            </p></li>
            <li><p>
              <code>${PROPERTY_SHOW_ALL_GRAPHS}</code> - Show groups from all [sub]graphs in the
              workflow. <i>(default: true)</i>
            </p></li>
            <li><p>
              <code>${PROPERTY_SORT}</code> - Sort the toggles' order by "alphanumeric", graph
              "position", or "custom alphabet". <i>(default: "position")</i>
            </p></li>
            <li>
              <p>
                <code>${PROPERTY_SORT_CUSTOM_ALPHA}</code> - When the
                <code>${PROPERTY_SORT}</code> property is "custom alphabet" you can define the
                alphabet to use here, which will match the <i>beginning</i> of each group name and
                sort against it. If group titles do not match any custom alphabet entry, then they
                will be put after groups that do, ordered alphanumerically.
              </p>
              <p>
                This can be a list of single characters, like "zyxw..." or comma delimited strings
                for more control, like "sdxl,pro,sd,n,p".
              </p>
              <p>
                Note, when two group title match the same custom alphabet entry, the <i>normal
                alphanumeric alphabet</i> breaks the tie. For instance, a custom alphabet of
                "e,s,d" will order groups names like "SDXL, SEGS, Detailer" eventhough the custom
                alphabet has an "e" before "d" (where one may expect "SE" to be before "SD").
              </p>
              <p>
                To have "SEGS" appear before "SDXL" you can use longer strings. For instance, the
                custom alphabet value of "se,s,f" would work here.
              </p>
            </li>
            <li><p>
              <code>${PROPERTY_RESTRICTION}</code> - Optionally, attempt to restrict the number of
              widgets that can be enabled to a maximum of one, or always one.
              </p>
              <p><em><strong>Note:</strong> If using "max one" or "always one" then this is only
              enforced when clicking a toggle on this node; if nodes within groups are changed
              outside of the initial toggle click, then these restriction will not be enforced, and
              could result in a state where more than one toggle is enabled. This could also happen
              if nodes are overlapped with multiple groups.
            </p></li>

          </ul>
        </li>
      </ul>`;
    }
    installArrowOverlay() {
        installRowArrowOverlay(this, (row) => { var _a; return !!((_a = row === null || row === void 0 ? void 0 : row.nodeKey) !== null && _a !== void 0 ? _a : row === null || row === void 0 ? void 0 : row.fastGroupKey); }, () => { var _a; return !!((_a = this.properties) === null || _a === void 0 ? void 0 : _a[PROPERTY_SHOW_NAV]); });
    }
}
BaseFastGroupsModeChanger.type = NodeTypesString.FAST_GROUPS_MUTER;
BaseFastGroupsModeChanger.title = NodeTypesString.FAST_GROUPS_MUTER;
BaseFastGroupsModeChanger.exposedActions = ["Mute all", "Enable all", "Toggle all"];
BaseFastGroupsModeChanger["@matchColors"] = {
    type: "combo",
    values: MATCH_COLORS,
    multi_select: true,
};
BaseFastGroupsModeChanger["@matchTitle"] = { type: "string" };
BaseFastGroupsModeChanger["@showNav"] = { type: "boolean" };
BaseFastGroupsModeChanger["@showAllGraphs"] = { type: "boolean" };
BaseFastGroupsModeChanger["@sort"] = {
    type: "combo",
    values: SORT_VALUES,
};
BaseFastGroupsModeChanger["@customSortAlphabet"] = { type: "string" };
BaseFastGroupsModeChanger["@toggleRestriction"] = {
    type: "combo",
    values: TOGGLE_RESTRICTIONS,
};
export class FastGroupsMuter extends BaseFastGroupsModeChanger {
    constructor(title = FastGroupsMuter.title) {
        super(title);
        this.comfyClass = NodeTypesString.FAST_GROUPS_MUTER;
        this.helpActions = "mute and unmute";
        this.modeOn = LiteGraph.ALWAYS;
        this.modeOff = LiteGraph.NEVER;
        this.onConstructed();
    }
}
FastGroupsMuter.type = NodeTypesString.FAST_GROUPS_MUTER;
FastGroupsMuter.title = NodeTypesString.FAST_GROUPS_MUTER;
FastGroupsMuter.exposedActions = ["Bypass all", "Enable all", "Toggle all"];
function jumpToGroup(node, group) {
    var _a, _b, _c;
    var _d, _e;
    const canvas = (_d = (_a = node === null || node === void 0 ? void 0 : node.graph) === null || _a === void 0 ? void 0 : _a.canvas) !== null && _d !== void 0 ? _d : (_b = globalThis.app) === null || _b === void 0 ? void 0 : _b.canvas;
    const bounds = group === null || group === void 0 ? void 0 : group._bounding;
    if (!(canvas === null || canvas === void 0 ? void 0 : canvas.ds) || !bounds || bounds.length < 4) {
        return;
    }
    const [x, y, width, height] = bounds;
    if (![x, y, width, height].every((n) => Number.isFinite(n))) {
        return;
    }
    const scale = (_e = canvas.ds.scale) !== null && _e !== void 0 ? _e : 1;
    canvas.ds.offset = [
        canvas.canvas.width / (2 * scale) - (x + width / 2),
        canvas.canvas.height / (2 * scale) - (y + height / 2),
    ];
    (_c = canvas.setDirty) === null || _c === void 0 ? void 0 : _c.call(canvas, true, true);
}
function createFastGroupsToggleRowWidget(group, node, fastGroupKey, reusableSlot) {
    var _a;
    var _b, _c;
    const label = `Enable ${group.title}`;
    const widget = node.addWidget("toggle", label, (_b = group.rgthree_hasAnyActiveNode) !== null && _b !== void 0 ? _b : false, (value) => {
        widget.doModeChange(value);
    }, { serialize: false });
    if (!widget) {
        return null;
    }
    widget.fastGroupKey = fastGroupKey;
    widget.group = group;
    const slot = (_c = reusableSlot !== null && reusableSlot !== void 0 ? reusableSlot : (_a = node.inputs) === null || _a === void 0 ? void 0 : _a.find((input) => (input === null || input === void 0 ? void 0 : input.name) === fastGroupKey && (input === null || input === void 0 ? void 0 : input.type) === "BOOLEAN")) !== null && _c !== void 0 ? _c : node.addInput(fastGroupKey, "BOOLEAN", { widget, label });
    if (slot) {
        slot.widget = widget;
        slot.label = label;
    }
    widget.inputSlot = slot !== null && slot !== void 0 ? slot : null;
    widget.doModeChange = (force, skipOtherNodeCheck) => {
        var _a;
        widget.group.recomputeInsideNodes();
        const hasAnyActiveNodes = getGroupNodes(widget.group).some((n) => n.mode === LiteGraph.ALWAYS);
        let newValue = force != null ? force : !hasAnyActiveNodes;
        newValue = applyToggleRestriction(node, widget, newValue, skipOtherNodeCheck);
        changeModeOfNodes(getGroupNodes(widget.group), newValue ? node.modeOn : node.modeOff);
        widget.group.rgthree_hasAnyActiveNode = newValue;
        widget.value = newValue;
        (_a = node.syncPromotedWidgetsFromSource) === null || _a === void 0 ? void 0 : _a.call(node, widget);
    };
    widget.isDrivenByLink = () => isDrivenByExternalLink(node, widget.inputSlot);
    widget.jumpToTarget = () => jumpToGroup(node, widget.group);
    scheduleNavButton(node, widget, () => { var _a; return !!((_a = node.properties) === null || _a === void 0 ? void 0 : _a[PROPERTY_SHOW_NAV]); });
    const syncFromGroup = () => {
        var _a;
        const active = getGroupNodes(group).some((n) => n.mode === node.modeOn);
        group.rgthree_hasAnyActiveNode = active;
        if (widget.value === active) {
            return;
        }
        widget.value = active;
        (_a = node.syncPromotedWidgetsFromSource) === null || _a === void 0 ? void 0 : _a.call(node, widget);
        scheduleControllerSync(node);
    };
    const unwatchMembers = [];
    widget.watchGroupMembers = () => {
        for (const member of getGroupNodes(group)) {
            unwatchMembers.push(watchNodeMode(member, syncFromGroup));
        }
    };
    widget.watchGroupMembers();
    const previousOnRemove = widget.onRemove;
    widget.onRemove = () => {
        for (const off of unwatchMembers.splice(0)) {
            off();
        }
        previousOnRemove === null || previousOnRemove === void 0 ? void 0 : previousOnRemove.call(widget);
    };
    widget.onPointerDown = (pointer, host, canvas) => {
        var _a, _b, _c;
        var _d, _e, _f, _g;
        if (!((_a = node.properties) === null || _a === void 0 ? void 0 : _a[PROPERTY_SHOW_NAV])) {
            return false;
        }
        const graphMouse = canvas === null || canvas === void 0 ? void 0 : canvas.graph_mouse;
        if (!Array.isArray(graphMouse) || graphMouse.length < 2) {
            return false;
        }
        const nodePos = (_d = host === null || host === void 0 ? void 0 : host.pos) !== null && _d !== void 0 ? _d : [0, 0];
        const pos = [
            graphMouse[0] - nodePos[0],
            graphMouse[1] - nodePos[1],
        ];
        const width = (_e = (_b = host === null || host === void 0 ? void 0 : host.size) === null || _b === void 0 ? void 0 : _b[0]) !== null && _e !== void 0 ? _e : node.size[0];
        const height = (_f = (_c = globalThis.LiteGraph) === null || _c === void 0 ? void 0 : _c.NODE_WIDGET_HEIGHT) !== null && _f !== void 0 ? _f : 20;
        if (!isOnNavArrow(pos, width, (_g = widget.last_y) !== null && _g !== void 0 ? _g : 0, height)) {
            return false;
        }
        widget.jumpToTarget();
        return true;
    };
    return widget;
}
app.registerExtension({
    name: "rgthree.FastGroupsMuter",
    registerCustomNodes() {
        FastGroupsMuter.setUp();
    },
});
