import type {LGraphGroup as TLGraphGroup} from "@comfyorg/frontend";
import type {BaseFastGroupsModeChanger} from "../fast_groups_muter.js";

import {app} from "scripts/app.js";
import {BatchedGraphRefreshService} from "./batched_graph_refresh_service.js";
import {graphNodes, graphSubgraphs} from "../comfy_compat.js";

/**
 * Coordinates refresh scheduling for Fast Groups controllers.
 *
 * Group membership and bounds belong to ComfyUI. This service only lists the groups that the
 * official graph model currently exposes and sorts that snapshot for a controller's view.
 */
class FastGroupsService extends BatchedGraphRefreshService {
  private readonly fastGroupNodes: BaseFastGroupsModeChanger[] = [];

  /** Queue a refresh after a controller property changes. */
  refreshNow() {
    this.scheduleRun();
  }

  addFastGroupNode(node: BaseFastGroupsModeChanger) {
    if (this.fastGroupNodes.includes(node)) return;
    this.fastGroupNodes.push(node);
    this.attachGraphSwitchListener();
    this.subscribeGraphChanges();
    this.scheduleRun();
  }

  removeFastGroupNode(node: BaseFastGroupsModeChanger) {
    const index = this.fastGroupNodes.indexOf(node);
    if (index > -1) {
      this.fastGroupNodes.splice(index, 1);
    }
    if (!this.fastGroupNodes.length) {
      this.clearScheduledRun();
      this.unsubscribeGraphChanges();
    } else {
      this.scheduleRun();
    }
  }

  /** Whether the controller is still part of its graph (cleared graphs may skip onRemoved). */
  private isAttached(node: BaseFastGroupsModeChanger): boolean {
    const graph = node.graph as any;
    if (!graph) return true;
    const nodes = graphNodes(graph);
    return !Array.isArray(nodes) || nodes.includes(node);
  }

  protected override hasTargets() {
    return this.fastGroupNodes.length > 0;
  }

  protected override run() {
    // Drop controllers whose graph was cleared without calling onRemoved.
    for (let i = this.fastGroupNodes.length - 1; i >= 0; i--) {
      if (!this.isAttached(this.fastGroupNodes[i]!)) {
        this.fastGroupNodes.splice(i, 1);
      }
    }
    if (!this.fastGroupNodes.length) {
      this.unsubscribeGraphChanges();
      return;
    }
    // Re-subscribe so a workflow switch (new graph object) keeps firing events.
    this.subscribeGraphChanges();
    // ComfyUI keeps every opened workflow's graph alive. Only refresh controllers whose own root
    // graph is the active one; otherwise hidden controllers would rebuild rows from another
    // workflow's groups.
    const activeRoot = app.graph as any;
    for (const node of [...this.fastGroupNodes]) {
      const nodeRoot = (node.graph as any)?.rootGraph ?? activeRoot;
      if (activeRoot && nodeRoot !== activeRoot) continue;
      node.refreshWidgets();
    }
  }

  /**
   * Returns the current groups from the controller's workflow and its subgraph definitions.
   * Membership is read from the platform's group model; this method never recomputes or mutates it.
   */
  getGroups(sort?: string, graph: any = app.graph): TLGraphGroup[] {
    // Preserve the original cross-graph overview: a controller can see the groups of the
    // workflow root and of every subgraph definition. showAllGraphs decides whether groups from
    // other graphs are displayed; it must not prevent a subgraph controller from discovering a
    // root group frame outside its own subgraph.
    const groups: TLGraphGroup[] = [...(graph?.groups ?? graph?._groups ?? [])];
    for (const definition of graphSubgraphs(graph)) {
      groups.push(...(definition.groups ?? definition._groups ?? []));
    }
    if (sort === "alphanumeric") {
      return groups.sort((a, b) => a.title.localeCompare(b.title));
    }
    if (sort === "position") {
      return groups.sort((a, b) => {
        // Sort by y, then x, clamped to 30.
        const aY = Math.floor(a._pos[1] / 30);
        const bY = Math.floor(b._pos[1] / 30);
        if (aY == bY) {
          const aX = Math.floor(a._pos[0] / 30);
          const bX = Math.floor(b._pos[0] / 30);
          return aX - bX;
        }
        return aY - bY;
      });
    }
    return groups;
  }
}

/** The FastGroupsService singleton. */
export const SERVICE = new FastGroupsService();
