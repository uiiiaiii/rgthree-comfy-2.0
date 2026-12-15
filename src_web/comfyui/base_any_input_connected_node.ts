import type {
  Point,
  LLink,
  INodeInputSlot,
  INodeOutputSlot,
  LGraphNode as TLGraphNode,
  ISlotType,
  ConnectByTypeOptions,
  TWidgetType,
  IWidgetOptions,
  IWidget,
  IBaseWidget,
  WidgetTypeMap,
} from "@comfyorg/frontend";

import {app} from "scripts/app.js";
import {showWarning} from "rgthree/common/toast.js";
import {RgthreeBaseVirtualNode} from "./base_node.js";
import {rgthree} from "./rgthree.js";
import {
  PassThroughFollowing,
  addConnectionLayoutSupport,
  addMenuItem,
  getConnectedInputNodes,
  getConnectedInputNodesAndFilterPassThroughs,
  getConnectedOutputNodes,
  getConnectedOutputNodesAndFilterPassThroughs,
} from "./utils.js";

/**
 * A Virtual Node that allows any node's output to connect to it.
 */
export class BaseAnyInputConnectedNode extends RgthreeBaseVirtualNode {
  override isVirtualNode = true;

  /**
   * Whether inputs show the immediate nodes, or follow and show connected nodes through
   * passthrough nodes.
   */
  readonly inputsPassThroughFollowing: PassThroughFollowing = PassThroughFollowing.NONE;

  schedulePromise: Promise<void> | null = null;

  constructor(title = BaseAnyInputConnectedNode.title) {
    super(title);
  }

  override onConstructed() {
    this.addInput("", "*");
    return super.onConstructed();
  }

  override clone() {
    const cloned = super.clone()!;
    // Copying to clipboard (and also, creating node templates) work by cloning nodes and, for some
    // reason, it manually manipulates the cloned data. So, we want to keep the present input slots
    // so if it's pasted/templatized the data is correct. Otherwise, clear the inputs and so the new
    // node is ready to go, fresh.
    if (!rgthree.canvasCurrentlyCopyingToClipboardWithMultipleNodes) {
      // Trim the slot array directly rather than calling `removeInput()`. The clone shares the
      // original's id, and newer frontends resolve slot links from the graph's link store by node
      // id, so `removeInput()` on a graph-attached clone disconnects the ORIGINAL node's links
      // (and on a graph-less clone, older frontends threw). The clone's inputs carry no links.
      cloned.inputs.splice(1);
      if (cloned.inputs[0]) {
        cloned.inputs[0].label = "";
      }
    }
    return cloned;
  }

  /**
   * Schedules a promise to run a stabilization, debouncing duplicate requests.
   *
   * A `0` (or negative) delay runs before the browser paints the next frame, which is what the
   * Fast Groups controllers already do for their own refreshes; keeping both controllers on the
   * same microtask timing makes a graph change show up in the same visual frame.
   */
  scheduleStabilizeWidgets(ms = 100) {
    if (!this.schedulePromise) {
      this.schedulePromise = new Promise((resolve) => {
        const run = () => {
          this.schedulePromise = null;
          this.doStablization();
          resolve();
        };
        if (ms <= 0) {
          queueMicrotask(run);
        } else {
          setTimeout(run, ms);
        }
      });
    }
    return this.schedulePromise;
  }

  /**
   * Ensures we have at least one empty input at the end, returns true if changes were made, or false
   * if no changes were needed.
   */
  private stabilizeInputsOutputs(): boolean {
    let changed = false;

    // An input that carries a widget is a controller row (a boolean switch), not a
    // connection slot. Those must survive untouched: they are unlinked by design, and the
    // generic cleanup below would otherwise delete every one of them as an "empty" slot.
    const hasWidget = (input: any) => !!input?.widget;

    // Look for a free slot anywhere, not just at the end. Rows are appended after it, so
    // the last input is normally a row — testing only that re-added an empty slot on every
    // stabilisation pass, and the spares pushed the row sockets away from their switches.
    const freeInputs = (this.inputs ?? []).filter((input) => !hasWidget(input));
    if (!freeInputs.some((input) => !input.link)) {
      this.addInput("", "*");
      changed = true;
    }
    for (let index = this.inputs.length - 1; index >= 0; index--) {
      const input = this.inputs[index]!;
      if (hasWidget(input)) {
        continue;
      }
      if (!input.link) {
        // An unlinked slot must not keep the name of whatever used to feed it. The rename below
        // only runs for linked slots, so without this a disconnected node's title stays on the
        // slot and is drawn as if it were still connected.
        if (input.name) {
          input.name = "";
          changed = true;
        }
        // Keep exactly one free slot; drop the spares.
        const freeBefore = (this.inputs ?? [])
          .slice(0, index)
          .filter((i) => !hasWidget(i) && !i.link).length;
        if (freeBefore > 0) {
          this.removeInput(index);
          changed = true;
        }
        continue;
      }
      const node = getConnectedInputNodesAndFilterPassThroughs(
        this,
        this,
        index,
        this.inputsPassThroughFollowing,
      )[0];
      const newName = node?.title || "";
      if (input.name !== newName) {
        input.name = node?.title || "";
        changed = true;
      }
    }
    return changed;
  }

  /**
   * Runs a stabilisation immediately. The batched controller service calls this for every
   * registered controller in one pass; `scheduleStabilizeWidgets` remains for instance-level
   * events that still want their own debounce.
   */
  stabilizeNow() {
    this.doStablization();
  }

  /**
   * Stabilizes the node's inputs and widgets.
   */
  private doStablization() {
    if (!this.graph) {
      return;
    }
    let dirty = false;

    dirty = this.stabilizeInputsOutputs();
    const linkedNodes = getConnectedInputNodesAndFilterPassThroughs(this);
    dirty = this.handleLinkedNodesStabilization(linkedNodes) || dirty;

    // Only mark dirty if something's changed.
    if (dirty) {
      // Row slots take part in the node's slot layout even though they are painted as widgets,
      // so adding or removing one shifts where every following slot is drawn. The platform only
      // recomputes that when it sees this flag, and it sets the flag itself when *it* changes the
      // widget list — not when we do. Without it the slots keep their old positions until the
      // node is rebuilt (a reload), which is the gap that showed up as rows drifting apart.
      (this as any)._widgetSlotsDirty = true;
      this.graph.setDirtyCanvas(true, true);
    }

    // No self-rescheduling. `graph.change` is watched instead (see
    // hookGraphChanges), which covers node adds/removes, links, moves and edits —
    // everything a filter can match on.
  }

  /**
   * Handles stabilization of linked nodes. To be overridden. Should return true if changes were
   * made, or false if no changes were needed.
   */
  handleLinkedNodesStabilization(linkedNodes: TLGraphNode[]): boolean {
    linkedNodes; // No-op, but makes overridding in VSCode cleaner.
    throw new Error("handleLinkedNodesStabilization should be overridden.");
  }

  onConnectionsChainChange() {
    this.scheduleStabilizeWidgets();
  }

  override onConnectionsChange(
    type: number,
    index: number,
    connected: boolean,
    linkInfo: LLink,
    ioSlot: INodeOutputSlot | INodeInputSlot,
  ) {
    super.onConnectionsChange &&
      super.onConnectionsChange(type, index, connected, linkInfo, ioSlot);
    if (!linkInfo) return;
    // Follow outputs to see if we need to trigger an onConnectionChange.
    const connectedNodes = getConnectedOutputNodesAndFilterPassThroughs(this);
    for (const node of connectedNodes) {
      if ((node as BaseAnyInputConnectedNode).onConnectionsChainChange) {
        (node as BaseAnyInputConnectedNode).onConnectionsChainChange();
      }
    }
    this.scheduleStabilizeWidgets();
  }

  override removeInput(slot: number) {
    return super.removeInput(slot);
  }

  override addInput<TProperties extends Partial<INodeInputSlot>>(
    name: string,
    type: ISlotType,
    extra_info?: TProperties | undefined,
  ): INodeInputSlot & TProperties {
    return super.addInput(name, type, extra_info);
  }

  override addWidget<Type extends TWidgetType, TValue extends WidgetTypeMap[Type]["value"]>(
    type: Type,
    name: string,
    value: TValue,
    callback: IBaseWidget["callback"] | string | null,
    options?: IWidgetOptions | string,
  ):
    | IBaseWidget<string | number | boolean | object | null | undefined, string, IWidgetOptions<unknown>>
    | WidgetTypeMap[Type] {
    return super.addWidget(type, name, value, callback, options);
  }

  override removeWidget(widget: IBaseWidget | IWidget | number | undefined): void {
    super.removeWidget(widget);
  }

  /**
   * Reports only the space the content needs, exactly as the platform's own `computeSize` does.
   *
   * Neither the node's current width nor its current height belongs in here. The canvas treats
   * this as a *minimum* — a drag may not go below it — and `expandToFitContent` applies it with
   * `Math.max`, so folding the current size in would pin the node: a drag could never shrink it,
   * and every call would just return the size it already had.
   *
   * The size a user picks survives on its own: it is part of the node's serialised `size`, which
   * the platform restores before anything here runs.
   */
  override computeSize(out: Point) {
    const size = super.computeSize(out) as [number, number];

    // If we're collapsed, then subtract the total calculated height of the other input slots.
    if (this.properties["collapse_connections"]) {
      const rows = Math.max(this.inputs?.length || 0, this.outputs?.length || 0, 1) - 1;
      size[1] = size[1] - rows * LiteGraph.NODE_SLOT_HEIGHT;
    }

    return size;
  }

  /**
   * When we connect our output, check our inputs and make sure we're not trying to connect a loop.
   */
  override onConnectOutput(
    outputIndex: number,
    inputType: string | -1,
    inputSlot: INodeInputSlot,
    inputNode: TLGraphNode,
    inputIndex: number,
  ): boolean {
    let canConnect = true;
    if (super.onConnectOutput) {
      canConnect = super.onConnectOutput(outputIndex, inputType, inputSlot, inputNode, inputIndex);
    }
    if (canConnect) {
      const nodes = getConnectedInputNodes(this); // We want passthrough nodes, since they will loop.
      if (nodes.includes(inputNode)) {
        showWarning(
          "Loop detected",
          `Whoa, whoa, whoa. You've just tried to create a connection that loops back on itself, ` +
            `a situation that could create a time paradox, the results of which could cause a ` +
            `chain reaction that would unravel the very fabric of the space time continuum, ` +
            `and destroy the entire universe!`,
        );
        canConnect = false;
      }
    }
    return canConnect;
  }

  override onConnectInput(
    inputIndex: number,
    outputType: string | -1,
    outputSlot: INodeOutputSlot,
    outputNode: TLGraphNode,
    outputIndex: number,
  ): boolean {
    let canConnect = true;
    if (super.onConnectInput) {
      canConnect = super.onConnectInput(
        inputIndex,
        outputType,
        outputSlot,
        outputNode,
        outputIndex,
      );
    }
    if (canConnect) {
      const nodes = getConnectedOutputNodes(this); // We want passthrough nodes, since they will loop.
      if (nodes.includes(outputNode)) {
        showWarning(
          "Loop detected",
          `Whoa, whoa, whoa. You've just tried to create a connection that loops back on itself, ` +
            `a situation that could create a time paradox, the results of which could cause a ` +
            `chain reaction that would unravel the very fabric of the space time continuum, ` +
            `and destroy the entire universe!`,
        );
        canConnect = false;
      }
    }
    return canConnect;
  }

  /**
   * If something is dropped on us, just add it to the bottom. onConnectInput should already cancel
   * if it's disallowed.
   */
  override connectByTypeOutput(
    slot: number | string,
    sourceNode: TLGraphNode,
    sourceSlotType: ISlotType,
    optsIn?: ConnectByTypeOptions,
  ): LLink | null {
    const lastInput = this.inputs[this.inputs.length - 1];
    if (!lastInput?.link && lastInput?.type === "*") {
      var sourceSlot = sourceNode.findOutputSlotByType(sourceSlotType, false, true);
      return sourceNode.connect(sourceSlot, this, slot);
    }
    return super.connectByTypeOutput(slot, sourceNode, sourceSlotType, optsIn);
  }

  static override setUp() {
    super.setUp();
    addConnectionLayoutSupport(this, app, [
      ["Left", "Right"],
      ["Right", "Left"],
    ]);
    addMenuItem(this, app, {
      name: (node) =>
        `${node.properties?.["collapse_connections"] ? "Show" : "Collapse"} Connections`,
      property: "collapse_connections",
      prepareValue: (_value, node) => !node.properties?.["collapse_connections"],
      callback: (_node) => {
        app.canvas.getCurrentGraph()?.setDirtyCanvas(true, true);
      },
    });
  }
}

// Ok, hack time! LGraphNode's connectByType is powerful, but for our nodes, that have multiple "*"
// input types, it seems it just takes the first one, and disconnects it. I'd rather we don't do
// that and instead take the next free one. If that doesn't work, then we'll give it to the old
// method.
const oldLGraphNodeConnectByType = LGraphNode.prototype.connectByType;
LGraphNode.prototype.connectByType = function connectByType(
  slot: number | string,
  targetNode: TLGraphNode,
  targetSlotType: ISlotType,
  optsIn?: ConnectByTypeOptions,
): LLink | null {
  // If we're dropping on a node, and the last input is free and an "*" type, then connect there
  // first...
  if (targetNode.inputs) {
    for (const [index, input] of targetNode.inputs.entries()) {
      if (!input.link && input.type === "*") {
        this.connect(slot, targetNode, index);
        return null;
      }
    }
  }
  return (
    (oldLGraphNodeConnectByType &&
      oldLGraphNodeConnectByType.call(this, slot, targetNode, targetSlotType, optsIn)) ||
    null
  );
};
