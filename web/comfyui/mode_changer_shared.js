export const PROPERTY_MATCH_COLORS = "matchColors";
export const PROPERTY_MATCH_TITLE = "matchTitle";
export const PROPERTY_SHOW_NAV = "showNav";
export const PROPERTY_SHOW_ALL_GRAPHS = "showAllGraphs";
export const PROPERTY_SORT = "sort";
export const PROPERTY_SORT_CUSTOM_ALPHA = "customSortAlphabet";
export const PROPERTY_TOGGLE_RESTRICTION = "toggleRestriction";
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
