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
 * Pre-assigns existing BOOLEAN input slots to controller rows in two phases.
 *
 * Official ComfyUI restores links by slot order and matches widgets by their stable names, so a
 * row must reuse its old slot object rather than append a replacement (the cleanup pass would
 * delete the linked original). Exact `<graphId>:<nodeId>` names are reserved for every row before
 * any fallback runs, so a fallback row can never steal another row's exact slot. Remaining rows
 * fall back to suffix + label, suffix, label, and finally order-based pairing inside an ambiguous
 * group (preserving the slot order links were serialized with). Slot names are never rewritten,
 * keeping the frontend's link realignment/pruning stable.
 */
export function planRowInputSlots(controller: any, rows: RowSlotRequest[]): Map<any, any> {
  const widgets: any[] = controller?.widgets ?? [];
  const inputs: any[] = controller?.inputs ?? [];
  const slots = inputs.filter(
    (slot) => slot?.type === "BOOLEAN" && !widgets.some((widget) => widget?.inputSlot === slot),
  );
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

  // Phase 1: reserve every exact slot before any fuzzy matching.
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

  return result;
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
