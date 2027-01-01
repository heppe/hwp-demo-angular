/**
 * Selection model for leaf subparts.
 *
 * Each subpart is unselected, highlighted, or selected.
 * - With nothing selected, hovering a part highlights it (one at a time).
 * - A click without a drag selects the part under the cursor, replacing any
 *   previous selection. A click on empty background clears the selection.
 * - While a part is selected, hover highlighting is off.
 * - Drags, and anything that starts in the triad square, never change selection
 *   or highlight.
 * - Escape clears the selection, unless focus is in a text field.
 */
export class PartSelectionController {
  private static readonly clickTolerancePx = 4;
  private static readonly hoverIntervalMs = 60;
  private static readonly triadSizeFraction = 0.2;

  private highlighted: Communicator.NodeId | null = null;
  private press: { x: number; y: number; button: number; inTriad: boolean } | null = null;
  private hoverTimer: number | null = null;
  private pendingHover: { x: number; y: number } | null = null;
  private hoverSeq = 0;
  private dragging = false;

  constructor(
    private readonly viewer: Communicator.WebViewer,
    private readonly container: HTMLElement,
  ) {}

  create(): void {
    // Take over click selection from the built-in Select operator so drags and
    // triad presses can never select.
    const operators = this.viewer.operatorManager;
    if (operators.indexOf(Communicator.OperatorId.Select) >= 0) {
      operators.remove(Communicator.OperatorId.Select);
    }
    // Hover uses a light face tint rather than the highlight channel, because the
    // highlight color is also what draws the yellow selection.

    this.container.addEventListener('pointerdown', (e) => this.onPointerDown(e), true);
    window.addEventListener('pointerup', (e) => this.onPointerUp(e), true);
    window.addEventListener('pointercancel', () => { this.press = null; this.dragging = false; }, true);
    this.container.addEventListener('pointermove', (e) => this.onPointerMove(e));
    this.container.addEventListener('pointerleave', () => this.clearHighlight());
    document.addEventListener('keydown', (e) => this.onKeyDown(e));

    this.viewer.setCallbacks({
      selectionArray: () => {
        if (this.selectionCount() > 0) {
          this.clearHighlight();
        }
      },
    });
  }

  private selectionCount(): number {
    return this.viewer.selectionManager.size();
  }

  private inTriad(clientX: number, clientY: number): boolean {
    const canvas = this.container.querySelector('canvas');
    if (!canvas) {
      return false;
    }
    const rect = canvas.getBoundingClientRect();
    const side = Math.round(rect.height * PartSelectionController.triadSizeFraction);
    return clientX >= rect.left && clientX <= rect.left + side &&
      clientY <= rect.bottom && clientY >= rect.bottom - side;
  }

  private onPointerDown(event: PointerEvent): void {
    this.press = {
      x: event.clientX,
      y: event.clientY,
      button: event.button,
      inTriad: this.inTriad(event.clientX, event.clientY),
    };
    this.dragging = false;
  }

  private onPointerUp(event: PointerEvent): void {
    const press = this.press;
    this.press = null;
    this.dragging = false;
    if (!press || press.button !== 0 || event.button !== 0) {
      return;
    }
    if (press.inTriad) {
      return;
    }
    const canvas = this.container.querySelector('canvas');
    if (!canvas || !(event.target instanceof Node) || !this.container.contains(event.target)) {
      return;
    }
    const moved = Math.hypot(event.clientX - press.x, event.clientY - press.y);
    if (moved >= PartSelectionController.clickTolerancePx) {
      return;
    }
    void this.selectAt(event.clientX, event.clientY);
  }

  private onPointerMove(event: PointerEvent): void {
    if (this.press) {
      if (Math.hypot(event.clientX - this.press.x, event.clientY - this.press.y) >= PartSelectionController.clickTolerancePx) {
        this.dragging = true;
      }
      return;
    }
    if (this.selectionCount() > 0) {
      this.clearHighlight();
      return;
    }
    if (this.inTriad(event.clientX, event.clientY)) {
      this.clearHighlight();
      return;
    }
    this.pendingHover = { x: event.clientX, y: event.clientY };
    if (this.hoverTimer === null) {
      this.hoverTimer = window.setTimeout(() => {
        this.hoverTimer = null;
        const p = this.pendingHover;
        this.pendingHover = null;
        if (p && !this.press && this.selectionCount() === 0) {
          void this.hoverAt(p.x, p.y);
        }
      }, PartSelectionController.hoverIntervalMs);
    }
  }

  private canvasPoint(clientX: number, clientY: number): Communicator.Point2 | null {
    const canvas = this.container.querySelector('canvas');
    if (!canvas) {
      return null;
    }
    const rect = canvas.getBoundingClientRect();
    const size = this.viewer.view.getCanvasSize();
    const scale = rect.width > 0 ? size.x / rect.width : 1;
    return new Communicator.Point2((clientX - rect.left) * scale, (clientY - rect.top) * scale);
  }

  /** Picks the leaf subpart under a client point, or null for empty space. */
  private async pickPart(clientX: number, clientY: number): Promise<Communicator.NodeId | null> {
    const point = this.canvasPoint(clientX, clientY);
    if (!point) {
      return null;
    }
    const config = new Communicator.PickConfig(Communicator.SelectionMask.Face);
    const hit = await this.viewer.view.pickFromPoint(point, config);
    const nodeId = hit ? hit.getNodeId() : null;
    if (nodeId === null || nodeId === undefined) {
      return null;
    }
    return this.leafPart(nodeId);
  }

  /** Maps a picked body to its owning part instance, the leaf subpart in the model tree. */
  private leafPart(nodeId: Communicator.NodeId): Communicator.NodeId {
    const model = this.viewer.model;
    let current: Communicator.NodeId | null = nodeId;
    while (current !== null) {
      const type = model.getNodeType(current);
      if (type === Communicator.NodeType.PartInstance || type === Communicator.NodeType.Part) {
        return current;
      }
      current = model.getNodeParent(current);
    }
    return nodeId;
  }

  private async hoverAt(clientX: number, clientY: number): Promise<void> {
    const seq = ++this.hoverSeq;
    const part = await this.pickPart(clientX, clientY);
    if (seq !== this.hoverSeq || this.selectionCount() > 0 || this.press) {
      return;
    }
    if (part === this.highlighted) {
      return;
    }
    this.clearHighlight();
    if (part !== null) {
      this.highlighted = part;
      void this.viewer.model.setNodesFaceColor([part], new Communicator.Color(176, 214, 245));
    }
  }

  private clearHighlight(): void {
    this.hoverSeq++;
    if (this.highlighted !== null) {
      void this.viewer.model.unsetNodesFaceColor([this.highlighted]);
      this.highlighted = null;
    }
  }

  private async selectAt(clientX: number, clientY: number): Promise<void> {
    const part = await this.pickPart(clientX, clientY);
    this.clearHighlight();
    if (part === null) {
      this.viewer.selectionManager.clear();
      return;
    }
    this.viewer.selectionManager.selectNode(part, Communicator.SelectionMode.Set);
  }

  private onKeyDown(event: KeyboardEvent): void {
    if (event.key !== 'Escape') {
      return;
    }
    const target = event.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
      return;
    }
    this.clearHighlight();
    if (this.selectionCount() > 0) {
      this.viewer.selectionManager.clear();
    }
  }
}
