// Copyright 2022 The Chromium Authors. All rights reserved.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

import * as i18n from '../../core/i18n/i18n.js';
import * as SDK from '../../core/sdk/sdk.js';
import type * as Protocol from '../../generated/protocol.js';
import * as TreeOutline from '../../ui/components/tree_outline/tree_outline.js';
import * as IconButton from '../../ui/components/icon_button/icon_button.js';
import * as UI from '../../ui/legacy/legacy.js';

import {ElementsPanel} from './ElementsPanel.js';
import layersWidgetStyles from './layersWidget.css.js';

const UIStrings = {
  /**
  * @description Title of a section in the Elements panel that shows the CSS layers
  * present in the context of the currently selected node.
  */
  cssLayersTitle: 'CSS layers',
  /**
  * @description Tooltip for a button that opens the CSS layers present in the current document.
  */
  toggleCSSLayers: 'Toggle CSS Layers view',
};
const str_ = i18n.i18n.registerUIStrings('panels/elements/LayersWidget.ts', UIStrings);
const i18nString = i18n.i18n.getLocalizedString.bind(undefined, str_);

type LayerTreeNode = TreeOutline.TreeOutlineUtils.TreeNode<string>;
interface LayerTree {
  outline: TreeOutline.TreeOutline.TreeOutline<string>;
  byId: Map<string, LayerTreeNode|null>;
  byName: Map<string, LayerTreeNode|null>;
}

interface DeferredReveal {
  node: SDK.DOMModel.DOMNode;
  layerName: string;
  layerId?: string;
}

function selectedElement(): SDK.DOMModel.DOMNode|null {
  return UI.Context.Context.instance().flavor(SDK.DOMModel.DOMNode)?.enclosingElementOrSelf() ?? null;
}

function buildLayerTree(rootLayer: Protocol.CSS.CSSLayerData): LayerTree {
  const byId = new Map<string, LayerTreeNode|null>();
  const byName = new Map<string, LayerTreeNode|null>();
  let localId = 0;

  function makeTreeNode(layer: Protocol.CSS.CSSLayerData, parentPath: string|undefined, isRoot = false): LayerTreeNode {
    let namePath: string|undefined;
    if (isRoot) {
      // The implicit outer layer is not part of a rule's layer path.
      namePath = '';
    } else if (parentPath !== undefined && layer.name) {
      namePath = parentPath ? `${parentPath}.${layer.name}` : layer.name;
    }

    const children =
        [...(layer.subLayers ?? [])].sort((a, b) => a.order - b.order).map(child => makeTreeNode(child, namePath));
    const {layerId} = layer;
    // Keep opaque protocol IDs out of the tree's own keys.
    const id = `layer-${++localId}`;
    const treeNodeData = `${layer.order}: ${SDK.CSSModel.CSSModel.readableLayerName(layer.name)}`;
    const treeNode = children.length ?
        {id, treeNodeData, children: (): Promise<LayerTreeNode[]> => Promise.resolve(children)} :
        {id, treeNodeData};
    if (layerId !== undefined) {
      byId.set(layerId, byId.has(layerId) ? null : treeNode);
    }
    // Do not index an unnamed layer or its descendants by name, or pick among ambiguous paths.
    if (namePath) {
      byName.set(namePath, byName.has(namePath) ? null : treeNode);
    }
    return treeNode;
  }

  const outline = new TreeOutline.TreeOutline.TreeOutline<string>();
  outline.data = {
    defaultRenderer: TreeOutline.TreeOutline.defaultRenderer,
    tree: [makeTreeNode(rootLayer, '', true)],
  };
  return {outline, byId, byName};
}

let layersWidgetInstance: LayersWidget;

export class LayersWidget extends UI.Widget.Widget {
  private cssModel: SDK.CSSModel.CSSModel|null = null;
  private layerTreeComponent?: TreeOutline.TreeOutline.TreeOutline<string>;
  private treeUpdate: Promise<LayerTree|null>|null = null;
  private deferredReveal?: DeferredReveal;

  constructor() {
    super(true);

    this.contentElement.className = 'styles-layers-pane';
    UI.UIUtils.createTextChild(this.contentElement.createChild('div'), i18nString(UIStrings.cssLayersTitle));

    UI.Context.Context.instance().addFlavorChangeListener(SDK.DOMModel.DOMNode, this.update, this);
  }

  private updateModel(cssModel: SDK.CSSModel.CSSModel|null): void {
    if (this.cssModel === cssModel) {
      return;
    }
    if (this.cssModel) {
      this.cssModel.removeEventListener(SDK.CSSModel.Events.StyleSheetChanged, this.update, this);
    }
    this.cssModel = cssModel;
    if (this.cssModel) {
      this.cssModel.addEventListener(SDK.CSSModel.Events.StyleSheetChanged, this.update, this);
    }
  }

  async wasShown(): Promise<void> {
    super.wasShown();
    this.registerCSSFiles([layersWidgetStyles]);
    this.update();
    const deferredReveal = this.deferredReveal;
    this.deferredReveal = undefined;
    if (deferredReveal && deferredReveal.node === selectedElement()) {
      await this.selectLayer(deferredReveal.layerName, deferredReveal.layerId);
    } else {
      await this.treeUpdate;
    }
  }

  willHide(): void {
    this.clearTree();
    this.deferredReveal = undefined;
    this.updateModel(null);
    super.willHide();
  }

  private clearTree(): void {
    this.treeUpdate = null;
    this.layerTreeComponent?.remove();
    this.layerTreeComponent = undefined;
  }

  private update(): void {
    const node = selectedElement();
    if (!this.isShowing()) {
      if (this.deferredReveal?.node !== node) {
        this.deferredReveal = undefined;
      }
      return;
    }

    this.clearTree();
    this.updateModel(node?.domModel().cssModel() ?? null);
    if (!node || !this.cssModel) {
      return;
    }

    const update: Promise<LayerTree|null> = this.cssModel.getRootLayer(node.id).then(async rootLayer => {
      if (this.treeUpdate !== update || !rootLayer) {
        return null;
      }
      // A fresh outline cannot inherit selection or pending focus from a previous snapshot.
      const tree = buildLayerTree(rootLayer);
      this.layerTreeComponent = tree.outline;
      this.contentElement.appendChild(tree.outline);
      await tree.outline.expandRecursively(5);
      return tree;
    });
    this.treeUpdate = update;
  }

  async revealLayer(layerName: string, layerId?: string): Promise<void> {
    if (this.isShowing()) {
      this.update();
    } else {
      const node = selectedElement();
      this.deferredReveal = undefined;
      ElementsPanel.instance().showToolbarPane(this, ButtonProvider.instance().item());
      if (!this.isShowing()) {
        // A toolbar animation can defer opening the pane until its current transition finishes.
        if (node) {
          this.deferredReveal = {node, layerName, layerId};
        }
        return;
      }
      if (node !== selectedElement()) {
        return;
      }
    }
    await this.selectLayer(layerName, layerId);
  }

  private async selectLayer(layerName: string, layerId?: string): Promise<void> {
    const update = this.treeUpdate;
    const tree = await update;
    if (!tree || this.treeUpdate !== update) {
      return;
    }
    const target = layerId === undefined ? tree.byName.get(layerName) : tree.byId.get(layerId);
    if (target) {
      await tree.outline.expandToAndSelectTreeNode(target);
    }
  }

  toggleToolbarPane(toggle: UI.Toolbar.ToolbarToggle): void {
    this.deferredReveal = undefined;
    ElementsPanel.instance().showToolbarPane(this.isShowing() ? null : this, toggle);
  }

  static instance(opts: {forceNew: boolean|null}|undefined = {forceNew: null}): LayersWidget {
    const {forceNew} = opts;
    if (!layersWidgetInstance || forceNew) {
      layersWidgetInstance = new LayersWidget();
    }
    return layersWidgetInstance;
  }
}

let buttonProviderInstance: ButtonProvider;

export class ButtonProvider implements UI.Toolbar.Provider {
  private readonly button: UI.Toolbar.ToolbarToggle;

  private constructor() {
    const layersIcon = new IconButton.Icon.Icon();
    layersIcon.data = {
      iconName: 'ic_layers_16x16',
      color: 'var(--color-text-secondary)',
      width: '13px',
      height: '13px',
    };
    this.button = new UI.Toolbar.ToolbarToggle(i18nString(UIStrings.toggleCSSLayers), '');
    layersIcon.classList.add('toolbar-icon');
    this.button.element.appendChild(layersIcon);
    this.button.setVisible(false);
    this.button.addEventListener(UI.Toolbar.ToolbarButton.Events.Click, this.clicked, this);
    this.button.element.classList.add('monospace');
  }

  static instance(opts: {forceNew: boolean|null} = {forceNew: null}): ButtonProvider {
    const {forceNew} = opts;
    if (!buttonProviderInstance || forceNew) {
      buttonProviderInstance = new ButtonProvider();
    }
    return buttonProviderInstance;
  }

  private clicked(): void {
    LayersWidget.instance().toggleToolbarPane(this.button);
  }

  item(): UI.Toolbar.ToolbarToggle {
    return this.button;
  }
}
