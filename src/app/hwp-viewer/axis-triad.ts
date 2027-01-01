/**
 * Custom RGB axis triad drawn in a transparent overlay in the lower-left corner
 * of the viewer. It shows only the camera orientation: the overlay camera copies
 * the main camera's view direction and up vector, so it turns with orbits but
 * ignores pans and zooms.
 */
export class AxisTriadOverlay {
  private static readonly overlayIndex = 1;
  /** Side of the square overlay as a fraction of the viewer height. */
  private static readonly sizeFraction = 0.2;
  /** Orthographic field size of the overlay camera, in triad units. */
  private static readonly fieldSize = 8;
  /**
   * Length of each arrow: cylinder stem (2) + taper (0.1) + cone (0.5), from
   * generateConeCylinderMeshData(0.2, 24, 2, 0.4, 0.5, 0.1).
   */
  private static readonly arrowLength = 2.6;
  /** Label center is placed at arrowLength * 1.2 along the axis. */
  private static readonly labelFactor = 1.2;

  private readonly labels = new Map<string, HTMLElement>();
  /** 3D label meshes drawn inside the triad overlay, so nearer arrows can occlude them. */
  private readonly labelNodes = new Map<string, Communicator.NodeId>();
  private labelPixelSize = 0;
  private overlayCamera: Communicator.Camera | null = null;
  private side = 0;
  private triadActive = false;
  private selectWasOnStack = false;
  private readonly arrowNodes = new Map<string, Communicator.NodeId>();
  private readonly arrowColors: Record<string, Communicator.Color> = {
    X: new Communicator.Color(220, 40, 40),
    Y: new Communicator.Color(40, 170, 50),
    Z: new Communicator.Color(50, 100, 230),
  };
  private hoveredAxis: string | null = null;
  private pressStart: { x: number; y: number } | null = null;

  constructor(
    private readonly viewer: Communicator.WebViewer,
    private readonly container: HTMLElement,
  ) {}

  async create(): Promise<void> {
    // Replace the built-in triad, which has a fixed pixel size and click behavior.
    await this.viewer.view.getAxisTriad().disable();

    await this.updateViewport();

    const arrowMesh = await this.viewer.model.createMesh(
      Communicator.Util.generateConeCylinderMeshData(0.2, 24, 2, 0.4, 0.5, 0.1),
    );
    // The generated arrow points along +Y.
    const rotations: [string, Communicator.Matrix, Communicator.Color][] = [
      ['X', Communicator.Matrix.createFromOffAxisRotation(new Communicator.Point3(0, 0, 1), -90), new Communicator.Color(220, 40, 40)],
      ['Y', new Communicator.Matrix(), new Communicator.Color(40, 170, 50)],
      ['Z', Communicator.Matrix.createFromOffAxisRotation(new Communicator.Point3(1, 0, 0), 90), new Communicator.Color(50, 100, 230)],
    ];
    const flags =
      Communicator.MeshInstanceCreationFlags.DoNotCut |
      Communicator.MeshInstanceCreationFlags.DoNotExplode |
      Communicator.MeshInstanceCreationFlags.DoNotSelect |
      Communicator.MeshInstanceCreationFlags.ExcludeBounding;
    const nodes: Communicator.NodeId[] = [];
    for (const [name, matrix, color] of rotations) {
      const data = new Communicator.MeshInstanceData(arrowMesh);
      data.setMatrix(matrix);
      data.setFaceColor(color);
      data.setCreationFlags(flags);
      data.setOverlayIndex(AxisTriadOverlay.overlayIndex);
      const node = await this.viewer.model.createMeshInstance(data, null, true, true);
      nodes.push(node);
      this.arrowNodes.set(name, node);
    }
    await this.viewer.model.setNodesVisibility(nodes, true);

    this.createLabels(rotations.map(([name]) => name));
    await this.createLabelMeshes(rotations.map(([name]) => name));
    this.updateCamera();

    this.viewer.setCallbacks({
      camera: () => this.updateCamera(),
      // Keep labels in sync with the rendered frame during wheel zoom and animations.
      frameDrawn: () => this.updateCamera(),
    });


    await this.viewer.getOverlayManager().setVisibility(AxisTriadOverlay.overlayIndex, true);
    this.enableTriadDrag();
  }

  /** Updates the triad viewport and labels after the viewer canvas resizes. */
  onResize(): void {
    this.updateViewport().then(() => this.updateLabels());
  }

  /** True when a client point lies inside the triad square in the lower-left corner. */
  containsPoint(clientX: number, clientY: number): boolean {
    const canvas = this.container.querySelector('canvas');
    if (!canvas || this.side <= 0) {
      return false;
    }
    const rect = canvas.getBoundingClientRect();
    return clientX >= rect.left && clientX <= rect.left + this.side &&
      clientY <= rect.bottom && clientY >= rect.bottom - this.side;
  }

  /**
   * A plain left-drag that starts inside the triad square orbits the main camera,
   * the same way Ctrl+left-drag does elsewhere. The decision is made on pointer
   * down, so the drag keeps orbiting even if the pointer leaves the square.
   * Selection is suspended for that press so a click in the triad changes nothing.
   */
  private enableTriadDrag(): void {
    const operators = this.viewer.operatorManager;
    const pan = operators.getOperator(Communicator.OperatorId.Pan);
    const orbit = operators.getOperator(Communicator.OperatorId.Orbit);
    const canvas = this.container.querySelector('canvas');

    const setCursor = (cursor: string) => {
      this.container.style.cursor = cursor;
      if (canvas) {
        canvas.style.cursor = cursor;
      }
    };

    const restore = () => {
      if (!this.triadActive) {
        return;
      }
      this.triadActive = false;
      orbit.clearMapping();
      orbit.addMapping(Communicator.Button.Left, Communicator.KeyModifiers.Control);
      orbit.addMapping(Communicator.Button.Right);
      orbit.addMapping(Communicator.Button.Middle);
      pan.clearMapping();
      pan.addMapping(Communicator.Button.Left);
      if (this.selectWasOnStack) {
        operators.push(Communicator.OperatorId.Select);
        this.selectWasOnStack = false;
      }
    };

    this.container.addEventListener('pointerdown', (event: PointerEvent) => {
      if (event.pointerType === 'mouse' && event.button !== 0) {
        return;
      }
      if (event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) {
        return;
      }
      if (!this.containsPoint(event.clientX, event.clientY)) {
        return;
      }
      this.pressStart = { x: event.clientX, y: event.clientY };
      this.triadActive = true;
      pan.clearMapping();
      orbit.clearMapping();
      orbit.addMapping(Communicator.Button.Left);
      orbit.addMapping(Communicator.Button.Right);
      orbit.addMapping(Communicator.Button.Middle);
      this.selectWasOnStack = operators.indexOf(Communicator.OperatorId.Select) >= 0;
      if (this.selectWasOnStack) {
        operators.remove(Communicator.OperatorId.Select);
      }
      setCursor('grabbing');
    }, true);

    const end = (event: PointerEvent) => {
      const start = this.pressStart;
      this.pressStart = null;
      if (this.triadActive && start && event.type === 'pointerup') {
        const moved = Math.hypot(event.clientX - start.x, event.clientY - start.y);
        if (moved < 4) {
          const axis = this.hitAxis(start.x, start.y);
          if (axis) {
            this.snapToAxis(axis);
          }
        }
      }
      // Run after the viewer has processed pointerup, so the release itself
      // still uses the triad mapping and skips selection.
      setTimeout(restore, 0);
    };
    window.addEventListener('pointerup', end, true);
    window.addEventListener('pointercancel', end, true);

    this.container.addEventListener('pointermove', (event: PointerEvent) => {
      if (this.triadActive) {
        setCursor('grabbing');
        return;
      }
      const axis = this.containsPoint(event.clientX, event.clientY) ? this.hitAxis(event.clientX, event.clientY) : null;
      this.setHoveredAxis(axis);
      if (axis) {
        setCursor('pointer');
      } else if (this.containsPoint(event.clientX, event.clientY)) {
        setCursor('grab');
      } else if (this.container.style.cursor === 'grab' || this.container.style.cursor === 'pointer') {
        setCursor('');
      }
    });
    this.container.addEventListener('pointerleave', () => {
      if (!this.triadActive) {
        this.setHoveredAxis(null);
        if (this.container.style.cursor === 'grab' || this.container.style.cursor === 'pointer') {
          setCursor('');
        }
      }
    });
  }

  private setHoveredAxis(axis: string | null): void {
    if (axis === this.hoveredAxis) {
      return;
    }
    const previous = this.hoveredAxis;
    this.hoveredAxis = axis;
    this.updateLabelMatrices();
    if (previous) {
      const node = this.arrowNodes.get(previous);
      if (node !== undefined) {
        void this.viewer.model.setNodesFaceColor([node], this.arrowColors[previous]);
      }
      const label = this.labels.get(previous);
      if (label) {
        label.style.transform = 'translate(-50%, -50%)';
        label.style.color = '#ffffff';
      }
    }
    if (axis) {
      const node = this.arrowNodes.get(axis);
      const base = this.arrowColors[axis];
      if (node !== undefined) {
        const lighter = new Communicator.Color(
          Math.min(255, base.r + 70),
          Math.min(255, base.g + 70),
          Math.min(255, base.b + 70),
        );
        void this.viewer.model.setNodesFaceColor([node], lighter);
      }
      const label = this.labels.get(axis);
      if (label) {
        label.style.transform = 'translate(-50%, -50%) scale(1.15)';
        label.style.color = '#fff4b0';
      }
    }
  }

  /** Returns the axis whose shaft, cone, or label is under a client point, or null. */
  private hitAxis(clientX: number, clientY: number): string | null {
    const camera = this.overlayCamera;
    if (!camera) {
      return null;
    }
    const containerRect = this.container.getBoundingClientRect();
    const px = clientX - containerRect.left;
    const py = clientY - containerRect.top;
    const canvasRect = this.container.querySelector('canvas')?.getBoundingClientRect();
    const canvasHeight = canvasRect ? canvasRect.height : containerRect.height;
    const side = this.side || Math.round(canvasHeight * AxisTriadOverlay.sizeFraction);
    const pxPerUnit = side / AxisTriadOverlay.fieldSize;
    // Cone radius is 0.4 units; add a few pixels of tolerance.
    const tolerance = 0.4 * pxPerUnit + 5;

    for (const [name, label] of this.labels) {
      const r = label.getBoundingClientRect();
      if (clientX >= r.left - 3 && clientX <= r.right + 3 && clientY >= r.top - 3 && clientY <= r.bottom + 3) {
        return name;
      }
    }

    const origin = this.projectToOverlay(Communicator.Point3.zero(), camera);
    const tips: Record<string, Communicator.Point3> = {
      X: new Communicator.Point3(AxisTriadOverlay.arrowLength, 0, 0),
      Y: new Communicator.Point3(0, AxisTriadOverlay.arrowLength, 0),
      Z: new Communicator.Point3(0, 0, AxisTriadOverlay.arrowLength),
    };
    let best: string | null = null;
    let bestDist = tolerance;
    for (const [name, tip] of Object.entries(tips)) {
      const end = this.projectToOverlay(tip, camera);
      const dist = distanceToSegment(px, py, origin.x, origin.y, end.x, end.y);
      if (dist <= bestDist) {
        bestDist = dist;
        best = name;
      }
    }
    return best;
  }

  /**
   * Orients the camera so the clicked axis points straight at the viewer,
   * keeping the target, distance, and framing. The model's up axis is Z, so
   * clicking X or Y puts +Z up, and clicking Z puts +Y up.
   */
  private snapToAxis(axis: string): void {
    const view = this.viewer.view;
    const camera = view.getCamera();
    const target = camera.getTarget();
    const distance = Communicator.Point3.subtract(camera.getPosition(), target).length();
    const directions: Record<string, Communicator.Point3> = {
      X: new Communicator.Point3(1, 0, 0),
      Y: new Communicator.Point3(0, 1, 0),
      Z: new Communicator.Point3(0, 0, 1),
    };
    const ups: Record<string, Communicator.Point3> = {
      X: new Communicator.Point3(0, 0, 1),
      Y: new Communicator.Point3(0, 0, 1),
      Z: new Communicator.Point3(0, 1, 0),
    };
    const dir = directions[axis];
    camera.setPosition(new Communicator.Point3(
      target.x + dir.x * distance,
      target.y + dir.y * distance,
      target.z + dir.z * distance,
    ));
    camera.setUp(ups[axis]);
    view.setCamera(camera, 350);
  }

  /** Sizes the overlay square in pixels so its side is a fixed fraction of the canvas height. */
  private async updateViewport(): Promise<void> {
    // Use the canvas's current CSS size, capped by both dimensions so a short
    // landscape canvas still holds the whole triad.
    const element = this.container.querySelector('canvas');
    const rect = element?.getBoundingClientRect();
    const width = rect && rect.width > 0 ? rect.width : this.container.clientWidth;
    const height = rect && rect.height > 0 ? rect.height : this.container.clientHeight;
    this.side = Math.round(Math.min(height * AxisTriadOverlay.sizeFraction, width * 0.35, height * 0.45));
    await this.viewer.getOverlayManager().setViewport(
      AxisTriadOverlay.overlayIndex,
      Communicator.OverlayAnchor.LowerLeftCorner,
      0, Communicator.OverlayUnit.Pixels,
      0, Communicator.OverlayUnit.Pixels,
      this.side, Communicator.OverlayUnit.Pixels,
      this.side, Communicator.OverlayUnit.Pixels,
    );
    const fontSize = Math.max(12, Math.round(this.side * 0.13));
    for (const label of this.labels.values()) {
      label.style.fontSize = fontSize + 'px';
    }
    this.labelPixelSize = fontSize;
    this.updateLabelMatrices();
  }

  /**
   * Builds each label as geometry in the triad overlay: the glyph is rasterized
   * on a canvas, and every covered pixel becomes a small quad. Because the
   * quads are opaque overlay geometry with depth testing, an arrow that is
   * nearer to the camera hides the part of a label behind it. Transparent
   * texture tricks are avoided, since transparent pixels could still write depth.
   * The instances are screen-oriented, so the glyphs always face the viewer.
   */
  private async createLabelMeshes(names: string[]): Promise<void> {
    const flags =
      Communicator.MeshInstanceCreationFlags.ScreenOriented |
      Communicator.MeshInstanceCreationFlags.DoNotLight |
      Communicator.MeshInstanceCreationFlags.DoNotCut |
      Communicator.MeshInstanceCreationFlags.DoNotExplode |
      Communicator.MeshInstanceCreationFlags.DoNotSelect |
      Communicator.MeshInstanceCreationFlags.ExcludeBounding;
    for (const name of names) {
      const mesh = this.buildGlyphMesh(name);
      if (!mesh) {
        continue;
      }
      const meshId = await this.viewer.model.createMesh(mesh);
      const data = new Communicator.MeshInstanceData(meshId);
      data.setCreationFlags(flags);
      data.setOverlayIndex(AxisTriadOverlay.overlayIndex);
      const node = await this.viewer.model.createMeshInstance(data, null, true, true);
      this.labelNodes.set(name, node);
      // The HTML label stays in place for hit testing, but is no longer drawn.
      const html = this.labels.get(name);
      if (html) {
        html.style.opacity = '0';
      }
    }
    this.updateLabelMatrices();
  }

  private buildGlyphMesh(name: string): Communicator.MeshData | null {
    const px = 64;
    const size = px * 2;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return null;
    }
    ctx.font = '600 ' + px + 'px system-ui, -apple-system, "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    // Dark outline, then white fill, matching the previous HTML label style.
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = px * 0.14;
    ctx.strokeText(name, size / 2, size / 2);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(name, size / 2, size / 2);
    const img = ctx.getImageData(0, 0, size, size).data;

    const vertices: number[] = [];
    const colors: number[] = [];
    // Mesh is built at 1 unit = 1 CSS pixel at the reference font size; the
    // instance matrix scales it to the current triad size.
    const quad = (x0: number, y0: number, x1: number, y1: number, r: number, g: number, b: number) => {
      const pts = [[x0, y0], [x1, y0], [x1, y1], [x0, y0], [x1, y1], [x0, y1]];
      for (const [x, y] of pts) {
        vertices.push(x, y, 0);
        colors.push(r, g, b, 255);
      }
    };
    // Merge horizontal runs of similar pixels into rectangles.
    for (let y = 0; y < size; y++) {
      let runStart = -1;
      let runColor = [0, 0, 0];
      const flush = (end: number) => {
        if (runStart >= 0) {
          quad(runStart - size / 2, size / 2 - y - 1, end - size / 2, size / 2 - y, runColor[0], runColor[1], runColor[2]);
        }
        runStart = -1;
      };
      for (let x = 0; x < size; x++) {
        const i = (y * size + x) * 4;
        const a = img[i + 3];
        if (a < 128) {
          flush(x);
          continue;
        }
        const c = [img[i], img[i + 1], img[i + 2]];
        if (runStart >= 0 && (Math.abs(c[0] - runColor[0]) > 40 || Math.abs(c[1] - runColor[1]) > 40 || Math.abs(c[2] - runColor[2]) > 40)) {
          flush(x);
        }
        if (runStart < 0) {
          runStart = x;
          runColor = c;
        }
      }
      flush(size);
    }
    if (vertices.length === 0) {
      return null;
    }
    const mesh = new Communicator.MeshData();
    mesh.setBackfacesEnabled(true);
    mesh.addFaces(vertices, undefined, colors);
    return mesh;
  }

  private labelPoint(name: string): Communicator.Point3 {
    const d = AxisTriadOverlay.arrowLength * AxisTriadOverlay.labelFactor;
    if (name === 'X') {
      return new Communicator.Point3(d, 0, 0);
    }
    if (name === 'Y') {
      return new Communicator.Point3(0, d, 0);
    }
    return new Communicator.Point3(0, 0, d);
  }

  /** Places each label mesh at its axis point, scaled to the current font size. */
  private updateLabelMatrices(): void {
    if (this.labelNodes.size === 0 || this.side <= 0) {
      return;
    }
    const pxPerUnit = this.side / AxisTriadOverlay.fieldSize;
    const fontSize = this.labelPixelSize || Math.max(12, Math.round(this.side * 0.13));
    // Glyph raster is 64 px per em; convert CSS px to triad units.
    const scale = (fontSize / 64) / pxPerUnit;
    for (const [name, node] of this.labelNodes) {
      const c = this.labelPoint(name);
      const hover = this.hoveredAxis === name ? 1.15 : 1;
      const s = scale * hover;
      const m = new Communicator.Matrix();
      m.setScaleComponent(s, s, s);
      m.setTranslationComponent(c.x, c.y, c.z);
      void this.viewer.model.setNodeMatrix(node, m);
    }
  }

  private createLabels(names: string[]): void {
    for (const name of names) {
      const label = document.createElement('div');
      label.className = 'axis-triad-label';
      label.dataset['axis'] = name;
      label.textContent = name;
      label.style.position = 'absolute';
      label.style.pointerEvents = 'none';
      label.style.userSelect = 'none';
      // Centers the glyph box on the projected axis point.
      label.style.transform = 'translate(-50%, -50%)';
      label.style.font = '600 12px system-ui, -apple-system, "Segoe UI", sans-serif';
      label.style.lineHeight = '1';
      label.style.color = '#ffffff';
      // Dark outline keeps the white text readable over the light top of the gradient.
      label.style.textShadow = '-1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000, 0 0 3px #000';
      label.style.zIndex = '5';
      this.container.appendChild(label);
      this.labels.set(name, label);
    }
  }

  private updateCamera(): void {
    const main = this.viewer.view.getCamera();
    const direction = Communicator.Point3.subtract(main.getPosition(), main.getTarget()).normalize();
    const camera = new Communicator.Camera();
    camera.setPosition(direction);
    camera.setTarget(Communicator.Point3.zero());
    camera.setUp(main.getUp());
    camera.setProjection(Communicator.Projection.Orthographic);
    camera.setWidth(AxisTriadOverlay.fieldSize);
    camera.setHeight(AxisTriadOverlay.fieldSize);
    this.overlayCamera = camera;
    this.viewer.getOverlayManager().setCamera(AxisTriadOverlay.overlayIndex, camera);
    this.updateLabels();
  }

  /**
   * Projects a triad-space point into CSS pixels of the viewer container, using
   * the overlay camera and the square overlay viewport in the lower-left corner.
   *
   * view.projectPoint() is not used: it applies the main canvas aspect ratio,
   * while the square overlay is rendered with aspect 1, which pushes points off
   * their axes. The overlay camera is orthographic with equal width and height,
   * so one triad unit maps to the same number of pixels horizontally and vertically.
   */
  private projectToOverlay(point: Communicator.Point3, camera: Communicator.Camera): { x: number; y: number } {
    const canvasRect = this.container.querySelector('canvas')?.getBoundingClientRect();
    const containerRect = this.container.getBoundingClientRect();
    const canvasHeight = canvasRect ? canvasRect.height : containerRect.height;
    const offsetX = canvasRect ? canvasRect.left - containerRect.left : 0;
    const offsetY = canvasRect ? canvasRect.top - containerRect.top : 0;
    const side = this.side || Math.round(canvasHeight * AxisTriadOverlay.sizeFraction);

    const forward = Communicator.Point3.subtract(camera.getTarget(), camera.getPosition()).normalize();
    const right = Communicator.Point3.cross(forward, camera.getUp()).normalize();
    const up = Communicator.Point3.cross(right, forward).normalize();
    const rel = Communicator.Point3.subtract(point, camera.getTarget());
    const half = AxisTriadOverlay.fieldSize / 2;
    const ndcX = Communicator.Point3.dot(rel, right) / half;
    const ndcY = Communicator.Point3.dot(rel, up) / half;

    // Overlay viewport: left edge at the canvas left, bottom edge at the canvas bottom.
    const x = offsetX + ((ndcX + 1) / 2) * side;
    const y = offsetY + canvasHeight - side + ((1 - ndcY) / 2) * side;
    return { x, y };
  }

  private updateLabels(): void {
    const camera = this.overlayCamera;
    if (!camera) {
      return;
    }
    // Glyph center sits on the axis at arrowLength * 1.2 from the origin,
    // one fifth of the arrow length beyond the tip.
    const d = AxisTriadOverlay.arrowLength * AxisTriadOverlay.labelFactor;
    const points: Record<string, Communicator.Point3> = {
      X: new Communicator.Point3(d, 0, 0),
      Y: new Communicator.Point3(0, d, 0),
      Z: new Communicator.Point3(0, 0, d),
    };
    for (const [name, label] of this.labels) {
      const p = this.projectToOverlay(points[name], camera);
      label.style.left = p.x + 'px';
      label.style.top = p.y + 'px';
    }
  }
}

function distanceToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
