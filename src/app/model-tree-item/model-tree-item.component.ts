import { Component, OnInit, Input, ChangeDetectionStrategy } from '@angular/core';
import { ModelTreeComponent } from '../model-tree/model-tree.component';

export interface NameSegment {
  text: string;
  match: boolean;
}

@Component({
  selector: 'app-model-tree-item',
  templateUrl: './model-tree-item.component.html',
  styleUrls: ['./model-tree-item.component.scss'],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false
})
export class ModelTreeItemComponent implements OnInit {
  @Input() nodeId: Communicator.NodeId | null = null;
  @Input() level = 0;
  @Input() hwv: Communicator.WebViewer | null = null;
  @Input() modelTree: ModelTreeComponent | null = null;

  public nodeName: string | null = null;
  /** Indent per tree level; smaller on narrow panels so names keep room. */
  public indentStep = typeof window !== 'undefined' && window.innerWidth <= 900 ? 10 : 20;
  public children: Communicator.NodeId[] | null = null;
  public isCollapsed = false;
  protected isSelected = false;

  ngOnInit(): void {
    if (this.hwv == null) {
      throw new Error("hwv missing");
    }
    if (this.nodeId == null) {
      throw new Error("nodeId missing");
    }
    switch (this.hwv.model.getNodeType(this.nodeId)) {
      case Communicator.NodeType.Part:
      case Communicator.NodeType.PartInstance:
      case Communicator.NodeType.BodyInstance:
      case Communicator.NodeType.AssemblyNode: {
        this.nodeName = this.hwv.model.getNodeName(this.nodeId);
        this.children = this.hwv.model.getNodeChildren(this.nodeId);
        this.modelTree?.addItem(this.nodeId, this);
        break;
      }
      default:
        break;
    }
  }

  setSelect(newSelect: boolean) {
    this.isSelected = newSelect;
  }

  collapseClick() {
    this.isCollapsed = !this.isCollapsed;
  }

  selectClick() {
    this.hwv?.selectPart(this.isSelected ? null : this.nodeId)
  }

  /** Hidden while a search is active unless this node matches or has a matching descendant. */
  isHiddenBySearch(): boolean {
    if (!this.modelTree || this.nodeId == null) {
      return false;
    }
    return !this.modelTree.isVisible(this.nodeId);
  }

  /** While searching, ancestors of matches are shown expanded. */
  childrenHidden(): boolean {
    if (this.modelTree && this.modelTree.query !== '') {
      return false;
    }
    return this.isCollapsed;
  }

  /** Splits the node name so the matched substring can be highlighted. */
  nameSegments(): NameSegment[] {
    const name = this.nodeName ?? '';
    const query = this.modelTree?.query ?? '';
    if (query === '') {
      return [{ text: name, match: false }];
    }
    const lower = name.toLowerCase();
    const segments: NameSegment[] = [];
    let index = 0;
    for (;;) {
      const found = lower.indexOf(query, index);
      if (found < 0) {
        break;
      }
      if (found > index) {
        segments.push({ text: name.slice(index, found), match: false });
      }
      segments.push({ text: name.slice(found, found + query.length), match: true });
      index = found + query.length;
    }
    if (index < name.length) {
      segments.push({ text: name.slice(index), match: false });
    }
    return segments;
  }

  // Styles
  getCaretClass() {
    const filtering = this.modelTree != null && this.modelTree.query !== '';
    return {
      'caret': this.children != null && this.children.length > 0,
      'caret-down': filtering || !this.isCollapsed,
    }
  }

  getSelectionClass() {
    return {
      'bg-primary': this.isSelected,
      'text-white': this.isSelected,
    }
  }

}
