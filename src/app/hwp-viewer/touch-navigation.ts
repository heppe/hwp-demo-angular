/**
 * Touch navigation that matches the mouse mapping.
 *
 * HWP's built-in Navigate operator orbits on a one-finger drag. The mouse
 * mapping here pans on a plain left-drag, so a one-finger drag outside the
 * triad is turned into a pan instead. The touch events are stopped before the
 * viewer sees them, and the camera is shifted in its view plane so the model
 * follows the finger.
 *
 * Left to HWP unchanged:
 * - two-finger pinch (zoom) and two-finger drag (pan),
 * - one-finger drags that start inside the triad square, which orbit,
 * - taps, which select parts or snap the view through the pointer handlers.
 */
export class TouchNavigationController {
  private static readonly triadSizeFraction = 0.2;
  private static readonly dragThresholdPx = 4;

  private active = false;
  private moved = false;
  private start: Communicator.Point2 | null = null;
  private last: Communicator.Point2 | null = null;
  private touchId: number | null = null;

  constructor(
    private readonly viewer: Communicator.WebViewer,
    private readonly container: HTMLElement,
  ) {}

  create(): void {
    // Window capture runs before the viewer's own touch listeners wherever they sit.
    window.addEventListener('touchstart', (e) => this.onTouchStart(e), { capture: true, passive: false });
    window.addEventListener('touchmove', (e) => this.onTouchMove(e), { capture: true, passive: false });
    window.addEventListener('touchend', (e) => this.onTouchEnd(e), { capture: true, passive: false });
    window.addEventListener('touchcancel', (e) => this.onTouchEnd(e), { capture: true, passive: false });
  }

  private inTriad(clientX: number, clientY: number): boolean {
    const canvas = this.container.querySelector('canvas');
    if (!canvas) {
      return false;
    }
    const rect = canvas.getBoundingClientRect();
    const side = Math.round(rect.height * TouchNavigationController.triadSizeFraction);
    return clientX >= rect.left && clientX <= rect.left + side &&
      clientY <= rect.bottom && clientY >= rect.bottom - side;
  }

  private onCanvas(event: TouchEvent): boolean {
    const canvas = this.container.querySelector('canvas');
    void canvas;
    return event.target instanceof Node && this.container.contains(event.target);
  }

  private onTouchStart(event: TouchEvent): void {
    if (!this.onCanvas(event)) {
      return;
    }
    if (event.touches.length !== 1 || this.active) {
      // A second finger means pinch or two-finger drag; hand back to HWP.
      if (this.active) {
        this.active = false;
      }
      return;
    }
    const touch = event.touches[0];
    if (this.inTriad(touch.clientX, touch.clientY)) {
      return;
    }
    this.active = true;
    this.moved = false;
    this.touchId = touch.identifier;
    this.start = new Communicator.Point2(touch.clientX, touch.clientY);
    this.last = this.start.copy();
    // touchstart is left alone so HWP still tracks the finger; a second finger
    // can then start a pinch or two-finger drag normally.
  }

  private onTouchMove(event: TouchEvent): void {
    if (!this.active || !this.last || !this.start) {
      return;
    }
    if (event.touches.length !== 1) {
      this.active = false;
      return;
    }
    const touch = event.touches[0];
    event.stopPropagation();
    event.preventDefault();
    const current = new Communicator.Point2(touch.clientX, touch.clientY);
    if (!this.moved && Communicator.Point2.distance(current, this.start) < TouchNavigationController.dragThresholdPx) {
      return;
    }
    this.moved = true;
    const dx = current.x - this.last.x;
    const dy = current.y - this.last.y;
    this.last = current;
    this.panByPixels(dx, dy);
  }

  private onTouchEnd(event: TouchEvent): void {
    if (!this.active) {
      return;
    }
    if (event.touches.length === 0) {
      this.active = false;
      this.touchId = null;
    }
  }

  /** Moves the camera and target in the view plane so the scene follows the finger. */
  private panByPixels(dx: number, dy: number): void {
    const canvas = this.container.querySelector('canvas');
    if (!canvas || (dx === 0 && dy === 0)) {
      return;
    }
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) {
      return;
    }
    const view = this.viewer.view;
    const camera = view.getCamera();
    const position = camera.getPosition();
    const target = camera.getTarget();
    const forward = Communicator.Point3.subtract(target, position).normalize();
    const up = camera.getUp().normalize();
    const right = Communicator.Point3.cross(forward, up).normalize();
    const trueUp = Communicator.Point3.cross(right, forward).normalize();

    let worldPerPixelX: number;
    let worldPerPixelY: number;
    if (camera.getProjection() === Communicator.Projection.Orthographic) {
      worldPerPixelX = camera.getWidth() / rect.width;
      worldPerPixelY = camera.getHeight() / rect.height;
    } else {
      const distance = Communicator.Point3.subtract(target, position).length();
      // Perspective: camera width/height are field sizes in degrees.
      worldPerPixelY = (2 * distance * Math.tan((camera.getHeight() * Math.PI) / 360)) / rect.height;
      worldPerPixelX = (2 * distance * Math.tan((camera.getWidth() * Math.PI) / 360)) / rect.width;
    }
    // Finger moves right: scene moves right, so the camera moves left. Screen y grows downward.
    const shift = Communicator.Point3.add(
      Communicator.Point3.scale(right, -dx * worldPerPixelX),
      Communicator.Point3.scale(trueUp, dy * worldPerPixelY),
    );
    camera.setPosition(Communicator.Point3.add(position, shift));
    camera.setTarget(Communicator.Point3.add(target, shift));
    view.setCamera(camera);
  }
}
