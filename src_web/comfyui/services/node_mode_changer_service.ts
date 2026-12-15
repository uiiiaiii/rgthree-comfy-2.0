/**
 * Batched refresh service for the per-node mode controllers (Fast Muter / Fast Bypasser).
 *
 * Scheduling, graph subscriptions and the workflow-switch listener live in
 * `BatchedGraphRefreshService`; this service owns the controller list and the shared node
 * snapshot used by their filters.
 */

import type {LGraphNode} from "@comfyorg/frontend";
import type {BaseNodeModeChanger} from "../base_node_mode_changer.js";

import {app} from "scripts/app.js";
import {BatchedGraphRefreshService} from "./batched_graph_refresh_service.js";

class NodeModeChangerService extends BatchedGraphRefreshService {
  private readonly controllers: BaseNodeModeChanger[] = [];

  /** Shared snapshot of the given root graph's nodes plus every subgraph's nodes. */
  private graphNodes: LGraphNode[] | null = null;
  private graphNodesRoot: any = null;
  private graphNodesCount = -1;

  add(controller: BaseNodeModeChanger) {
    if (this.controllers.includes(controller)) {
      return;
    }
    this.controllers.push(controller);
    this.attachGraphSwitchListener();
    this.subscribeGraphChanges();
    this.invalidateNodeCache();
    this.scheduleRun();
  }

  remove(controller: BaseNodeModeChanger) {
    const index = this.controllers.indexOf(controller);
    if (index > -1) {
      this.controllers.splice(index, 1);
    }
    if (!this.controllers.length) {
      this.clearScheduledRun();
      this.unsubscribeGraphChanges();
    }
    this.invalidateNodeCache();
    this.scheduleRun();
  }

  protected override hasTargets() {
    return this.controllers.length > 0;
  }

  /** Whether the controller is still part of its graph (cleared graphs may skip onRemoved). */
  private isAttached(controller: BaseNodeModeChanger): boolean {
    const graph = controller.graph as any;
    if (!graph) return true;
    const nodes = graph._nodes ?? graph.nodes;
    return !Array.isArray(nodes) || nodes.includes(controller);
  }

  protected override run() {
    if (!this.controllers.length) {
      return;
    }
    // Drop controllers whose graph was cleared without calling onRemoved, so they no longer take
    // part in refreshes.
    for (let i = this.controllers.length - 1; i >= 0; i--) {
      if (!this.isAttached(this.controllers[i]!)) {
        this.controllers.splice(i, 1);
      }
    }
    if (!this.controllers.length) {
      return;
    }
    // Re-subscribe so a workflow switch (new graph object) keeps firing events.
    this.subscribeGraphChanges();
    this.invalidateNodeCache();
    // ComfyUI keeps every opened workflow's graph alive. Only refresh controllers whose own root
    // graph is the active one; otherwise hidden controllers would rebuild rows from another
    // workflow's nodes.
    const activeRoot = app.graph as any;
    for (const controller of [...this.controllers]) {
      const controllerRoot = (controller.graph as any)?.rootGraph ?? activeRoot;
      if (activeRoot && controllerRoot !== activeRoot) continue;
      controller.stabilizeNow();
    }
    // Do not keep a snapshot across passes: a graph can be reconfigured in place with the same
    // node count, and outside callers should always observe the current nodes.
    this.invalidateNodeCache();
  }

  protected override onGraphSwitched() {
    this.invalidateNodeCache();
  }

  /**
   * Returns the shared node snapshot for the filters. The snapshot is keyed to the root graph
   * object and its node count, so one refresh pass reuses a single graph walk.
   */
  getGraphNodes(root: any = app.graph): LGraphNode[] {
    const subgraphs = root?.subgraphs;
    let count = root?._nodes?.length ?? 0;
    if (subgraphs?.values) {
      for (const sub of subgraphs.values()) {
        count += sub._nodes?.length ?? 0;
      }
    }
    if (this.graphNodesRoot !== root || this.graphNodesCount !== count) {
      this.graphNodes = null;
      this.graphNodesRoot = root;
      this.graphNodesCount = count;
    }
    if (!this.graphNodes) {
      const nodes: LGraphNode[] = [...(root?._nodes ?? [])];
      if (subgraphs?.values) {
        for (const sub of subgraphs.values()) {
          nodes.push(...(sub._nodes ?? []));
        }
      }
      this.graphNodes = nodes;
    }
    return this.graphNodes;
  }

  private invalidateNodeCache() {
    this.graphNodes = null;
    this.graphNodesRoot = null;
    this.graphNodesCount = -1;
  }
}

/** The NodeModeChangerService singleton. */
export const SERVICE = new NodeModeChangerService();
