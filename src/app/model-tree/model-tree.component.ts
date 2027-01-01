import { Component, Input, OnInit, OnChanges, OnDestroy, SimpleChanges, ChangeDetectionStrategy } from '@angular/core';
import { ModelTreeItemComponent } from '../model-tree-item/model-tree-item.component';

@Component({
  selector: 'app-model-tree',
  templateUrl: './model-tree.component.html',
  styleUrls: ['./model-tree.component.scss'],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false
})
export class ModelTreeComponent implements OnInit, OnChanges, OnDestroy {
  @Input() hwv: Communicator.WebViewer | null = null;
  /** Raw search text from the panel's search box. */
  @Input() searchText = '';

  public rootNodeId: Communicator.NodeId | null = null;
  /** Debounced, trimmed, lower-cased query. Empty means no filtering. */
  public query = '';
  /** Node ids that stay visible while filtering: matches and their ancestors. */
  public visibleNodes: Set<Communicator.NodeId> | null = null;
  public matchCount = 0;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private itemList: Record<number, ModelTreeItemComponent> = {};

  ngOnInit(): void {
    if (!this.hwv) {
      throw new Error("hwv Missing");
    }
    this.rootNodeId = this.hwv.model.getAbsoluteRootNode();
    this.applySearch(this.searchText);
    this.hwv.setCallbacks({
      // Selection event from the web viewer
      selectionArray: (selectionEvents: Communicator.Event.NodeSelectionEvent[]) => {
        for (const key in this.itemList) {
          this.itemList[key].setSelect(false);
        }
        if (selectionEvents.length > 0) {
          // Select all the child items
          selectionEvents.forEach(event => {
            const nodeId = event.getSelection().getNodeId();
            this.itemList[nodeId!]?.setSelect(true);
          });
        }
      },
    });
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (!changes['searchText'] || !this.hwv || this.rootNodeId === null) {
      return;
    }
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
    }
    // Clearing applies at once; typing is debounced lightly.
    if (this.searchText.trim() === '') {
      this.applySearch('');
      return;
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      this.applySearch(this.searchText);
    }, 100);
  }

  ngOnDestroy(): void {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
    }
  }

  /** Walks every node in the model, including collapsed branches. */
  private applySearch(text: string): void {
    const query = text.trim().toLowerCase();
    this.query = query;
    if (!this.hwv || this.rootNodeId === null || query === '') {
      this.visibleNodes = null;
      this.matchCount = 0;
      return;
    }
    const model = this.hwv.model;
    const visible = new Set<Communicator.NodeId>();
    let matches = 0;
    const visit = (nodeId: Communicator.NodeId): boolean => {
      const name = model.getNodeName(nodeId) ?? '';
      const selfMatch = name.toLowerCase().includes(query);
      if (selfMatch) {
        matches++;
      }
      let descendantMatch = false;
      for (const child of model.getNodeChildren(nodeId)) {
        if (visit(child)) {
          descendantMatch = true;
        }
      }
      if (selfMatch || descendantMatch) {
        visible.add(nodeId);
        return true;
      }
      return false;
    };
    visit(this.rootNodeId);
    this.visibleNodes = visible;
    this.matchCount = matches;
  }

  public isVisible(nodeId: Communicator.NodeId): boolean {
    return this.visibleNodes === null || this.visibleNodes.has(nodeId);
  }

  // Managing child list
  public addItem(nodeId: Communicator.NodeId, component: ModelTreeItemComponent) {
    this.itemList[nodeId] = component;
  }
}
