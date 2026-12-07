import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { IndicatorScanner, initIndicatorScanner } from '../content/indicatorScanner.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const indicatorScannerCss = fs.readFileSync(path.resolve(__dirname, '../content/indicatorScanner.css'), 'utf8');
const manifestJson = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../manifest.json'), 'utf8'));

// DOM test helpers
function createTestDom() {
  function createTextNode(text) {
    const node = {
      nodeType: 3,
      nodeValue: String(text),
      get textContent() {
        return this.nodeValue;
      },
      set textContent(val) {
        this.nodeValue = String(val);
      },
      parentElement: null,
      parentNode: null,
      splitText(offset) {
        const fullText = this.nodeValue;
        const before = fullText.slice(0, offset);
        const after = fullText.slice(offset);
        this.nodeValue = before;
        const newTextNode = createTextNode(after);
        if (this.parentNode && typeof this.parentNode.insertBefore === 'function') {
          this.parentNode.insertBefore(newTextNode, this.nextSibling);
        }
        return newTextNode;
      },
      get nextSibling() {
        if (!this.parentNode) return null;
        const siblings = this.parentNode.childNodes;
        const idx = siblings.indexOf(this);
        return idx !== -1 && idx < siblings.length - 1 ? siblings[idx + 1] : null;
      },
      get previousSibling() {
        if (!this.parentNode) return null;
        const siblings = this.parentNode.childNodes;
        const idx = siblings.indexOf(this);
        return idx > 0 ? siblings[idx - 1] : null;
      }
    };
    return node;
  }

  function createElement(tagName) {
    const classes = new Set();
    const children = [];
    const childNodes = [];
    const listeners = new Map();
    const attributes = new Map();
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
      get nextSibling() {
        if (!this.parentNode) return null;
        const siblings = this.parentNode.childNodes;
        const idx = siblings.indexOf(this);
        return idx !== -1 && idx < siblings.length - 1 ? siblings[idx + 1] : null;
      },
      get previousSibling() {
        if (!this.parentNode) return null;
        const siblings = this.parentNode.childNodes;
        const idx = siblings.indexOf(this);
        return idx > 0 ? siblings[idx - 1] : null;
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
      setAttribute(name, val) {
        attributes.set(name, String(val));
        if (name === 'title') el.title = String(val);
        if (name === 'href') el.href = String(val);
      },
      getAttribute(name) {
        if (name === 'title' && el.title !== undefined) return el.title;
        if (name === 'href' && el.href !== undefined) return el.href;
        return attributes.get(name) || null;
      },
      hasAttribute(name) {
        return attributes.has(name) || (name === 'title' && el.title !== undefined);
      },
      get textContent() {
        return childNodes.map(n => (n.nodeType === 3 ? n.nodeValue : n.textContent || '')).join('');
      },
      set textContent(val) {
        while (childNodes.length > 0) {
          this.removeChild(childNodes[0]);
        }
        if (val) {
          this.appendChild(createTextNode(val));
        }
      },
      get children() {
        return children;
      },
      get childNodes() {
        return childNodes;
      },
      appendChild(child) {
        if (!child) return child;
        child.parentElement = el;
        child.parentNode = el;
        childNodes.push(child);
        if (child.nodeType === 1) {
          children.push(child);
        }
        return child;
      },
      insertBefore(newNode, referenceNode) {
        if (!newNode) return newNode;
        newNode.parentElement = el;
        newNode.parentNode = el;
        if (!referenceNode) {
          return this.appendChild(newNode);
        }
        const index = childNodes.indexOf(referenceNode);
        if (index === -1) {
          return this.appendChild(newNode);
        }
        childNodes.splice(index, 0, newNode);
        if (newNode.nodeType === 1) {
          const childIndex = children.indexOf(referenceNode);
          if (childIndex !== -1) {
            children.splice(childIndex, 0, newNode);
          } else {
            children.push(newNode);
          }
        }
        return newNode;
      },
      insertAdjacentElement(position, element) {
        if (position === 'afterend' && el.parentNode) {
          return el.parentNode.insertBefore(element, el.nextSibling);
        }
        if (position === 'beforebegin' && el.parentNode) {
          return el.parentNode.insertBefore(element, el);
        }
        if (position === 'afterbegin') {
          return el.insertBefore(element, el.childNodes[0] || null);
        }
        if (position === 'beforeend') {
          return el.appendChild(element);
        }
        return null;
      },
      removeChild(child) {
        const idx = childNodes.indexOf(child);
        if (idx !== -1) {
          childNodes.splice(idx, 1);
          child.parentElement = null;
          child.parentNode = null;
        }
        const cIdx = children.indexOf(child);
        if (cIdx !== -1) {
          children.splice(cIdx, 1);
        }
        return child;
      },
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
        if (!event.propagationStopped && !event.immediatePropagationStopped) {
          if (_parentElement && typeof _parentElement.dispatchEvent === 'function') {
            _parentElement.dispatchEvent(event);
          }
        }
        return !event.defaultPrevented;
      },
      closest(selector) {
        let current = el;
        while (current) {
          if (current.nodeType === 1) {
            if (selector.startsWith('.') && current.classList.contains(selector.slice(1))) {
              return current;
            }
            if (selector.startsWith('#') && current.id === selector.slice(1)) {
              return current;
            }
            if (current.tagName.toLowerCase() === selector.toLowerCase()) {
              return current;
            }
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
            let matched;
            if (selector.startsWith('.')) {
              matched = child.classList.contains(selector.slice(1));
            } else if (selector.startsWith('#')) {
              matched = child.id === selector.slice(1);
            } else {
              matched = child.tagName.toLowerCase() === selector.toLowerCase();
            }
            if (matched) {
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

  const doc = {
    createElement,
    createTextNode,
    body: createElement('body')
  };

  return { doc, createElement, createTextNode };
}

describe('In-Page DOM Text Scanner & Checkmark Indicator (Ticket #21)', () => {
  let dom;
  let originalDocument;

  beforeEach(() => {
    dom = createTestDom();
    originalDocument = globalThis.document;
    globalThis.document = dom.doc;
  });

  afterEach(() => {
    globalThis.document = originalDocument;
  });

  describe('Seam 1: Text Node & Link Traversal and Checkmark Badge Injection', () => {
    it('scans visible text nodes and injects checkmark badge directly behind matched identifier tokens', () => {
      const p = dom.createElement('p');
      p.appendChild(dom.createTextNode('Reference manual for item DOC-101 in library.'));
      dom.doc.body.appendChild(p);

      const items = [
        { id: 'item-1', title: 'API Documentation 101', identifier: 'DOC-101', url: 'https://docs.example.com/101' }
      ];

      const scanner = new IndicatorScanner({ root: dom.doc.body, items });
      scanner.scan();

      const badges = dom.doc.body.querySelectorAll('.collection-identifier-mark');
      assert.strictEqual(badges.length, 1, 'Should inject exactly 1 checkmark badge');

      const badge = badges[0];
      assert.strictEqual(badge.textContent.includes('✓'), true, 'Badge should display checkmark symbol');
      assert.strictEqual(badge.title, 'API Documentation 101', 'Badge title attribute should match Collection Item title');
      assert.strictEqual(badge.dataset.itemId, 'item-1', 'Badge should reference item ID');

      // Check text node splitting: node before badge must be "DOC-101"
      const prevNode = badge.previousSibling;
      assert.ok(prevNode, 'Badge should have previousSibling');
      assert.strictEqual(prevNode.nodeType, 3, 'previousSibling should be text node');
      assert.strictEqual(prevNode.nodeValue, 'DOC-101', 'Node directly preceding badge should be matched token');

      // Check full paragraph text remains intact
      assert.strictEqual(
        p.textContent.includes('Reference manual for item DOC-101'),
        true,
        'Original text content is preserved without corruption'
      );
    });

    it('matches multiple identifier tokens case-insensitively across text nodes', () => {
      const p = dom.createElement('p');
      p.appendChild(dom.createTextNode('Items doc-101 and RFC-202 both exist.'));
      dom.doc.body.appendChild(p);

      const items = [
        { id: 'item-1', title: 'API Documentation 101', identifier: 'DOC-101', url: 'https://docs.example.com/101' },
        { id: 'item-2', title: 'Network Protocol RFC 202', identifier: 'rfc-202', url: 'https://rfc.example.com/202' }
      ];

      const scanner = new IndicatorScanner({ root: dom.doc.body, items });
      scanner.scan();

      const badges = dom.doc.body.querySelectorAll('.collection-identifier-mark');
      assert.strictEqual(badges.length, 2, 'Should inject badges for both items');
      assert.strictEqual(badges[0].dataset.itemId, 'item-1');
      assert.strictEqual(badges[1].dataset.itemId, 'item-2');
    });

    it('injects badge directly behind matching visible text inside anchor tags without mutating href or breaking listeners', () => {
      const link = dom.createElement('a');
      link.setAttribute('href', 'https://example.com/spec/101');
      link.appendChild(dom.createTextNode('Specification DOC-101'));
      let linkClicked = false;
      link.addEventListener('click', () => {
        linkClicked = true;
      });
      dom.doc.body.appendChild(link);

      const invisibleLink = dom.createElement('a');
      invisibleLink.setAttribute('href', 'https://example.com/spec/DOC-101');
      invisibleLink.appendChild(dom.createTextNode('Invisible Href Only'));
      dom.doc.body.appendChild(invisibleLink);

      const items = [
        { id: 'item-1', title: 'API Documentation 101', identifier: 'DOC-101', url: 'https://example.com/spec/DOC-101' }
      ];

      const scanner = new IndicatorScanner({ root: dom.doc.body, items });
      scanner.scan();

      // Original link href must not be mutated
      assert.strictEqual(link.getAttribute('href'), 'https://example.com/spec/101');

      // Check badge position: directly behind visible text inside link
      const badge = link.querySelector('.collection-identifier-mark');
      assert.ok(badge, 'Badge should be inside link behind visible text');
      assert.strictEqual(badge.classList.contains('collection-identifier-mark'), true);
      assert.strictEqual(badge.dataset.itemId, 'item-1');

      // Link with only invisible href match must NOT have any badge
      assert.strictEqual(invisibleLink.querySelector('.collection-identifier-mark'), null);
      assert.strictEqual(invisibleLink.nextSibling, null);

      // Link listener must remain intact
      const clickEvent = { type: 'click', target: link };
      link.dispatchEvent(clickEvent);
      assert.strictEqual(linkClicked, true, 'Link event listener still works');
    });

    it('ignores script, style, textarea, input, and hidden tags', () => {
      const script = dom.createElement('script');
      script.appendChild(dom.createTextNode('const x = "DOC-101";'));
      dom.doc.body.appendChild(script);

      const input = dom.createElement('input');
      input.setAttribute('value', 'DOC-101');
      dom.doc.body.appendChild(input);

      const hiddenDiv = dom.createElement('div');
      hiddenDiv.style.display = 'none';
      hiddenDiv.appendChild(dom.createTextNode('Hidden DOC-101'));
      dom.doc.body.appendChild(hiddenDiv);

      const items = [
        { id: 'item-1', title: 'API Documentation 101', identifier: 'DOC-101', url: 'https://docs.example.com/101' }
      ];

      const scanner = new IndicatorScanner({ root: dom.doc.body, items });
      scanner.scan();

      const badges = dom.doc.body.querySelectorAll('.collection-identifier-mark');
      assert.strictEqual(badges.length, 0, 'Must not inject badges into ignored or hidden elements');
    });
  });

  describe('Seam 2: Tooltip Rendering & Click Isolation', () => {
    it('renders a styled tooltip element with item title and relies on CSS hover for visibility', () => {
      const p = dom.createElement('p');
      p.appendChild(dom.createTextNode('Item ISBN-999 is stored.'));
      dom.doc.body.appendChild(p);

      const items = [
        { id: 'item-isbn', title: 'The Master Algorithm Book', identifier: 'ISBN-999', url: 'https://books.example.com/999' }
      ];

      const scanner = new IndicatorScanner({ root: dom.doc.body, items });
      scanner.scan();

      const badge = dom.doc.body.querySelector('.collection-identifier-mark');
      assert.ok(badge, 'Badge must exist');

      const tooltip = badge.querySelector('.collection-identifier-tooltip');
      assert.ok(tooltip, 'Tooltip element must be rendered inside badge');
      assert.strictEqual(tooltip.textContent, 'The Master Algorithm Book', 'Tooltip text matches Collection Item title');

      // Assert no speculative mouseenter/mouseleave listeners are attached (no tooltip-visible class)
      badge.dispatchEvent({ type: 'mouseenter', target: badge });
      assert.strictEqual(badge.classList.contains('tooltip-visible'), false, 'mouseenter should not add tooltip-visible class because CSS hover is used');
    });

    it('clicking badge stops propagation, prevents default navigation, and dispatches revealItem message', () => {
      // Simulate parent anchor with navigation listener
      const parentLink = dom.createElement('a');
      parentLink.setAttribute('href', 'https://outer-site.com/destination');
      let parentNavigated = false;
      parentLink.addEventListener('click', () => {
        parentNavigated = true;
      });

      const textNode = dom.createTextNode('Check SEC-42 details.');
      parentLink.appendChild(textNode);
      dom.doc.body.appendChild(parentLink);

      let dispatchedMessage = null;
      const originalChrome = globalThis.chrome;
      globalThis.chrome = {
        runtime: {
          sendMessage: (msg, callback) => {
            dispatchedMessage = msg;
            if (typeof callback === 'function') callback();
          }
        }
      };

      try {
        const items = [
          { id: 'item-sec', title: 'Security Protocol 42', identifier: 'SEC-42', url: 'https://security.example.com/42' }
        ];

        let badgeCallbackInvoked = false;
        const scanner = new IndicatorScanner({
          root: dom.doc.body,
          items,
          onBadgeClick: (item) => {
            badgeCallbackInvoked = true;
            assert.strictEqual(item.id, 'item-sec');
          }
        });
        scanner.scan();

        const badge = parentLink.querySelector('.collection-identifier-mark');
        assert.ok(badge, 'Badge should be inside parentLink behind SEC-42');

        // Click badge
        let defaultPrevented = false;
        let propagationStopped = false;
        let immediateStopped = false;
        const clickEvent = {
          type: 'click',
          target: badge,
          get defaultPrevented() { return defaultPrevented; },
          get propagationStopped() { return propagationStopped; },
          get immediatePropagationStopped() { return immediateStopped; },
          preventDefault: () => { defaultPrevented = true; },
          stopPropagation: () => { propagationStopped = true; },
          stopImmediatePropagation: () => { immediateStopped = true; }
        };

        badge.dispatchEvent(clickEvent);

        // Verification of click isolation
        assert.strictEqual(defaultPrevented, true, 'e.preventDefault() must be called to block parent link navigation');
        assert.strictEqual(propagationStopped, true, 'e.stopPropagation() must be called');
        assert.strictEqual(immediateStopped, true, 'e.stopImmediatePropagation() must be called');
        assert.strictEqual(parentNavigated, false, 'Parent link click handler must NOT be triggered');
        assert.strictEqual(badgeCallbackInvoked, true, 'onBadgeClick callback must be invoked');

        // Verification of runtime message
        assert.ok(dispatchedMessage, 'A runtime message must be dispatched');
        assert.strictEqual(dispatchedMessage.action, 'revealItem');
        assert.strictEqual(dispatchedMessage.itemId, 'item-sec');
      } finally {
        globalThis.chrome = originalChrome;
      }
    });
  });

  describe('Seam 3: Dynamic DOM Insertions & Debounced MutationObserver', () => {
    let originalMutationObserver;

    beforeEach(() => {
      originalMutationObserver = globalThis.MutationObserver;
    });

    afterEach(() => {
      globalThis.MutationObserver = originalMutationObserver;
    });

    it('observes dynamic node additions with debouncing and avoids re-badging', async () => {
      class MockMutationObserver {
        constructor(callback) {
          this.callback = callback;
          this.target = null;
          MockMutationObserver.instances.push(this);
        }
        observe(target, options) {
          this.target = target;
          this.options = options;
        }
        disconnect() {
          this.target = null;
          const idx = MockMutationObserver.instances.indexOf(this);
          if (idx !== -1) MockMutationObserver.instances.splice(idx, 1);
        }
        notify(mutations) {
          this.callback(mutations, this);
        }
      }
      MockMutationObserver.instances = [];
      globalThis.MutationObserver = MockMutationObserver;

      const items = [
        { id: 'item-spa', title: 'SPA Component Guide', identifier: 'SPA-800', url: 'https://spa.example.com/800' }
      ];

      const scanner = new IndicatorScanner({
        root: dom.doc.body,
        items,
        debounceMs: 20
      });

      scanner.startObserver();
      assert.strictEqual(MockMutationObserver.instances.length, 1, 'MutationObserver must be instantiated');

      // Dynamically add a container to the DOM
      const newDiv = dom.createElement('div');
      newDiv.appendChild(dom.createTextNode('Dynamic SPA content with SPA-800 loaded.'));
      dom.doc.body.appendChild(newDiv);

      // Trigger mutation observer callback
      const mockObserver = MockMutationObserver.instances[0];
      mockObserver.notify([
        {
          type: 'childList',
          addedNodes: [newDiv]
        }
      ]);

      // Before debounce fires, no badge yet
      assert.strictEqual(dom.doc.body.querySelectorAll('.collection-identifier-mark').length, 0);

      // Wait for debounce timer to fire
      await new Promise((r) => setTimeout(r, 40));

      const badges = dom.doc.body.querySelectorAll('.collection-identifier-mark');
      assert.strictEqual(badges.length, 1, 'Debounced observer should trigger scan on dynamic content');
      assert.strictEqual(badges[0].dataset.itemId, 'item-spa');

      // Trigger mutation again without changes to verify idempotent/safe re-scanning
      mockObserver.notify([
        {
          type: 'childList',
          addedNodes: [newDiv]
        }
      ]);
      await new Promise((r) => setTimeout(r, 40));

      const badgesAfter = dom.doc.body.querySelectorAll('.collection-identifier-mark');
      assert.strictEqual(badgesAfter.length, 1, 'Must not create duplicate badges on re-scan');

      // Disconnect observer
      scanner.disconnect();
      assert.strictEqual(MockMutationObserver.instances.length, 0, 'disconnect() must tear down observer');
    });

    it('queues and scans only deduplicated addedNodes subtrees without rescanning untouched siblings or detached nodes', async () => {
      class MockMutationObserver {
        constructor(callback) {
          this.callback = callback;
          MockMutationObserver.instances.push(this);
        }
        observe() {}
        disconnect() {
          const idx = MockMutationObserver.instances.indexOf(this);
          if (idx !== -1) MockMutationObserver.instances.splice(idx, 1);
        }
        notify(mutations) {
          this.callback(mutations, this);
        }
      }
      MockMutationObserver.instances = [];
      globalThis.MutationObserver = MockMutationObserver;

      const items = [
        { id: 'item-spa', title: 'SPA Component Guide', identifier: 'SPA-800', url: 'https://spa.example.com/800' }
      ];

      // Untouched sibling already in DOM (initial scan intentionally not run)
      const untouchedDiv = dom.createElement('div');
      untouchedDiv.appendChild(dom.createTextNode('Pre-existing SPA-800 outside mutation.'));
      dom.doc.body.appendChild(untouchedDiv);

      // Hidden container already in DOM
      const hiddenParent = dom.createElement('div');
      hiddenParent.style.display = 'none';
      dom.doc.body.appendChild(hiddenParent);

      const scanner = new IndicatorScanner({
        root: dom.doc.body,
        items,
        debounceMs: 20
      });
      scanner.startObserver();

      // Dynamic parent + nested child both reported in addedNodes (should be deduplicated)
      const dynamicParent = dom.createElement('div');
      const dynamicChild = dom.createElement('span');
      dynamicChild.appendChild(dom.createTextNode('Nested SPA-800 content.'));
      dynamicParent.appendChild(dynamicChild);
      dom.doc.body.appendChild(dynamicParent);

      // Node dynamically inserted into hidden ancestor (must be skipped)
      const hiddenChild = dom.createElement('span');
      hiddenChild.appendChild(dom.createTextNode('Hidden SPA-800 content.'));
      hiddenParent.appendChild(hiddenChild);

      // Node added then removed before debounce fires (must be skipped)
      const detachedDiv = dom.createElement('div');
      detachedDiv.appendChild(dom.createTextNode('Detached SPA-800 content.'));
      dom.doc.body.appendChild(detachedDiv);
      dom.doc.body.removeChild(detachedDiv);

      MockMutationObserver.instances[0].notify([
        {
          type: 'childList',
          addedNodes: [dynamicParent, dynamicChild, hiddenChild, detachedDiv]
        }
      ]);

      await new Promise((r) => setTimeout(r, 40));

      assert.strictEqual(
        dynamicChild.querySelectorAll('.collection-identifier-mark').length,
        1,
        'Deduplicated added subtree must receive exactly 1 badge'
      );
      assert.strictEqual(
        untouchedDiv.querySelectorAll('.collection-identifier-mark').length,
        0,
        'Untouched sibling outside addedNodes must not be rescanned'
      );
      assert.strictEqual(
        hiddenChild.querySelectorAll('.collection-identifier-mark').length,
        0,
        'Node added inside hidden ancestor must not be badged'
      );
      assert.strictEqual(
        detachedDiv.querySelectorAll('.collection-identifier-mark').length,
        0,
        'Detached node removed before debounce flush must not be badged'
      );

      scanner.disconnect();
    });

    it('skips previously scanned text nodes via WeakSet until new identifiers are added', () => {
      const p = dom.createElement('p');
      const rawText = 'Text mentioning FUTURE-9 later.';
      let valueReads = 0;
      const textNode = dom.createTextNode(rawText);
      let storedValue = rawText;
      Object.defineProperty(textNode, 'nodeValue', {
        get() {
          valueReads++;
          return storedValue;
        },
        set(val) {
          storedValue = String(val);
        }
      });
      p.appendChild(textNode);
      dom.doc.body.appendChild(p);

      const scanner = new IndicatorScanner({
        root: dom.doc.body,
        items: [{ id: '1', title: 'Other', identifier: 'OTHER-1' }]
      });

      scanner.scan();
      const readsAfterFirstScan = valueReads;
      assert.ok(readsAfterFirstScan > 0, 'First scan must inspect unscanned text node');

      // Second scan with unchanged items should skip already-scanned text node
      scanner.scan();
      assert.strictEqual(
        valueReads,
        readsAfterFirstScan,
        'Repeat scan must skip previously scanned text node without re-reading it'
      );

      // Adding a new identifier must invalidate scanned tracking and match FUTURE-9
      scanner.setItems([
        { id: '1', title: 'Other', identifier: 'OTHER-1' },
        { id: '2', title: 'Future 9', identifier: 'FUTURE-9' }
      ]);
      scanner.scan();

      const badges = dom.doc.body.querySelectorAll('.collection-identifier-mark');
      assert.strictEqual(badges.length, 1);
      assert.strictEqual(badges[0].dataset.itemId, '2');
    });

    it('batches getComputedStyle visibility reads before DOM writes and avoids checking non-matching subtrees', () => {
      const originalWindow = globalThis.window;
      const events = [];
      let computedStyleCalls = 0;

      globalThis.window = {
        getComputedStyle: (el) => {
          computedStyleCalls++;
          events.push('read');
          if (el.classList && el.classList.contains('css-hidden')) {
            return { display: 'none', visibility: 'visible' };
          }
          if (el.classList && el.classList.contains('css-invisible')) {
            return { display: 'block', visibility: 'hidden' };
          }
          return { display: 'block', visibility: 'visible' };
        }
      };

      try {
        // 50 non-matching subtrees that should never trigger getComputedStyle
        for (let i = 0; i < 50; i++) {
          const wrapper = dom.createElement('div');
          const p = dom.createElement('p');
          p.appendChild(dom.createTextNode(`Ordinary paragraph ${i} with no saved tokens.`));
          wrapper.appendChild(p);
          dom.doc.body.appendChild(wrapper);
        }

        // Two visible matching paragraphs
        const matchP1 = dom.createElement('p');
        const origInsert1 = matchP1.insertBefore.bind(matchP1);
        matchP1.insertBefore = (...args) => {
          events.push('write');
          return origInsert1(...args);
        };
        matchP1.appendChild(dom.createTextNode('Visible DOC-101 entry.'));
        dom.doc.body.appendChild(matchP1);

        const matchP2 = dom.createElement('p');
        const origInsert2 = matchP2.insertBefore.bind(matchP2);
        matchP2.insertBefore = (...args) => {
          events.push('write');
          return origInsert2(...args);
        };
        matchP2.appendChild(dom.createTextNode('Visible DOC-102 entry.'));
        dom.doc.body.appendChild(matchP2);

        // CSS-hidden and CSS-invisible matching containers
        const cssHidden = dom.createElement('div');
        cssHidden.classList.add('css-hidden');
        cssHidden.appendChild(dom.createTextNode('Hidden DOC-101 entry.'));
        dom.doc.body.appendChild(cssHidden);

        const cssInvisible = dom.createElement('div');
        cssInvisible.classList.add('css-invisible');
        cssInvisible.appendChild(dom.createTextNode('Invisible DOC-102 entry.'));
        dom.doc.body.appendChild(cssInvisible);

        const scanner = new IndicatorScanner({
          root: dom.doc.body,
          items: [
            { id: '1', title: 'Doc 101', identifier: 'DOC-101' },
            { id: '2', title: 'Doc 102', identifier: 'DOC-102' }
          ]
        });

        scanner.scan();

        const badges = dom.doc.body.querySelectorAll('.collection-identifier-mark');
        assert.strictEqual(badges.length, 2, 'Only visible matching nodes should be badged');
        assert.deepStrictEqual(
          badges.map((b) => b.dataset.itemId),
          ['1', '2']
        );

        const firstWriteIdx = events.indexOf('write');
        assert.ok(firstWriteIdx > -1, 'DOM writes should occur for visible matches');
        const readsAfterFirstWrite = events.slice(firstWriteIdx).filter((e) => e === 'read');
        assert.strictEqual(
          readsAfterFirstWrite.length,
          0,
          'No getComputedStyle reads may occur after DOM writes begin'
        );
        assert.ok(
          computedStyleCalls <= 10,
          `Expected getComputedStyle only on matched ancestors (got ${computedStyleCalls} calls)`
        );
      } finally {
        globalThis.window = originalWindow;
      }
    });

    it('scans 1,000 DOM text nodes against 10,000 Collection Items efficiently', () => {
      const items = Array.from({ length: 10000 }, (_, i) => ({
        id: `item-${i}`,
        title: `Collection Item ${i}`,
        identifier: `ITEM-${String(i).padStart(5, '0')}`
      }));

      for (let i = 0; i < 1000; i++) {
        const p = dom.createElement('p');
        const text = i % 50 === 0
          ? `Entry ${i} references ITEM-${String(i * 5).padStart(5, '0')} in list.`
          : `Plain paragraph ${i} with no collection identifier.`;
        p.appendChild(dom.createTextNode(text));
        dom.doc.body.appendChild(p);
      }

      const start = performance.now();
      const scanner = new IndicatorScanner({ root: dom.doc.body, items });
      scanner.scan();
      const elapsedMs = performance.now() - start;

      const badges = dom.doc.body.querySelectorAll('.collection-identifier-mark');
      assert.strictEqual(badges.length, 20, 'Should badge all 20 matching paragraphs');
      assert.ok(elapsedMs < 500, `Expected 10k-item scan to finish quickly, took ${elapsedMs.toFixed(1)}ms`);
    });
  });

  describe('Seam 4: Storage & Runtime Message Synchronization', () => {
    it('retrieves active items with non-empty identifiers from storageAdapter', async () => {
      const storageData = {
        items: [
          { id: '1', title: 'Item 1', identifier: 'ID-001' },
          { id: '2', title: 'Item 2', identifier: '' },
          { id: '3', title: 'Item 3', identifier: null },
          { id: '4', title: 'Item 4' },
          { id: '5', title: 'Item 5', identifier: '  ID-005  ' }
        ]
      };

      const storageAdapter = {
        get: async (keys) => {
          if (keys.includes('items')) return { items: storageData.items };
          return {};
        },
        onChanged: () => () => {}
      };

      const p = dom.createElement('p');
      p.appendChild(dom.createTextNode('Found ID-001 and ID-005 here.'));
      dom.doc.body.appendChild(p);

      const scanner = new IndicatorScanner({
        root: dom.doc.body,
        storageAdapter
      });

      await scanner.loadFromStorage();
      scanner.scan();

      const badges = dom.doc.body.querySelectorAll('.collection-identifier-mark');
      assert.strictEqual(badges.length, 2, 'Should only match items with non-empty identifiers');
      assert.strictEqual(badges[0].dataset.itemId, '1');
      assert.strictEqual(badges[1].dataset.itemId, '5');
    });

    it('updates indicators when storage onChanged fires with new items', async () => {
      let storageChangeCallback = null;
      const storageAdapter = {
        get: async () => ({ items: [] }),
        onChanged: (cb) => {
          storageChangeCallback = cb;
          return () => { storageChangeCallback = null; };
        }
      };

      const p = dom.createElement('p');
      p.appendChild(dom.createTextNode('Document has NEW-777.'));
      dom.doc.body.appendChild(p);

      const scanner = new IndicatorScanner({
        root: dom.doc.body,
        storageAdapter
      });

      await scanner.loadFromStorage();
      scanner.scan();

      assert.strictEqual(dom.doc.body.querySelectorAll('.collection-identifier-mark').length, 0);

      // Trigger storage change
      assert.ok(storageChangeCallback, 'Storage onChanged listener should be registered');
      storageChangeCallback(
        {
          items: {
            newValue: [{ id: '777', title: 'New Item 777', identifier: 'NEW-777' }]
          }
        },
        'local'
      );

      const badges = dom.doc.body.querySelectorAll('.collection-identifier-mark');
      assert.strictEqual(badges.length, 1, 'Should scan and inject badge after storage update');
      assert.strictEqual(badges[0].dataset.itemId, '777');

      scanner.disconnect();
      assert.strictEqual(storageChangeCallback, null, 'disconnect() must remove storage listener');
    });

    it('listens for runtime messages to update identifiers', () => {
      let runtimeMessageListener = null;
      const originalChrome = globalThis.chrome;
      globalThis.chrome = {
        runtime: {
          onMessage: {
            addListener: (fn) => { runtimeMessageListener = fn; },
            removeListener: (fn) => {
              if (runtimeMessageListener === fn) runtimeMessageListener = null;
            }
          }
        }
      };

      try {
        const p = dom.createElement('p');
        p.appendChild(dom.createTextNode('Mentioning MSG-99 in content.'));
        dom.doc.body.appendChild(p);

        const scanner = new IndicatorScanner({
          root: dom.doc.body,
          items: []
        });

        scanner.startMessageListener();
        assert.ok(runtimeMessageListener, 'Message listener should be registered');

        let ack = null;
        runtimeMessageListener(
          {
            action: 'updateIdentifiers',
            items: [{ id: 'msg-item', title: 'Message Item 99', identifier: 'MSG-99' }]
          },
          {},
          (res) => { ack = res; }
        );

        assert.strictEqual(ack?.success, true);
        const badges = dom.doc.body.querySelectorAll('.collection-identifier-mark');
        assert.strictEqual(badges.length, 1);
        assert.strictEqual(badges[0].dataset.itemId, 'msg-item');

        scanner.disconnect();
        assert.strictEqual(runtimeMessageListener, null, 'disconnect() must remove message listener');
      } finally {
        globalThis.chrome = originalChrome;
      }
    });

    it('initIndicatorScanner factory initializes scanner, loads storage, scans DOM, and attaches listeners', async () => {
      let storageRequested = false;
      const storageAdapter = {
        get: async () => {
          storageRequested = true;
          return {
            items: [{ id: 'init-1', title: 'Factory Item', identifier: 'FACT-1' }]
          };
        },
        onChanged: () => () => {}
      };

      const p = dom.createElement('p');
      p.appendChild(dom.createTextNode('Testing FACT-1 inline.'));
      dom.doc.body.appendChild(p);

      const scanner = await initIndicatorScanner({
        root: dom.doc.body,
        storageAdapter
      });

      assert.strictEqual(storageRequested, true, 'Storage must be queried during initialization');
      const badges = dom.doc.body.querySelectorAll('.collection-identifier-mark');
      assert.strictEqual(badges.length, 1, 'Initial scan must be executed upon initialization');
      assert.strictEqual(badges[0].dataset.itemId, 'init-1');

      scanner.disconnect();
    });

    it('skips full-DOM rescan when storage onChanged fires without identifier map changes', async () => {
      let storageChangeCallback = null;
      const initialItems = [
        { id: '1', title: 'Alpha Doc', identifier: 'ALP-1', tags: ['Read'] }
      ];
      const storageAdapter = {
        get: async () => ({ items: initialItems }),
        onChanged: (cb) => {
          storageChangeCallback = cb;
          return () => { storageChangeCallback = null; };
        }
      };

      const p = dom.createElement('p');
      p.appendChild(dom.createTextNode('Contains ALP-1 and BET-2.'));
      dom.doc.body.appendChild(p);

      const scanner = new IndicatorScanner({ root: dom.doc.body, storageAdapter });
      await scanner.loadFromStorage();
      scanner.scan();

      assert.strictEqual(dom.doc.body.querySelectorAll('.collection-identifier-mark').length, 1);

      let scanCalls = 0;
      const originalScan = scanner.scan.bind(scanner);
      scanner.scan = (...args) => {
        scanCalls++;
        return originalScan(...args);
      };

      // Tag-only edit and adding a Collection Item without an identifier should NOT trigger rescan
      storageChangeCallback(
        {
          items: {
            newValue: [
              { id: '1', title: 'Alpha Doc', identifier: 'ALP-1', tags: ['Read', 'Updated'] },
              { id: '2', title: 'Untagged Note', identifier: '' }
            ]
          }
        },
        'local'
      );
      assert.strictEqual(scanCalls, 0, 'Unchanged identifier map must not trigger rescan');

      // Adding a new Collection Item with identifier BET-2 MUST trigger rescan without duplicating ALP-1
      storageChangeCallback(
        {
          items: {
            newValue: [
              { id: '1', title: 'Alpha Doc', identifier: 'ALP-1', tags: ['Read', 'Updated'] },
              { id: '3', title: 'Beta Doc', identifier: 'BET-2' }
            ]
          }
        },
        'local'
      );
      assert.strictEqual(scanCalls, 1, 'Added identifier must trigger rescan');

      const badges = dom.doc.body.querySelectorAll('.collection-identifier-mark');
      assert.strictEqual(badges.length, 2, 'Should badge BET-2 without duplicating ALP-1');
      assert.deepStrictEqual(
        badges.map((b) => b.dataset.itemId),
        ['1', '3']
      );

      scanner.disconnect();
    });

    it('defaults to the shared ChromeStorageAdapter seam when no storageAdapter is passed', async () => {
      let registeredListener = null;
      const originalChrome = globalThis.chrome;
      globalThis.chrome = {
        storage: {
          local: {
            get: (keys, cb) => {
              cb({
                items: [{ id: 'c1', title: 'Chrome Item', identifier: 'CHR-1' }]
              });
            }
          },
          onChanged: {
            addListener: (fn) => { registeredListener = fn; },
            removeListener: (fn) => {
              if (registeredListener === fn) registeredListener = null;
            }
          }
        }
      };

      try {
        const p = dom.createElement('p');
        p.appendChild(dom.createTextNode('Tokens CHR-1 and CHR-2.'));
        dom.doc.body.appendChild(p);

        const scanner = new IndicatorScanner({ root: dom.doc.body });
        await scanner.loadFromStorage();
        scanner.scan();

        assert.strictEqual(dom.doc.body.querySelectorAll('.collection-identifier-mark').length, 1);
        assert.ok(registeredListener, 'Shared ChromeStorageAdapter must register chrome.storage.onChanged listener');

        // Ignore non-local storage area updates
        registeredListener(
          { items: { newValue: [{ id: 'c1', title: 'Chrome Item', identifier: 'CHR-1' }, { id: 'c2', title: 'Sync Item', identifier: 'CHR-2' }] } },
          'sync'
        );
        assert.strictEqual(dom.doc.body.querySelectorAll('.collection-identifier-mark').length, 1);

        // React to local storage area updates
        registeredListener(
          { items: { newValue: [{ id: 'c1', title: 'Chrome Item', identifier: 'CHR-1' }, { id: 'c2', title: 'Local Item', identifier: 'CHR-2' }] } },
          'local'
        );
        assert.strictEqual(dom.doc.body.querySelectorAll('.collection-identifier-mark').length, 2);

        scanner.disconnect();
        assert.strictEqual(registeredListener, null, 'disconnect() must unsubscribe shared ChromeStorageAdapter listener');
      } finally {
        globalThis.chrome = originalChrome;
      }
    });

    it('exposes content/identifierMatcher.js and storageAdapter.js in manifest web_accessible_resources', () => {
      const resources = (manifestJson.web_accessible_resources || []).flatMap((entry) => entry.resources || []);
      assert.strictEqual(resources.includes('content/identifierMatcher.js'), true);
      assert.strictEqual(resources.includes('storageAdapter.js'), true);
    });
  });

  describe('CSS Isolation & Scoped Styles (content/indicatorScanner.css)', () => {
    it('defines isolated, scoped reset rules and styling for checkmark badge', () => {
      assert.strictEqual(indicatorScannerCss.includes('.collection-identifier-mark'), true);
      assert.strictEqual(indicatorScannerCss.includes('all: initial'), true, 'Should use all: initial for isolation');
      assert.strictEqual(indicatorScannerCss.includes('cursor: pointer'), true);
      assert.strictEqual(indicatorScannerCss.includes('border-radius: 50%'), true);
      assert.strictEqual(indicatorScannerCss.includes('.collection-identifier-mark:hover'), true);
    });

    it('defines isolated tooltip styles and hover visibility', () => {
      assert.strictEqual(indicatorScannerCss.includes('.collection-identifier-mark .collection-identifier-tooltip'), true);
      assert.strictEqual(indicatorScannerCss.includes('pointer-events: none'), true);
      assert.strictEqual(indicatorScannerCss.includes('visibility: hidden'), true);
      assert.strictEqual(indicatorScannerCss.includes('.collection-identifier-mark:hover .collection-identifier-tooltip'), true);
    });
  });
});
