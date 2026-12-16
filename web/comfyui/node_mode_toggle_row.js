import { applyToggleRestriction } from "./mode_changer_shared.js";
import { isDrivenByExternalLink, changeModeOfNodes } from "./utils.js";
import { scheduleNavButton } from "./nav_button.js";
import { scheduleControllerSync } from "./controller_sync.js";
import { watchNodeMode } from "./mode_watch.js";
export function jumpToNode(controller, node) {
    var _a, _b, _c;
    var _d;
    const canvas = (_d = (_a = controller.graph) === null || _a === void 0 ? void 0 : _a.canvas) !== null && _d !== void 0 ? _d : (_b = globalThis.app) === null || _b === void 0 ? void 0 : _b.canvas;
    if (!(canvas === null || canvas === void 0 ? void 0 : canvas.centerOnNode)) {
        return;
    }
    canvas.centerOnNode(node);
    (_c = canvas.setDirty) === null || _c === void 0 ? void 0 : _c.call(canvas, true, true);
}
export function formatRowLabel(node) {
    var _a;
    return `Enable ${String((_a = node.title) !== null && _a !== void 0 ? _a : "").trim()}`.trim();
}
export const NAV_ARROW = {
    hitRadius: 7,
    rightOffset: 30,
    margin: 15,
};
export function getNavArrowCenterX(nodeWidth) {
    return nodeWidth - NAV_ARROW.rightOffset;
}
export function drawNavArrow(ctx, widget, nodeWidth, top, height) {
    var _a, _b, _c;
    var _d, _e;
    const lowQuality = ((_c = (_b = (_a = globalThis.app) === null || _a === void 0 ? void 0 : _a.canvas) === null || _b === void 0 ? void 0 : _b.ds) === null || _c === void 0 ? void 0 : _c.scale) <= 0.5;
    if (lowQuality) {
        return;
    }
    const centerX = getNavArrowCenterX(nodeWidth);
    const centerY = top + height / 2;
    const half = NAV_ARROW.hitRadius * 0.62;
    const head = NAV_ARROW.hitRadius * 0.45;
    const color = (widget === null || widget === void 0 ? void 0 : widget.value)
        ? ((_d = widget.text_color) !== null && _d !== void 0 ? _d : "#fff")
        : ((_e = widget.secondary_text_color) !== null && _e !== void 0 ? _e : "#999");
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.75;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(centerX - half, centerY);
    ctx.lineTo(centerX + half, centerY);
    ctx.moveTo(centerX + half - head, centerY - head);
    ctx.lineTo(centerX + half, centerY);
    ctx.lineTo(centerX + half - head, centerY + head);
    ctx.stroke();
    ctx.restore();
}
export function isOnNavArrow(pos, nodeWidth, top, height) {
    const centerX = getNavArrowCenterX(nodeWidth);
    const centerY = top + height / 2;
    const dx = pos[0] - centerX;
    const dy = pos[1] - centerY;
    return dx * dx + dy * dy <= NAV_ARROW.hitRadius * NAV_ARROW.hitRadius;
}
export function createNodeModeToggleRowWidget(targetNode, controller, nodeKey, reusableSlot) {
    var _a;
    var _b;
    const label = formatRowLabel(targetNode);
    const widget = controller.addWidget("toggle", label, targetNode.mode === controller.modeOn, (value) => {
        widget.doModeChange(value);
    }, { serialize: true });
    if (!widget) {
        return null;
    }
    widget.nodeKey = nodeKey;
    widget.targetNode = targetNode;
    const slot = (_b = reusableSlot !== null && reusableSlot !== void 0 ? reusableSlot : (_a = controller.inputs) === null || _a === void 0 ? void 0 : _a.find((input) => (input === null || input === void 0 ? void 0 : input.name) === nodeKey && (input === null || input === void 0 ? void 0 : input.type) === "BOOLEAN")) !== null && _b !== void 0 ? _b : controller.addInput(nodeKey, "BOOLEAN", { widget, label });
    slot.widget = widget;
    slot.label = label;
    widget.inputSlot = slot !== null && slot !== void 0 ? slot : null;
    widget.doModeChange = (force, skipOtherNodeCheck) => {
        let turnOn = force != null ? force : !widget.value;
        turnOn = applyToggleRestriction(controller, widget, turnOn, skipOtherNodeCheck);
        changeModeOfNodes(targetNode, turnOn ? controller.modeOn : controller.modeOff);
        widget.value = turnOn;
    };
    widget.isDrivenByLink = () => isDrivenByExternalLink(controller, widget.inputSlot);
    widget.jumpToTarget = () => jumpToNode(controller, targetNode);
    scheduleNavButton(controller, widget, () => { var _a; return !!((_a = controller.properties) === null || _a === void 0 ? void 0 : _a["showNav"]); });
    const unwatchMode = watchNodeMode(targetNode, () => {
        var _a;
        const shouldBeOn = targetNode.mode === controller.modeOn;
        if (widget.value !== shouldBeOn) {
            widget.value = shouldBeOn;
        }
        (_a = controller.syncPromotedWidgetsFromSource) === null || _a === void 0 ? void 0 : _a.call(controller, widget);
        scheduleControllerSync(controller);
    });
    const previousOnRemove = widget.onRemove;
    widget.onRemove = () => {
        unwatchMode();
        previousOnRemove === null || previousOnRemove === void 0 ? void 0 : previousOnRemove.call(widget);
    };
    widget.onPointerDown = (pointer, node, canvas) => {
        var _a, _b, _c;
        var _d, _e, _f, _g;
        if (!((_a = controller.properties) === null || _a === void 0 ? void 0 : _a["showNav"])) {
            return false;
        }
        const graphMouse = canvas === null || canvas === void 0 ? void 0 : canvas.graph_mouse;
        if (!Array.isArray(graphMouse) || graphMouse.length < 2) {
            return false;
        }
        const nodePos = (_d = node === null || node === void 0 ? void 0 : node.pos) !== null && _d !== void 0 ? _d : [0, 0];
        const pos = [
            graphMouse[0] - nodePos[0],
            graphMouse[1] - nodePos[1],
        ];
        const width = (_e = (_b = node === null || node === void 0 ? void 0 : node.size) === null || _b === void 0 ? void 0 : _b[0]) !== null && _e !== void 0 ? _e : controller.size[0];
        const height = (_f = (_c = globalThis.LiteGraph) === null || _c === void 0 ? void 0 : _c.NODE_WIDGET_HEIGHT) !== null && _f !== void 0 ? _f : 20;
        if (!isOnNavArrow(pos, width, (_g = widget.last_y) !== null && _g !== void 0 ? _g : 0, height)) {
            return false;
        }
        widget.jumpToTarget();
        return true;
    };
    return widget;
}
export function installRowArrowOverlay(controller, isRow, showNav) {
    var _a;
    const base = (_a = controller.drawWidgets) === null || _a === void 0 ? void 0 : _a.bind(controller);
    if (!base) {
        return;
    }
    controller.drawWidgets = (ctx, options) => {
        var _a, _b;
        var _c, _d;
        base(ctx, options);
        if (!showNav() || ((_a = globalThis.LiteGraph) === null || _a === void 0 ? void 0 : _a.vueNodesMode)) {
            return;
        }
        const width = controller.size[0];
        const height = (_c = (_b = globalThis.LiteGraph) === null || _b === void 0 ? void 0 : _b.NODE_WIDGET_HEIGHT) !== null && _c !== void 0 ? _c : 20;
        for (const row of (_d = controller.widgets) !== null && _d !== void 0 ? _d : []) {
            if (!isRow(row)) {
                continue;
            }
            const top = typeof row.last_y === "number" ? row.last_y : null;
            if (top == null) {
                continue;
            }
            drawNavArrow(ctx, row, width, top, height);
        }
    };
}
export function hitTestRowArrow(controller, node, canvas, isRow, showNav) {
    var _a, _b, _c;
    var _d, _e, _f, _g;
    if (!showNav()) {
        return false;
    }
    const graphMouse = canvas === null || canvas === void 0 ? void 0 : canvas.graph_mouse;
    if (!Array.isArray(graphMouse) || graphMouse.length < 2) {
        return false;
    }
    const nodePos = (_d = node === null || node === void 0 ? void 0 : node.pos) !== null && _d !== void 0 ? _d : [0, 0];
    const pos = [graphMouse[0] - nodePos[0], graphMouse[1] - nodePos[1]];
    const width = (_e = (_a = node === null || node === void 0 ? void 0 : node.size) === null || _a === void 0 ? void 0 : _a[0]) !== null && _e !== void 0 ? _e : controller.size[0];
    const height = (_f = (_b = globalThis.LiteGraph) === null || _b === void 0 ? void 0 : _b.NODE_WIDGET_HEIGHT) !== null && _f !== void 0 ? _f : 20;
    for (const row of (_g = controller.widgets) !== null && _g !== void 0 ? _g : []) {
        if (!isRow(row)) {
            continue;
        }
        const top = typeof row.last_y === "number" ? row.last_y : null;
        if (top == null) {
            continue;
        }
        if (!isOnNavArrow(pos, width, top, height)) {
            continue;
        }
        (_c = row.jumpToTarget) === null || _c === void 0 ? void 0 : _c.call(row);
        return true;
    }
    return false;
}
