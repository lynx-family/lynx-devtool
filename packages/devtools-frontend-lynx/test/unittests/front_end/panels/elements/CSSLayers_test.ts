// Copyright 2025 The Chromium Authors. All rights reserved.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// Copyright 2026 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

/* eslint-disable rulesdir/no_underscored_properties */

import * as Common from '../../../../../front_end/core/common/common.js';
import * as SDK from '../../../../../front_end/core/sdk/sdk.js';
import * as Protocol from '../../../../../front_end/generated/protocol.js';
import type * as ElementsModule from '../../../../../front_end/panels/elements/elements.js';
import * as RenderCoordinator from '../../../../../front_end/ui/components/render_coordinator/render_coordinator.js';
import type * as UIModule from '../../../../../front_end/ui/legacy/legacy.js';
import {describeWithEnvironment} from '../../helpers/EnvironmentHelpers.js';

const {assert} = chai;

function matchedRule(
    selector: string, name: string, value: string, layers: Protocol.CSS.CSSLayer[]): Protocol.CSS.RuleMatch {
  return {
    matchingSelectors: [0],
    rule: {
      origin: Protocol.CSS.StyleSheetOrigin.Regular,
      selectorList: {text: selector, selectors: [{text: selector}]},
      style: {cssProperties: [{name, value}], shorthandEntries: []},
      layers,
    },
  };
}

function stubNode(id: number): SDK.DOMModel.DOMNode {
  const node = sinon.createStubInstance(SDK.DOMModel.DOMNode) as unknown as SDK.DOMModel.DOMNode;
  node.id = id as Protocol.DOM.NodeId;
  node.parentNode = null;
  return node;
}

function stubCSSModel(): SDK.CSSModel.CSSModel {
  return sinon.createStubInstance(SDK.CSSModel.CSSModel) as unknown as SDK.CSSModel.CSSModel;
}

describeWithEnvironment('CSS cascade layers', () => {
  let Elements: typeof ElementsModule;
  let UI: typeof UIModule;
  let pane: ElementsModule.StylesSidebarPane.StylesSidebarPane;

  before(async () => {
    Elements = await import('../../../../../front_end/panels/elements/elements.js');
    UI = await import('../../../../../front_end/ui/legacy/legacy.js');
    const settings = Common.Settings.Settings.instance();
    settings.moduleSettings.set('colorFormat', settings.createSetting('colorFormat', 'original'));
    settings.moduleSettings.set('textEditorIndent', settings.createSetting('textEditorIndent', '  '));
  });

  beforeEach(() => {
    pane = Elements.StylesSidebarPane.StylesSidebarPane.instance();
  });

  afterEach(() => {
    pane._sectionBlocks = [];
    pane._filterRegex = null;
  });

  it('keeps the inherited header visible when a child layer matches the filter', async () => {
    const node = stubNode(1);
    node.parentNode = stubNode(2);
    const cssModel = stubCSSModel();
    const matched = new SDK.CSSMatchedStyles.CSSMatchedStyles(
        cssModel, node, null, null, [matchedRule('.child', 'background', 'red', [])], [],
        [{matchedCSSRules: [matchedRule('.parent', 'color', 'blue', [{text: 'theme', layerId: 'theme-id'}])]}], []);
    const linkify = sinon.stub(Common.Linkifier.Linkifier, 'linkify').resolves(document.createTextNode('body'));
    try {
      pane._sectionBlocks = await pane._rebuildSectionsForMatchedStyleRules(matched);
    } finally {
      linkify.restore();
    }

    const [direct, inherited, layer] = pane._sectionBlocks;
    assert.lengthOf(inherited.sections, 0);
    assert.include(inherited.titleElement()?.textContent || '', 'Inherited from');
    assert.lengthOf(layer.sections, 1);

    pane._filterRegex = /color/i;
    pane._updateFilter();
    assert.isTrue(direct.sections[0].isHidden());
    assert.isFalse(layer.sections[0].isHidden());
    assert.isFalse(inherited.titleElement()?.classList.contains('hidden'));
    assert.isFalse(layer.titleElement()?.classList.contains('hidden'));

    pane._filterRegex = /display/i;
    pane._updateFilter();
    assert.isTrue(inherited.titleElement()?.classList.contains('hidden'));
    assert.isTrue(layer.titleElement()?.classList.contains('hidden'));

    pane._filterRegex = null;
    pane._updateFilter();
    assert.isFalse(inherited.titleElement()?.classList.contains('hidden'));
    assert.isFalse(layer.titleElement()?.classList.contains('hidden'));
  });

  it('groups anonymous rules by the layer ID rather than the displayed name', async () => {
    const cssModel = stubCSSModel();
    const matched = new SDK.CSSMatchedStyles.CSSMatchedStyles(
        cssModel, stubNode(1), null, null,
        [
          matchedRule('.a', 'width', '100px', [{text: '', layerId: 'anonymous-0'}]),
          matchedRule('.b', 'background-color', 'blue', [{text: '', layerId: 'anonymous-0'}]),
          matchedRule('.a', 'height', '55px', [{text: '', layerId: 'anonymous-1'}]),
        ],
        [], [], []);
    const blocks = await pane._rebuildSectionsForMatchedStyleRules(matched);
    const layers = blocks.filter(block => block.titleElement()?.classList.contains('layer-separator'));
    assert.deepEqual(layers.map(block => block.sections.length), [1, 2]);
    assert.deepEqual(layers.map(block => block.titleElement()?.querySelector('button')?.textContent), [
      '<anonymous>',
      '<anonymous>',
    ]);

    const widget = Elements.LayersWidget.LayersWidget.instance();
    const reveal = sinon.stub(widget, 'revealLayer').resolves();
    try {
      const button = layers[0].titleElement()?.querySelector('button');
      assert.exists(button);
      button?.click();
      sinon.assert.calledOnceWithExactly(reveal, '<anonymous>', 'anonymous-1');
    } finally {
      reveal.restore();
    }
  });

  it('does not link to an anonymous layer when the backend did not identify it', async () => {
    const cssModel = stubCSSModel();
    const matched = new SDK.CSSMatchedStyles.CSSMatchedStyles(
        cssModel, stubNode(1), null, null, [matchedRule('.a', 'width', '100px', [{text: ''}])], [], [], []);
    const blocks = await pane._rebuildSectionsForMatchedStyleRules(matched);
    assert.include(blocks[1].titleElement()?.textContent || '', '<anonymous>');
    assert.isNull(blocks[1].titleElement()?.querySelector('button'));
  });

  it('selects only the requested layer and clears the tree on a failed update', async () => {
    const cssModel = Object.create(SDK.CSSModel.CSSModel.prototype) as SDK.CSSModel.CSSModel;
    const invoke = sinon.stub();
    cssModel._agent = {invoke_getLayersForNode: invoke} as unknown as SDK.CSSModel.CSSModel['_agent'];
    // Avoid registering model listeners without a real SDK target.
    const addListener = sinon.stub(cssModel, 'addEventListener');
    const removeListener = sinon.stub(cssModel, 'removeEventListener');
    invoke.resolves({
      rootLayer: {
        name: 'implicit outer layer',
        order: 3,
        subLayers: [
          {name: '', order: 0, layerId: 'anonymous-0'},
          {name: '', order: 1, layerId: 'anonymous-1'},
          {name: 'theme', order: 2},
        ],
      },
      getError: () => undefined,
    });
    const domModel = sinon.createStubInstance(SDK.DOMModel.DOMModel) as unknown as SDK.DOMModel.DOMModel;
    domModel.cssModel = () => cssModel;
    const node = stubNode(1);
    node.domModel = () => domModel;
    node.enclosingElementOrSelf = () => node;

    const context = UI.Context.Context.instance();
    const flavor = sinon.stub(context, 'flavor').callThrough();
    flavor.withArgs(SDK.DOMModel.DOMNode).returns(node);
    const widget = Elements.LayersWidget.LayersWidget.instance({forceNew: true});
    async function revealAndCheck(layerName: string, label: string, layerId?: string): Promise<void> {
      const selection = new Promise<void>(resolve => {
        widget.contentElement.addEventListener('itemselected', () => resolve(), {once: true});
      });
      await widget.revealLayer(layerName, layerId);
      await selection;
      await RenderCoordinator.RenderCoordinator.RenderCoordinator.instance().done();
      const shadowRoot = widget.contentElement.querySelector('devtools-tree-outline')?.shadowRoot;
      const rows = Array.from(shadowRoot?.querySelectorAll('li.selected') || []);
      assert.lengthOf(rows, 1);
      assert.strictEqual(rows[0].querySelector('[data-node-key]')?.textContent, label);
      assert.strictEqual(shadowRoot?.activeElement, rows[0]);
    }
    try {
      widget.markAsRoot();
      widget.show(document.body);
      await revealAndCheck('<anonymous>', '1: <anonymous>', 'anonymous-1');
      await revealAndCheck('theme', '2: theme');

      invoke.resolves({getError: () => 'Node is not an Element'});
      assert.isNull(await cssModel.getRootLayer(node.id));
      await widget.revealLayer('<anonymous>', 'anonymous-1');
      assert.isNull(widget.contentElement.querySelector('devtools-tree-outline'));
    } finally {
      widget.detach();
      flavor.restore();
      addListener.restore();
      removeListener.restore();
    }
  });
});
