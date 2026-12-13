/**
 * The jump arrow for the Nodes 2.0 renderer.
 *
 * The row's switch is a small DOM tree — a `switch-track` holding a `switch-thumb` (the knob).
 * The arrow is appended *inside* the thumb, which is what makes it sit exactly on the knob with
 * no geometry of our own: the thumb is a fixed-size flex container, so a full-size child is
 * centred by the browser and follows the knob when the switch flips.
 *
 * Measuring rects and positioning absolutely was tried first and was wrong: the knob's position
 * depends on the switch's own transition and padding, so any offset computed once drifts.
 *
 * The classic canvas keeps its own arrow, painted straight onto the row (`drawNavArrow`), because
 * there the row is canvas and there is no DOM to attach to.
 */

const NAV_ATTR = "data-rgthree-nav";

/**
 * Colours the arrow from the switch state, so it reads as part of the control: bright while the
 * switch is on, muted while it is off — the same contrast the platform gives its own value text.
 *
 * Keyed off `data-state` on the knob, which the platform flips on toggle, so no JS runs per click.
 */
function installNavCss(): void {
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

/** Finds the row element that shows `widget`. */
function findRowElement(node: any, widget: any): HTMLElement | null {
  const nodeEl = document.querySelector(`[data-node-id="${node?.id}"]`);
  if (!nodeEl) {
    return null;
  }

  const widgets = node.widgets ?? [];
  const index = widgets.indexOf(widget);
  if (index < 0) {
    return null;
  }

  const rows = [...nodeEl.querySelectorAll<HTMLElement>('[data-testid="node-widget"]')];
  const rowEl = rows[index];
  if (!rowEl) {
    return null;
  }

  // Guard against the platform reordering rows: an arrow on the wrong row is worse than none.
  const labelEl = rowEl.querySelector('[data-testid="widget-layout-field-label"]');
  const label = labelEl?.textContent?.trim() ?? "";
  const expected = String(widget.label ?? widget.name ?? "").trim();
  if (label && expected && label !== expected) {
    return null;
  }

  return rowEl;
}

/** Builds the icon element, ready to be placed inside the switch's knob. */
function createNavIcon(widget: any): HTMLElement {
  const button = document.createElement("button");
  button.setAttribute(NAV_ATTR, "");
  button.type = "button";
  button.title = "跳转到目标节点";
  button.setAttribute("aria-label", "跳转到目标节点");
  // Fills the knob so the browser centres it, and so it travels with the knob for free.
  // Reset the button explicitly rather than with `all: unset`: that shorthand writes an inline
  // `color: unset`, and an inline declaration beats the stylesheet rule below, which is what
  // colours the arrow by switch state. Only the properties that actually need clearing are set.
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
    // The knob itself ignores pointer events; the icon has to accept them to be clickable.
    "pointer-events:auto",
  ].join(";");

  // The same arrow the classic canvas strokes, as an SVG so it matches that weight exactly and
  // is centred geometrically — a text arrow sits on a baseline and reads low. `currentColor`
  // lets the state rule below recolour it without rebuilding the element.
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
    event.preventDefault();
    event.stopPropagation();
    widget.jumpToTarget?.();
  });
  button.addEventListener("pointerenter", () => {
    button.style.opacity = "1";
  });
  button.addEventListener("pointerleave", () => {
    button.style.opacity = "0.85";
  });

  return button;
}

/** Adds or removes the arrow for one row, and keeps it in step with `showNav`. */
export function syncNavButton(node: any, widget: any, enabled: boolean): void {
  const rowEl = findRowElement(node, widget);
  if (!rowEl) {
    return;
  }

  const existing = rowEl.querySelector<HTMLElement>(`[${NAV_ATTR}]`);

  if (!enabled) {
    existing?.remove();
    return;
  }
  if (existing) {
    return;
  }

  // The knob is the black dot the arrow belongs on. Appending into it means the browser handles
  // both the centring and the slide when the switch flips, with no measurement of our own.
  const thumb = rowEl.querySelector<HTMLElement>('[data-part="switch-thumb"]');
  if (!thumb) {
    return;
  }

  installNavCss();
  thumb.appendChild(createNavIcon(widget));
}

/** Removes every arrow inside a node. */
export function clearNavButtons(node: any): void {
  const nodeEl = document.querySelector(`[data-node-id="${node?.id}"]`);
  if (!nodeEl) {
    return;
  }
  for (const button of nodeEl.querySelectorAll<HTMLElement>(`[${NAV_ATTR}]`)) {
    button.remove();
  }
}
/** True once the rebuild watcher is running; there is no point starting a second one. */
let watcherStarted = false;

/**
 * Re-installs every arrow whenever the renderer rebuilds a row.
 *
 * The arrow lives inside the switch's knob, so it disappears with the knob: switching workflow,
 * or leaving Nodes 2.0 and coming back, throws the whole row DOM away. Nothing announces that —
 * the graph object is unchanged, so no controller pass runs. Watching the DOM is what covers it.
 *
 * Debounced, and idempotent by construction: `syncNavButton` leaves an arrow that is already
 * present alone, so the observer's own insertion cannot retrigger it indefinitely.
 */
function startRebuildWatcher(): void {
  if (watcherStarted || typeof MutationObserver === "undefined") {
    return;
  }
  watcherStarted = true;

  const resync = () => {
    const app = (globalThis as any).app;
    // Rows are rebuilt when the canvas switches graphs (entering a subgraph), so the observer has
    // to look at the current graph and every subgraph definition, not just the root graph.
    const graphs = new Set<any>();
    const current = app?.canvas?.getCurrentGraph?.() ?? app?.graph;
    if (current) {
      graphs.add(current);
    }
    if (app?.graph) {
      graphs.add(app.graph);
    }
    const root = app?.rootGraph ?? app?.graph?.rootGraph;
    if (root?.subgraphs?.values) {
      for (const definition of root.subgraphs.values()) {
        graphs.add(definition);
      }
    }
    for (const graph of graphs) {
      for (const node of graph?._nodes ?? []) {
        const enabled = !!node.properties?.["showNav"];
        for (const widget of node.widgets ?? []) {
          if (!(widget.nodeKey ?? widget.fastGroupKey)) {
            continue;
          }
          syncNavButton(node, widget, enabled);
        }
      }
    }
  };

  /**
   * True when a mutation list actually involved a row or its knob.
   *
   * The observer sees every change on the page, and resyncing walks the whole graph, so the
   * filter is what keeps this cheap enough to run synchronously — which it has to be: a timer
   * would land the arrow a few frames after the switch, and that gap is what looked like lag.
   */
  const touchesRows = (nodes: NodeList | Node[]): boolean => {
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
      // Our own insertion adds a button, never a knob, so this cannot feed back on itself.
      if (touchesRows(record.addedNodes) || touchesRows(record.removedNodes)) {
        resync();
        return;
      }
    }
  }).observe(document.body, { childList: true, subtree: true });
}

/**
 * Re-applies the arrow after the platform (re)builds a row.
 *
 * Rows and their knobs are created by the renderer, so the arrow is installed again on the next
 * frames as well; each call is idempotent.
 */
export function scheduleNavButton(node: any, widget: any, enabled: () => boolean): void {
  startRebuildWatcher();

  const apply = () => {
    if (!node?.graph) {
      return;
    }
    syncNavButton(node, widget, enabled());
  };
  apply();
  requestAnimationFrame(apply);
  setTimeout(apply, 120);
}
