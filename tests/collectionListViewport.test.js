import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createCollectionListViewport } from '../sidebar/collectionListViewport.js';

function createFakeElement(tagName, doc) {
  const listeners = new Map();
  const classSet = new Set();

  const el = {
    tagName: tagName.toUpperCase(),
    id: '',
    className: '',
    dataset: {},
    style: {},
    children: [],
    parentNode: null,
    scrollTop: 0,
    clientHeight: 600,
    offsetHeight: 0,
    src: '',
    loading: '',
    complete: true,
    _innerText: '',
    get innerText() {
      return this._innerText;
    },
    set innerText(val) {
      this._innerText = String(val);
    },
    get innerHTML() {
      return '';
    },
    set innerHTML(val) {
      if (val === '') {
        this.children.forEach(c => { c.parentNode = null; });
        this.children = [];
      }
    },
    classList: {
      add(...names) {
        names.forEach(n => classSet.add(n));
        el.className = [...classSet].join(' ');
      },
      remove(...names) {
        names.forEach(n => classSet.delete(n));
        el.className = [...classSet].join(' ');
      },
      contains(name) {
        return classSet.has(name);
      }
    },
    appendChild(child) {
      if (child.tagName === '#DOCUMENT-FRAGMENT') {
        child.children.forEach(c => {
          c.parentNode = this;
          this.children.push(c);
        });
        child.children = [];
        return child;
      }
      if (child.parentNode === this) {
        const existingIdx = this.children.indexOf(child);
        if (existingIdx !== -1) this.children.splice(existingIdx, 1);
      }
      child.parentNode = this;
      this.children.push(child);
      return child;
    },
    insertBefore(newNode, refNode) {
      if (!refNode) {
        return this.appendChild(newNode);
      }
      const nodesToInsert = newNode.tagName === '#DOCUMENT-FRAGMENT'
        ? newNode.children.splice(0)
        : [newNode];
      for (const n of nodesToInsert) {
        if (n.parentNode === this) {
          const existingIdx = this.children.indexOf(n);
          if (existingIdx !== -1) this.children.splice(existingIdx, 1);
        }
        const refIdx = this.children.indexOf(refNode);
        n.parentNode = this;
        if (refIdx === -1) {
          this.children.push(n);
        } else {
          this.children.splice(refIdx, 0, n);
        }
      }
      return newNode;
    },
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx !== -1) {
        this.children.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    },
    get firstChild() {
      return this.children[0] || null;
    },
    scrollIntoView(opts) {
      this._scrollIntoViewCalls = this._scrollIntoViewCalls || [];
      this._scrollIntoViewCalls.push(opts);
    },
    addEventListener(type, handler, opts) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push({ handler, once: Boolean(opts && opts.once) });
    },
    removeEventListener(type, handler) {
      const list = listeners.get(type);
      if (!list) return;
      const idx = list.findIndex(entry => entry.handler === handler);
      if (idx !== -1) list.splice(idx, 1);
    },
    listenerCount(type) {
      return (listeners.get(type) || []).length;
    },
    dispatchEvent(event) {
      const evt = {
        ...event,
        target: event.target || this,
        defaultPrevented: false,
        propagationStopped: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
        stopPropagation() {
          this.propagationStopped = true;
        }
      };
      let curr = this;
      while (curr) {
        const list = (curr._getListeners(evt.type) || []).slice();
        for (const entry of list) {
          if (entry.once) curr.removeEventListener(evt.type, entry.handler);
          entry.handler.call(curr, evt);
        }
        if (evt.propagationStopped) break;
        curr = curr.parentNode;
      }
      return evt;
    },
    _getListeners(type) {
      return listeners.get(type);
    },
    matches(selector) {
      if (selector.startsWith('.')) {
        const cls = selector.slice(1);
        return this.className.split(/\s+/).includes(cls) || classSet.has(cls);
      }
      return this.tagName.toLowerCase() === selector.toLowerCase();
    },
    closest(selector) {
      let curr = this;
      while (curr) {
        if (typeof curr.matches === 'function' && curr.matches(selector)) return curr;
        curr = curr.parentNode;
      }
      return null;
    },
    querySelector(selector) {
      const stack = [...this.children];
      while (stack.length > 0) {
        const node = stack.shift();
        if (typeof node.matches === 'function' && node.matches(selector)) return node;
        if (node.children) stack.unshift(...node.children);
      }
      return null;
    },
    querySelectorAll(selector) {
      const result = [];
      const walk = (node) => {
        for (const child of node.children || []) {
          if (typeof child.matches === 'function' && child.matches(selector)) {
            result.push(child);
          }
          walk(child);
        }
      };
      walk(this);
      return result;
    },
    ownerDocument: doc
  };

  Object.defineProperty(el, 'className', {
    get() {
      return [...classSet].join(' ');
    },
    set(val) {
      classSet.clear();
      String(val || '').split(/\s+/).filter(Boolean).forEach(c => classSet.add(c));
    }
  });

  return el;
}

function createFakeDocument() {
  const doc = {
    createElement(tag) {
      return createFakeElement(tag, doc);
    },
    createTextNode(text) {
      return { tagName: '#TEXT', nodeValue: String(text), children: [], parentNode: null };
    },
    createDocumentFragment() {
      return {
        tagName: '#DOCUMENT-FRAGMENT',
        children: [],
        appendChild(child) {
          this.children.push(child);
          return child;
        }
      };
    }
  };
  return doc;
}

function makeItems(count) {
  return Array.from({ length: count }, (_, idx) => ({
    id: `item-${idx}`,
    title: `Collection Item ${idx}`,
    url: `https://example.com/${idx}`,
    actors: idx % 2 === 0 ? [`Actor ${idx % 10}`] : [],
    tags: [`Tag${idx % 5}`, 'Common'],
    imageUrl: idx % 3 === 0 ? `https://example.com/img-${idx}.jpg` : ''
  }));
}

describe('CollectionListViewport', () => {
  describe('Windowed / Virtualized Rendering', () => {
    it('renders only a bounded viewport window for 10,000 Collection Items and updates rendered slice on scroll', () => {
      const doc = createFakeDocument();
      const container = doc.createElement('ul');
      container.clientHeight = 600;

      const viewport = createCollectionListViewport({
        container,
        doc,
        overscan: 4
      });

      const items = makeItems(10000);
      viewport.setItems(items);

      const initialCards = container.querySelectorAll('.listItem');
      assert.ok(initialCards.length > 0, 'Should render visible Collection Items');
      assert.ok(
        initialCards.length < 40,
        `Expected O(viewport) rendered cards (<40), got ${initialCards.length}`
      );
      assert.strictEqual(initialCards[0].dataset.id, 'item-0');
      assert.strictEqual(container.style.paddingTop, undefined, 'Must not mutate flex container paddingTop');
      assert.strictEqual(container.style.paddingBottom, undefined, 'Must not mutate flex container paddingBottom');

      const bottomSpacer = container.children.find(n => n.dataset.spacer === 'bottom');
      assert.ok(
        bottomSpacer && parseFloat(bottomSpacer.style.height) > 500000,
        'Should mount a bottom spacer element proportional to remaining items so scrollbar reaches the bottom immediately'
      );

      // Scroll deep into the 10,000-item list
      container.scrollTop = 500000;
      container.dispatchEvent({ type: 'scroll' });

      const scrolledCards = container.querySelectorAll('.listItem');
      assert.ok(scrolledCards.length > 0 && scrolledCards.length < 40);
      assert.notStrictEqual(scrolledCards[0].dataset.id, 'item-0');
      const topSpacer = container.children.find(n => n.dataset.spacer === 'top');
      assert.ok(
        topSpacer && parseFloat(topSpacer.style.height) > 400000,
        'Should mount a top spacer element after scrolling down'
      );

      viewport.destroy();
    });

    it('clears rendered nodes and spacer elements when setItems receives an empty list', () => {
      const doc = createFakeDocument();
      const container = doc.createElement('ul');
      container.clientHeight = 600;
      const viewport = createCollectionListViewport({ container, doc });

      viewport.setItems(makeItems(500));
      assert.ok(container.querySelectorAll('.listItem').length > 0);
      assert.ok(container.children.find(n => n.dataset.spacer === 'bottom'));

      viewport.setItems([]);
      assert.strictEqual(container.children.length, 0);

      viewport.destroy();
    });

    it('skips DOM re-render when scrolling within the existing overscan window', () => {
      const doc = createFakeDocument();
      const container = doc.createElement('ul');
      container.clientHeight = 600;
      const viewport = createCollectionListViewport({ container, doc, overscan: 6 });

      viewport.setItems(makeItems(100));
      const initialFirstNode = container.children[0];

      container.scrollTop = 5;
      container.dispatchEvent({ type: 'scroll' });

      assert.strictEqual(
        container.children[0],
        initialFirstNode,
        'Small scroll within overscan should keep existing DOM nodes without rebuilding'
      );

      viewport.destroy();
    });

    it('reuses existing DOM nodes and images in-place when scrolling shifts the rendered window', () => {
      const doc = createFakeDocument();
      const container = doc.createElement('ul');
      container.clientHeight = 600;
      const viewport = createCollectionListViewport({ container, doc, overscan: 6 });

      viewport.setItems(makeItems(100));
      const overlappingItem = container.children.find(n => n.dataset.id === 'item-9');
      assert.ok(overlappingItem, 'item-9 should be mounted in the initial window');
      const overlappingImg = overlappingItem.querySelector('img');
      assert.ok(overlappingImg, 'item-9 should have an image element');

      // Scroll down enough to shift [start, end] while keeping item-9 inside the window
      container.scrollTop = 900;
      container.dispatchEvent({ type: 'scroll' });

      const afterScrollNode = container.children.find(n => n.dataset.id === 'item-9');
      assert.strictEqual(
        afterScrollNode,
        overlappingItem,
        'Overlapping Collection Item DOM node must be reused without recreation on scroll'
      );
      assert.strictEqual(
        afterScrollNode.querySelector('img'),
        overlappingImg,
        'Overlapping Collection Item image must be reused without re-decoding on scroll'
      );

      // Verify rendered cards remain strictly ordered by item index
      const ids = container.querySelectorAll('.listItem').map(n => Number(n.dataset.id.replace('item-', '')));
      for (let i = 1; i < ids.length; i++) {
        assert.strictEqual(ids[i], ids[i - 1] + 1, 'Rendered nodes must remain contiguous and ordered');
      }

      viewport.destroy();
    });
  });

  describe('Single-Container Event Delegation', () => {
    it('routes Tag chip clicks to onTagClick with stopPropagation without triggering onItemClick or attaching per-tag listeners', () => {
      const doc = createFakeDocument();
      const container = doc.createElement('ul');
      const clickedItems = [];
      const clickedTags = [];

      const viewport = createCollectionListViewport({
        container,
        doc,
        onItemClick: (item) => clickedItems.push(item.id),
        onTagClick: (tag) => clickedTags.push(tag)
      });

      viewport.setItems([
        { id: 'a1', title: 'Alpha', url: 'https://example.com/a', tags: ['JavaScript', '#React'] }
      ]);

      const card = container.children[0];
      const tagSpans = card.querySelectorAll('.item-tag');
      assert.strictEqual(tagSpans.length, 2);
      assert.strictEqual(tagSpans[0].listenerCount('click'), 0, 'Tag spans must not have per-element click listeners');
      assert.strictEqual(tagSpans[1].listenerCount('click'), 0, 'Tag spans must not have per-element click listeners');

      const tagEvt = tagSpans[0].dispatchEvent({ type: 'click' });
      assert.strictEqual(tagEvt.propagationStopped, true, 'Tag click must stop propagation');
      assert.deepStrictEqual(clickedTags, ['JavaScript']);
      assert.deepStrictEqual(clickedItems, [], 'Clicking a Tag chip must not open the Collection Item');

      tagSpans[1].dispatchEvent({ type: 'click' });
      assert.deepStrictEqual(clickedTags, ['JavaScript', '#React']);
      assert.deepStrictEqual(clickedItems, []);

      // Clicking card title invokes onItemClick
      const titleEl = card.querySelector('.item-title');
      titleEl.dispatchEvent({ type: 'click' });
      assert.deepStrictEqual(clickedItems, ['a1']);

      viewport.destroy();
    });

    it('routes contextmenu on a Collection Item card to onItemContextMenu with preventDefault', () => {
      const doc = createFakeDocument();
      const container = doc.createElement('ul');
      const contextItems = [];

      const viewport = createCollectionListViewport({
        container,
        doc,
        onItemContextMenu: (item) => contextItems.push(item.id)
      });

      viewport.setItems([{ id: 'ctx-1', title: 'Context Target', url: 'https://example.com/ctx' }]);
      const card = container.children[0];
      const evt = card.dispatchEvent({ type: 'contextmenu', clientX: 50, clientY: 80 });

      assert.strictEqual(evt.defaultPrevented, true);
      assert.deepStrictEqual(contextItems, ['ctx-1']);

      viewport.destroy();
    });
  });

  describe('Offset-Based Scroll-to-Highlight & Lifecycle Cleanup', () => {
    it('scrolls to and mounts an offscreen Collection Item in a 10,000-item list, highlights it, and clears highlight after duration', (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      const doc = createFakeDocument();
      const container = doc.createElement('ul');
      container.clientHeight = 600;

      const viewport = createCollectionListViewport({
        container,
        doc,
        overscan: 4,
        highlightDuration: 3000
      });

      viewport.setItems(makeItems(10000));
      assert.strictEqual(viewport.scrollToAndHighlight('missing-id'), false);

      const found = viewport.scrollToAndHighlight('item-7500');
      assert.strictEqual(found, true);
      assert.ok(container.scrollTop > 500000, 'Should scroll container to offscreen item offset');

      const targetNode = container.children.find(n => n.dataset.id === 'item-7500');
      assert.ok(targetNode, 'Target offscreen Collection Item should be mounted in DOM');
      assert.strictEqual(targetNode.classList.contains('highlighted'), true);

      // Consecutive highlight cancels previous highlight
      viewport.scrollToAndHighlight('item-7501');
      const prevNode = container.children.find(n => n.dataset.id === 'item-7500');
      const nextNode = container.children.find(n => n.dataset.id === 'item-7501');
      assert.strictEqual(prevNode.classList.contains('highlighted'), false);
      assert.strictEqual(nextNode.classList.contains('highlighted'), true);

      // Auto-clear after highlightDuration
      t.mock.timers.tick(3000);
      assert.strictEqual(nextNode.classList.contains('highlighted'), false);

      viewport.destroy();
    });

    it('re-aligns scroll when a highlighted Collection Item cover image finishes loading', (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      const doc = createFakeDocument();
      const originalCreateElement = doc.createElement.bind(doc);
      doc.createElement = (tag) => {
        const node = originalCreateElement(tag);
        if (tag === 'img') node.complete = false;
        return node;
      };

      const container = doc.createElement('ul');
      container.clientHeight = 600;
      const viewport = createCollectionListViewport({ container, doc, overscan: 4 });

      viewport.setItems(makeItems(100));
      viewport.scrollToAndHighlight('item-30');
      const initialScrollTop = container.scrollTop;

      const targetNode = container.children.find(n => n.dataset.id === 'item-30');
      assert.ok(targetNode);
      const img = targetNode.querySelector('img');
      assert.ok(img);

      // Simulate taller rendered card once image finishes loading
      targetNode.offsetHeight = 240;
      img.dispatchEvent({ type: 'load' });

      assert.notStrictEqual(container.scrollTop, initialScrollTop, 'Should re-center scroll after image load changes card height');

      viewport.destroy();
    });

    it('re-centers scroll exclusively within container without calling scrollIntoView on ancestor views', (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      const doc = createFakeDocument();
      const originalCreateElement = doc.createElement.bind(doc);
      doc.createElement = (tag) => {
        const node = originalCreateElement(tag);
        if (tag === 'li') {
          node.offsetHeight = 200; // Real height differs from estimate (142 / 84)
          node.getBoundingClientRect = () => ({ top: 450, height: 200 });
        }
        return node;
      };

      const container = doc.createElement('ul');
      container.clientHeight = 600;
      container.getBoundingClientRect = () => ({ top: 100, height: 600 });
      const viewport = createCollectionListViewport({ container, doc, overscan: 4 });

      viewport.setItems(makeItems(500));
      const found = viewport.scrollToAndHighlight('item-250');
      assert.strictEqual(found, true);

      const targetNode = container.children.find(n => n.dataset.id === 'item-250');
      assert.ok(targetNode, 'Target item-250 should be mounted');
      assert.strictEqual(targetNode.classList.contains('highlighted'), true);

      // Must NOT invoke scrollIntoView (which scrolls overflow:hidden ancestors and hides the fixed toolbar)
      assert.strictEqual(
        targetNode._scrollIntoViewCalls,
        undefined,
        'Must not call scrollIntoView so ancestor overflow:hidden views and fixed toolbar stay intact'
      );

      viewport.destroy();
    });

    it('updates spacer elements before removing old cards on far jump so browser scrollTop clamping cannot reset scroll position', (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      const doc = createFakeDocument();
      const container = doc.createElement('ul');
      container.clientHeight = 600;

      // Simulate browser clamping scrollTop whenever scrollHeight shrinks
      let currentScrollTop = 0;
      const computeScrollHeight = () => {
        let total = 24;
        for (const child of container.children) {
          if (child.dataset.spacer) {
            total += parseFloat(child.style.height) || 0;
          } else {
            total += 110;
          }
        }
        return total;
      };
      Object.defineProperty(container, 'scrollTop', {
        get() {
          return currentScrollTop;
        },
        set(val) {
          const maxScroll = Math.max(0, computeScrollHeight() - container.clientHeight);
          currentScrollTop = Math.max(0, Math.min(maxScroll, val));
        }
      });
      const origRemoveChild = container.removeChild.bind(container);
      container.removeChild = (child) => {
        const res = origRemoveChild(child);
        const maxScroll = Math.max(0, computeScrollHeight() - container.clientHeight);
        if (currentScrollTop > maxScroll) {
          currentScrollTop = maxScroll;
        }
        return res;
      };

      const viewport = createCollectionListViewport({ container, doc, overscan: 4 });
      viewport.setItems(makeItems(1000));

      // Jump from top to near the end
      assert.strictEqual(viewport.scrollToAndHighlight('item-900'), true);
      assert.ok(container.scrollTop > 80000, `Expected scrollTop > 80000 after jump, got ${container.scrollTop}`);
      assert.ok(container.children.find(n => n.dataset.id === 'item-900'), 'item-900 must remain mounted');

      viewport.destroy();
    });

    it('removes container listeners and clears active highlight timer on destroy()', (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      const doc = createFakeDocument();
      const container = doc.createElement('ul');
      let clicked = 0;

      const viewport = createCollectionListViewport({
        container,
        doc,
        onItemClick: () => { clicked++; }
      });

      viewport.setItems(makeItems(5));
      viewport.scrollToAndHighlight('item-0');
      assert.strictEqual(container.listenerCount('scroll'), 1);
      assert.strictEqual(container.listenerCount('click'), 1);
      assert.strictEqual(container.listenerCount('contextmenu'), 1);

      viewport.destroy();
      assert.strictEqual(container.listenerCount('scroll'), 0);
      assert.strictEqual(container.listenerCount('click'), 0);
      assert.strictEqual(container.listenerCount('contextmenu'), 0);

      container.children[0].dispatchEvent({ type: 'click' });
      assert.strictEqual(clicked, 0);
      t.mock.timers.tick(5000);
    });
  });
});
