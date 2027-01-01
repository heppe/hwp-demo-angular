import { Component, ChangeDetectionStrategy, HostListener, OnInit } from '@angular/core';

interface SelectedPart {
  nodeId: Communicator.NodeId;
  name: string;
  type: string;
  path: string[];
  children: { nodeId: Communicator.NodeId; name: string }[];
}

@Component({
  selector: 'app-root',
  templateUrl: './app.component.html',
  styleUrls: ['./app.component.scss'],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false
})
export class AppComponent implements OnInit {
  ngOnInit(): void {
    this.trackVisibleViewport();
  }

  /**
   * Keeps --app-height equal to the visible viewport height, so the canvas
   * bottom (where the triad sits) stays above mobile browser toolbars.
   */
  private trackVisibleViewport(): void {
    if (typeof window === 'undefined') {
      return;
    }
    const apply = () => {
      const vv = window.visualViewport;
      const height = vv ? vv.height : window.innerHeight;
      if (height > 0) {
        document.documentElement.style.setProperty('--app-height', Math.round(height) + 'px');
      }
    };
    apply();
    window.visualViewport?.addEventListener('resize', apply);
    window.visualViewport?.addEventListener('scroll', apply);
    window.addEventListener('resize', apply);
    window.addEventListener('orientationchange', () => {
      apply();
      setTimeout(apply, 250);
    });
  }


  public hwv: Communicator.WebViewer | null = null;
  public selectedPart: SelectedPart | null = null;
  public modelStructureIsReady = false;
  /** Search text for the model tree. Kept here so it survives selecting a part and returning. */
  public treeSearch = '';

  // Splitter between the viewer and the panel. Each orientation keeps its own split.
  public landscapeViewerPercent = 62.5;
  public portraitViewerPercent = 62;
  public portrait = AppComponent.detectPortrait();
  public splitting = false;

  private static detectPortrait(): boolean {
    return typeof window !== 'undefined' && window.innerHeight > window.innerWidth;
  }

  /** Size of the viewer pane along the split axis, in percent. */
  get viewerPercent(): number {
    return this.portrait ? this.portraitViewerPercent : this.landscapeViewerPercent;
  }

  set viewerPercent(value: number) {
    if (this.portrait) {
      this.portraitViewerPercent = value;
    } else {
      this.landscapeViewerPercent = value;
    }
  }

  /**
   * Re-evaluates orientation after rotation or resize, with a small hysteresis
   * band around aspect ratio 1.0 so resizing near a square does not flap.
   * Canvas resizing is handled by HwpViewerComponent's single ResizeObserver.
   */
  @HostListener('window:resize')
  @HostListener('window:orientationchange')
  onWindowResize(): void {
    if (typeof window === 'undefined') {
      return;
    }
    const w = window.innerWidth;
    const h = window.innerHeight;
    const threshold = 1.03;
    let next = this.portrait;
    if (this.portrait && w > h * threshold) {
      next = false;
    } else if (!this.portrait && h > w * threshold) {
      next = true;
    }
    if (next !== this.portrait) {
      this.portrait = next;
      this.splitting = false;
    }
  }

  // When the WebViewer is ready
  newWebViewer(newHwv: Communicator.WebViewer) {
    this.hwv = newHwv;
    newHwv.setCallbacks({
      modelStructureReady: () => {
        this.modelStructureIsReady = true;
      },
      selectionArray: () => {
        this.updateSelectedPart(newHwv);
      },
    });
  }

  private updateSelectedPart(hwv: Communicator.WebViewer): void {
    const results = hwv.selectionManager.getResults();
    if (results.length === 0) {
      this.selectedPart = null;
      return;
    }
    const model = hwv.model;
    const nodeId = results[0].getNodeId();
    const path: string[] = [];
    let parent = model.getNodeParent(nodeId);
    while (parent !== null) {
      const name = model.getNodeName(parent);
      if (name) {
        path.unshift(name);
      }
      parent = model.getNodeParent(parent);
    }
    const children = model.getNodeChildren(nodeId).map((childId) => ({
      nodeId: childId,
      name: model.getNodeName(childId) ?? String(childId),
    }));
    this.selectedPart = {
      nodeId,
      name: model.getNodeName(nodeId) ?? String(nodeId),
      type: Communicator.NodeType[model.getNodeType(nodeId)] ?? String(model.getNodeType(nodeId)),
      path,
      children,
    };
  }

  clearTreeSearch(): void {
    this.treeSearch = '';
  }

  /** Escape in the search box clears the text; other keys stay in the box and never reach viewer shortcuts. */
  onSearchKeyDown(event: KeyboardEvent): void {
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      this.treeSearch = '';
    }
  }

  onSearchKeyUp(event: KeyboardEvent): void {
    event.stopPropagation();
  }

  startSplit(event: PointerEvent): void {
    this.splitting = true;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  moveSplit(event: PointerEvent): void {
    if (!this.splitting) {
      return;
    }
    const layout = (event.currentTarget as HTMLElement).parentElement;
    if (!layout) {
      return;
    }
    const rect = layout.getBoundingClientRect();
    if (this.portrait) {
      const minViewer = 160;
      const minPanel = 120;
      const y = Math.min(Math.max(event.clientY - rect.top, minViewer), rect.height - minPanel - 8);
      this.viewerPercent = (y / rect.height) * 100;
    } else {
      const minPane = 220;
      const x = Math.min(Math.max(event.clientX - rect.left, minPane), rect.width - minPane);
      this.viewerPercent = (x / rect.width) * 100;
    }
  }

  endSplit(event: PointerEvent): void {
    if (!this.splitting) {
      return;
    }
    this.splitting = false;
    const target = event.currentTarget as HTMLElement;
    if (target.hasPointerCapture(event.pointerId)) {
      target.releasePointerCapture(event.pointerId);
    }
  }
}
