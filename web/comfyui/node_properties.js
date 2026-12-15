export const MATCH_COLORS = [
    "none",
    "red",
    "brown",
    "green",
    "blue",
    "pale_blue",
    "cyan",
    "purple",
    "yellow",
    "black",
];
export const SORT_VALUES = ["position", "alphanumeric", "custom alphabet"];
export const TOGGLE_RESTRICTIONS = ["default", "max one", "always one"];
const CONTROLLER_PROPERTIES = [
    {
        name: "matchTitle",
        label: "matchTitle",
        type: "string",
        hint: "Regex matched against node titles. Empty means no title filter.",
    },
    {
        name: "matchColors",
        label: "matchColors",
        type: "combo",
        values: MATCH_COLORS,
        hint: "One colour. none means no colour filter.",
    },
    { name: "showNav", label: "showNav", type: "boolean" },
    { name: "showAllGraphs", label: "showAllGraphs", type: "boolean" },
    {
        name: "sort",
        label: "sort",
        type: "combo",
        values: SORT_VALUES,
    },
    {
        name: "customSortAlphabet",
        label: "customSortAlphabet",
        type: "string",
        hint: 'Only used when sort is "custom alphabet".',
    },
    {
        name: "toggleRestriction",
        label: "toggleRestriction",
        type: "combo",
        values: TOGGLE_RESTRICTIONS,
        hint: '"max one" turns the others off; "always one" refuses to leave all off.',
    },
];
const PROPERTIES_BY_TYPE = {
    "Fast Muter (rgthree)": CONTROLLER_PROPERTIES,
    "Fast Bypasser (rgthree)": CONTROLLER_PROPERTIES,
    "Fast Groups Muter (rgthree)": CONTROLLER_PROPERTIES,
    "Fast Groups Bypasser (rgthree)": CONTROLLER_PROPERTIES,
};
export function getPropertySpecs(node) {
    var _a, _b;
    const explicit = PROPERTIES_BY_TYPE[(_a = node.type) !== null && _a !== void 0 ? _a : ""];
    if (explicit) {
        return explicit;
    }
    const properties = (_b = node.properties) !== null && _b !== void 0 ? _b : {};
    return Object.keys(properties).map((name) => {
        const value = properties[name];
        if (typeof value === "boolean") {
            return { name, label: name, type: "boolean" };
        }
        if (typeof value === "number") {
            return { name, label: name, type: "number" };
        }
        return { name, label: name, type: "string" };
    });
}
