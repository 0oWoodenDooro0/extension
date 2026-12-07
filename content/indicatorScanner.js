// content/indicatorScanner.js
// In-page DOM text scanner that inspects visible text nodes and anchor tags against collected identifiers
// and injects isolated inline checkmark indicator badges directly behind matches.

import { IdentifierMatcher } from './identifierMatcher.js';
import { ChromeStorageAdapter } from '../storageAdapter.js';

const IGNORED_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'TEXTAREA',
  'INPUT',
  'NOSCRIPT',
  'TEMPLATE',
  'SVG',
  'CANVAS',
  'IFRAME',
  'SELECT',
  'OPTION'
]);

function isBadgeElement(node) {
  return Boolean(
    node &&
    node.nodeType === 1 &&
    node.classList &&
    (node.classList.contains('collection-identifier-mark') ||
      node.classList.contains('collection-identifier-tooltip'))
  );
}

function isInlineHidden(el) {
  if (!el || el.nodeType !== 1) return false;
  if (el.hidden) return true;
  if (el.style && (el.style.display === 'none' || el.style.visibility === 'hidden')) {
    return true;
  }
  return false;
}

function isComputedElementVisible(el, visibilityCache) {
  if (!el || el.nodeType !== 1) return true;
  const cached = visibilityCache.get(el);
  if (cached !== undefined) return cached;

  let visible = !isInlineHidden(el);
  if (visible && typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    try {
      const style = window.getComputedStyle(el);
      if (style && (style.display === 'none' || style.visibility === 'hidden')) {
        visible = false;
      }
    } catch {
      // ignore
    }
  }

  visibilityCache.set(el, visible);
  return visible;
}

function isSubtreeComputedVisible(startEl, stopRoot, visibilityCache) {
  let current = startEl;
  while (current) {
    if (current.nodeType === 1 && !isComputedElementVisible(current, visibilityCache)) {
      return false;
    }
    if (current === stopRoot) break;
    current = current.parentElement || current.parentNode;
  }
  return true;
}

function isWithinRoot(node, boundaryRoot) {
  if (!boundaryRoot) return true;
  let current = node;
  while (current) {
    if (current === boundaryRoot) return true;
    current = current.parentNode;
  }
  return false;
}

function hasIgnoredOrHiddenAncestor(node, stopRoot) {
  let current = node.parentElement || node.parentNode;
  while (current) {
    if (current.nodeType === 1) {
      if (
        IGNORED_TAGS.has(current.tagName.toUpperCase()) ||
        isBadgeElement(current) ||
        isInlineHidden(current)
      ) {
        return true;
      }
    }
    if (current === stopRoot) break;
    current = current.parentElement || current.parentNode;
  }
  return false;
}

function deduplicateRoots(nodes, boundaryRoot) {
  const connected = [];
  for (const node of nodes) {
    if (node && isWithinRoot(node, boundaryRoot)) {
      connected.push(node);
    }
  }
  if (connected.length <= 1) return connected;

  const nodeSet = new Set(connected);
  const deduplicated = [];
  for (const node of connected) {
    let parent = node.parentNode;
    let coveredByAncestor = false;
    while (parent) {
      if (nodeSet.has(parent)) {
        coveredByAncestor = true;
        break;
      }
      if (parent === boundaryRoot) break;
      parent = parent.parentNode;
    }
    if (!coveredByAncestor) {
      deduplicated.push(node);
    }
  }
  return deduplicated;
}

export class IndicatorScanner {
  constructor(options = {}) {
    this.root = options.root || (typeof document !== 'undefined' ? document.body : null);
    this.storageAdapter = options.storageAdapter || new ChromeStorageAdapter();
    this.onBadgeClick = options.onBadgeClick || null;
    this.debounceMs = options.debounceMs !== undefined ? options.debounceMs : 150;
    this.isScanning = false;
    this.debounceTimer = null;
    this.observer = null;
    this.observedRoot = null;
    this.storageUnsubscribe = null;
    this.messageListener = null;
    this.items = [];
    this.identifierMap = new Map();
    this.matcher = new IdentifierMatcher();
    this.scannedTextNodes = new WeakSet();
    this.pendingRoots = new Set();

    this.setItems(options.items || []);
  }

  /**
   * Updates the active Collection Items and diffs the identifier map.
   * Returns true if at least one new identifier was added (warranting a rescan).
   */
  setItems(items) {
    const nextItems = Array.isArray(items)
      ? items.filter(
          (item) => item && typeof item.identifier === 'string' && item.identifier.trim().length > 0
        )
      : [];

    const nextMap = new Map();
    for (const item of nextItems) {
      const lower = item.identifier.trim().toLowerCase();
      if (!nextMap.has(lower)) {
        nextMap.set(lower, item);
      }
    }

    let hasAddedKey = false;
    let hasMetadataChange = false;
    for (const [lower, item] of nextMap) {
      const prev = this.identifierMap.get(lower);
      if (!prev) {
        hasAddedKey = true;
        break;
      }
      if (prev.id !== item.id || prev.title !== item.title || prev.identifier !== item.identifier) {
        hasMetadataChange = true;
      }
    }

    const keysChanged = hasAddedKey || nextMap.size !== this.identifierMap.size;
    if (!keysChanged && !hasMetadataChange) {
      return false;
    }

    this.items = nextItems;
    this.identifierMap = nextMap;
    this.matcher.build(nextItems);
    if (keysChanged) {
      this.scannedTextNodes = new WeakSet();
    }
    return hasAddedKey;
  }

  createBadgeElement(item) {
    const doc = (this.root && this.root.ownerDocument) || globalThis.document;
    const badge = doc.createElement('span');
    badge.className = 'collection-identifier-mark';
    badge.setAttribute('title', item.title || '');
    badge.title = item.title || '';
    badge.dataset.itemId = item.id || '';
    badge.dataset.identifier = item.identifier || '';

    // Visible checkmark
    const checkmarkNode = doc.createTextNode('✓');
    badge.appendChild(checkmarkNode);

    // Styled Tooltip element
    const tooltip = doc.createElement('span');
    tooltip.className = 'collection-identifier-tooltip';
    tooltip.textContent = item.title || '';
    badge.appendChild(tooltip);

    // Click handler with propagation and navigation prevention
    badge.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();

      if (typeof this.onBadgeClick === 'function') {
        this.onBadgeClick(item, e);
      }

      if (typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.sendMessage === 'function') {
        try {
          chrome.runtime.sendMessage({
            action: 'revealItem',
            itemId: item.id,
            identifier: item.identifier,
            title: item.title,
            item
          }, () => {
            if (chrome.runtime.lastError) {
              // Ignore error if sidebar is not open
            }
          });
        } catch {
          // ignore
        }
      }
    });

    return badge;
  }

  scan(targetNode = null) {
    if (this.matcher.size === 0) return;
    const rootNode = targetNode || this.root;
    if (!rootNode) return;
    this._scanRoots([rootNode]);
  }

  _scanRoots(roots) {
    if (this.matcher.size === 0 || roots.length === 0) return;

    this.isScanning = true;
    try {
      // Phase 1: Collect unscanned text nodes (no getComputedStyle, no DOM writes).
      const textNodes = [];
      const walk = (node) => {
        if (!node) return;
        if (node.nodeType === 1) {
          if (
            IGNORED_TAGS.has(node.tagName.toUpperCase()) ||
            isBadgeElement(node) ||
            isInlineHidden(node)
          ) {
            return;
          }
          if (node.childNodes) {
            const children = Array.from(node.childNodes);
            for (const child of children) {
              walk(child);
            }
          }
        } else if (node.nodeType === 3) {
          if (!this.scannedTextNodes.has(node)) {
            textNodes.push(node);
          }
        }
      };

      const boundaryRoot = this.observedRoot || this.root;
      for (const rootNode of roots) {
        if (!rootNode) continue;
        if (rootNode !== boundaryRoot && hasIgnoredOrHiddenAncestor(rootNode, boundaryRoot)) {
          continue;
        }
        walk(rootNode);
      }

      if (textNodes.length === 0) return;

      // Phase 2: Pure in-memory linear-time matching.
      const matchedEntries = [];
      for (const textNode of textNodes) {
        if (!textNode.parentNode) continue;
        const parent = textNode.parentElement || textNode.parentNode;
        if (isBadgeElement(parent)) continue;

        const value = textNode.nodeValue;
        if (!value) {
          this.scannedTextNodes.add(textNode);
          continue;
        }

        const matches = this.matcher.findMatches(value);
        if (matches.length === 0) {
          this.scannedTextNodes.add(textNode);
          continue;
        }
        matchedEntries.push({ textNode, matches });
      }

      if (matchedEntries.length === 0) return;

      // Phase 3: Batched computed-style visibility reads (strictly before any DOM write).
      const visibleEntries = [];
      const visibilityCache = new Map();
      for (const entry of matchedEntries) {
        const parent = entry.textNode.parentElement || entry.textNode.parentNode;
        if (isSubtreeComputedVisible(parent, boundaryRoot, visibilityCache)) {
          visibleEntries.push(entry);
        }
      }

      // Phase 4: Batched DOM writes (splitText + insertBefore).
      for (const { textNode, matches } of visibleEntries) {
        this._applyMatchesToTextNode(textNode, matches);
      }
    } finally {
      this.isScanning = false;
    }
  }

  _applyMatchesToTextNode(textNode, matches) {
    if (!textNode || !textNode.parentNode || !textNode.nodeValue) return;
    this.scannedTextNodes.add(textNode);

    let currentNode = textNode;
    let offset = 0;

    for (const match of matches) {
      const relativeStart = match.start - offset;
      const matchLength = match.end - match.start;

      // Check if node is already badged directly behind
      if (
        relativeStart + matchLength === currentNode.nodeValue.length &&
        currentNode.nextSibling &&
        currentNode.nextSibling.classList &&
        currentNode.nextSibling.classList.contains('collection-identifier-mark')
      ) {
        break;
      }

      // Split text node:
      // 1. Text before match
      const matchedNode = currentNode.splitText(relativeStart);
      // 2. Text after match
      const remainingNode = matchedNode.splitText(matchLength);

      this.scannedTextNodes.add(currentNode);
      this.scannedTextNodes.add(matchedNode);
      this.scannedTextNodes.add(remainingNode);

      // Create and inject badge directly behind matchedNode
      const badge = this.createBadgeElement(match.item);
      if (matchedNode.parentNode) {
        matchedNode.parentNode.insertBefore(badge, remainingNode);
      }

      currentNode = remainingNode;
      offset = match.end;
    }
  }

  debouncedScan() {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      if (this.pendingRoots.size > 0) {
        const queued = Array.from(this.pendingRoots);
        this.pendingRoots.clear();
        const roots = deduplicateRoots(queued, this.observedRoot || this.root);
        this._scanRoots(roots);
      } else {
        this.scan();
      }
    }, this.debounceMs);
  }

  startObserver(targetNode = null) {
    const rootNode = targetNode || this.root;
    if (!rootNode) return;
    const ObserverClass = typeof MutationObserver !== 'undefined'
      ? MutationObserver
      : (typeof globalThis !== 'undefined' ? globalThis.MutationObserver : null);

    if (!ObserverClass) return;

    if (this.observer) {
      this.observer.disconnect();
    }

    this.observedRoot = rootNode;

    this.observer = new ObserverClass((mutations) => {
      if (this.isScanning) return;

      let queuedAny = false;
      for (const mutation of mutations) {
        if (mutation.type !== 'childList') continue;
        const added = mutation.addedNodes || [];
        for (const node of added) {
          if (!node) continue;
          if (node.nodeType === 1) {
            if (IGNORED_TAGS.has(node.tagName.toUpperCase()) || isBadgeElement(node)) {
              continue;
            }
            this.pendingRoots.add(node);
            queuedAny = true;
          } else if (node.nodeType === 3) {
            if (this.scannedTextNodes.has(node)) {
              continue;
            }
            this.pendingRoots.add(node);
            queuedAny = true;
          }
        }
      }

      if (queuedAny) {
        this.debouncedScan();
      }
    });

    this.observer.observe(rootNode, {
      childList: true,
      subtree: true
    });
  }

  disconnect() {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.pendingRoots.clear();
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
      this.observedRoot = null;
    }
    if (typeof this.storageUnsubscribe === 'function') {
      this.storageUnsubscribe();
      this.storageUnsubscribe = null;
    }
    if (this.messageListener && typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
      chrome.runtime.onMessage.removeListener(this.messageListener);
      this.messageListener = null;
    }
  }

  async loadFromStorage() {
    let items = [];
    if (this.storageAdapter && typeof this.storageAdapter.get === 'function') {
      const res = await this.storageAdapter.get(['items']);
      items = res?.items || [];
      if (typeof this.storageAdapter.onChanged === 'function' && !this.storageUnsubscribe) {
        this.storageUnsubscribe = this.storageAdapter.onChanged((changes) => {
          if (changes && changes.items && Array.isArray(changes.items.newValue)) {
            if (this.setItems(changes.items.newValue)) {
              this.scan();
            }
          }
        });
      }
    }

    this.setItems(items);
  }

  startMessageListener() {
    if (this.messageListener) return;
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
      this.messageListener = (request, sender, sendResponse) => {
        if (!request || typeof request !== 'object') return false;
        if (request.action === 'updateIdentifiers' && Array.isArray(request.items)) {
          if (this.setItems(request.items)) {
            this.scan();
          }
          if (typeof sendResponse === 'function') sendResponse({ success: true });
          return true;
        }
        if (request.action === 'rescanIdentifiers') {
          this.scannedTextNodes = new WeakSet();
          this.scan();
          if (typeof sendResponse === 'function') sendResponse({ success: true });
          return true;
        }
        return false;
      };
      chrome.runtime.onMessage.addListener(this.messageListener);
    }
  }
}

/**
 * Initializes the in-page DOM text scanner with storage synchronization and MutationObserver.
 */
export async function initIndicatorScanner(options = {}) {
  const scanner = new IndicatorScanner(options);
  await scanner.loadFromStorage();
  scanner.scan();
  scanner.startObserver();
  scanner.startMessageListener();
  return scanner;
}

// Auto-initialize when loaded in an active browser tab (and not in unit tests)
if (
  typeof window !== 'undefined' &&
  typeof document !== 'undefined' &&
  typeof chrome !== 'undefined' &&
  chrome.runtime &&
  chrome.runtime.id &&
  !globalThis.__IS_UNIT_TEST__
) {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      initIndicatorScanner().catch((err) => {
        console.error('[IndicatorScanner] Auto-initialization error:', err);
      });
    });
  } else {
    initIndicatorScanner().catch((err) => {
      console.error('[IndicatorScanner] Auto-initialization error:', err);
    });
  }
}
