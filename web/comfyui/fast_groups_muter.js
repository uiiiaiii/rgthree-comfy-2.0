import { app } from "../../scripts/app.js";
import { RgthreeBaseVirtualNode } from "./base_node.js";
import { NodeTypesString } from "./constants.js";
import { SERVICE as FAST_GROUPS_SERVICE } from "./services/fast_groups_service.js";
import { changeModeOfNodes, getGroupNodes } from "./utils.js";
import { syncNavArrows } from "./nav_support.js";
import { drawNavArrow, isOnNavArrow } from "./node_mode_toggle_row.js";
import { scheduleNavButton } from "./nav_button.js";
import { watchNodeMode } from "./mode_watch.js";
const PROPERTY_SORT = "sort";
const PROPERTY_SORT_CUSTOM_ALPHA = "customSortAlphabet";
const PROPERTY_MATCH_COLORS = "matchColors";
const PROPERTY_MATCH_TITLE = "matchTitle";
const PROPERTY_SHOW_NAV = "showNav";
const PROPERTY_SHOW_ALL_GRAPHS = "showAllGraphs";
const PROPERTY_RESTRICTION = "toggleRestriction";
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
        this.installArrowOverlay();
        this.properties[PROPERTY_MATCH_COLORS] = "";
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
        const watched = new Set([
            PROPERTY_MATCH_COLORS,
            PROPERTY_MATCH_TITLE,
            PROPERTY_SHOW_NAV,
            PROPERTY_SHOW_ALL_GRAPHS,
            PROPERTY_SORT,
            PROPERTY_SORT_CUSTOM_ALPHA,
            PROPERTY_RESTRICTION,
        ]);
        const original = this.setProperty;
        if (typeof original !== "function" || this.__rgthreePropsHooked)
            return;
        this.__rgthreePropsHooked = true;
        this.setProperty = (name, value) => {
            const result = original.call(this, name, value);
            if (watched.has(name)) {
                FAST_GROUPS_SERVICE.refreshNow();
            }
            return result;
        };
    }
    configure(info) {
        super.configure(info);
        this.refreshWidgets();
        queueMicrotask(() => this.refreshWidgets());
    }
    onAdded(graph) {
        FAST_GROUPS_SERVICE.addFastGroupNode(this);
    }
    onRemoved() {
        FAST_GROUPS_SERVICE.removeFastGroupNode(this);
    }
    refreshWidgets() {
        var _a, _b, _c, _d, _e, _f;
        const canvas = app.canvas;
        let sort = this.getPropString(PROPERTY_SORT, '') || "position";
        let customAlphabet = null;
        if (sort === "custom alphabet") {
            const customAlphaStr = this.getPropString(PROPERTY_SORT_CUSTOM_ALPHA, '').replace(/\n/g, "");
            if (customAlphaStr && customAlphaStr.trim()) {
                customAlphabet = customAlphaStr.includes(",")
                    ? customAlphaStr.toLocaleLowerCase().split(",")
                    : customAlphaStr.toLocaleLowerCase().trim().split("");
            }
            if (!(customAlphabet === null || customAlphabet === void 0 ? void 0 : customAlphabet.length)) {
                sort = "alphanumeric";
                customAlphabet = null;
            }
        }
        const groups = [...FAST_GROUPS_SERVICE.getGroups(sort)];
        if (customAlphabet === null || customAlphabet === void 0 ? void 0 : customAlphabet.length) {
            groups.sort((a, b) => {
                let aIndex = -1;
                let bIndex = -1;
                for (const [index, alpha] of customAlphabet.entries()) {
                    aIndex =
                        aIndex < 0 ? (a.title.toLocaleLowerCase().startsWith(alpha) ? index : -1) : aIndex;
                    bIndex =
                        bIndex < 0 ? (b.title.toLocaleLowerCase().startsWith(alpha) ? index : -1) : bIndex;
                    if (aIndex > -1 && bIndex > -1) {
                        break;
                    }
                }
                if (aIndex > -1 && bIndex > -1) {
                    const ret = aIndex - bIndex;
                    if (ret === 0) {
                        return a.title.localeCompare(b.title);
                    }
                    return ret;
                }
                else if (aIndex > -1) {
                    return -1;
                }
                else if (bIndex > -1) {
                    return 1;
                }
                return a.title.localeCompare(b.title);
            });
        }
        let filterColors = (((_b = (_a = this.properties) === null || _a === void 0 ? void 0 : _a[PROPERTY_MATCH_COLORS]) === null || _b === void 0 ? void 0 : _b.split(",")) || []).filter((c) => c.trim());
        if (filterColors.length) {
            filterColors = filterColors.map((color) => {
                color = color.trim().toLocaleLowerCase();
                if (LGraphCanvas.node_colors[color]) {
                    color = LGraphCanvas.node_colors[color].groupcolor;
                }
                color = color.replace("#", "").toLocaleLowerCase();
                if (color.length === 3) {
                    color = color.replace(/(.)(.)(.)/, "$1$1$2$2$3$3");
                }
                return `#${color}`;
            });
        }
        let index = 0;
        for (const group of groups) {
            if (filterColors.length) {
                let groupColor = (_c = group.color) === null || _c === void 0 ? void 0 : _c.replace("#", "").trim().toLocaleLowerCase();
                if (!groupColor) {
                    continue;
                }
                if (groupColor.length === 3) {
                    groupColor = groupColor.replace(/(.)(.)(.)/, "$1$1$2$2$3$3");
                }
                groupColor = `#${groupColor}`;
                if (!filterColors.includes(groupColor)) {
                    continue;
                }
            }
            const matchTitle = this.getPropString(PROPERTY_MATCH_TITLE, '').trim();
            if (matchTitle) {
                try {
                    if (!new RegExp(matchTitle, "i").exec(group.title)) {
                        continue;
                    }
                }
                catch (e) {
                    console.error(e);
                    continue;
                }
            }
            const showAllGraphs = (_d = this.properties) === null || _d === void 0 ? void 0 : _d[PROPERTY_SHOW_ALL_GRAPHS];
            if (!showAllGraphs && group.graph !== app.canvas.getCurrentGraph()) {
                continue;
            }
            let isDirty = false;
            const widgetLabel = `Enable ${group.title}`;
            const groupKey = getFastGroupKey(group);
            let widget = this.widgets.find((w) => w.fastGroupKey === groupKey);
            if (!widget) {
                widget = createFastGroupsToggleRowWidget(group, this, groupKey);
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
                if (!((_e = widget.isDrivenByLink) === null || _e === void 0 ? void 0 : _e.call(widget))) {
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
        while ((this.widgets || [])[index]) {
            this.removeWidget(index);
        }
        syncNavArrows(this, !!((_f = this.properties) === null || _f === void 0 ? void 0 : _f[PROPERTY_SHOW_NAV]));
    }
    onPointerDown(pointer, node, canvas) {
        var _a, _b, _c, _d;
        var _e, _f, _g, _h, _j;
        if (!((_a = this.properties) === null || _a === void 0 ? void 0 : _a[PROPERTY_SHOW_NAV])) {
            return false;
        }
        const graphMouse = canvas === null || canvas === void 0 ? void 0 : canvas.graph_mouse;
        if (!Array.isArray(graphMouse) || graphMouse.length < 2) {
            return false;
        }
        const nodePos = (_e = node === null || node === void 0 ? void 0 : node.pos) !== null && _e !== void 0 ? _e : [0, 0];
        const pos = [
            graphMouse[0] - nodePos[0],
            graphMouse[1] - nodePos[1],
        ];
        const width = (_f = (_b = node === null || node === void 0 ? void 0 : node.size) === null || _b === void 0 ? void 0 : _b[0]) !== null && _f !== void 0 ? _f : this.size[0];
        const height = (_g = (_c = globalThis.LiteGraph) === null || _c === void 0 ? void 0 : _c.NODE_WIDGET_HEIGHT) !== null && _g !== void 0 ? _g : 20;
        for (const row of (_h = this.widgets) !== null && _h !== void 0 ? _h : []) {
            const widget = row;
            if (!((_j = widget.nodeKey) !== null && _j !== void 0 ? _j : widget.fastGroupKey))
                continue;
            const top = typeof widget.last_y === "number" ? widget.last_y : null;
            if (top == null)
                continue;
            if (!isOnNavArrow(pos, width, top, height))
                continue;
            (_d = widget.jumpToTarget) === null || _d === void 0 ? void 0 : _d.call(widget);
            return true;
        }
        return false;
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
        var _a;
        const base = (_a = this.drawWidgets) === null || _a === void 0 ? void 0 : _a.bind(this);
        if (!base) {
            return;
        }
        this.drawWidgets = (ctx, options) => {
            var _a, _b, _c;
            var _d, _e, _f;
            base(ctx, options);
            if (!((_a = this.properties) === null || _a === void 0 ? void 0 : _a[PROPERTY_SHOW_NAV]) || ((_b = globalThis.LiteGraph) === null || _b === void 0 ? void 0 : _b.vueNodesMode)) {
                return;
            }
            const width = this.size[0];
            const height = (_d = (_c = globalThis.LiteGraph) === null || _c === void 0 ? void 0 : _c.NODE_WIDGET_HEIGHT) !== null && _d !== void 0 ? _d : 20;
            for (const row of (_e = this.widgets) !== null && _e !== void 0 ? _e : []) {
                const widget = row;
                if (!((_f = widget.nodeKey) !== null && _f !== void 0 ? _f : widget.fastGroupKey))
                    continue;
                const top = typeof widget.last_y === "number" ? widget.last_y : null;
                if (top == null)
                    continue;
                drawNavArrow(ctx, widget, width, top, height);
            }
        };
    }
}
BaseFastGroupsModeChanger.type = NodeTypesString.FAST_GROUPS_MUTER;
BaseFastGroupsModeChanger.title = NodeTypesString.FAST_GROUPS_MUTER;
BaseFastGroupsModeChanger.exposedActions = ["Mute all", "Enable all", "Toggle all"];
BaseFastGroupsModeChanger["@matchColors"] = {
    type: "combo",
    values: ["red", "brown", "green", "blue", "pale_blue", "cyan", "purple", "yellow", "black"],
    multi_select: true,
};
BaseFastGroupsModeChanger["@matchTitle"] = { type: "string" };
BaseFastGroupsModeChanger["@showNav"] = { type: "boolean" };
BaseFastGroupsModeChanger["@showAllGraphs"] = { type: "boolean" };
BaseFastGroupsModeChanger["@sort"] = {
    type: "combo",
    values: ["position", "alphanumeric", "custom alphabet"],
};
BaseFastGroupsModeChanger["@customSortAlphabet"] = { type: "string" };
BaseFastGroupsModeChanger["@toggleRestriction"] = {
    type: "combo",
    values: ["default", "max one", "always one"],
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
function createFastGroupsToggleRowWidget(group, node, fastGroupKey) {
    var _a, _b;
    const label = `Enable ${group.title}`;
    const widget = node.addWidget("toggle", label, (_a = group.rgthree_hasAnyActiveNode) !== null && _a !== void 0 ? _a : false, (value) => {
        widget.doModeChange(value);
    }, { serialize: false });
    if (!widget) {
        return null;
    }
    widget.fastGroupKey = fastGroupKey;
    widget.group = group;
    widget.inputSlot = (_b = node.addInput(fastGroupKey, "BOOLEAN", { widget, label })) !== null && _b !== void 0 ? _b : null;
    widget.doModeChange = (force, skipOtherNodeCheck) => {
        var _a;
        widget.group.recomputeInsideNodes();
        const hasAnyActiveNodes = getGroupNodes(widget.group).some((n) => n.mode === LiteGraph.ALWAYS);
        let newValue = force != null ? force : !hasAnyActiveNodes;
        if (skipOtherNodeCheck !== true) {
            if (newValue && node.getPropString(PROPERTY_RESTRICTION, "").includes(" one")) {
                for (const other of node.widgets) {
                    if (other !== widget && typeof other.doModeChange === "function") {
                        other.doModeChange(false, true);
                    }
                }
            }
            else if (!newValue && ((_a = node.properties) === null || _a === void 0 ? void 0 : _a[PROPERTY_RESTRICTION]) === "always one") {
                newValue = node.widgets.every((other) => other === widget || !other.value);
            }
        }
        changeModeOfNodes(getGroupNodes(widget.group), newValue ? node.modeOn : node.modeOff);
        widget.group.rgthree_hasAnyActiveNode = newValue;
        widget.value = newValue;
    };
    widget.isDrivenByLink = () => {
        var _a, _b;
        const index = (_a = node.inputs) === null || _a === void 0 ? void 0 : _a.indexOf(widget.inputSlot);
        if (index == null || index < 0)
            return false;
        return ((_b = node.getInputLink) === null || _b === void 0 ? void 0 : _b.call(node, index)) != null;
    };
    widget.jumpToTarget = () => jumpToGroup(node, widget.group);
    scheduleNavButton(node, widget, () => { var _a; return !!((_a = node.properties) === null || _a === void 0 ? void 0 : _a[PROPERTY_SHOW_NAV]); });
    const syncFromGroup = () => {
        const active = getGroupNodes(group).some((n) => n.mode === node.modeOn);
        group.rgthree_hasAnyActiveNode = active;
        if (widget.value === active) {
            return;
        }
        widget.value = active;
    };
    widget.watchGroupMembers = () => {
        for (const member of getGroupNodes(group)) {
            watchNodeMode(member, syncFromGroup);
        }
    };
    widget.watchGroupMembers();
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
