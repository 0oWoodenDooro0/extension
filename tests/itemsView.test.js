import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  initItemsView,
  refreshItemsView,
  refreshTagFilterBar,
  refreshActorFilterOptions,
  reconcileActiveTagFilters,
  toggleFilter,
  renderItemElement,
  revealItem,
  getActiveFilters,
  resetFilters
} from '../sidebar/itemsView.js';
import { createCollectionListViewport } from '../sidebar/collectionListViewport.js';
import { initAddItemView, showAddItemView } from '../sidebar/addItemView.js';
import { collectionStore, MemoryStorageAdapter } from '../sidebar/store.js';
import { identifierRuleStore } from '../identifierRuleStore.js';
import { tabAdapter } from '../tabAdapter.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const sidebarHtml = fs.readFileSync(path.resolve(__dirname, '../sidebar/sidebar.html'), 'utf8');

function createMockDocument() {
  const elementRegistry = new Map();
  const docListeners = new Map();

  function createElement(tagName) {
    const classes = new Set();
    const children = [];
    const childNodes = [];
    const listeners = new Map();
    let _text = '';
    let _parentElement = null;
    let _id = '';

    const el = {
      tagName: tagName.toUpperCase(),
      style: {},
      dataset: {},
      get id() {
        return _id;
      },
      set id(val) {
        _id = String(val);
        if (_id) {
          elementRegistry.set(_id, el);
        }
      },
      get parentElement() {
        return _parentElement;
      },
      set parentElement(val) {
        _parentElement = val;
      },
      get parentNode() {
        return _parentElement;
      },
      set parentNode(val) {
        _parentElement = val;
      },
      get className() {
        return Array.from(classes).join(' ');
      },
      set className(val) {
        classes.clear();
        if (val) {
          val.split(/\s+/).filter(Boolean).forEach(c => classes.add(c));
        }
      },
      classList: {
        add: (...names) => names.forEach(n => classes.add(n)),
        remove: (...names) => names.forEach(n => classes.delete(n)),
        contains: (name) => classes.has(name)
      },
      get innerText() {
        return _text || childNodes.map(n => n.textContent || n.innerText || '').join('');
      },
      set innerText(val) {
        _text = String(val);
        childNodes.length = 0;
        children.length = 0;
      },
      get textContent() {
        return _text || childNodes.map(n => n.textContent || n.innerText || '').join('');
      },
      set textContent(val) {
        _text = String(val);
        childNodes.length = 0;
        children.length = 0;
      },
      get innerHTML() {
        return childNodes.map(n => n.textContent || '').join('');
      },
      set innerHTML(val) {
        _text = '';
        childNodes.length = 0;
        children.length = 0;
      },
      get children() {
        return children;
      },
      get childNodes() {
        return childNodes;
      },
      appendChild(child) {
        if (!child) return child;
        if (child.nodeType === 11) { // DocumentFragment
          const fragChildren = [...child.childNodes];
          for (const fc of fragChildren) {
            el.appendChild(fc);
          }
          child.childNodes.length = 0;
          child.children.length = 0;
          return child;
        }
        child.parentElement = el;
        child.parentNode = el;
        childNodes.push(child);
        if (child.nodeType === 1) {
          children.push(child);
        }
        return child;
      },
      insertBefore(newNode, refNode) {
        if (!refNode) return el.appendChild(newNode);
        newNode.parentElement = el;
        newNode.parentNode = el;
        const cnIdx = childNodes.indexOf(refNode);
        if (cnIdx === -1) childNodes.push(newNode);
        else childNodes.splice(cnIdx, 0, newNode);
        if (newNode.nodeType === 1) {
          const cIdx = children.indexOf(refNode);
          if (cIdx === -1) children.push(newNode);
          else children.splice(cIdx, 0, newNode);
        }
        return newNode;
      },
      removeChild(child) {
        const cnIdx = childNodes.indexOf(child);
        if (cnIdx !== -1) childNodes.splice(cnIdx, 1);
        const cIdx = children.indexOf(child);
        if (cIdx !== -1) children.splice(cIdx, 1);
        child.parentElement = null;
        child.parentNode = null;
        return child;
      },
      scrollIntoView() {},
      addEventListener(type, handler) {
        if (!listeners.has(type)) {
          listeners.set(type, []);
        }
        listeners.get(type).push(handler);
      },
      removeEventListener(type, handler) {
        if (listeners.has(type)) {
          listeners.set(type, listeners.get(type).filter(h => h !== handler));
        }
      },
      dispatchEvent(event) {
        if (!event.target) event.target = el;
        event.currentTarget = el;
        const handlers = [...(listeners.get(event.type) || [])];
        for (const handler of handlers) {
          handler.call(el, event);
        }
        if (!event.propagationStopped) {
          if (_parentElement && typeof _parentElement.dispatchEvent === 'function') {
            _parentElement.dispatchEvent(event);
          } else if (doc && typeof doc.dispatchEvent === 'function') {
            doc.dispatchEvent(event);
          }
        }
        return !event.defaultPrevented;
      },
      focus() {
        doc.activeElement = el;
      },
      blur() {
        if (doc.activeElement === el) {
          doc.activeElement = null;
        }
      },
      click() {
        let propagationStopped = false;
        let defaultPrevented = false;
        const event = {
          type: 'click',
          target: el,
          currentTarget: el,
          get propagationStopped() {
            return propagationStopped;
          },
          get defaultPrevented() {
            return defaultPrevented;
          },
          stopPropagation() {
            propagationStopped = true;
          },
          preventDefault() {
            defaultPrevented = true;
          }
        };
        this.dispatchEvent(event);
        return event;
      },
      closest(selector) {
        let current = el;
        while (current) {
          if (current.nodeType === 1 && matches(current, selector)) {
            return current;
          }
          current = current.parentElement;
        }
        return null;
      },
      querySelector(selector) {
        return this.querySelectorAll(selector)[0] || null;
      },
      querySelectorAll(selector) {
        const results = [];
        function walk(node) {
          for (const child of node.children) {
            if (matches(child, selector)) {
              results.push(child);
            }
            walk(child);
          }
        }
        walk(el);
        return results;
      },
      nodeType: 1
    };
    return el;
  }

  function createTextNode(text) {
    return {
      nodeType: 3,
      nodeValue: String(text),
      textContent: String(text)
    };
  }

  function createDocumentFragment() {
    const children = [];
    const childNodes = [];
    return {
      nodeType: 11,
      children,
      childNodes,
      appendChild(child) {
        if (!child) return child;
        childNodes.push(child);
        if (child.nodeType === 1) {
          children.push(child);
        }
        return child;
      }
    };
  }

  function getElementById(id) {
    return elementRegistry.get(id) || null;
  }

  function matches(node, selector) {
    if (selector.startsWith('.')) {
      const cls = selector.slice(1);
      return node.classList.contains(cls);
    }
    if (selector.startsWith('#')) {
      return node.id === selector.slice(1);
    }
    return node.tagName.toLowerCase() === selector.toLowerCase();
  }

  const doc = {
    activeElement: null,
    createElement,
    createTextNode,
    createDocumentFragment,
    getElementById,
    addEventListener(type, handler) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(handler);
    },
    removeEventListener(type, handler) {
      if (docListeners.has(type)) {
        docListeners.set(type, docListeners.get(type).filter(h => h !== handler));
      }
    },
    dispatchEvent(event) {
      event.currentTarget = doc;
      const handlers = [...(docListeners.get(event.type) || [])];
      for (const handler of handlers) {
        handler.call(doc, event);
      }
      return !event.defaultPrevented;
    }
  };

  return doc;
}

describe('Collection Item Card Tag Rendering (Ticket #14)', () => {
  let originalDocument;

  beforeEach(() => {
    originalDocument = globalThis.document;
    globalThis.document = createMockDocument();
  });

  afterEach(() => {
    globalThis.document = originalDocument;
  });

  describe('Tag Formatting & Subsetting', () => {
    it('renders up to the first 3 assigned tags with # prefix', () => {
      const item = {
        id: 'item-1',
        title: 'Multi Tag Item',
        url: 'https://example.com/item',
        tags: ['Frontend', 'JavaScript', 'CSS', 'Design', 'Web']
      };

      const card = renderItemElement(item);
      assert.ok(card, 'Card element should be created');

      const tagsContainer = card.querySelector('.item-tags');
      assert.ok(tagsContainer, 'Tag container with class .item-tags should exist');
      assert.strictEqual(tagsContainer.classList.contains('item-tags'), true);

      const tagSpans = tagsContainer.querySelectorAll('.item-tag');
      assert.strictEqual(tagSpans.length, 3, 'Should render at most 3 tags');
      assert.strictEqual(tagSpans[0].innerText, '#Frontend');
      assert.strictEqual(tagSpans[1].innerText, '#JavaScript');
      assert.strictEqual(tagSpans[2].innerText, '#CSS');
      assert.strictEqual(tagsContainer.textContent, '#Frontend #JavaScript #CSS');
    });

    it('renders single tag with # prefix when item has only 1 tag', () => {
      const item = {
        id: 'item-2',
        title: 'Single Tag Item',
        url: 'https://example.com/item-2',
        tags: ['SoloTag']
      };

      const card = renderItemElement(item);
      const tagsContainer = card.querySelector('.item-tags');
      assert.ok(tagsContainer, 'Tag container should exist');

      const tagSpans = tagsContainer.querySelectorAll('.item-tag');
      assert.strictEqual(tagSpans.length, 1);
      assert.strictEqual(tagSpans[0].innerText, '#SoloTag');
      assert.strictEqual(tagsContainer.textContent, '#SoloTag');
    });

    it('preserves existing # prefix if tag already begins with #', () => {
      const item = {
        id: 'item-hash',
        title: 'Pre-hashed Tag',
        url: 'https://example.com/hash',
        tags: ['#AlreadyHashed']
      };

      const card = renderItemElement(item);
      const tagsContainer = card.querySelector('.item-tags');
      const tagSpans = tagsContainer.querySelectorAll('.item-tag');
      assert.strictEqual(tagSpans[0].innerText, '#AlreadyHashed');
    });
  });

  describe('Untagged Items (No Container or Placeholder)', () => {
    it('does not render any tag container when item.tags is empty array', () => {
      const item = {
        id: 'item-untagged-empty',
        title: 'Untagged Item',
        url: 'https://example.com/untagged',
        tags: []
      };

      const card = renderItemElement(item);
      const tagsContainer = card.querySelector('.item-tags');
      assert.strictEqual(tagsContainer, null, 'No .item-tags container should be rendered');
      assert.strictEqual(card.querySelectorAll('.item-tag').length, 0);
    });

    it('does not render any tag container when item.tags is undefined or null', () => {
      const itemUndefined = {
        id: 'item-undefined-tags',
        title: 'Item without tags property',
        url: 'https://example.com/notags'
      };
      const cardUndefined = renderItemElement(itemUndefined);
      assert.strictEqual(cardUndefined.querySelector('.item-tags'), null);

      const itemNull = {
        id: 'item-null-tags',
        title: 'Item with null tags',
        url: 'https://example.com/nulltags',
        tags: null
      };
      const cardNull = renderItemElement(itemNull);
      assert.strictEqual(cardNull.querySelector('.item-tags'), null);
    });
  });

  describe('Card DOM Hierarchy', () => {
    it('places Tag line below Actor element when item has Actors', () => {
      const item = {
        id: 'item-hierarchy-with-actors',
        title: 'Hierarchy Test With Actors',
        url: 'https://example.com/hier-actors',
        actors: ['Alice', 'Bob'],
        tags: ['Alpha', 'Beta']
      };

      const card = renderItemElement(item);
      const textContainer = card.children.find(child => child.tagName === 'DIV');
      assert.ok(textContainer, 'Text container div should exist');

      const childClasses = textContainer.children.map(child => child.className);
      assert.deepStrictEqual(childClasses, ['item-title', 'item-actor', 'item-tags']);
    });

    it('places Tag line directly below Title when item has no Actors', () => {
      const item = {
        id: 'item-hierarchy-no-actors',
        title: 'Hierarchy Test Without Actors',
        url: 'https://example.com/hier-no-actors',
        actors: [],
        tags: ['Alpha', 'Beta']
      };

      const card = renderItemElement(item);
      const textContainer = card.children.find(child => child.tagName === 'DIV');
      assert.ok(textContainer, 'Text container div should exist');

      const childClasses = textContainer.children.map(child => child.className);
      assert.deepStrictEqual(childClasses, ['item-title', 'item-tags']);
    });
  });

  describe('Single-Line Ellipsis CSS Styles (sidebar/sidebar.html)', () => {
    it('defines .item-tags styles with single-line ellipsis, small font size, and muted color in sidebar.html', () => {
      const ruleMatch = sidebarHtml.match(/(?:^|[,\s}])([^{}]*\.item-tags[^{]*)\{([^}]+)\}/);
      assert.ok(ruleMatch, 'CSS rule for .item-tags should exist in sidebar.html');

      const ruleBody = ruleMatch[2];
      assert.match(ruleBody, /white-space\s*:\s*nowrap/i, 'Must have white-space: nowrap');
      assert.match(ruleBody, /overflow\s*:\s*hidden/i, 'Must have overflow: hidden');
      assert.match(ruleBody, /text-overflow\s*:\s*ellipsis/i, 'Must have text-overflow: ellipsis');
      assert.match(ruleBody, /font-size\s*:\s*0\.85em/i, 'Must have font-size: 0.85em');
      assert.match(ruleBody, /color\s*:\s*(var\(--md-sys-color-on-surface-variant\)|#a6adc8|#666|#777)/i, 'Must have muted secondary color token');
    });
  });
});

describe('Collection Item Card Tag Click-to-Filter & Event Isolation (Ticket #15)', () => {
  let originalDocument;

  beforeEach(() => {
    originalDocument = globalThis.document;
    globalThis.document = createMockDocument();
    resetFilters();
  });

  afterEach(() => {
    globalThis.document = originalDocument;
    resetFilters();
  });

  describe('Tag Click Callback & Filtering (Delegated via CollectionListViewport)', () => {
    it('invokes custom onTagClick callback with clean tag name and event when an .item-tag is clicked', () => {
      const item = {
        id: 'item-click-1',
        title: 'Clickable Tag Item',
        url: 'https://example.com/click-1',
        tags: ['Frontend']
      };

      const calls = [];
      const container = globalThis.document.createElement('ul');
      const viewport = createCollectionListViewport({
        container,
        doc: globalThis.document,
        onTagClick: (tag, event) => {
          calls.push({ tag, event });
        }
      });
      viewport.setItems([item]);

      const tagSpan = container.querySelector('.item-tag');
      assert.ok(tagSpan, 'Tag span should exist');

      const clickEvent = tagSpan.click();
      assert.strictEqual(calls.length, 1, 'onTagClick should be called once');
      assert.strictEqual(calls[0].tag, 'Frontend');
      assert.strictEqual(calls[0].event, clickEvent);
      viewport.destroy();
    });

    it('invokes onTagClick for each specific tag among multiple rendered tags', () => {
      const item = {
        id: 'item-multi-click',
        title: 'Multi Tag Click Item',
        url: 'https://example.com/multi',
        tags: ['Frontend', 'JavaScript', 'CSS']
      };

      const calls = [];
      const container = globalThis.document.createElement('ul');
      const viewport = createCollectionListViewport({
        container,
        doc: globalThis.document,
        onTagClick: (tag) => calls.push(tag)
      });
      viewport.setItems([item]);

      const tagSpans = container.querySelectorAll('.item-tag');
      assert.strictEqual(tagSpans.length, 3);

      tagSpans[0].click();
      assert.deepStrictEqual(calls, ['Frontend']);

      tagSpans[1].click();
      assert.deepStrictEqual(calls, ['Frontend', 'JavaScript']);

      tagSpans[2].click();
      assert.deepStrictEqual(calls, ['Frontend', 'JavaScript', 'CSS']);
      viewport.destroy();
    });

    it('preserves exact tag identity when tag already begins with #', () => {
      const item = {
        id: 'item-hash-click',
        title: 'Pre-hashed Click Item',
        url: 'https://example.com/hash-click',
        tags: ['#PreHashed']
      };

      let clickedTag = null;
      const container = globalThis.document.createElement('ul');
      const viewport = createCollectionListViewport({
        container,
        doc: globalThis.document,
        onTagClick: (tag) => {
          clickedTag = tag;
        }
      });
      viewport.setItems([item]);

      const tagSpan = container.querySelector('.item-tag');
      tagSpan.click();
      assert.strictEqual(clickedTag, '#PreHashed');
      viewport.destroy();
    });

    it('invokes toggleFilter and updates active tag filters when clicking a Tag chip in initialized itemsView', async () => {
      const originalAdapter = collectionStore.adapter;
      const itemList = globalThis.document.createElement('ul');
      itemList.id = 'itemList';

      try {
        collectionStore.adapter = new MemoryStorageAdapter();
        await collectionStore.importData({
          items: [{
            id: 'item-toggle-default',
            title: 'Default Toggle Item',
            url: 'https://example.com/toggle-default',
            tags: ['WebDev'],
            addDate: 1000
          }],
          tags: ['WebDev']
        });

        initItemsView({});
        refreshItemsView();

        const tagSpan = itemList.querySelector('.item-tag');
        assert.ok(tagSpan, 'Tag span should be rendered in itemList');

        assert.deepStrictEqual(getActiveFilters(), []);
        tagSpan.click();
        assert.deepStrictEqual(getActiveFilters(), ['WebDev']);

        // Clicking again toggles off (re-query tagSpan since list re-rendered)
        itemList.querySelector('.item-tag').click();
        assert.deepStrictEqual(getActiveFilters(), []);
      } finally {
        collectionStore.adapter = originalAdapter;
      }
    });
  });

  describe('Event Isolation & Propagation Control', () => {
    it('calls stopPropagation() on the click event when clicking an .item-tag inside CollectionListViewport', () => {
      const item = {
        id: 'item-stop-prop',
        title: 'Stop Propagation Item',
        url: 'https://example.com/stop-prop',
        tags: ['Isolation']
      };

      const container = globalThis.document.createElement('ul');
      const viewport = createCollectionListViewport({
        container,
        doc: globalThis.document,
        onTagClick: () => {}
      });
      viewport.setItems([item]);

      const tagSpan = container.querySelector('.item-tag');
      const clickEvent = tagSpan.click();
      assert.strictEqual(clickEvent.propagationStopped, true, 'propagationStopped must be true');
      viewport.destroy();
    });

    it('does NOT trigger onItemClick when clicking an .item-tag inside CollectionListViewport', () => {
      const item = {
        id: 'item-card-isolation',
        title: 'Card Isolation Test',
        url: 'https://example.com/card-isolation',
        tags: ['IsolatedTag']
      };

      let itemClickInvoked = false;
      let tagClickInvoked = false;

      const container = globalThis.document.createElement('ul');
      const viewport = createCollectionListViewport({
        container,
        doc: globalThis.document,
        onItemClick: () => {
          itemClickInvoked = true;
        },
        onTagClick: () => {
          tagClickInvoked = true;
        }
      });
      viewport.setItems([item]);

      const tagSpan = container.querySelector('.item-tag');
      tagSpan.click();

      assert.strictEqual(tagClickInvoked, true, 'Tag click callback should be invoked');
      assert.strictEqual(itemClickInvoked, false, 'Card click callback MUST NOT be invoked');
      viewport.destroy();
    });

    it('allows click event to bubble to card when clicking non-tag elements (title, actor, image, card root)', () => {
      const item = {
        id: 'item-non-tag',
        title: 'Non Tag Elements Test',
        url: 'https://example.com/non-tag',
        actors: ['Alice', 'Bob'],
        imageUrl: 'https://example.com/cover.png',
        tags: ['SampleTag']
      };

      const clickedUrls = [];
      const container = globalThis.document.createElement('ul');
      const viewport = createCollectionListViewport({
        container,
        doc: globalThis.document,
        onItemClick: (clickedItem) => {
          clickedUrls.push(clickedItem.url);
        }
      });
      viewport.setItems([item]);

      const card = container.children[0];
      const titleSpan = card.querySelector('.item-title');
      const actorSpan = card.querySelector('.item-actor');
      const imageEl = card.querySelector('.item-image');
      const tagsContainer = card.querySelector('.item-tags');

      // 1. Click title
      titleSpan.click();
      assert.strictEqual(clickedUrls.length, 1);
      assert.strictEqual(clickedUrls[0], item.url);

      // 2. Click actor
      actorSpan.click();
      assert.strictEqual(clickedUrls.length, 2);
      assert.strictEqual(clickedUrls[1], item.url);

      // 3. Click image
      imageEl.click();
      assert.strictEqual(clickedUrls.length, 3);
      assert.strictEqual(clickedUrls[2], item.url);

      // 4. Click tags container outside tag span (whitespace)
      tagsContainer.click();
      assert.strictEqual(clickedUrls.length, 4);
      assert.strictEqual(clickedUrls[3], item.url);

      // 5. Click card root directly
      card.click();
      assert.strictEqual(clickedUrls.length, 5);
      assert.strictEqual(clickedUrls[4], item.url);
      viewport.destroy();
    });

    it('prevents tabAdapter.openAdjacent in list container delegation when clicking .item-tag', async () => {
      const doc = globalThis.document;
      const itemList = doc.createElement('ul');
      itemList.id = 'itemList';

      const openedTabs = [];
      const originalOpenAdjacent = tabAdapter.openAdjacent;
      const originalAdapter = collectionStore.adapter;
      tabAdapter.openAdjacent = async (url) => {
        openedTabs.push(url);
      };

      try {
        const item = {
          id: 'item-delegation',
          title: 'Delegation Test Item',
          url: 'https://example.com/delegation-item',
          tags: ['DelegatedTag'],
          addDate: 1000
        };
        collectionStore.adapter = new MemoryStorageAdapter();
        await collectionStore.importData({ items: [item], tags: ['DelegatedTag'] });

        initItemsView({});
        refreshItemsView();

        const tagSpan = itemList.querySelector('.item-tag');
        // Clicking tag must NOT open tab
        tagSpan.click();
        assert.strictEqual(openedTabs.length, 0, 'Tag click must not trigger tabAdapter.openAdjacent');

        // Clicking title MUST open tab
        const titleSpan = itemList.querySelector('.item-title');
        titleSpan.click();
        assert.strictEqual(openedTabs.length, 1, 'Title click must trigger tabAdapter.openAdjacent');
        assert.strictEqual(openedTabs[0], item.url);
      } finally {
        tabAdapter.openAdjacent = originalOpenAdjacent;
        collectionStore.adapter = originalAdapter;
      }
    });
  });

  describe('Interactive Tag CSS Styles (sidebar/sidebar.html)', () => {
    it('defines cursor: pointer for .item-tag in sidebar.html', () => {
      const tagRuleMatch = sidebarHtml.match(/(?:^|[,\s}])([^{}]*\.item-tag\b[^{]*)\{([^}]+)\}/);
      assert.ok(tagRuleMatch, 'CSS rule for .item-tag should exist in sidebar.html');
      assert.match(tagRuleMatch[2], /cursor\s*:\s*pointer/i, 'Must have cursor: pointer');
    });

    it('defines hover styling for .item-tag:hover in sidebar.html', () => {
      const hoverRuleMatch = sidebarHtml.match(/(?:^|[,\s}])([^{}]*\.item-tag:hover[^{]*)\{([^}]+)\}/);
      assert.ok(hoverRuleMatch, 'CSS rule for .item-tag:hover should exist in sidebar.html');
      assert.match(hoverRuleMatch[2], /text-decoration\s*:\s*underline/i, 'Must have text-decoration: underline');
    });
  });

  describe('Add/Edit Item View Identifier & Duplicate Warning (Ticket #19)', () => {
    let mockDoc;
    let originalDoc;
    let formElements;
    let adapter;

    function setupForm(doc) {
      const ids = [
        'itemTitleInput', 'itemUrlInput', 'itemIdentifierInput', 'identifierWarning',
        'itemImageUrlInput', 'fetchImageButton', 'imagePreviewContainer', 'imagePreview',
        'imagePreviewStatus', 'itemActorInput', 'addActorButton', 'selectedActorsContainer',
        'actorSuggestions', 'existingTagsContainer', 'saveItemButton', 'cancelButton',
        'deleteItemButton'
      ];
      const elements = {};
      for (const id of ids) {
        const tag = id.includes('Button') ? 'button' : id.includes('Input') ? 'input' : 'div';
        const el = doc.createElement(tag);
        el.id = id;
        el.value = '';
        elements[id] = el;
      }
      return elements;
    }

    beforeEach(async () => {
      originalDoc = globalThis.document;
      mockDoc = createMockDocument();
      globalThis.document = mockDoc;
      formElements = setupForm(mockDoc);

      adapter = new MemoryStorageAdapter();
      collectionStore.adapter = adapter;
      collectionStore.items = [];
      collectionStore.tags = [];
      await collectionStore.load();
    });

    afterEach(() => {
      globalThis.document = originalDoc;
    });

    it('pre-fills identifier input in edit mode and does not trigger duplicate warning against itself', async () => {
      const item = await collectionStore.saveItem({
        title: 'Original Item',
        url: 'https://example.com/item1',
        identifier: 'BOOK-001'
      });

      initAddItemView({});
      showAddItemView(item.id);

      assert.strictEqual(formElements.itemIdentifierInput.value, 'BOOK-001');
      assert.strictEqual(formElements.identifierWarning.style.display, 'none');
    });

    it('renders soft warning containing conflicting item title when entered identifier matches another item', async () => {
      await collectionStore.saveItem({
        title: 'Conflicting Book',
        url: 'https://example.com/conflict',
        identifier: 'BOOK-999'
      });

      initAddItemView({});
      showAddItemView(null);

      formElements.itemIdentifierInput.value = '  book-999  ';
      formElements.itemIdentifierInput.dispatchEvent({ type: 'input' });

      assert.strictEqual(formElements.identifierWarning.style.display, 'block');
      assert.match(formElements.identifierWarning.textContent, /Conflicting Book/);
    });

    it('renders a clickable inspect link for conflicting duplicate item and clicking it inspects/edits conflicting item', async () => {
      await collectionStore.saveItem({
        title: 'Original Existing Book',
        url: 'https://example.com/existing-book',
        identifier: 'BOOK-DUPE'
      });

      initAddItemView({});
      showAddItemView(null);

      formElements.itemTitleInput.value = 'New Item Attempt';
      formElements.itemIdentifierInput.value = 'BOOK-DUPE';
      formElements.itemIdentifierInput.dispatchEvent({ type: 'input' });

      assert.strictEqual(formElements.identifierWarning.style.display, 'block');
      const inspectLink = formElements.identifierWarning.querySelector('#inspectDuplicateLink');
      assert.ok(inspectLink, 'Should render #inspectDuplicateLink');
      assert.match(inspectLink.textContent, /Original Existing Book/);

      // Clicking inspect link loads conflicting item into view
      inspectLink.click();

      assert.strictEqual(formElements.itemTitleInput.value, 'Original Existing Book');
      assert.strictEqual(formElements.itemUrlInput.value, 'https://example.com/existing-book');
      assert.strictEqual(formElements.itemIdentifierInput.value, 'BOOK-DUPE');
      assert.strictEqual(formElements.identifierWarning.style.display, 'none');
    });

    it('clears warning when input becomes unique or empty', async () => {
      await collectionStore.saveItem({
        title: 'Existing Book',
        url: 'https://example.com/existing',
        identifier: 'BOOK-999'
      });

      initAddItemView({});
      showAddItemView(null);

      // Trigger conflict
      formElements.itemIdentifierInput.value = 'BOOK-999';
      formElements.itemIdentifierInput.dispatchEvent({ type: 'input' });
      assert.strictEqual(formElements.identifierWarning.style.display, 'block');

      // Change to unique
      formElements.itemIdentifierInput.value = 'BOOK-1000';
      formElements.itemIdentifierInput.dispatchEvent({ type: 'input' });
      assert.strictEqual(formElements.identifierWarning.style.display, 'none');
      assert.strictEqual(formElements.identifierWarning.textContent, '');

      // Change to empty
      formElements.itemIdentifierInput.value = '   ';
      formElements.itemIdentifierInput.dispatchEvent({ type: 'input' });
      assert.strictEqual(formElements.identifierWarning.style.display, 'none');
    });

    it('allows saving successfully even with active duplicate warning without disabling save button', async () => {
      await collectionStore.saveItem({
        title: 'First Item',
        url: 'https://example.com/first',
        identifier: 'SHARED-ID'
      });

      let saved = false;
      initAddItemView({
        onSave: () => { saved = true; }
      });
      showAddItemView(null);

      formElements.itemTitleInput.value = 'Second Item';
      formElements.itemUrlInput.value = 'https://example.com/second';
      formElements.itemIdentifierInput.value = 'SHARED-ID';
      formElements.itemIdentifierInput.dispatchEvent({ type: 'input' });

      // Soft warning is active
      assert.strictEqual(formElements.identifierWarning.style.display, 'block');
      // Save button remains enabled
      assert.notStrictEqual(formElements.saveItemButton.disabled, true);

      // Clicking save proceeds normally
      formElements.saveItemButton.click();
      await new Promise(resolve => setTimeout(resolve, 10));
      assert.strictEqual(saved, true);

      const items = collectionStore.getItems();
      assert.strictEqual(items.length, 2);
      const secondItem = items.find(i => i.title === 'Second Item');
      assert.ok(secondItem);
      assert.strictEqual(secondItem.identifier, 'SHARED-ID');
    });

    it('auto-populates identifier input when matching URL is entered into itemUrlInput', async () => {
      await identifierRuleStore.saveRule({
        name: 'GitHub Issues',
        urlPattern: 'github.com',
        extractionRegex: 'issues/(\\d+)'
      });

      initAddItemView({});
      showAddItemView(null);

      formElements.itemUrlInput.value = 'https://github.com/0oWoodenDooro0/extension/issues/20';
      formElements.itemUrlInput.dispatchEvent({ type: 'input' });

      assert.strictEqual(formElements.itemIdentifierInput.value, '20');
      assert.strictEqual(formElements.identifierWarning.style.display, 'none');
    });

    it('auto-populates identifier input from active tab URL when opening Add Item view', async () => {
      await identifierRuleStore.saveRule({
        name: 'Jira Tickets',
        urlPattern: 'jira.atlassian.com',
        extractionRegex: 'browse/([A-Z]+-\\d+)'
      });

      const originalGetActiveTab = tabAdapter.getActiveTab;
      tabAdapter.getActiveTab = async () => ({
        id: 77,
        title: 'Issue EXT-42',
        url: 'https://jira.atlassian.com/browse/EXT-42'
      });

      try {
        initAddItemView({});
        showAddItemView(null);

        // Allow microtask resolution for tabAdapter.getActiveTab()
        await new Promise(resolve => setTimeout(resolve, 10));

        assert.strictEqual(formElements.itemIdentifierInput.value, 'EXT-42');
        assert.strictEqual(formElements.identifierWarning.style.display, 'none');
      } finally {
        tabAdapter.getActiveTab = originalGetActiveTab;
      }
    });

    it('auto-populates identifier and immediately triggers duplicate warning if conflicting item exists', async () => {
      await collectionStore.saveItem({
        title: 'Existing Conflict Item',
        url: 'https://other.com/conflict',
        identifier: 'CONFLICT-88'
      });
      await identifierRuleStore.saveRule({
        name: 'Conflict Rule',
        urlPattern: 'example.com',
        extractionRegex: 'token-([A-Z0-9-]+)'
      });

      initAddItemView({});
      showAddItemView(null);

      formElements.itemUrlInput.value = 'https://example.com/token-CONFLICT-88';
      formElements.itemUrlInput.dispatchEvent({ type: 'input' });

      assert.strictEqual(formElements.itemIdentifierInput.value, 'CONFLICT-88');
      assert.strictEqual(formElements.identifierWarning.style.display, 'block');
      assert.match(formElements.identifierWarning.textContent, /Existing Conflict Item/);
    });

    it('does not overwrite manually edited identifier when changing URL', async () => {
      await identifierRuleStore.saveRule({
        name: 'GitHub Issues',
        urlPattern: 'github.com',
        extractionRegex: 'issues/(\\d+)'
      });

      initAddItemView({});
      showAddItemView(null);

      // User manually enters a custom identifier first
      formElements.itemIdentifierInput.value = 'MANUAL-CUSTOM-ID';
      formElements.itemIdentifierInput.dispatchEvent({ type: 'input' });

      // User enters URL matching a rule
      formElements.itemUrlInput.value = 'https://github.com/foo/bar/issues/99';
      formElements.itemUrlInput.dispatchEvent({ type: 'input' });

      // Must preserve the user's manual input
      assert.strictEqual(formElements.itemIdentifierInput.value, 'MANUAL-CUSTOM-ID');
    });

    it('defines itemIdentifierInput, identifierWarning, and CSS warning styling in sidebar.html', () => {
      assert.match(sidebarHtml, /id="itemIdentifierInput"/, 'sidebar.html must contain #itemIdentifierInput');
      assert.match(sidebarHtml, /id="identifierWarning"/, 'sidebar.html must contain #identifierWarning');

      const warningCssMatch = sidebarHtml.match(/(?:^|[,\s}])([^{}]*\.identifier-warning\b[^{]*)\{([^}]+)\}/);
      assert.ok(warningCssMatch, 'CSS rule for .identifier-warning should exist in sidebar.html');
      assert.match(warningCssMatch[2], /color\s*:/i, 'Must define color in .identifier-warning');
      assert.match(warningCssMatch[2], /background-color\s*:/i, 'Must define background-color in .identifier-warning');
    });
  });
});

describe('Sidebar Search & Actor Filter Clear/Escape Parity', () => {
  let originalDocument;
  let mockDoc;
  let elements;

  function setupSidebarFilters(doc) {
    const specs = [
      ['itemList', 'ul'],
      ['itemSearchInput', 'input'],
      ['clearSearchButton', 'button'],
      ['tagFilterContainer', 'div'],
      ['actorFilterInput', 'input'],
      ['clearActorFilterButton', 'button'],
      ['actorFilterDatalist', 'datalist'],
      ['addActorFilterButton', 'button'],
      ['selectedActorFiltersContainer', 'div'],
      ['randomButton', 'button'],
      ['openAllButton', 'button']
    ];
    const map = {};
    for (const [id, tag] of specs) {
      const el = doc.createElement(tag);
      el.id = id;
      if (tag === 'input') {
        el.value = '';
      }
      map[id] = el;
    }
    return map;
  }

  function createKeydownEvent(key, { isComposing = false } = {}) {
    let defaultPrevented = false;
    return {
      type: 'keydown',
      key,
      isComposing,
      get defaultPrevented() {
        return defaultPrevented;
      },
      preventDefault() {
        defaultPrevented = true;
      }
    };
  }

  function renderedIds() {
    return elements.itemList.children.map(li => li.dataset.id);
  }

  beforeEach(async () => {
    originalDocument = globalThis.document;
    mockDoc = createMockDocument();
    globalThis.document = mockDoc;
    elements = setupSidebarFilters(mockDoc);

    collectionStore.adapter = new MemoryStorageAdapter();
    collectionStore.items = [];
    collectionStore.tags = [];
    await collectionStore.load();
    await collectionStore.importData({
      tags: ['Frontend', 'Backend'],
      items: [
        {
          id: 'item-1',
          title: 'React Documentation',
          url: 'https://react.dev',
          tags: ['Frontend'],
          actors: ['Dan Abramov'],
          addDate: 1000
        },
        {
          id: 'item-2',
          title: 'Node.js Backend Guide',
          url: 'https://nodejs.org',
          tags: ['Backend'],
          actors: ['Ryan Dahl', 'Dan Abramov'],
          addDate: 2000
        },
        {
          id: 'item-3',
          title: 'Python ML Notes',
          url: 'https://python.org',
          tags: [],
          actors: ['Guido van Rossum'],
          addDate: 3000
        }
      ]
    });

    resetFilters();
    initItemsView({});
    refreshItemsView();
  });

  afterEach(() => {
    resetFilters();
    globalThis.document = originalDocument;
  });

  describe('Main Search Bar (#itemSearchInput & #clearSearchButton)', () => {
    it('cancels pending debounce, clears search input, and immediately refreshes Collection Items on #clearSearchButton click', (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] });

      // Apply an active search first so the list is filtered
      elements.itemSearchInput.value = 'react';
      elements.itemSearchInput.dispatchEvent({ type: 'input' });
      t.mock.timers.tick(300);
      assert.deepStrictEqual(renderedIds(), ['item-1']);

      // Type a new query leaving a pending debounce timer, then immediately click clear
      elements.itemSearchInput.value = 'nonexistent';
      elements.itemSearchInput.dispatchEvent({ type: 'input' });
      elements.clearSearchButton.click();

      assert.strictEqual(elements.itemSearchInput.value, '');
      assert.deepStrictEqual(renderedIds(), ['item-3', 'item-2', 'item-1']);

      // Pending debounce timer must have been cancelled (no redundant re-render after 300ms)
      const firstNodeAfterClear = elements.itemList.children[0];
      t.mock.timers.tick(350);
      assert.ok(elements.itemList.children[0] === firstNodeAfterClear, 'Pending search debounce should be cancelled');
    });

    it('clears search input, cancels pending debounce, refreshes list, and keeps focus on Escape when non-empty', (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] });

      elements.itemSearchInput.focus();
      elements.itemSearchInput.value = 'dan react';
      elements.itemSearchInput.dispatchEvent({ type: 'input' });
      t.mock.timers.tick(300);
      assert.deepStrictEqual(renderedIds(), ['item-1']);

      // Start another pending debounce then press Escape
      elements.itemSearchInput.value = 'python';
      elements.itemSearchInput.dispatchEvent({ type: 'input' });

      const escEvent = createKeydownEvent('Escape');
      elements.itemSearchInput.dispatchEvent(escEvent);

      assert.strictEqual(escEvent.defaultPrevented, true);
      assert.strictEqual(elements.itemSearchInput.value, '');
      assert.ok(mockDoc.activeElement === elements.itemSearchInput, 'Focus should stay in #itemSearchInput');
      assert.deepStrictEqual(renderedIds(), ['item-3', 'item-2', 'item-1']);

      // Pending debounce timer must have been cancelled
      const firstNodeAfterEsc = elements.itemList.children[0];
      t.mock.timers.tick(350);
      assert.ok(elements.itemList.children[0] === firstNodeAfterEsc, 'Pending search debounce should be cancelled');
    });

    it('treats Escape in #itemSearchInput as a no-op when already empty or during IME composition', () => {
      // Already empty: no-op
      const firstNodeEmpty = elements.itemList.children[0];
      const emptyEsc = createKeydownEvent('Escape');
      elements.itemSearchInput.dispatchEvent(emptyEsc);

      assert.strictEqual(emptyEsc.defaultPrevented, false);
      assert.ok(elements.itemList.children[0] === firstNodeEmpty, 'Empty Escape must not re-render list');

      // During IME composition: ignore Escape
      elements.itemSearchInput.value = 'react';
      const composingEsc = createKeydownEvent('Escape', { isComposing: true });
      elements.itemSearchInput.dispatchEvent(composingEsc);

      assert.strictEqual(composingEsc.defaultPrevented, false);
      assert.strictEqual(elements.itemSearchInput.value, 'react');
      assert.ok(elements.itemList.children[0] === firstNodeEmpty, 'Composing Escape must not re-render list');
    });
  });

  describe('Actor Filter Input (#actorFilterInput & #clearActorFilterButton)', () => {
    it('debounces Actor filter input, cancels pending debounce, clears input, and refreshes list on #clearActorFilterButton click while preserving pinned Actor chips', (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] });

      // Pin "Dan Abramov" as an Actor chip
      elements.actorFilterInput.value = 'Dan Abramov';
      elements.addActorFilterButton.click();
      assert.deepStrictEqual(renderedIds(), ['item-2', 'item-1']);
      assert.strictEqual(elements.selectedActorFiltersContainer.querySelectorAll('.actor-chip').length, 1);

      // Type additional live Actor filter "Ryan" — debounced by 300ms
      elements.actorFilterInput.value = 'Ryan';
      elements.actorFilterInput.dispatchEvent({ type: 'input' });
      assert.deepStrictEqual(renderedIds(), ['item-2', 'item-1'], 'Should debounce live Actor filter input');

      t.mock.timers.tick(300);
      assert.deepStrictEqual(renderedIds(), ['item-2']);

      // Type a pending live Actor filter, then click clear button
      elements.actorFilterInput.value = 'Nonexistent';
      elements.actorFilterInput.dispatchEvent({ type: 'input' });
      elements.clearActorFilterButton.click();
      assert.strictEqual(elements.actorFilterInput.value, '');
      assert.deepStrictEqual(renderedIds(), ['item-2', 'item-1']);
      assert.strictEqual(elements.selectedActorFiltersContainer.querySelectorAll('.actor-chip').length, 1);

      // Pending Actor debounce timer must have been cancelled
      const firstNodeAfterClear = elements.itemList.children[0];
      t.mock.timers.tick(350);
      assert.ok(elements.itemList.children[0] === firstNodeAfterClear, 'Pending Actor debounce should be cancelled');
    });

    it('clears Actor filter input, cancels pending debounce, refreshes list, keeps focus, and preserves pinned Actor chips on Escape', (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] });

      // Pin "Dan Abramov"
      elements.actorFilterInput.value = 'Dan Abramov';
      elements.addActorFilterButton.click();
      assert.deepStrictEqual(renderedIds(), ['item-2', 'item-1']);

      // Type live Actor filter "Ryan" while focused
      elements.actorFilterInput.focus();
      elements.actorFilterInput.value = 'Ryan';
      elements.actorFilterInput.dispatchEvent({ type: 'input' });
      t.mock.timers.tick(300);
      assert.deepStrictEqual(renderedIds(), ['item-2']);

      // Start another pending debounce then press Escape
      elements.actorFilterInput.value = 'Guido';
      elements.actorFilterInput.dispatchEvent({ type: 'input' });

      const escEvent = createKeydownEvent('Escape');
      elements.actorFilterInput.dispatchEvent(escEvent);

      assert.strictEqual(escEvent.defaultPrevented, true);
      assert.strictEqual(elements.actorFilterInput.value, '');
      assert.ok(mockDoc.activeElement === elements.actorFilterInput, 'Focus should stay in #actorFilterInput');
      assert.deepStrictEqual(renderedIds(), ['item-2', 'item-1']);
      assert.strictEqual(elements.selectedActorFiltersContainer.querySelectorAll('.actor-chip').length, 1);

      const firstNodeAfterEsc = elements.itemList.children[0];
      t.mock.timers.tick(350);
      assert.ok(elements.itemList.children[0] === firstNodeAfterEsc, 'Pending Actor debounce should be cancelled on Escape');

      // Whitespace-only text in input is also cleared on Escape
      elements.actorFilterInput.value = '   ';
      elements.actorFilterInput.dispatchEvent({ type: 'input' });
      const wsEsc = createKeydownEvent('Escape');
      elements.actorFilterInput.dispatchEvent(wsEsc);
      assert.strictEqual(wsEsc.defaultPrevented, true);
      assert.strictEqual(elements.actorFilterInput.value, '');
    });

    it('treats Escape in #actorFilterInput as a no-op when already empty or during IME composition', (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] });

      // Already empty: no-op
      const firstNodeEmpty = elements.itemList.children[0];
      const emptyEsc = createKeydownEvent('Escape');
      elements.actorFilterInput.dispatchEvent(emptyEsc);

      assert.strictEqual(emptyEsc.defaultPrevented, false);
      assert.ok(elements.itemList.children[0] === firstNodeEmpty, 'Empty Escape must not re-render list');

      // During IME composition: ignore Escape
      elements.actorFilterInput.value = 'Guido';
      elements.actorFilterInput.dispatchEvent({ type: 'input' });
      t.mock.timers.tick(300);
      assert.deepStrictEqual(renderedIds(), ['item-3']);

      const firstNodeFiltered = elements.itemList.children[0];
      const composingEsc = createKeydownEvent('Escape', { isComposing: true });
      elements.actorFilterInput.dispatchEvent(composingEsc);

      assert.strictEqual(composingEsc.defaultPrevented, false);
      assert.strictEqual(elements.actorFilterInput.value, 'Guido');
      assert.ok(elements.itemList.children[0] === firstNodeFiltered, 'Composing Escape must not re-render list');
    });
  });

  describe('Filter Reset Hygiene & Viewport Reveal', () => {
    it('clears #actorFilterInput and cancels pending search and actor debounces in resetFilters()', (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] });

      elements.actorFilterInput.value = 'Ryan';
      elements.actorFilterInput.dispatchEvent({ type: 'input' });
      t.mock.timers.tick(300);
      assert.deepStrictEqual(renderedIds(), ['item-2']);

      elements.actorFilterInput.value = 'Guido';
      elements.actorFilterInput.dispatchEvent({ type: 'input' });

      elements.itemSearchInput.value = 'nonexistent';
      elements.itemSearchInput.dispatchEvent({ type: 'input' });

      resetFilters();
      assert.strictEqual(elements.itemSearchInput.value, '');
      assert.strictEqual(elements.actorFilterInput.value, '');

      // Pending search and actor debounce timers from before resetFilters() must not fire
      const nodeBeforeTick = elements.itemList.children[0];
      t.mock.timers.tick(350);
      assert.ok(elements.itemList.children[0] === nodeBeforeTick, 'Pending search and actor debounces should be cancelled on resetFilters()');
    });

    it('highlights a Collection Item via revealItem(itemId) without raw DOM lookups', (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] });

      assert.strictEqual(revealItem('item-1'), true);
      const revealedNode = elements.itemList.children.find(n => n.dataset.id === 'item-1');
      assert.ok(revealedNode);
      assert.strictEqual(revealedNode.classList.contains('highlighted'), true);

      t.mock.timers.tick(3000);
      assert.strictEqual(revealedNode.classList.contains('highlighted'), false);
    });

    it('toggles Tag filter .selected classes in-place without recreating button DOM nodes', () => {
      const buttonsBefore = [...elements.tagFilterContainer.children];
      assert.ok(buttonsBefore.length >= 2);
      const frontendButton = buttonsBefore.find(b => b.innerText === 'Frontend');
      assert.ok(frontendButton);
      assert.strictEqual(frontendButton.classList.contains('selected'), false);

      toggleFilter('Frontend');
      assert.strictEqual(elements.tagFilterContainer.children.length, buttonsBefore.length);
      assert.strictEqual(
        elements.tagFilterContainer.children.find(b => b.innerText === 'Frontend'),
        frontendButton,
        'toggleFilter must update existing button node in-place rather than recreating it'
      );
      assert.strictEqual(frontendButton.classList.contains('selected'), true);

      toggleFilter('_UNTAGGED_');
      assert.strictEqual(frontendButton.classList.contains('selected'), false);
      const untaggedButton = elements.tagFilterContainer.children.find(b => b.innerText === 'Untagged');
      assert.strictEqual(untaggedButton.classList.contains('selected'), true);
    });

    it('reconciles active Tag filters on rename, delete, sync, and reset', () => {
      toggleFilter('Frontend');
      toggleFilter('Backend');
      assert.deepStrictEqual(getActiveFilters(), ['Frontend', 'Backend']);

      assert.strictEqual(reconcileActiveTagFilters({ renamed: { from: 'Frontend', to: 'UI' } }), true);
      assert.deepStrictEqual(getActiveFilters(), ['UI', 'Backend']);

      assert.strictEqual(reconcileActiveTagFilters({ deleted: 'NonExistent' }), false);
      assert.strictEqual(reconcileActiveTagFilters({ deleted: 'Backend' }), true);
      assert.deepStrictEqual(getActiveFilters(), ['UI']);

      assert.strictEqual(reconcileActiveTagFilters({ validTags: ['Other'] }), true);
      assert.deepStrictEqual(getActiveFilters(), []);
      assert.strictEqual(reconcileActiveTagFilters({ reset: true }), false);

      refreshTagFilterBar();
      refreshActorFilterOptions();
      assert.ok(elements.tagFilterContainer.children.length > 0);
    });

    it('skips rebuilding #actorSuggestions <datalist> in addItemView when Actors version is unchanged', async () => {
      const actorSuggestionsEl = mockDoc.createElement('datalist');
      actorSuggestionsEl.id = 'actorSuggestions';
      initAddItemView({ onSave: () => {}, onCancel: () => {}, onDelete: () => {} });

      showAddItemView('item-1');
      const firstOptions = [...actorSuggestionsEl.children];
      assert.ok(firstOptions.length > 0);

      // Re-opening addItemView without Actor changes reuses existing <option> nodes
      showAddItemView('item-2');
      assert.strictEqual(actorSuggestionsEl.children.length, firstOptions.length);
      assert.strictEqual(
        actorSuggestionsEl.children[0],
        firstOptions[0],
        'actorSuggestions should not rebuild DOM options when Actors version is unchanged'
      );

      // Adding a new Actor bumps Actors version and refreshes <option> nodes
      await collectionStore.saveItem({
        title: 'New Actor Item',
        url: 'https://example.com/new-actor',
        tags: [],
        actors: ['Ada Lovelace']
      });
      showAddItemView('item-1');
      assert.ok(
        actorSuggestionsEl.children.some(opt => opt.value === 'Ada Lovelace'),
        'actorSuggestions should rebuild when Actors version changes'
      );
    });
  });

  describe('Actor Filter Clear Button Markup & Shared CSS (sidebar/sidebar.html)', () => {
    it('wraps #actorFilterInput with #clearActorFilterButton before #addActorFilterButton and leaves #itemActorInput untouched', () => {
      const actorFilterBlock = sidebarHtml.match(/<div id="actorFilterContainer">([\s\S]*?)<\/div>\s*<\/div>/);
      assert.ok(actorFilterBlock, '#actorFilterContainer should exist in sidebar.html');

      assert.match(
        actorFilterBlock[1],
        /<input[^>]*id="actorFilterInput"[^>]*list="actorFilterDatalist"[^>]*>[\s\S]*?<button[^>]*id="clearActorFilterButton"[^>]*type="button"[^>]*title="Clear actor filter"[^>]*>&times;<\/button>[\s\S]*?<button[^>]*id="addActorFilterButton"/,
        '#clearActorFilterButton should follow #actorFilterInput inside wrapper and precede #addActorFilterButton'
      );

      // Ensure Add/Edit Item View #itemActorInput does NOT have a clear button added
      const addItemActorSection = sidebarHtml.match(/<label for="itemActorInput">([\s\S]*?)<\/div>\s*<div id="selectedActorsContainer"/);
      assert.ok(addItemActorSection, '#itemActorInput section should exist in sidebar.html');
      assert.doesNotMatch(addItemActorSection[1], /clearActor/i);
    });

    it('shares right-padding input styles and clear-button positioning styles between search and actor filter controls', () => {
      const inputRule = sidebarHtml.match(/#itemSearchInput\s*,\s*#actorFilterInput\s*\{([^}]+)\}/);
      assert.ok(inputRule, '#itemSearchInput and #actorFilterInput should share an input CSS rule');
      assert.match(inputRule[1], /padding\s*:\s*6px\s+24px\s+6px\s+8px/i);

      const clearBtnRule = sidebarHtml.match(/#clearSearchButton\s*,\s*#clearActorFilterButton\s*\{([^}]+)\}/);
      assert.ok(clearBtnRule, '#clearSearchButton and #clearActorFilterButton should share a clear-button CSS rule');
      assert.match(clearBtnRule[1], /position\s*:\s*absolute/i);
      assert.match(clearBtnRule[1], /right\s*:\s*5px/i);
    });
  });
});
