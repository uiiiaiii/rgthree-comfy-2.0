/**
 * Declarative table of the settings each rgthree controller exposes.
 *
 * This is the pack's own source of truth for its settings UI. It exists because the platform
 * keeps moving the surface that edits `node.properties`: Nodes 2.0 dropped the right-click
 * properties entry, and the right side panel's shape has changed more than once. Owning the
 * table and the editor means the settings stay reachable whatever the platform does next.
 *
 * Only the *editor* is ours. The values still live in `node.properties` exactly as before,
 * which is what keeps existing workflows working — nothing here changes the stored format.
 */

/** How one setting is edited. */
export type RgthreePropertyType = "string" | "number" | "boolean" | "combo";

/** One editable setting. */
export interface RgthreePropertySpec {
  /** Key in `node.properties`. */
  name: string;
  /** Label shown in the editor. */
  label: string;
  type: RgthreePropertyType;
  /** Allowed values, for `combo`. */
  values?: string[];
  /**
   * For `combo`: display text per stored value.
   *
   * The stored values are what the matching code compares, so the labels are presentation
   * only and never replace them.
   */
  valueLabels?: Record<string, string>;
  /** Shown under the control. */
  hint?: string;
}

/** Canvas colours a controller can match against, as stored. */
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

/** The sort orders a controller can list its rows by. */
export const SORT_VALUES = ["position", "alphanumeric", "custom alphabet"];

/** How the switches may be toggled relative to one another. */
export const TOGGLE_RESTRICTIONS = ["default", "max one", "always one"];

/**
 * Settings shared by every controller that lists rows of switches.
 *
 * Labels are the raw property keys, and combo values are the raw keywords, so the dialog speaks
 * exactly the same vocabulary as this pack's properties in ComfyUI's own properties panel. Two
 * different names for one setting is how a user ends up thinking they are two settings.
 */
const CONTROLLER_PROPERTIES: RgthreePropertySpec[] = [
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
  {name: "showNav", label: "showNav", type: "boolean"},
  {name: "showAllGraphs", label: "showAllGraphs", type: "boolean"},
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

/**
 * Settings per node type.
 *
 * Keyed by the node's real type string, which carries the " (rgthree)" suffix — that is what
 * `node.type` holds and what the registry registers.
 */
const PROPERTIES_BY_TYPE: Record<string, RgthreePropertySpec[]> = {
  "Fast Muter (rgthree)": CONTROLLER_PROPERTIES,
  "Fast Bypasser (rgthree)": CONTROLLER_PROPERTIES,
  "Fast Groups Muter (rgthree)": CONTROLLER_PROPERTIES,
  "Fast Groups Bypasser (rgthree)": CONTROLLER_PROPERTIES,
};

/**
 * The settings to show for `node`, or an empty list when the node has none.
 *
 * Types without an explicit entry fall back to whatever `properties` already holds, so a node
 * that gains a setting somewhere else still gets an editor for it rather than silently having
 * no settings UI at all.
 */
export function getPropertySpecs(node: {type?: string; properties?: Record<string, unknown>}): RgthreePropertySpec[] {
  const explicit = PROPERTIES_BY_TYPE[node.type ?? ""];
  if (explicit) {
    return explicit;
  }

  const properties = node.properties ?? {};
  return Object.keys(properties).map((name) => {
    const value = properties[name];
    if (typeof value === "boolean") {
      return {name, label: name, type: "boolean" as const};
    }
    if (typeof value === "number") {
      return {name, label: name, type: "number" as const};
    }
    return {name, label: name, type: "string" as const};
  });
}
