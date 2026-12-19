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
import {graphSubgraphs, onWorkflowGraphChanged} from "../comfy_compat.js";

export abstract class BatchedGraphRefreshService {
  /** `graph.change` subscriptions, keyed by graph so stale ones can be dropped individually. */
  private graphSubscriptions = new Map<any, () => void>();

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

  /** The active workflow's graphs: its root plus every subgraph (separate `LGraph` instances). */
  private activeGraphs(): Set<any> {
    const graphs = new Set<any>();
    const root = app.graph as any;
    if (!root) {
      return graphs;
    }
    graphs.add(root);
    for (const sub of graphSubgraphs(root)) graphs.add(sub);
    return graphs;
  }

  /**
   * Subscribes to the active workflow's graphs and drops subscriptions to any other graph.
   *
   * ComfyUI keeps every opened workflow's graph alive, so a graph left over from a previous
   * workflow would otherwise keep firing `scheduleRun` on every mutation, making the active
   * controllers refresh for changes that are not theirs. Re-subscribing on a graph switch puts
   * the active workflow back in place, so nothing is lost when switching back.
   */
  protected subscribeGraphChanges() {
    const wanted = this.activeGraphs();
    for (const [graph, off] of [...this.graphSubscriptions]) {
      if (wanted.has(graph)) continue;
      this.graphSubscriptions.delete(graph);
      this.disposeSubscription(off);
    }
    for (const graph of wanted) {
      if (this.graphSubscriptions.has(graph)) continue;
      this.graphSubscriptions.set(graph, watchGraphChanges(graph, () => this.scheduleRun()));
    }
  }

  protected unsubscribeGraphChanges() {
    for (const off of this.graphSubscriptions.values()) {
      this.disposeSubscription(off);
    }
    this.graphSubscriptions.clear();
  }

  private disposeSubscription(off: () => void) {
    try {
      off();
    } catch (e) {
      console.error(e);
    }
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
    // Nodes 2.0 drags update node geometry without calling graph.change(). The official
    // change tracker captures the canvas on pointer release and broadcasts graphChanged, so
    // refresh immediately after a node has been moved into or out of a group instead of
    // waiting for the next unrelated canvas click.
    onWorkflowGraphChanged(app, () => {
      this.subscribeGraphChanges();
      this.scheduleRun();
    });
    this.canvasGraphListenerAttached = true;
  }
}
