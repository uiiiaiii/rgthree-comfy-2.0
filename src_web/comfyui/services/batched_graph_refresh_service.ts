/**
 * Shared scheduling for services that refresh controllers after graph mutations.
 *
 * Owns the parts that must behave identically for every controller family: one `graph.change`
 * subscription per graph, one `litegraph:set-graph` listener, and one microtask refresh per
 * mutation burst. Subclasses own `run()` (what to refresh) and their own caches, so per-family
 * data (group lists vs. node snapshots) stays with the family that understands it.
 */

import {app} from "scripts/app.js";
import {watchGraphChanges} from "../utils_graph_change.js";

export abstract class BatchedGraphRefreshService {
  private watchedGraphs = new Set<any>();
  private unsubscribers: Array<() => void> = [];

  private runScheduled = false;
  private scheduleToken = 0;

  private canvasGraphListenerAttached = false;

  /** Queues one batched refresh on the next microtask (before the browser paints). */
  scheduleRun() {
    if (this.runScheduled || !this.hasTargets()) {
      return;
    }
    this.runScheduled = true;
    const token = ++this.scheduleToken;
    queueMicrotask(() => {
      if (token !== this.scheduleToken) {
        return;
      }
      this.runScheduled = false;
      this.run();
    });
  }

  protected clearScheduledRun() {
    // A queued microtask cannot be cancelled, so bump the token to make it a no-op.
    this.scheduleToken++;
    this.runScheduled = false;
  }

  /** Whether there is anything to refresh; subclasses expose their controller list length. */
  protected abstract hasTargets(): boolean;

  /** Refreshes every controller. Subclasses re-subscribe first, then run their pass. */
  protected abstract run(): void;

  /** Called when ComfyUI swaps the graph; subclasses drop their caches here. */
  protected onGraphSwitched(): void {}

  protected subscribeGraphChanges() {
    const addGraph = (graph: any) => {
      if (!graph || this.watchedGraphs.has(graph)) return;
      this.watchedGraphs.add(graph);
      this.unsubscribers.push(watchGraphChanges(graph, () => this.scheduleRun()));
    };
    addGraph(app.graph);
    // Subgraphs are separate LGraph instances with their own change hook.
    const subgraphs = (app.graph as any)?.subgraphs;
    if (subgraphs?.values) {
      for (const sub of subgraphs.values()) addGraph(sub);
    }
  }

  protected unsubscribeGraphChanges() {
    for (const off of this.unsubscribers) {
      try {
        off();
      } catch (e) {
        console.error(e);
      }
    }
    this.unsubscribers.length = 0;
    this.watchedGraphs.clear();
  }

  /**
   * Drops caches and re-subscribes when ComfyUI swaps the graph (workflow switch, entering a
   * subgraph), so controllers never render another workflow's data.
   */
  protected attachGraphSwitchListener() {
    if (this.canvasGraphListenerAttached) {
      return;
    }
    const canvasElement = app.canvas?.canvas as HTMLElement | undefined;
    if (!canvasElement) {
      return;
    }
    canvasElement.addEventListener("litegraph:set-graph", () => {
      this.onGraphSwitched();
      this.subscribeGraphChanges();
      this.scheduleRun();
    });
    this.canvasGraphListenerAttached = true;
  }
}
