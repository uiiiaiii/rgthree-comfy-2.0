const NAV_ATTR = "data-rgthree-nav";
function installNavCss() {
    if (typeof document === "undefined" || document.getElementById("rgthree-nav-css")) {
        return;
    }
    const style = document.createElement("style");
    style.id = "rgthree-nav-css";
    style.textContent = `
    [${NAV_ATTR}] { color: var(--muted-foreground, #9ca3af); }
    [data-part="switch-thumb"][data-state="checked"] [${NAV_ATTR}] { color: var(--foreground, #fff); }
  `;
    (document.head || document.documentElement).appendChild(style);
}
function findRowElement(node, widget) {
    var _a;
    var _b, _c, _d, _e;
    const nodeEl = document.querySelector(`[data-node-id="${node === null || node === void 0 ? void 0 : node.id}"]`);
    if (!nodeEl) {
        return null;
    }
    const widgets = (_b = node.widgets) !== null && _b !== void 0 ? _b : [];
    const index = widgets.indexOf(widget);
    if (index < 0) {
        return null;
    }
    const rows = [...nodeEl.querySelectorAll('[data-testid="node-widget"]')];
    const rowEl = rows[index];
    if (!rowEl) {
        return null;
    }
    const labelEl = rowEl.querySelector('[data-testid="widget-layout-field-label"]');
    const label = (_c = (_a = labelEl === null || labelEl === void 0 ? void 0 : labelEl.textContent) === null || _a === void 0 ? void 0 : _a.trim()) !== null && _c !== void 0 ? _c : "";
    const expected = String((_e = (_d = widget.label) !== null && _d !== void 0 ? _d : widget.name) !== null && _e !== void 0 ? _e : "").trim();
    if (label && expected && label !== expected) {
        return null;
    }
    return rowEl;
}
function createNavIcon(widget) {
    const button = document.createElement("button");
    button.setAttribute(NAV_ATTR, "");
    button.type = "button";
    button.title = "跳转到目标节点";
    button.setAttribute("aria-label", "跳转到目标节点");
    button.style.cssText = [
        "box-sizing:border-box",
        "margin:0",
        "padding:0",
        "border:0",
        "background:transparent",
        "font:inherit",
        "appearance:none",
        "-webkit-appearance:none",
        "display:flex",
        "align-items:center",
        "justify-content:center",
        "width:100%",
        "height:100%",
        "cursor:pointer",
        "pointer-events:auto",
    ].join(";");
    const NS = "http://www.w3.org/2000/svg";
    const glyph = document.createElementNS(NS, "svg");
    glyph.setAttribute("aria-hidden", "true");
    glyph.setAttribute("viewBox", "0 0 24 24");
    glyph.setAttribute("fill", "none");
    glyph.setAttribute("stroke", "currentColor");
    glyph.setAttribute("stroke-width", "2");
    glyph.setAttribute("stroke-linecap", "round");
    glyph.setAttribute("stroke-linejoin", "round");
    glyph.style.cssText = "display:block;width:11px;height:11px;color:inherit;";
    const shaft = document.createElementNS(NS, "path");
    shaft.setAttribute("d", "M6 12h12");
    const head = document.createElementNS(NS, "path");
    head.setAttribute("d", "M13.5 7.5 18 12l-4.5 4.5");
    glyph.append(shaft, head);
    button.append(glyph);
    button.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        event.stopPropagation();
    });
    button.addEventListener("click", (event) => {
        var _a;
        event.preventDefault();
        event.stopPropagation();
        (_a = widget.jumpToTarget) === null || _a === void 0 ? void 0 : _a.call(widget);
    });
    button.addEventListener("pointerenter", () => {
        button.style.opacity = "1";
    });
    button.addEventListener("pointerleave", () => {
        button.style.opacity = "0.85";
    });
    return button;
}
export function syncNavButton(node, widget, enabled) {
    const rowEl = findRowElement(node, widget);
    if (!rowEl) {
        return;
    }
    const existing = rowEl.querySelector(`[${NAV_ATTR}]`);
    if (!enabled) {
        existing === null || existing === void 0 ? void 0 : existing.remove();
        return;
    }
    if (existing) {
        return;
    }
    const thumb = rowEl.querySelector('[data-part="switch-thumb"]');
    if (!thumb) {
        return;
    }
    installNavCss();
    thumb.appendChild(createNavIcon(widget));
}
export function clearNavButtons(node) {
    const nodeEl = document.querySelector(`[data-node-id="${node === null || node === void 0 ? void 0 : node.id}"]`);
    if (!nodeEl) {
        return;
    }
    for (const button of nodeEl.querySelectorAll(`[${NAV_ATTR}]`)) {
        button.remove();
    }
}
let watcherStarted = false;
function startRebuildWatcher() {
    if (watcherStarted || typeof MutationObserver === "undefined") {
        return;
    }
    watcherStarted = true;
    const resync = () => {
        var _a, _b;
        var _c, _d, _e;
        const app = globalThis.app;
        for (const node of (_c = (_a = app === null || app === void 0 ? void 0 : app.graph) === null || _a === void 0 ? void 0 : _a._nodes) !== null && _c !== void 0 ? _c : []) {
            const enabled = !!((_b = node.properties) === null || _b === void 0 ? void 0 : _b["showNav"]);
            for (const widget of (_d = node.widgets) !== null && _d !== void 0 ? _d : []) {
                if (!((_e = widget.nodeKey) !== null && _e !== void 0 ? _e : widget.fastGroupKey)) {
                    continue;
                }
                syncNavButton(node, widget, enabled);
            }
        }
    };
    const touchesRows = (nodes) => {
        for (const node of nodes) {
            if (!(node instanceof Element)) {
                continue;
            }
            if (node.matches('[data-part="switch-thumb"], [data-testid="node-widget"]')) {
                return true;
            }
            if (node.querySelector('[data-part="switch-thumb"]')) {
                return true;
            }
        }
        return false;
    };
    new MutationObserver((records) => {
        for (const record of records) {
            if (!record.addedNodes.length && !record.removedNodes.length) {
                continue;
            }
            if (touchesRows(record.addedNodes) || touchesRows(record.removedNodes)) {
                resync();
                return;
            }
        }
    }).observe(document.body, { childList: true, subtree: true });
}
export function scheduleNavButton(node, widget, enabled) {
    startRebuildWatcher();
    const apply = () => {
        if (!(node === null || node === void 0 ? void 0 : node.graph)) {
            return;
        }
        syncNavButton(node, widget, enabled());
    };
    apply();
    requestAnimationFrame(apply);
    setTimeout(apply, 120);
}
