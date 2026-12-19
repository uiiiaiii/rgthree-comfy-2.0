import { hasBoundInputWidget } from "./comfy_compat.js";
export const PROPERTY_MATCH_COLORS = "matchColors";
export const PROPERTY_MATCH_TITLE = "matchTitle";
export const PROPERTY_SHOW_NAV = "showNav";
export const PROPERTY_SHOW_ALL_GRAPHS = "showAllGraphs";
export const PROPERTY_SORT = "sort";
export const PROPERTY_SORT_CUSTOM_ALPHA = "customSortAlphabet";
export const PROPERTY_TOGGLE_RESTRICTION = "toggleRestriction";
function slotLabelOf(slot) {
    var _a;
    var _b, _c;
    return String((_c = (_b = slot === null || slot === void 0 ? void 0 : slot.label) !== null && _b !== void 0 ? _b : (_a = slot === null || slot === void 0 ? void 0 : slot.widget) === null || _a === void 0 ? void 0 : _a.name) !== null && _c !== void 0 ? _c : "");
}
function slotSuffixOf(slot) {
    if (typeof (slot === null || slot === void 0 ? void 0 : slot.name) !== "string")
        return "";
    const index = slot.name.lastIndexOf(":");
    return index >= 0 ? slot.name.slice(index + 1) : "";
}
export function planRowInputSlots(controller, rows) {
    var _a, _b;
    const widgets = (_a = controller === null || controller === void 0 ? void 0 : controller.widgets) !== null && _a !== void 0 ? _a : [];
    const inputs = (_b = controller === null || controller === void 0 ? void 0 : controller.inputs) !== null && _b !== void 0 ? _b : [];
    const slots = inputs.filter((slot) => {
        if ((slot === null || slot === void 0 ? void 0 : slot.type) !== "BOOLEAN")
            return false;
        return !widgets.some((widget) => { var _a; return (widget === null || widget === void 0 ? void 0 : widget.inputSlot) === slot ||
            (typeof controller.getSlotFromWidget === "function" &&
                controller.getSlotFromWidget(widget) === slot) ||
            ((_a = slot === null || slot === void 0 ? void 0 : slot.widget) === null || _a === void 0 ? void 0 : _a.name) === (widget === null || widget === void 0 ? void 0 : widget.name); });
    });
    const result = new Map();
    const claimed = new Set();
    const assign = (row, slot) => {
        claimed.add(slot);
        result.set(row.target, slot);
    };
    const unmatchedRows = () => rows.filter((row) => !result.has(row.target));
    const remainingSlots = () => slots.filter((slot) => !claimed.has(slot));
    const matchesSuffix = (row, slot) => slotSuffixOf(slot) === String(row.identity);
    const matchesLabel = (row, slot) => slotLabelOf(slot) === row.label;
    for (const row of rows) {
        const exact = slots.find((slot) => !claimed.has(slot) && slot.name === row.nodeKey);
        if (exact) {
            assign(row, exact);
        }
    }
    const assignUnique = (matches) => {
        let progress = true;
        while (progress) {
            progress = false;
            for (const row of unmatchedRows()) {
                const candidates = remainingSlots().filter((slot) => matches(row, slot));
                if (candidates.length === 1) {
                    assign(row, candidates[0]);
                    progress = true;
                }
            }
        }
    };
    const assignGroups = (rowKey, slotKey) => {
        var _a;
        const groups = new Map();
        for (const row of unmatchedRows()) {
            const key = rowKey(row);
            const group = (_a = groups.get(key)) !== null && _a !== void 0 ? _a : { rows: [], slots: [] };
            group.rows.push(row);
            groups.set(key, group);
        }
        for (const slot of remainingSlots()) {
            const group = groups.get(slotKey(slot));
            if (group) {
                group.slots.push(slot);
            }
        }
        for (const group of groups.values()) {
            const count = Math.min(group.rows.length, group.slots.length);
            for (let i = 0; i < count; i++) {
                assign(group.rows[i], group.slots[i]);
            }
        }
    };
    assignUnique((row, slot) => matchesSuffix(row, slot) && matchesLabel(row, slot));
    assignGroups((row) => `${String(row.identity)}\u0000${row.label}`, (slot) => `${slotSuffixOf(slot)}\u0000${slotLabelOf(slot)}`);
    assignUnique((row, slot) => matchesSuffix(row, slot));
    assignGroups((row) => String(row.identity), (slot) => slotSuffixOf(slot));
    assignUnique((row, slot) => matchesLabel(row, slot));
    assignGroups((row) => row.label, (slot) => slotLabelOf(slot));
    const remainingRows = unmatchedRows();
    const freeSlots = remainingSlots();
    for (let i = 0; i < Math.min(remainingRows.length, freeSlots.length); i++) {
        assign(remainingRows[i], freeSlots[i]);
    }
    return result;
}
export function bindRowInputSlot(controller, widget, label, reusableSlot, slotName) {
    var _a, _b;
    const inputs = (_a = controller.inputs) !== null && _a !== void 0 ? _a : [];
    let slot = null;
    if ((reusableSlot === null || reusableSlot === void 0 ? void 0 : reusableSlot.type) === "BOOLEAN") {
        slot = reusableSlot;
    }
    if (!slot) {
        slot = (_b = inputs.find((input) => { var _a; return (input === null || input === void 0 ? void 0 : input.type) === "BOOLEAN" && ((_a = input.widget) === null || _a === void 0 ? void 0 : _a.name) === widget.name && !hasBoundInputWidget(input); })) !== null && _b !== void 0 ? _b : null;
    }
    if (!slot) {
        slot = controller.addInput(slotName !== null && slotName !== void 0 ? slotName : widget.name, "BOOLEAN", {
            widget: { name: widget.name },
            label,
        });
    }
    else {
        slot.label = label;
        slot.widget = { name: widget.name };
    }
    return slot;
}
export function hookControllerProperties(node, watched, onChange) {
    const original = node.setProperty;
    if (typeof original !== "function" || node.__rgthreePropsHooked) {
        return;
    }
    node.__rgthreePropsHooked = true;
    node.setProperty = (name, value) => {
        const result = original.call(node, name, value);
        if (watched.has(name)) {
            onChange(name);
        }
        return result;
    };
}
export function normalizeColorList(raw, mapColor) {
    return String(raw !== null && raw !== void 0 ? raw : "")
        .split(",")
        .map((color) => color.trim().toLocaleLowerCase())
        .filter((color) => Boolean(color) && color !== "none")
        .map((color) => {
        const mapped = mapColor === null || mapColor === void 0 ? void 0 : mapColor(color);
        if (mapped) {
            color = mapped;
        }
        color = color.replace("#", "").toLocaleLowerCase();
        if (color.length === 3) {
            color = color.replace(/(.)(.)(.)/g, "$1$1$2$2$3$3");
        }
        return `#${color}`;
    });
}
export function filterByTitleAndColor(items, matchTitle, filterColors, getTitle, getColor) {
    let result = items;
    if (matchTitle) {
        try {
            const regex = new RegExp(matchTitle, "i");
            result = result.filter((item) => regex.test(getTitle(item)));
        }
        catch (e) {
            console.error(e);
        }
    }
    if (filterColors.length) {
        result = result.filter((item) => {
            var _a;
            let color = (_a = getColor(item)) === null || _a === void 0 ? void 0 : _a.replace("#", "").trim().toLocaleLowerCase();
            if (!color) {
                return false;
            }
            if (color.length === 3) {
                color = color.replace(/(.)(.)(.)/g, "$1$1$2$2$3$3");
            }
            return filterColors.includes(`#${color}`);
        });
    }
    return result;
}
export function sortByProperty(items, sort, customAlpha, getTitle, getPos) {
    const result = [...items];
    if (sort === "alphanumeric") {
        result.sort((a, b) => getTitle(a).localeCompare(getTitle(b)));
    }
    else if (sort === "position") {
        result.sort((a, b) => {
            const [ax, ay] = getPos(a);
            const [bx, by] = getPos(b);
            const aY = Math.floor(ay / 30);
            const bY = Math.floor(by / 30);
            return aY === bY ? Math.floor(ax / 30) - Math.floor(bx / 30) : aY - bY;
        });
    }
    else if (sort === "custom alphabet") {
        const alphabetStr = String(customAlpha !== null && customAlpha !== void 0 ? customAlpha : "")
            .replace(/\n/g, "")
            .toLocaleLowerCase()
            .trim();
        const alphabet = alphabetStr.includes(",")
            ? alphabetStr.split(",").map((s) => s.trim()).filter(Boolean)
            : [...alphabetStr];
        if (alphabet.length) {
            result.sort((a, b) => {
                const aTitle = getTitle(a).toLocaleLowerCase();
                const bTitle = getTitle(b).toLocaleLowerCase();
                const aIndex = alphabet.findIndex((alpha) => aTitle.startsWith(alpha));
                const bIndex = alphabet.findIndex((alpha) => bTitle.startsWith(alpha));
                if (aIndex < 0 && bIndex < 0)
                    return getTitle(a).localeCompare(getTitle(b));
                if (aIndex < 0)
                    return 1;
                if (bIndex < 0)
                    return -1;
                return aIndex === bIndex ? getTitle(a).localeCompare(getTitle(b)) : aIndex - bIndex;
            });
        }
    }
    return result;
}
export function applyToggleRestriction(controller, widget, turnOn, skipOtherNodeCheck) {
    var _a;
    var _b, _c, _d;
    if (skipOtherNodeCheck === true) {
        return turnOn;
    }
    const restriction = String((_b = (_a = controller.properties) === null || _a === void 0 ? void 0 : _a[PROPERTY_TOGGLE_RESTRICTION]) !== null && _b !== void 0 ? _b : "default");
    if (turnOn && restriction.includes(" one")) {
        for (const other of (_c = controller.widgets) !== null && _c !== void 0 ? _c : []) {
            if (other !== widget && typeof (other === null || other === void 0 ? void 0 : other.doModeChange) === "function") {
                other.doModeChange(false, true);
            }
        }
    }
    else if (!turnOn && restriction === "always one") {
        const anotherOn = ((_d = controller.widgets) !== null && _d !== void 0 ? _d : []).some((other) => other !== widget && !!((other === null || other === void 0 ? void 0 : other.nodeKey) || (other === null || other === void 0 ? void 0 : other.fastGroupKey)) && !!other.value);
        if (!anotherOn) {
            return true;
        }
    }
    return turnOn;
}
