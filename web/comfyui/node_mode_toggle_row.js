import { changeModeOfNodes } from "./utils.js";
import { scheduleNavButton } from "./nav_button.js";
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
export function createNodeModeToggleRowWidget(targetNode, controller, nodeKey) {
    const label = formatRowLabel(targetNode);
    const widget = controller.addWidget("toggle", label, targetNode.mode === controller.modeOn, (value) => {
        changeModeOfNodes(targetNode, value ? controller.modeOn : controller.modeOff);
    }, { serialize: true });
    if (!widget) {
        return null;
    }
    widget.nodeKey = nodeKey;
    widget.targetNode = targetNode;
    const slot = controller.addInput(nodeKey, "BOOLEAN", { widget, label });
    widget.inputSlot = slot !== null && slot !== void 0 ? slot : null;
    widget.doModeChange = (turnOn) => {
        changeModeOfNodes(targetNode, turnOn ? controller.modeOn : controller.modeOff);
        widget.value = turnOn;
    };
    widget.isDrivenByLink = () => {
        var _a, _b;
        const index = (_a = controller.inputs) === null || _a === void 0 ? void 0 : _a.indexOf(widget.inputSlot);
        if (index == null || index < 0)
            return false;
        return ((_b = controller.getInputLink) === null || _b === void 0 ? void 0 : _b.call(controller, index)) != null;
    };
    widget.jumpToTarget = () => jumpToNode(controller, targetNode);
    scheduleNavButton(controller, widget, () => { var _a; return !!((_a = controller.properties) === null || _a === void 0 ? void 0 : _a["showNav"]); });
    watchNodeMode(targetNode, () => {
        const shouldBeOn = targetNode.mode === controller.modeOn;
        if (widget.value === shouldBeOn) {
            return;
        }
        widget.value = shouldBeOn;
    });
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
