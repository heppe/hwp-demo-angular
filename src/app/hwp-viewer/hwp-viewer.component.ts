import { AfterViewInit, Component, ChangeDetectionStrategy } from '@angular/core';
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
export class HwpViewerComponent implements AfterViewInit {
  private resizeObserver: ResizeObserver | null = null;
  private initialFitDone = false;
  private modelReady = false;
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
        hwv.view.setBackgroundColor(null, null);
      },
      modelStructureReady: () => {
        this.modelReady = true;
        this.applyContainerSize(hwv);
        this.configureShadow(hwv).catch((error) => console.error('Shadow setup failed', error));
        const container = document.getElementById(this.viewerId);
        if (container) {
          new AxisTriadOverlay(hwv, container).create().catch((error) => console.error('Axis triad failed', error));
          new AxisAlignedDimensions(hwv, container).create().catch((error) => console.error('Dimensions failed', error));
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

  private applyContainerSize(hwv: Communicator.WebViewer): void {
    const container = document.getElementById(this.viewerId);
    if (!container || container.clientWidth === 0 || container.clientHeight === 0) {
      return;
    }
    try {
      hwv.resizeCanvas();
    } catch {
      // The engine can reject a resize while the viewport is changing (for
      // example during rotation); the next resize observer call catches up.
      return;
    }
    // Fit only after the model exists; fitting earlier leaves an empty view.
    if (this.modelReady && !this.initialFitDone) {
      this.initialFitDone = true;
      void hwv.view.fitWorld();
    }
  }

  /**
   * Keeps the canvas matched to its container. The first time the layout has a
   * real size, resize and fit the model so it is centered in the final canvas.
   * Later size changes only resize the canvas, preserving the user's camera.
   */
  private observeContainerSize(hwv: Communicator.WebViewer): void {
    const container = document.getElementById(this.viewerId);
    if (!container) {
      return;
    }
    const apply = () => this.applyContainerSize(hwv);
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    this.resizeObserver = new ResizeObserver(() => apply());
    this.resizeObserver.observe(container);
    requestAnimationFrame(() => apply());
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
