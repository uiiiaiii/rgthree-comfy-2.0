import type {LGraphGroup as TLGraphGroup} from "@comfyorg/frontend";
import type {BaseFastGroupsModeChanger} from "../fast_groups_muter.js";

import {app} from "scripts/app.js";
import {getGraphDependantNodeKey, getGroupNodes, reduceNodesDepthFirst} from "../utils.js";
import {BatchedGraphRefreshService} from "./batched_graph_refresh_service.js";

type Vector4 = [number, number, number, number];



/**
 * A service that keeps global state that can be shared by multiple FastGroupsMuter or
 * FastGroupsBypasser nodes rather than calculate it on it's own.
 */
class FastGroupsService extends BatchedGraphRefreshService {
  private msThreshold = 400;
  private msLastUnsorted = 0;
  private msLastAlpha = 0;
  private msLastPosition = 0;

  private groupsUnsorted: TLGraphGroup[] = [];
  private groupsSortedAlpha: TLGraphGroup[] = [];
  private groupsSortedPosition: TLGraphGroup[] = [];

  private readonly fastGroupNodes: BaseFastGroupsModeChanger[] = [];

  private cachedNodeBoundings: {[key: string]: Vector4} | null = null;

  /**
   * The graph the group caches were built from. ComfyUI swaps the graph object on a workflow
   * switch, so a different graph means every cached list is stale.
   */
  private groupsGraph: any = null;

  /** Recompute group membership and refresh every controller on the next microtask. */
  refreshNow() {
    if (!this.fastGroupNodes.length) return;
    this.invalidateGroups();
    this.scheduleRun();
  }

  addFastGroupNode(node: BaseFastGroupsModeChanger) {
    this.fastGroupNodes.push(node);
    // A newly added node may belong to a different workflow. Invalidate once and coalesce the
    // registrations from a graph load into a single refresh on the next frame.
    this.invalidateGroups();
    this.attachGraphSwitchListener();
    this.subscribeGraphChanges();
    this.scheduleRun();
  }

  removeFastGroupNode(node: BaseFastGroupsModeChanger) {
    const index = this.fastGroupNodes.indexOf(node);
    if (index > -1) {
      this.fastGroupNodes.splice(index, 1);
    }
    // If we have no more group nodes, then clear out data; it could be because of a canvas clear.
    if (!this.fastGroupNodes?.length) {
      this.clearScheduledRun();
      this.unsubscribeGraphChanges();
    }
    this.invalidateGroups();
    this.scheduleRun();
  }

  private invalidateGroups() {
    this.groupsUnsorted = [];
    this.groupsSortedAlpha = [];
    this.groupsSortedPosition = [];
    this.cachedNodeBoundings = null;
    this.msLastUnsorted = 0;
    this.msLastAlpha = 0;
    this.msLastPosition = 0;
  }

  protected override hasTargets() {
    return this.fastGroupNodes.length > 0;
  }

  protected override run() {
    if (!this.fastGroupNodes.length) {
      return;
    }
    // Re-subscribe so a workflow switch (new graph object) keeps firing events.
    this.subscribeGraphChanges();
    // A `graph.change` may be the group creation itself; drop the 400ms group cache so this
    // refresh sees the new group instead of waiting for the next unrelated change.
    this.invalidateGroups();
    for (const node of this.fastGroupNodes) {
      node.refreshWidgets();
    }
  }

  protected override onGraphSwitched() {
    this.invalidateGroups();
  }

  /**
   * Returns the boundings for all nodes on the graph, then clears it after a short delay. This is
   * to increase efficiency by caching the nodes' boundings when multiple groups are on the page.
   */
  getBoundingsForAllNodes() {
    if (!this.cachedNodeBoundings) {
      this.cachedNodeBoundings = reduceNodesDepthFirst(
        app.graph._nodes,
        (node, acc) => {
          let bounds = node.getBounding();
          // If the bounds are zero'ed out, then we could be a subgraph that hasn't rendered yet and
          // need to update them.
          if (bounds[0] === 0 && bounds[1] === 0 && bounds[2] === 0 && bounds[3] === 0) {
            const ctx = node.graph?.primaryCanvas?.canvas.getContext("2d");
            if (ctx) {
              node.updateArea(ctx);
              bounds = node.getBounding();
            }
          }
          acc[getGraphDependantNodeKey(node)] = bounds as Vector4;
        },
        {} as {[key: string]: Vector4},
      );
      setTimeout(() => {
        this.cachedNodeBoundings = null;
      }, 50);
    }
    return this.cachedNodeBoundings;
  }

  /**
   * This overrides `TLGraphGroup.prototype.recomputeInsideNodes` to be much more efficient when
   * calculating for many groups at once (only compute all nodes once in `getBoundingsForAllNodes`).
   */
  recomputeInsideNodesForGroup(group: TLGraphGroup) {
    // If the canvas is currently being dragged (includes if a group is being dragged around) then
    // don't recompute anything.
    if (app.canvas.isDragging) return;
    const cachedBoundings = this.getBoundingsForAllNodes();
    const nodes = group.graph!.nodes;
    group._children.clear();
    group.nodes.length = 0;

    for (const node of nodes) {
      const nodeBounding = cachedBoundings[getGraphDependantNodeKey(node)];
      const nodeCenter =
        nodeBounding &&
        ([nodeBounding[0] + nodeBounding[2] * 0.5, nodeBounding[1] + nodeBounding[3] * 0.5] as [
          number,
          number,
        ]);
      if (nodeCenter) {
        const grouBounds = group._bounding as unknown as [number, number, number, number];
        if (
          nodeCenter[0] >= grouBounds[0] &&
          nodeCenter[0] < grouBounds[0] + grouBounds[2] &&
          nodeCenter[1] >= grouBounds[1] &&
          nodeCenter[1] < grouBounds[1] + grouBounds[3]
        ) {
          group._children.add(node);
          group.nodes.push(node);
        }
      }
    }
  }

  /**
   * Everything goes through getGroupsUnsorted, so we only get groups once. However, LiteGraph's
   * `recomputeInsideNodes` is inefficient when calling multiple groups (it iterates over all nodes
   * each time). So, we'll do our own dang thing, once.
   */
  private getGroupsUnsorted(now: number) {
    const canvas = app.canvas;
    // Always read the root graph, like the node controllers do: entering a subgraph must not hide
    // the groups that live outside it. `showAllGraphs` decides what the rows display afterwards.
    const graph = app.graph;

    if (
      // Don't recalculate nodes if we're moving a group (added by ComfyUI in app.js)
      // TODO: This doesn't look available anymore... ?
      !canvas.selected_group_moving &&
      (!this.groupsUnsorted.length || now - this.msLastUnsorted > this.msThreshold)
    ) {
      this.groupsUnsorted = [...(graph._groups ?? [])];
      const subgraphs = graph.subgraphs?.values();
      if (subgraphs) {
        let s;
        while ((s = subgraphs.next().value)) this.groupsUnsorted.push(...(s.groups ?? []));
      }
      for (const group of this.groupsUnsorted) {
        this.recomputeInsideNodesForGroup(group);
        group.rgthree_hasAnyActiveNode = getGroupNodes(group).some(
          (n) => n.mode === LiteGraph.ALWAYS,
        );
      }
      this.msLastUnsorted = now;
    }
    return this.groupsUnsorted;
  }

  private getGroupsAlpha(now: number) {
    if (!this.groupsSortedAlpha.length || now - this.msLastAlpha > this.msThreshold) {
      this.groupsSortedAlpha = [...this.getGroupsUnsorted(now)].sort((a, b) => {
        return a.title.localeCompare(b.title);
      });
      this.msLastAlpha = now;
    }
    return this.groupsSortedAlpha;
  }

  private getGroupsPosition(now: number) {
    if (!this.groupsSortedPosition.length || now - this.msLastPosition > this.msThreshold) {
      this.groupsSortedPosition = [...this.getGroupsUnsorted(now)].sort((a, b) => {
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
      this.msLastPosition = now;
    }
    return this.groupsSortedPosition;
  }

  getGroups(sort?: string) {
    // A workflow switch replaces the graph object; the caches are keyed to the old one, so drop
    // them here even if no `litegraph:set-graph` event was observed in time.
    const graph = app.graph;
    if (this.groupsGraph !== graph) {
      this.groupsGraph = graph;
      this.invalidateGroups();
    }
    const now = +new Date();
    if (sort === "alphanumeric") {
      return this.getGroupsAlpha(now);
    }
    if (sort === "position") {
      return this.getGroupsPosition(now);
    }
    return this.getGroupsUnsorted(now);
  }
}

/** The FastGroupsService singleton. */
export const SERVICE = new FastGroupsService();
