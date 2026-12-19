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
import { NodeModeActionBridge } from "./node_mode_action_bridge.js";
import { watchNodeMode } from "./mode_watch.js";
import { inputBoundToWidget as inputBoundToRowCompat, inputMatchesWidget, measureUnmeasuredGraphNodes, recomputeGroupMembers, savedNamedWidgetValues, setWidgetProperty, syncInputWidgetLocator, } from "./comfy_compat.js";
import { PROPERTY_MATCH_COLORS, PROPERTY_MATCH_TITLE, PROPERTY_SHOW_ALL_GRAPHS, PROPERTY_SHOW_NAV, PROPERTY_SORT, PROPERTY_SORT_CUSTOM_ALPHA, PROPERTY_TOGGLE_RESTRICTION as PROPERTY_RESTRICTION, applyToggleRestriction, filterByTitleAndColor, hookControllerProperties, normalizeColorList, planRowInputSlots, bindRowInputSlot, sortByProperty, } from "./mode_changer_shared.js";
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
        this.serialize_widgets = true;
        this.helpActions = "mute and unmute";
        this.groupSourceWatchers = new Map();
        this.restoringWorkflow = false;
        this.savedRowValues = null;
        this.savedPositionalValues = null;
        this.graphLifecycle = null;
        this.awaitingConfiguration = false;
        this.actionBridge = new NodeModeActionBridge(this, (widget) => (widget === null || widget === void 0 ? void 0 : widget.fastGroupKey) ? (value) => { var _a; return (_a = widget.doModeChange) === null || _a === void 0 ? void 0 : _a.call(widget, value); } : null);
        this.memberWatchers = new Map();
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
            this.refreshWidgets(false);
        }
        finally {
            this.restoringWorkflow = false;
        }
    }
    onAdded(graph) {
        var _a;
        this.awaitingConfiguration = true;
        queueMicrotask(() => {
            this.awaitingConfiguration = false;
            if (this.graph && !this.removed)
                this.refreshWidgets();
        });
        FAST_GROUPS_SERVICE.addFastGroupNode(this);
        this.actionBridge.hook(graph);
        (_a = this.graphLifecycle) === null || _a === void 0 ? void 0 : _a.abort();
        this.graphLifecycle = new AbortController();
        const { signal } = this.graphLifecycle;
        graph.events.addEventListener("configured", () => {
            if (this.graph && !this.removed && !this.awaitingConfiguration)
                this.refreshWidgets();
        }, { signal });
        graph.events.addEventListener("node:added", () => {
            if (this.graph && !this.removed && !this.awaitingConfiguration)
                this.refreshWidgets();
        }, { signal });
        this.updateComputedDisabled();
        this.actionBridge.bindRows();
    }
    onRemoved(graph) {
        var _a;
        (_a = this.graphLifecycle) === null || _a === void 0 ? void 0 : _a.abort();
        this.graphLifecycle = null;
        for (const unwatch of this.groupSourceWatchers.values())
            unwatch();
        this.groupSourceWatchers.clear();
        for (const row of [...this.memberWatchers.keys()])
            this.unwatchGroupMembers(row);
        this.actionBridge.dispose();
        FAST_GROUPS_SERVICE.removeFastGroupNode(this);
        super.onRemoved();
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
            if (this.groupSourceWatchers.has(group))
                continue;
            const unwatchTitle = watchObjectProperty(group, "title", () => this.requestRefresh());
            const unwatchColor = watchObjectProperty(group, "color", () => this.requestRefresh());
            this.groupSourceWatchers.set(group, () => {
                unwatchTitle();
                unwatchColor();
            });
        }
    }
    requestRefresh() {
        if (this.graph && !this.restoringWorkflow)
            FAST_GROUPS_SERVICE.refreshNow();
    }
    syncRow(row) {
        var _a;
        if (!(row === null || row === void 0 ? void 0 : row.group) || ((_a = row.isDrivenByLink) === null || _a === void 0 ? void 0 : _a.call(row)) || this.restoringWorkflow)
            return;
        const active = getGroupNodes(row.group).some((member) => member.mode === this.modeOn);
        if (Boolean(row.value) !== active)
            this.actionBridge.reflect(row, active);
    }
    watchGroupMembers(row) {
        let watched = this.memberWatchers.get(row);
        if (!watched) {
            watched = new Map();
            this.memberWatchers.set(row, watched);
        }
        const members = new Set(getGroupNodes(row.group));
        for (const [member, off] of watched) {
            if (members.has(member))
                continue;
            off();
            watched.delete(member);
        }
        for (const member of members) {
            if (watched.has(member))
                continue;
            watched.set(member, watchNodeMode(member, () => this.syncRow(row)));
        }
    }
    unwatchGroupMembers(row) {
        const watched = this.memberWatchers.get(row);
        if (!watched)
            return;
        for (const off of watched.values())
            off();
        this.memberWatchers.delete(row);
    }
    refreshWidgets(prune = true) {
        var _a, _b, _c, _d, _e, _f, _g, _h;
        var _j, _k, _l, _m, _o, _p, _q, _r, _s, _t, _u, _v, _w, _x;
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
        const root = (_j = (_a = this.graph) === null || _a === void 0 ? void 0 : _a.rootGraph) !== null && _j !== void 0 ? _j : app.graph;
        const controller = this.graph ? this : ((_k = (_b = root === null || root === void 0 ? void 0 : root.getNodeById) === null || _b === void 0 ? void 0 : _b.call(root, this.id)) !== null && _k !== void 0 ? _k : this);
        const ownGraph = (_l = controller.graph) !== null && _l !== void 0 ? _l : root;
        let groups = [...FAST_GROUPS_SERVICE.getGroups(sort, root)];
        this.watchGroupSources(groups);
        if (sort === "custom alphabet") {
            groups = sortByProperty(groups, sort, customAlpha, (group) => group.title, (group) => group._pos);
        }
        const filterColors = normalizeColorList((_m = (_c = this.properties) === null || _c === void 0 ? void 0 : _c[PROPERTY_MATCH_COLORS]) !== null && _m !== void 0 ? _m : "", (color) => { var _a; return (_a = LGraphCanvas.node_colors[color]) === null || _a === void 0 ? void 0 : _a.groupcolor; });
        const matchTitle = this.getPropString(PROPERTY_MATCH_TITLE, '').trim();
        const showAllGraphs = (_d = this.properties) === null || _d === void 0 ? void 0 : _d[PROPERTY_SHOW_ALL_GRAPHS];
        const visibleGroups = filterByTitleAndColor(groups, matchTitle, filterColors, (group) => group.title, (group) => group.color).filter((group) => showAllGraphs || group.graph === ownGraph);
        const groupsNeedingRows = visibleGroups.filter((group) => {
            const groupKey = getFastGroupKey(group);
            return !controller.widgets.some((w) => (w === null || w === void 0 ? void 0 : w.fastGroupKey) === groupKey);
        });
        const plannedSlots = planRowInputSlots(controller, groupsNeedingRows.map((group) => { var _a; return ({
            target: group,
            nodeKey: getFastGroupKey(group),
            identity: (_a = group.id) !== null && _a !== void 0 ? _a : group.title,
            label: `Enable ${group.title}`,
        }); }));
        if (this.restoringWorkflow) {
            for (const widget of [...((_o = controller.widgets) !== null && _o !== void 0 ? _o : [])]) {
                if (!widget || widget.fastGroupKey)
                    continue;
                const input = ((_p = controller.inputs) !== null && _p !== void 0 ? _p : []).find((candidate) => (candidate === null || candidate === void 0 ? void 0 : candidate.type) === "BOOLEAN" && this.inputMatchesRow(controller, candidate, widget));
                const label = String((_r = (_q = widget.label) !== null && _q !== void 0 ? _q : widget.name) !== null && _r !== void 0 ? _r : "");
                const exact = groups.find((candidate) => getFastGroupKey(candidate) === label);
                const byLabel = groups.find((candidate) => label === `Enable ${candidate.title}` || label === `启用 ${candidate.title}`);
                const suffixNumber = (_s = (_e = /\(#\d+\)$/.exec(label)) === null || _e === void 0 ? void 0 : _e[1]) !== null && _s !== void 0 ? _s : (_f = /#\d+$/.exec(label)) === null || _f === void 0 ? void 0 : _f[0];
                const bySuffix = suffixNumber
                    ? groups.find((candidate) => `Enable ${candidate.title}${suffixNumber}` === label)
                    : undefined;
                const byInputName = input
                    ? groups.find((candidate) => { var _a; return getFastGroupKey(candidate) === String((_a = input.name) !== null && _a !== void 0 ? _a : ""); })
                    : undefined;
                const group = (_u = (_t = exact !== null && exact !== void 0 ? exact : bySuffix) !== null && _t !== void 0 ? _t : byLabel) !== null && _u !== void 0 ? _u : byInputName;
                if (!group)
                    continue;
                const key = getFastGroupKey(group);
                widget.fastGroupKey = key;
                widget.group = group;
                widget.name = `Enable ${group.title}`;
                if (input) {
                    if (!input.widget)
                        input.widget = { name: widget.name };
                    input.widget.name = widget.name;
                    input.label = widget.label = `Enable ${group.title}`;
                }
            }
        }
        let index = 0;
        for (const group of visibleGroups) {
            let isDirty = false;
            const widgetLabel = `Enable ${group.title}`;
            const groupKey = getFastGroupKey(group);
            let widget = controller.widgets.find((w) => w.fastGroupKey === groupKey);
            if (!widget) {
                const saved = (_g = this.savedRowValues) === null || _g === void 0 ? void 0 : _g[widgetLabel];
                const initialValue = typeof saved === "boolean" ? saved : (_h = this.savedPositionalValues) === null || _h === void 0 ? void 0 : _h[index];
                widget = createFastGroupsToggleRowWidget(group, controller, groupKey, plannedSlots.get(group), typeof initialValue === "boolean" ? initialValue : undefined);
                if (!widget)
                    continue;
                const needed = controller.computeSize();
                controller.setSize([controller.size[0], Math.max(controller.size[1], needed[1])]);
                isDirty = true;
            }
            widget.group = group;
            if (widget.name !== widgetLabel) {
                const boundInput = ((_v = controller.inputs) !== null && _v !== void 0 ? _v : []).find((candidate) => inputMatchesWidget(candidate, widget));
                widget.name = widgetLabel;
                if (boundInput) {
                    (_w = boundInput.widget) !== null && _w !== void 0 ? _w : (boundInput.widget = { name: widget.name });
                    syncInputWidgetLocator(boundInput, widget);
                    if (!boundInput.label || /^[0-9a-f-]{36}:[^:]+$/i.test(String(boundInput.label))) {
                        boundInput.label = widgetLabel;
                    }
                }
                isDirty = true;
            }
            if (widget.label !== widgetLabel) {
                if (setWidgetProperty(widget, "label", widgetLabel))
                    isDirty = true;
            }
            const membershipGraph = (_x = group.graph) !== null && _x !== void 0 ? _x : controller.graph;
            measureUnmeasuredGraphNodes(membershipGraph, controller);
            recomputeGroupMembers(group);
            controller.watchGroupMembers(widget);
            if (widget.label !== widgetLabel)
                widget.label = widgetLabel;
            this.actionBridge.bindRows();
            if (!this.restoringWorkflow)
                controller.syncRow(widget);
            if (controller.widgets[index] !== widget) {
                const oldIndex = controller.widgets.findIndex((w) => w === widget);
                controller.widgets.splice(index, 0, controller.widgets.splice(oldIndex, 1)[0]);
            }
            if (isDirty) {
                controller.setDirtyCanvas(true, false);
            }
            index++;
        }
        if (prune && !this.restoringWorkflow) {
            this.savedRowValues = null;
            this.savedPositionalValues = null;
            while (controller.widgets[index]) {
                controller.removeWidget(index);
            }
            for (let i = controller.inputs.length - 1; i >= 0; i--) {
                const input = controller.inputs[i];
                if (input.type === "BOOLEAN" && !this.inputBoundToRow(controller, input)) {
                    controller.removeInput(i);
                }
            }
        }
        controller.updateComputedDisabled();
        this.actionBridge.bindRows();
        scheduleControllerSync(controller);
    }
    inputMatchesRow(controller, input, row) {
        return (inputMatchesWidget(input, row) ||
            (!!(row === null || row === void 0 ? void 0 : row.fastGroupKey) && (input === null || input === void 0 ? void 0 : input.name) === row.fastGroupKey));
    }
    inputBoundToRow(controller, input) {
        return controller.widgets.some((row) => inputBoundToRowCompat(input, row));
    }
    removeWidget(widget) {
        var _a, _b;
        const row = typeof widget === "number" ? this.widgets[widget] : widget;
        if (row)
            this.unwatchGroupMembers(row);
        if (row && typeof ((_b = (_a = globalThis.LGraphNode) === null || _a === void 0 ? void 0 : _a.prototype) === null || _b === void 0 ? void 0 : _b.removeWidget) === "function") {
            globalThis.LGraphNode.prototype.removeWidget.call(this, row);
        }
        else {
            super.removeWidget(widget);
        }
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
function createFastGroupsToggleRowWidget(group, node, fastGroupKey, reusableSlot, savedValue, savedName) {
    const label = `Enable ${group.title}`;
    const widget = node.addWidget("toggle", savedName !== null && savedName !== void 0 ? savedName : label, typeof savedValue === "boolean"
        ? savedValue
        : getGroupNodes(group).some((member) => member.mode === node.modeOn), (value) => widget.doModeChange(value), { serialize: true });
    if (!widget || !node.widgets.includes(widget) || widget.type !== "toggle")
        return null;
    if (savedName && widget.label !== label)
        widget.label = label;
    widget.fastGroupKey = fastGroupKey;
    widget.group = group;
    bindRowInputSlot(node, widget, label, reusableSlot, fastGroupKey);
    widget.jumpToTarget = () => jumpToGroup(node, group);
    widget.isDrivenByLink = () => {
        var _a;
        const input = ((_a = node.inputs) !== null && _a !== void 0 ? _a : []).find((candidate) => { var _a; return (candidate === null || candidate === void 0 ? void 0 : candidate.type) === "BOOLEAN" && ((_a = candidate === null || candidate === void 0 ? void 0 : candidate.widget) === null || _a === void 0 ? void 0 : _a.name) === widget.name; });
        return !!input && isDrivenByExternalLink(node, input);
    };
    widget.doModeChange = (force, skipOtherNodeCheck) => {
        recomputeGroupMembers(group);
        const members = getGroupNodes(group);
        node.watchGroupMembers(widget);
        const hasAnyActiveNodes = members.some((member) => member.mode === node.modeOn);
        let newValue = force != null ? Boolean(force) : !hasAnyActiveNodes;
        newValue = applyToggleRestriction(node, widget, newValue, skipOtherNodeCheck);
        if (!members.length)
            newValue = false;
        changeModeOfNodes(members, newValue ? node.modeOn : node.modeOff);
        node.actionBridge.reflect(widget, members.some((member) => member.mode === node.modeOn));
    };
    scheduleNavButton(node, widget, () => { var _a; return !!((_a = node.properties) === null || _a === void 0 ? void 0 : _a[PROPERTY_SHOW_NAV]); });
    const previousOnRemove = widget.onRemove;
    widget.onRemove = () => {
        node.unwatchGroupMembers(widget);
        previousOnRemove === null || previousOnRemove === void 0 ? void 0 : previousOnRemove.call(widget);
    };
    widget.onPointerDown = (pointer, host, canvas) => {
        var _a, _b, _c;
        var _d, _e, _f, _g;
        if (!((_a = node.properties) === null || _a === void 0 ? void 0 : _a[PROPERTY_SHOW_NAV]))
            return false;
        const graphMouse = canvas === null || canvas === void 0 ? void 0 : canvas.graph_mouse;
        if (!Array.isArray(graphMouse) || graphMouse.length < 2)
            return false;
        const nodePos = (_d = host === null || host === void 0 ? void 0 : host.pos) !== null && _d !== void 0 ? _d : [0, 0];
        const pos = [graphMouse[0] - nodePos[0], graphMouse[1] - nodePos[1]];
        const width = (_e = (_b = host === null || host === void 0 ? void 0 : host.size) === null || _b === void 0 ? void 0 : _b[0]) !== null && _e !== void 0 ? _e : node.size[0];
        const height = (_f = (_c = globalThis.LiteGraph) === null || _c === void 0 ? void 0 : _c.NODE_WIDGET_HEIGHT) !== null && _f !== void 0 ? _f : 20;
        if (!isOnNavArrow(pos, width, (_g = widget.last_y) !== null && _g !== void 0 ? _g : 0, height))
            return false;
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
