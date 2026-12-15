import { syncNavArrows } from "./nav_support.js";
const pending = new WeakSet();
export function scheduleControllerSync(controller) {
    if (!controller || pending.has(controller)) {
        return;
    }
    pending.add(controller);
    const flush = () => {
        var _a, _b;
        pending.delete(controller);
        (_a = controller.setDirtyCanvas) === null || _a === void 0 ? void 0 : _a.call(controller, true, true);
        syncNavArrows(controller, !!((_b = controller.properties) === null || _b === void 0 ? void 0 : _b["showNav"]));
    };
    if (typeof queueMicrotask === "function") {
        queueMicrotask(flush);
    }
    else {
        Promise.resolve().then(flush);
    }
}
