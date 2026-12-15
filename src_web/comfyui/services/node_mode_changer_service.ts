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

  /** Shared snapshot of the main graph's nodes plus every subgraph's nodes. */
  private graphNodes: LGraphNode[] | null = null;
  private graphNodesGraph: any = null;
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

  protected override run() {
    if (!this.controllers.length) {
      return;
    }
    // Re-subscribe so a workflow switch (new graph object) keeps firing events.
    this.subscribeGraphChanges();
    this.invalidateNodeCache();
    // Copy first: a controller may remove itself from the graph during stabilisation.
    for (const controller of [...this.controllers]) {
      controller.stabilizeNow();
    }
  }

  protected override onGraphSwitched() {
    this.invalidateNodeCache();
  }

  /**
   * Returns the shared node snapshot for the filters. The snapshot is keyed to the graph object
   * and its node count, so a workflow switch or a node add/remove rebuilds it once per pass.
   */
  getGraphNodes(): LGraphNode[] {
    const graph = app.graph as any;
    const subgraphs = graph?.subgraphs;
    let count = graph?._nodes?.length ?? 0;
    if (subgraphs?.values) {
      for (const sub of subgraphs.values()) {
        count += sub._nodes?.length ?? 0;
      }
    }
    if (this.graphNodesGraph !== graph || this.graphNodesCount !== count) {
      this.graphNodes = null;
      this.graphNodesGraph = graph;
      this.graphNodesCount = count;
    }
    if (!this.graphNodes) {
      const nodes: LGraphNode[] = [...(graph?._nodes ?? [])];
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
    this.graphNodesCount = -1;
  }
}

/** The NodeModeChangerService singleton. */
export const SERVICE = new NodeModeChangerService();
