import { AfterViewInit, OnDestroy, Component, ChangeDetectionStrategy } from '@angular/core';
import { Input, Output, EventEmitter } from '@angular/core';
import { v4 as uuidv4 } from 'uuid';
import { AxisTriadOverlay } from './axis-triad';
import { AxisAlignedDimensions } from './axis-dimensions';
import { PartSelectionController } from './part-selection';
import { TouchNavigationController } from './touch-navigation';

@Component({
  selector: 'app-hwp-viewer',
  templateUrl: './hwp-viewer.component.html',
  styleUrls: ['./hwp-viewer.component.scss'],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false
})
export class HwpViewerComponent implements AfterViewInit, OnDestroy {
  private resizeObserver: ResizeObserver | null = null;
  private resizeTimer: ReturnType<typeof setTimeout> | null = null;
  private lastWidth = 0;
  private lastHeight = 0;
  private lastDpr = 0;
  private sceneReady = false;
  private initialFitDone = false;
  private modelReady = false;
  private triad: AxisTriadOverlay | null = null;
  private dimensions: AxisAlignedDimensions | null = null;
  /** Extra gap below the model, as a fraction of its height along the up axis. */
  private static readonly groundPlaneDropFraction = 0.08;

  @Input() modelPath: string;
  @Output() webViewerEvent = new EventEmitter<Communicator.WebViewer>();

  public viewerId = uuidv4();

  constructor() {
    this.modelPath = "";
  }

  ngAfterViewInit(): void {
    const hwv = new Communicator.WebViewer({
      containerId: this.viewerId,
      endpointUri: this.modelPath,
    });

    hwv.setCallbacks({
      sceneReady: () => {
        this.sceneReady = true;
        hwv.view.setBackgroundColor(null, null);
        this.scheduleResize(hwv);
      },
      modelStructureReady: () => {
        this.modelReady = true;
        this.applyContainerSize(hwv);
        this.configureShadow(hwv).catch((error) => console.error('Shadow setup failed', error));
        const container = document.getElementById(this.viewerId);
        if (container) {
          this.triad = new AxisTriadOverlay(hwv, container);
          this.triad.create().catch((error) => console.error('Axis triad failed', error));
          this.dimensions = new AxisAlignedDimensions(hwv, container);
          this.dimensions.create().catch((error) => console.error('Dimensions failed', error));
          new PartSelectionController(hwv, container).create();
          new TouchNavigationController(hwv, container).create();
        }
      },
    });

    this.configureNavigation(hwv);
    this.observeContainerSize(hwv);

    this.webViewerEvent.emit(hwv);
    hwv.start();

  }

  ngOnDestroy(): void {
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    if (this.resizeTimer !== null) {
      clearTimeout(this.resizeTimer);
      this.resizeTimer = null;
    }
  }

  /**
   * Schedules a single canvas resize in a macrotask, outside ResizeObserver.
   *
   * ResizeObserver runs after requestAnimationFrame and right before paint.
   * Calling hwv.resizeCanvas() there sets canvas.width/height, which clears the
   * WebGL buffer immediately, while HOOPS only queues a redraw for the next rAF
   * — leaving a blank frame on screen. Deferring to a macrotask lets the
   * current frame paint its existing image, then resizes before the next rAF so
   * HOOPS redraws at the new size before the next paint.
   */
  private scheduleResize(hwv: Communicator.WebViewer): void {
    if (this.resizeTimer !== null) {
      return;
    }
    this.resizeTimer = setTimeout(() => {
      this.resizeTimer = null;
      this.applyContainerSize(hwv);
    }, 0);
  }

  private applyContainerSize(hwv: Communicator.WebViewer): void {
    if (!this.sceneReady) {
      return;
    }
    const container = document.getElementById(this.viewerId);
    if (!container || container.clientWidth === 0 || container.clientHeight === 0) {
      return;
    }
    const width = container.clientWidth;
    const height = container.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    if (width !== this.lastWidth || height !== this.lastHeight || dpr !== this.lastDpr) {
      this.lastWidth = width;
      this.lastHeight = height;
      this.lastDpr = dpr;
      hwv.resizeCanvas();
      this.triad?.onResize();
      this.dimensions?.update();
    }
    // Fit only once after the model exists; later resizes keep the user's camera.
    if (this.modelReady && !this.initialFitDone) {
      this.initialFitDone = true;
      void hwv.view.fitWorld();
    }
  }

  /**
   * Single ResizeObserver for the viewer container. All layout changes (window
   * resize, rotation, splitter drag) flow through here.
   */
  private observeContainerSize(hwv: Communicator.WebViewer): void {
    const container = document.getElementById(this.viewerId);
    if (!container || typeof ResizeObserver === 'undefined') {
      return;
    }
    this.resizeObserver = new ResizeObserver(() => this.scheduleResize(hwv));
    this.resizeObserver.observe(container);
  }

  /**
   * Soft drop shadow on an invisible ground plane below the model, along the
   * model's up axis. The plane itself is not drawn, so the CSS gradient behind
   * the transparent canvas still shows through.
   *
   * By default HWP puts the plane at the lowest extent of the model. It is
   * lowered by groundPlaneDropFraction of the model's height along that axis.
   */
  private async configureShadow(hwv: Communicator.WebViewer): Promise<void> {
    const view = hwv.view;
    const up = hwv.model.getViewAxes().upVector.copy().normalize();
    const box = await hwv.model.getModelBounding(true, true);
    let minProj = Infinity;
    let maxProj = -Infinity;
    for (const x of [box.min.x, box.max.x]) {
      for (const y of [box.min.y, box.max.y]) {
        for (const z of [box.min.z, box.max.z]) {
          const proj = x * up.x + y * up.y + z * up.z;
          minProj = Math.min(minProj, proj);
          maxProj = Math.max(maxProj, proj);
        }
      }
    }
    const height = maxProj - minProj;
    const drop = height * HwpViewerComponent.groundPlaneDropFraction;
    const center = new Communicator.Point3(
      (box.min.x + box.max.x) / 2,
      (box.min.y + box.max.y) / 2,
      (box.min.z + box.max.z) / 2,
    );
    const centerProj = center.x * up.x + center.y * up.y + center.z * up.z;
    const shift = minProj - drop - centerProj;
    const position = new Communicator.Point3(
      center.x + up.x * shift,
      center.y + up.y * shift,
      center.z + up.z * shift,
    );
    view.setGroundPlane({
      normal: up,
      position,
      followViewAxes: false,
    });
    view.setSimpleShadowColor(Communicator.Color.black());
    view.setSimpleShadowOpacity(0.45);
    view.setSimpleShadowBlurSamples(24);
    view.setSimpleShadowInteractiveUpdateEnabled(true);
    view.setSimpleShadowEnabled(true);
  }

  /**
   * Swaps the default navigation mapping of the built-in Navigate operator:
   * a plain left-drag pans, while Ctrl+left-drag and right-button drag orbit.
   * The mouse wheel keeps zooming, and a click without a drag still selects.
   */
  private configureNavigation(hwv: Communicator.WebViewer): void {
    const operators = hwv.operatorManager;
    const orbit = operators.getOperator(Communicator.OperatorId.Orbit);
    const pan = operators.getOperator(Communicator.OperatorId.Pan);

    pan.clearMapping();
    pan.addMapping(Communicator.Button.Left);

    orbit.clearMapping();
    orbit.addMapping(Communicator.Button.Left, Communicator.KeyModifiers.Control);
    orbit.addMapping(Communicator.Button.Right);
    orbit.addMapping(Communicator.Button.Middle);

    // The viewer already cancels the context menu on its canvas; also cancel it on
    // the container so a right-button drag never opens the browser menu.
    document.getElementById(this.viewerId)?.addEventListener('contextmenu', (event) => event.preventDefault());
  }
}
