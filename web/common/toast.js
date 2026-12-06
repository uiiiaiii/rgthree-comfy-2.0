function getToast() {
    var _a, _b;
    return (_b = (_a = globalThis.app) === null || _a === void 0 ? void 0 : _a.extensionManager) === null || _b === void 0 ? void 0 : _b.toast;
}
export function showToast(options) {
    var _a, _b;
    const toast = getToast();
    if (toast === null || toast === void 0 ? void 0 : toast.add) {
        toast.add(options);
        return;
    }
    console.warn(`[rgthree] ${(_a = options.summary) !== null && _a !== void 0 ? _a : ""} ${String((_b = options.detail) !== null && _b !== void 0 ? _b : "")}`.trim());
}
export function showWarning(summary, detail, life = 6000) {
    showToast({ severity: "warn", summary, detail, life });
}
export function showError(summary, detail, life = 8000) {
    showToast({ severity: "error", summary, detail, life });
}
