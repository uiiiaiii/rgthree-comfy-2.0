import {hasBoundInputWidget} from "./comfy_compat.js";
/**
 * Shared UI and rule helpers for the mode-changer controllers.
 *
 * The per-node controller and the fast-groups controller present the same kind of row and the
 * same properties, so their property hook, filtering and toggle restriction live here instead of
 * being duplicated in both classes.
 */

export const PROPERTY_MATCH_COLORS = "matchColors";
export const PROPERTY_MATCH_TITLE = "matchTitle";
export const PROPERTY_SHOW_NAV = "showNav";
export const PROPERTY_SHOW_ALL_GRAPHS = "showAllGraphs";
export const PROPERTY_SORT = "sort";
export const PROPERTY_SORT_CUSTOM_ALPHA = "customSortAlphabet";
export const PROPERTY_TOGGLE_RESTRICTION = "toggleRestriction";

/**
 * One row that needs an existing BOOLEAN input slot considered for reuse.
 */
export type RowSlotRequest = {
  target: any;
  nodeKey: string;
  identity: string | number;
  label: string;
};

function slotLabelOf(slot: any): string {
  return String(slot?.label ?? slot?.widget?.name ?? "");
}

function slotSuffixOf(slot: any): string {
  if (typeof slot?.name !== "string") return "";
  const index = slot.name.lastIndexOf(":");
  return index >= 0 ? slot.name.slice(index + 1) : "";
}

/**
 * Assigns restored BOOLEAN inputs to controller rows before the native rows are constructed.
 *
 * Native widgets keep their own slot by stable identity. Only restored BOOLEAN inputs that the
 * native widget binding did not claim are assigned below. Exact legacy node keys are reserved
 * first; remaining rows use suffix + label, suffix, label, and finally save order. Saved slot names
 * are never rewritten.
 */
export function planRowInputSlots(controller: any, rows: RowSlotRequest[]): Map<any, any> {
  const widgets: any[] = controller?.widgets ?? [];
  const inputs: any[] = controller?.inputs ?? [];
  // Never remap slots already owned by a native widget. Only restorations that failed native
  // matching (legacy names or old promoted nodes) go through the explicit fallback below.
  const slots = inputs.filter((slot) => {
    if (slot?.type !== "BOOLEAN") return false;
    return !widgets.some(
      (widget) =>
        widget?.inputSlot === slot ||
        (typeof controller.getSlotFromWidget === "function" &&
          controller.getSlotFromWidget(widget) === slot) ||
        slot?.widget?.name === widget?.name,
    );
  });
  const result = new Map<any, any>();
  const claimed = new Set<any>();

  const assign = (row: RowSlotRequest, slot: any) => {
    claimed.add(slot);
    result.set(row.target, slot);
  };
  const unmatchedRows = () => rows.filter((row) => !result.has(row.target));
  const remainingSlots = () => slots.filter((slot) => !claimed.has(slot));
  const matchesSuffix = (row: RowSlotRequest, slot: any) =>
    slotSuffixOf(slot) === String(row.identity);
  const matchesLabel = (row: RowSlotRequest, slot: any) => slotLabelOf(slot) === row.label;

  // Reserve every exact legacy node key before fuzzy matching.
  for (const row of rows) {
    const exact = slots.find((slot) => !claimed.has(slot) && slot.name === row.nodeKey);
    if (exact) {
      assign(row, exact);
    }
  }

  const assignUnique = (matches: (row: RowSlotRequest, slot: any) => boolean) => {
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

  const assignGroups = (
    rowKey: (row: RowSlotRequest) => string,
    slotKey: (slot: any) => string,
  ) => {
    const groups = new Map<string, {rows: RowSlotRequest[]; slots: any[]}>();
    for (const row of unmatchedRows()) {
      const key = rowKey(row);
      const group = groups.get(key) ?? {rows: [], slots: []};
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
        assign(group.rows[i]!, group.slots[i]);
      }
    }
  };

  // Phase 2a: suffix + label.
  assignUnique((row, slot) => matchesSuffix(row, slot) && matchesLabel(row, slot));
  assignGroups(
    (row) => `${String(row.identity)}\u0000${row.label}`,
    (slot) => `${slotSuffixOf(slot)}\u0000${slotLabelOf(slot)}`,
  );

  // Phase 2b: suffix only (e.g. the title/label changed or was not serialized).
  assignUnique((row, slot) => matchesSuffix(row, slot));
  assignGroups(
    (row) => String(row.identity),
    (slot) => slotSuffixOf(slot),
  );

  // Phase 2c: label only (e.g. the identity portion changed completely).
  assignUnique((row, slot) => matchesLabel(row, slot));
  assignGroups(
    (row) => row.label,
    (slot) => slotLabelOf(slot),
  );

  // Last resort for old saves: the remaining restored sockets were written in row order.
  // Native bindings were excluded above and rows with an existing widget are not in this plan.
  // Only pair slots and rows that are still unclaimed, never stealing a native binding.
  const remainingRows = unmatchedRows();
  const freeSlots = remainingSlots();
  for (let i = 0; i < Math.min(remainingRows.length, freeSlots.length); i++) {
    assign(remainingRows[i]!, freeSlots[i]);
  }
  return result;
}

/**
 * Creates a native widget/input pairing. The native registry assigns the widget name; the BOOLEAN
 * input is named and bound to that actual name. A restored legacy input keeps its saved slot name
 * so links still resolve, while its widget locator follows the native widget name.
 */
export function bindRowInputSlot(
  controller: any,
  widget: any,
  label: string,
  reusableSlot?: any,
  slotName?: string,
): any {
  const inputs: any[] = controller.inputs ?? [];
  let slot: any = null;
  if (reusableSlot?.type === "BOOLEAN") {
    slot = reusableSlot;
  }
  if (!slot) {
    slot =
      inputs.find(
        (input) =>
          input?.type === "BOOLEAN" && input.widget?.name === widget.name && !hasBoundInputWidget(input),
      ) ?? null;
  }
  if (!slot) {
    // The slot name is the stable serialized target key; the native widget owns its display name.
    slot = controller.addInput(slotName ?? widget.name, "BOOLEAN", {
      widget: {name: widget.name},
      label,
    });
  } else {
    slot.label = label;
    slot.widget = {name: widget.name};
  }
  return slot;
}

/** Wraps `setProperty` once so property-panel writes can refresh the controller immediately. */
export function hookControllerProperties(
  node: any,
  watched: Set<string>,
  onChange: (name: string) => void,
): void {
  const original = node.setProperty;
  if (typeof original !== "function" || node.__rgthreePropsHooked) {
    return;
  }
  node.__rgthreePropsHooked = true;
  node.setProperty = (name: string, value: unknown) => {
    const result = original.call(node, name, value);
    if (watched.has(name)) {
      onChange(name);
    }
    return result;
  };
}

/** Normalizes a comma-separated color property into `#rrggbb` values. */
export function normalizeColorList(
  raw: string,
  mapColor?: (color: string) => string | undefined,
): string[] {
  return String(raw ?? "")
    .split(",")
    .map((color) => color.trim().toLocaleLowerCase())
    .filter((color) => Boolean(color) && color !== "none")
    .map((color) => {
      const mapped = mapColor?.(color);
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

/** Filters items by the title regex and color properties shared by both controllers. */
export function filterByTitleAndColor<T>(
  items: T[],
  matchTitle: string,
  filterColors: string[],
  getTitle: (item: T) => string,
  getColor: (item: T) => string | undefined,
): T[] {
  let result = items;
  if (matchTitle) {
    try {
      const regex = new RegExp(matchTitle, "i");
      result = result.filter((item) => regex.test(getTitle(item)));
    } catch (e) {
      console.error(e);
    }
  }
  if (filterColors.length) {
    result = result.filter((item) => {
      let color = getColor(item)?.replace("#", "").trim().toLocaleLowerCase();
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

/** Sorts items by the shared `sort` / `customSortAlphabet` properties. */
export function sortByProperty<T>(
  items: T[],
  sort: string,
  customAlpha: string,
  getTitle: (item: T) => string,
  getPos: (item: T) => [number, number],
): T[] {
  const result = [...items];
  if (sort === "alphanumeric") {
    result.sort((a, b) => getTitle(a).localeCompare(getTitle(b)));
  } else if (sort === "position") {
    result.sort((a, b) => {
      const [ax, ay] = getPos(a);
      const [bx, by] = getPos(b);
      const aY = Math.floor(ay / 30);
      const bY = Math.floor(by / 30);
      return aY === bY ? Math.floor(ax / 30) - Math.floor(bx / 30) : aY - bY;
    });
  } else if (sort === "custom alphabet") {
    const alphabetStr = String(customAlpha ?? "")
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
        if (aIndex < 0 && bIndex < 0) return getTitle(a).localeCompare(getTitle(b));
        if (aIndex < 0) return 1;
        if (bIndex < 0) return -1;
        return aIndex === bIndex ? getTitle(a).localeCompare(getTitle(b)) : aIndex - bIndex;
      });
    }
  }
  return result;
}

/**
 * Applies the one-of-N `toggleRestriction` when a row is switched on or off.
 *
 * Turning a row on first turns the other rows off. Turning a row off under "always one" keeps it
 * on when it is the last enabled row. Bulk actions pass `skipOtherNodeCheck` because they walk
 * the rows themselves.
 */
export function applyToggleRestriction(
  controller: any,
  widget: any,
  turnOn: boolean,
  skipOtherNodeCheck?: boolean,
): boolean {
  if (skipOtherNodeCheck === true) {
    return turnOn;
  }
  const restriction = String(controller.properties?.[PROPERTY_TOGGLE_RESTRICTION] ?? "default");
  if (turnOn && restriction.includes(" one")) {
    for (const other of controller.widgets ?? []) {
      if (other !== widget && typeof other?.doModeChange === "function") {
        other.doModeChange(false, true);
      }
    }
  } else if (!turnOn && restriction === "always one") {
    const anotherOn = (controller.widgets ?? []).some(
      (other: any) =>
        other !== widget && !!(other?.nodeKey || other?.fastGroupKey) && !!other.value,
    );
    if (!anotherOn) {
      return true;
    }
  }
  return turnOn;
}
