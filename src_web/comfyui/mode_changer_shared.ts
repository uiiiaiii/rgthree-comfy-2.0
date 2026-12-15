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
