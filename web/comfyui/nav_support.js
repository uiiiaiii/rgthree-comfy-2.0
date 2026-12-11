import { syncNavButton } from "./nav_button.js";
export function isNavRow(widget) {
    var _a;
    return !!((_a = widget === null || widget === void 0 ? void 0 : widget.nodeKey) !== null && _a !== void 0 ? _a : widget === null || widget === void 0 ? void 0 : widget.fastGroupKey);
}
export function getNavRows(controller) {
    var _a;
    return ((_a = controller.widgets) !== null && _a !== void 0 ? _a : []).filter(isNavRow);
}
export function getRowHeight() {
    var _a;
    var _b;
    return (_b = (_a = globalThis.LiteGraph) === null || _a === void 0 ? void 0 : _a.NODE_WIDGET_HEIGHT) !== null && _b !== void 0 ? _b : 20;
}
export function syncNavArrows(controller, enabled) {
    const apply = () => {
        if (!controller.graph) {
            return;
        }
        for (const row of getNavRows(controller)) {
            syncNavButton(controller, row, enabled);
        }
    };
    apply();
    requestAnimationFrame(apply);
    setTimeout(apply, 120);
}
