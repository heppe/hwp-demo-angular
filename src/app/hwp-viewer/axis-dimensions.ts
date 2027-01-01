/**
 * Engineering-style overall dimensions shown while the camera looks straight
 * down a principal axis. Drawn as an SVG layer over the viewer, projected from
 * the model bounding box, so it follows pans and zooms while aligned.
 */
export class AxisAlignedDimensions {
  private static readonly alignToleranceDeg = 0.5;
  private static readonly fadeInMs = 1000;
  private static readonly fadeOutMs = 150;
  private static readonly offsetPx = 34;
  private static readonly extensionOvershootPx = 6;
  private static readonly extensionGapPx = 4;

  private readonly svg: SVGSVGElement;
  private box: Communicator.Box | null = null;
  private modelBox: Communicator.Box | null = null;
  private measuredNode: Communicator.NodeId | null = null;
  private selectionSeq = 0;
  private unitLabel = '';
  private aligned = false;
  private resizeObserver: ResizeObserver | null = null;

  constructor(
    private readonly viewer: Communicator.WebViewer,
    private readonly container: HTMLElement,
  ) {
    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.svg.classList.add('axis-dimensions');
    this.svg.style.position = 'absolute';
    this.svg.style.left = '0';
    this.svg.style.top = '0';
    this.svg.style.width = '100%';
    this.svg.style.height = '100%';
    this.svg.style.pointerEvents = 'none';
    this.svg.style.overflow = 'visible';
    this.svg.style.opacity = '0';
    this.svg.style.zIndex = '4';
    this.svg.style.transition = 'opacity ' + AxisAlignedDimensions.fadeOutMs + 'ms linear';
    this.container.appendChild(this.svg);
  }

  async create(): Promise<void> {
    this.modelBox = await this.viewer.model.getModelBounding(true, true);
    this.box = this.modelBox;
    this.unitLabel = this.resolveUnitLabel();
    this.viewer.setCallbacks({
      camera: () => this.update(),
      // Reproject every drawn frame so the dimensions stay locked to the model
      // through wheel zoom (including zoom-to-cursor), pans, and animations.
      frameDrawn: () => this.update(),
      selectionArray: () => {
        void this.onSelectionChanged();
      },
    });
    await this.onSelectionChanged();
    this.resizeObserver = new ResizeObserver(() => this.update());
    this.resizeObserver.observe(this.container);
    this.update();
  }

  /**
   * While a part is selected, dimensions measure that subpart's world-space
   * bounding box; otherwise they measure the whole model. A change while the
   * view is aligned restarts the fade-in.
   */
  private async onSelectionChanged(): Promise<void> {
    const seq = ++this.selectionSeq;
    const results = this.viewer.selectionManager.getResults();
    const nodeId = results.length > 0 ? results[0].getNodeId() : null;
    if (nodeId === this.measuredNode) {
      return;
    }
    let box = this.modelBox;
    if (nodeId !== null) {
      box = await this.viewer.model.getNodesBounding([nodeId]);
    }
    if (seq !== this.selectionSeq) {
      return;
    }
    this.measuredNode = nodeId;
    this.box = box;
    if (this.aligned) {
      this.aligned = false;
    }
    this.update();
  }

  private resolveUnitLabel(): string {
    const root = this.viewer.model.getAbsoluteRootNode();
    const multiplier = this.viewer.model.getNodeUnitMultiplier(root);
    const known: [number, string][] = [
      [1, 'mm'],
      [10, 'cm'],
      [1000, 'm'],
      [25.4, 'in'],
      [304.8, 'ft'],
    ];
    for (const [value, label] of known) {
      if (Math.abs(multiplier - value) < 1e-3) {
        return label;
      }
    }
    return '';
  }

  private update(): void {
    const axes = this.alignedAxes();
    if (!axes || !this.box) {
      if (this.aligned) {
        this.aligned = false;
        this.svg.style.transition = 'opacity ' + AxisAlignedDimensions.fadeOutMs + 'ms linear';
        this.svg.style.opacity = '0';
      }
      return;
    }
    this.draw(axes.horizontal, axes.vertical);
    if (!this.aligned) {
      this.aligned = true;
      // Restart the fade from transparent, then ease out to fully visible.
      this.svg.style.transition = 'none';
      this.svg.style.opacity = '0';
      void this.svg.getBoundingClientRect();
      this.svg.style.transition = 'opacity ' + AxisAlignedDimensions.fadeInMs + 'ms ease-out';
      this.svg.style.opacity = '1';
    }
  }

  /** Returns the two screen-plane axes when the view direction is within tolerance of a principal axis. */
  private alignedAxes(): { horizontal: number; vertical: number } | null {
    const camera = this.viewer.view.getCamera();
    const dir = Communicator.Point3.subtract(camera.getTarget(), camera.getPosition()).normalize();
    const limit = Math.cos((AxisAlignedDimensions.alignToleranceDeg * Math.PI) / 180);
    const components = [Math.abs(dir.x), Math.abs(dir.y), Math.abs(dir.z)];
    const viewAxis = components.findIndex((c) => c >= limit);
    if (viewAxis < 0) {
      return null;
    }
    const plane = [0, 1, 2].filter((i) => i !== viewAxis);
    const up = camera.getUp();
    const forward = dir;
    const right = Communicator.Point3.cross(forward, up).normalize();
    const axisVector = (i: number) => new Communicator.Point3(i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0);
    const horizontal = plane.reduce((best, i) =>
      Math.abs(Communicator.Point3.dot(axisVector(i), right)) > Math.abs(Communicator.Point3.dot(axisVector(best), right)) ? i : best,
    plane[0]);
    const vertical = plane.find((i) => i !== horizontal) ?? plane[1];
    return { horizontal, vertical };
  }

  private component(p: Communicator.Point3, axis: number): number {
    return axis === 0 ? p.x : axis === 1 ? p.y : p.z;
  }

  private draw(horizontal: number, vertical: number): void {
    const box = this.box;
    if (!box) {
      return;
    }
    const canvas = this.container.querySelector('canvas');
    const canvasRect = canvas?.getBoundingClientRect();
    const containerRect = this.container.getBoundingClientRect();
    const offsetX = canvasRect ? canvasRect.left - containerRect.left : 0;
    const offsetY = canvasRect ? canvasRect.top - containerRect.top : 0;
    const canvasSize = this.viewer.view.getCanvasSize();
    const cssWidth = canvasRect ? canvasRect.width : containerRect.width;
    const scale = canvasSize.x > 0 ? cssWidth / canvasSize.x : 1;

    const corners: Communicator.Point3[] = [];
    for (const x of [box.min.x, box.max.x]) {
      for (const y of [box.min.y, box.max.y]) {
        for (const z of [box.min.z, box.max.z]) {
          corners.push(new Communicator.Point3(x, y, z));
        }
      }
    }
    const projected = corners.map((c) => {
      const p = this.viewer.view.projectPoint(c);
      return { x: offsetX + p.x * scale, y: offsetY + p.y * scale };
    });
    const left = Math.min(...projected.map((p) => p.x));
    const right = Math.max(...projected.map((p) => p.x));
    const top = Math.min(...projected.map((p) => p.y));
    const bottom = Math.max(...projected.map((p) => p.y));

    const hValue = this.component(box.max, horizontal) - this.component(box.min, horizontal);
    const vValue = this.component(box.max, vertical) - this.component(box.min, vertical);

    while (this.svg.firstChild) {
      this.svg.removeChild(this.svg.firstChild);
    }
    this.drawHorizontal(left, right, bottom, hValue);
    this.drawVertical(left, top, bottom, vValue);
    this.svg.dataset['horizontal'] = this.format(hValue);
    this.svg.dataset['vertical'] = this.format(vValue);
  }

  private format(value: number): string {
    const text = Math.abs(value) >= 100 ? value.toFixed(1) : value.toFixed(2);
    return this.unitLabel ? text + ' ' + this.unitLabel : text;
  }

  private el(name: string, attrs: Record<string, string | number>): SVGElement {
    const e = document.createElementNS('http://www.w3.org/2000/svg', name);
    for (const [k, v] of Object.entries(attrs)) {
      e.setAttribute(k, String(v));
    }
    this.svg.appendChild(e);
    return e;
  }

  private line(x1: number, y1: number, x2: number, y2: number): void {
    // Light halo first, then the dark line on top.
    this.el('line', { x1, y1, x2, y2, stroke: 'rgba(255,255,255,0.85)', 'stroke-width': 3.4 });
    this.el('line', { x1, y1, x2, y2, stroke: '#3a3a3a', 'stroke-width': 1.2 });
  }

  private arrow(x: number, y: number, angle: number): void {
    const len = 9;
    const half = 3;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const px = -dy;
    const py = dx;
    const tip = x + ',' + y;
    const b1 = (x - dx * len + px * half) + ',' + (y - dy * len + py * half);
    const b2 = (x - dx * len - px * half) + ',' + (y - dy * len - py * half);
    this.el('polygon', {
      points: tip + ' ' + b1 + ' ' + b2,
      fill: '#3a3a3a',
      stroke: 'rgba(255,255,255,0.85)',
      'stroke-width': 1.5,
      'paint-order': 'stroke',
    });
  }

  private text(x: number, y: number, value: string, rotate: boolean): void {
    const t = this.el('text', {
      x, y,
      fill: '#2f2f2f',
      stroke: 'rgba(255,255,255,0.9)',
      'stroke-width': 3.5,
      'paint-order': 'stroke',
      'text-anchor': 'middle',
      'dominant-baseline': 'middle',
      'font-size': 13,
      'font-family': 'system-ui, -apple-system, "Segoe UI", sans-serif',
      'font-weight': 600,
    });
    if (rotate) {
      t.setAttribute('transform', 'rotate(-90 ' + x + ' ' + y + ')');
    }
    t.textContent = value;
  }

  private drawHorizontal(left: number, right: number, bottom: number, value: number): void {
    const y = bottom + AxisAlignedDimensions.offsetPx;
    this.line(left, bottom + AxisAlignedDimensions.extensionGapPx, left, y + AxisAlignedDimensions.extensionOvershootPx);
    this.line(right, bottom + AxisAlignedDimensions.extensionGapPx, right, y + AxisAlignedDimensions.extensionOvershootPx);
    this.line(left, y, right, y);
    this.arrow(left, y, Math.PI);
    this.arrow(right, y, 0);
    this.text((left + right) / 2, y - 12, this.format(value), false);
  }

  private drawVertical(left: number, top: number, bottom: number, value: number): void {
    const x = left - AxisAlignedDimensions.offsetPx;
    this.line(left - AxisAlignedDimensions.extensionGapPx, top, x - AxisAlignedDimensions.extensionOvershootPx, top);
    this.line(left - AxisAlignedDimensions.extensionGapPx, bottom, x - AxisAlignedDimensions.extensionOvershootPx, bottom);
    this.line(x, top, x, bottom);
    this.arrow(x, top, -Math.PI / 2);
    this.arrow(x, bottom, Math.PI / 2);
    this.text(x - 9, (top + bottom) / 2, this.format(value), true);
  }
}
