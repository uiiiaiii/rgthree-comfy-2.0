import { RgthreeDialog } from "../../rgthree/common/dialog.js";
import { createElement as $el } from "../../rgthree/common/utils_dom.js";
import { getPropertySpecs } from "./node_properties.js";
function toInputValue(value) {
    if (value === null || value === undefined) {
        return "";
    }
    return String(value);
}
function buildControl(node, spec, read) {
    var _a;
    var _b;
    const current = (_a = node.properties) === null || _a === void 0 ? void 0 : _a[spec.name];
    if (spec.type === "combo") {
        const select = document.createElement("select");
        const values = (_b = spec.values) !== null && _b !== void 0 ? _b : [];
        const labelOf = (value) => { var _a; var _b; return (_b = (_a = spec.valueLabels) === null || _a === void 0 ? void 0 : _a[value]) !== null && _b !== void 0 ? _b : value; };
        const options = values.slice();
        const rawText = toInputValue(current).trim();
        const hasNoneOption = values.includes("none");
        const currentText = hasNoneOption && (rawText === "" || rawText.toLowerCase() === "none")
            ? "none"
            : rawText;
        if (currentText !== "" && !options.includes(currentText)) {
            options.push(currentText);
        }
        if (currentText === "") {
            const empty = document.createElement("option");
            empty.value = "";
            empty.textContent = "none";
            select.appendChild(empty);
        }
        for (const value of options) {
            const option = document.createElement("option");
            option.value = value;
            option.textContent = labelOf(value);
            option.selected = value === currentText;
            select.appendChild(option);
        }
        select.className = "rgthree-property-input";
        read.set(spec.name, () => select.value);
        return select;
    }
    if (spec.type === "boolean") {
        const input = document.createElement("input");
        input.type = "checkbox";
        input.className = "rgthree-property-input";
        input.checked = current === true;
        read.set(spec.name, () => input.checked);
        return input;
    }
    const input = document.createElement("input");
    input.type = spec.type === "number" ? "number" : "text";
    input.className = "rgthree-property-input";
    input.value = toInputValue(current);
    read.set(spec.name, () => {
        if (spec.type !== "number") {
            return input.value;
        }
        const num = Number(input.value);
        return Number.isFinite(num) ? num : (current !== null && current !== void 0 ? current : 0);
    });
    return input;
}
function buildRow(node, spec, read) {
    const row = $el("div.rgthree-property-row");
    row.appendChild($el("label.rgthree-property-label", { text: spec.label }));
    row.appendChild(buildControl(node, spec, read));
    if (spec.hint) {
        row.appendChild($el("div.rgthree-property-hint", { text: spec.hint }));
    }
    return row;
}
export function showPropertiesDialog(node) {
    var _a;
    const specs = getPropertySpecs(node);
    if (!specs.length) {
        return;
    }
    const read = new Map();
    const form = $el("div.rgthree-properties-form");
    for (const spec of specs) {
        form.appendChild(buildRow(node, spec, read));
    }
    const dialog = new RgthreeDialog({
        class: "-iconed",
        title: `${(_a = node.title) !== null && _a !== void 0 ? _a : "Node"} · RG Properties`,
        content: form,
        closeButtonLabel: "Close",
        buttons: [
            {
                label: "Save",
                className: "rgthree-button -primary",
                callback: () => {
                    var _a, _b, _c;
                    const properties = node.properties;
                    for (const [name, getter] of read) {
                        const next = getter();
                        if (properties[name] === next) {
                            continue;
                        }
                        properties[name] = next;
                        (_b = (_a = node).setProperty) === null || _b === void 0 ? void 0 : _b.call(_a, name, next);
                    }
                    (_c = node.setDirtyCanvas) === null || _c === void 0 ? void 0 : _c.call(node, true, true);
                    dialog.close();
                },
            },
        ],
    });
    dialog.show();
}
