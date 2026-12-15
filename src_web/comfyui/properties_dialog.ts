import type {LGraphNode} from "@comfyorg/frontend";

import {RgthreeDialog} from "rgthree/common/dialog.js";
import {createElement as $el} from "rgthree/common/utils_dom.js";

import {getPropertySpecs, type RgthreePropertySpec} from "./node_properties.js";

/**
 * The pack's own settings editor.
 *
 * Reached from the node's context menu ("RG Properties"), so it does not depend on any platform
 * surface that has moved or disappeared between releases. The platform's own properties UI is
 * deliberately not used: it has been dropped from the right-click menu in Nodes 2.0 and its
 * right-side panel layout keeps changing.
 *
 * Values are written straight back into `node.properties` when the dialog is confirmed, so
 * the stored format — and therefore every existing workflow — is unchanged.
 */

/** Renders one property's current value as the text an input expects. */
function toInputValue(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  return String(value);
}

/**
 * Builds the control for one property and registers how to read it back.
 *
 * `read` is consulted on save rather than on every keystroke, so a half-typed value never
 * reaches the node.
 */
function buildControl(
  node: LGraphNode,
  spec: RgthreePropertySpec,
  read: Map<string, () => unknown>,
): HTMLElement {
  const current = (node.properties as Record<string, unknown> | undefined)?.[spec.name];

  if (spec.type === "combo") {
    const select = document.createElement("select");
    const values = spec.values ?? [];
    const labelOf = (value: string) => spec.valueLabels?.[value] ?? value;

    // A stored value that is not in the list (hand-edited workflow, renamed option) is kept
    // as an extra entry, so opening and confirming cannot silently rewrite it.
    const options = values.slice();
    const rawText = toInputValue(current).trim();
    // `matchColors` carries an explicit `none` entry. Older builds stored `None`/`none`/"" for
    // "no colour filter", so route all three to that single option instead of adding another.
    const hasNoneOption = values.includes("none");
    const currentText =
      hasNoneOption && (rawText === "" || rawText.toLowerCase() === "none")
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
    return Number.isFinite(num) ? num : (current ?? 0);
  });
  return input;
}

/** Builds one labelled row. */
function buildRow(
  node: LGraphNode,
  spec: RgthreePropertySpec,
  read: Map<string, () => unknown>,
): HTMLElement {
  const row = $el("div.rgthree-property-row");
  row.appendChild($el("label.rgthree-property-label", {text: spec.label}));
  row.appendChild(buildControl(node, spec, read));
  if (spec.hint) {
    row.appendChild($el("div.rgthree-property-hint", {text: spec.hint}));
  }
  return row;
}

/**
 * Opens the settings editor for `node`.
 *
 * A modal rather than a popup anchored to the node: the settings are a small, fixed form, and
 * a modal is unaffected by canvas panning, zooming or the node being partially off-screen.
 */
export function showPropertiesDialog(node: LGraphNode): void {
  const specs = getPropertySpecs(node);
  if (!specs.length) {
    return;
  }

  const read = new Map<string, () => unknown>();
  const form = $el("div.rgthree-properties-form");
  for (const spec of specs) {
    form.appendChild(buildRow(node, spec, read));
  }

  const dialog = new RgthreeDialog({
    class: "-iconed",
    title: `${node.title ?? "Node"} · RG Properties`,
    content: form,
    closeButtonLabel: "Close",
    buttons: [
      {
        label: "Save",
        className: "rgthree-button -primary",
        callback: () => {
          const properties = node.properties as Record<string, unknown>;
          for (const [name, getter] of read) {
            const next = getter();
            if (properties[name] === next) {
              continue;
            }
            properties[name] = next;
            // `setProperty` is what lets the node react — redraw, re-filter, re-sort. Writing
            // `properties` alone would leave the canvas showing stale state.
            (node as any).setProperty?.(name, next);
          }
          node.setDirtyCanvas?.(true, true);
          dialog.close();
        },
      },
    ],
  });

  dialog.show();
}
