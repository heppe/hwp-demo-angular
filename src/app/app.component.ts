import { Component, ChangeDetectionStrategy } from '@angular/core';
import { CameraStatus } from '../data/camera-status';

enum Tab {
  home,
  modelStructure
}

@Component({
  selector: 'app-root',
  templateUrl: './app.component.html',
  styleUrls: ['./app.component.scss'],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false
})
export class AppComponent {

  // Model Info
  public modelStructureIsReady = false;
  public cameraStatus: CameraStatus | null = null;
  public hwv: Communicator.WebViewer | null = null;
  public rootNodeId: Communicator.NodeId | null = null;
  // Tab Control
  public currentTab = Tab.home;
  public Tab = Tab;

  // Splitter between the viewer and the side panel
  public viewerPercent = 75;
  public splitting = false;

  // When the WebViewer is ready
  newWebViewer(newHwv: Communicator.WebViewer) {
    this.hwv = newHwv;
    newHwv.setCallbacks({
      sceneReady: () => {
        this.cameraStatus = newHwv.view.getCamera().toJson() as CameraStatus;
      },
      modelStructureReady: () => {
        this.modelStructureIsReady = true;
        this.rootNodeId = newHwv.model.getAbsoluteRootNode();
      },
      camera: () => {
        this.cameraStatus = newHwv.view.getCamera().toJson() as CameraStatus;
      }
    });

    window.onresize = () => {
      newHwv.resizeCanvas();
    };
  }

  // Change tab
  changeTab(newTab: Tab) {
    this.currentTab = newTab;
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
    const minPane = 220;
    const x = Math.min(Math.max(event.clientX - rect.left, minPane), rect.width - minPane);
    this.viewerPercent = (x / rect.width) * 100;
    this.hwv?.resizeCanvas();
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
    this.hwv?.resizeCanvas();
  }
}
