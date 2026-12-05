// collectionListViewport.js - Deep Collection List Viewport:
// Virtualized rendering, single-container event delegation, and offset-based scroll-to-highlight lifecycle.

const ITEM_GAP = 10;
const LIST_PADDING = 12;
const DEFAULT_VIEWPORT_HEIGHT = 600;
const ESTIMATED_IMAGE_ITEM_HEIGHT = 142;
const ESTIMATED_TEXT_ITEM_HEIGHT = 84;
const DEFAULT_OVERSCAN = 15;
const DEFAULT_HIGHLIGHT_DURATION = 3000;

function estimateItemHeight(item) {
  return item && item.imageUrl ? ESTIMATED_IMAGE_ITEM_HEIGHT : ESTIMATED_TEXT_ITEM_HEIGHT;
}

/**
 * Render a single Collection Item card element without per-element event listeners.
 * All card and Tag chip interactions are handled via container delegation in CollectionListViewport.
 *
 * @param {Object} item - Collection Item data object
 * @param {Document} [doc=globalThis.document] - DOM Document
 * @returns {HTMLElement}
 */
export function renderItemElement(item, doc = globalThis.document) {
  const listItem = doc.createElement('li');
  listItem.className = 'listItem';
  listItem.id = `item-${item.id}`;
  listItem.dataset.id = item.id;
  listItem.dataset.url = item.url;

  const textContainer = doc.createElement('div');
  const itemTitleSpan = doc.createElement('span');
  itemTitleSpan.className = 'item-title';
  itemTitleSpan.innerText = item.title;
  textContainer.appendChild(itemTitleSpan);

  const actors = item.actors || [];
  if (actors.length > 0) {
    const itemActorSpan = doc.createElement('span');
    itemActorSpan.className = 'item-actor';
    itemActorSpan.innerText = `${actors.join(', ')}`;
    textContainer.appendChild(itemActorSpan);
  }

  const rawTags = Array.isArray(item.tags)
    ? item.tags.filter(t => typeof t === 'string' && t.trim().length > 0)
    : [];
  if (rawTags.length > 0) {
    const itemTagsContainer = doc.createElement('div');
    itemTagsContainer.className = 'item-tags';
    const displayTags = rawTags.slice(0, 3);
    displayTags.forEach((tag, idx) => {
      if (idx > 0) {
        itemTagsContainer.appendChild(doc.createTextNode(' '));
      }
      const tagSpan = doc.createElement('span');
      tagSpan.className = 'item-tag';
      const cleanTag = tag.trim();
      tagSpan.dataset.tag = cleanTag;
      tagSpan.innerText = cleanTag.startsWith('#') ? cleanTag : `#${cleanTag}`;
      itemTagsContainer.appendChild(tagSpan);
    });
    textContainer.appendChild(itemTagsContainer);
  }

  listItem.appendChild(textContainer);

  if (item.imageUrl) {
    const itemImage = doc.createElement('img');
    itemImage.className = 'item-image';
    itemImage.src = item.imageUrl;
    itemImage.loading = 'lazy';
    itemImage.onerror = (e) => { e.target.style.display = 'none'; };
    listItem.appendChild(itemImage);
  }

  return listItem;
}

/**
 * Create a Collection List Viewport managing virtualized rendering,
 * delegated card/Tag/context-menu interactions, and scroll-to-highlight lifecycle.
 */
export function createCollectionListViewport({
  container,
  doc = globalThis.document,
  onItemClick,
  onItemContextMenu,
  onTagClick,
  overscan = DEFAULT_OVERSCAN,
  highlightDuration = DEFAULT_HIGHLIGHT_DURATION
}) {
  let items = [];
  let itemIndexById = new Map();
  let heights = [];
  let offsets = [];
  let totalHeight = 0;
  const measuredHeights = new Map();

  let renderedStart = -1;
  let renderedEnd = -1;
  let renderedNodesById = new Map();

  let highlightedId = null;
  let highlightTimerId = null;
  let imageLoadCleanup = null;

  function createSpacerElement(position) {
    const el = doc.createElement('li');
    el.className = 'viewport-spacer';
    el.dataset.spacer = position;
    el.style.flexShrink = '0';
    el.style.pointerEvents = 'none';
    el.style.height = '0px';
    return el;
  }

  const topSpacerEl = createSpacerElement('top');
  const bottomSpacerEl = createSpacerElement('bottom');

  function getViewportHeight() {
    return container.clientHeight > 0 ? container.clientHeight : DEFAULT_VIEWPORT_HEIGHT;
  }

  function rebuildMetrics() {
    heights = new Array(items.length);
    offsets = new Array(items.length);
    let y = 0;
    for (let i = 0; i < items.length; i++) {
      offsets[i] = y;
      const h = measuredHeights.get(items[i].id) || estimateItemHeight(items[i]);
      heights[i] = h;
      y += h + (i < items.length - 1 ? ITEM_GAP : 0);
    }
    totalHeight = y;
  }

  function findFirstVisibleIndex(scrollTop) {
    let low = 0;
    let high = items.length - 1;
    let ans = items.length - 1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (offsets[mid] + heights[mid] >= scrollTop) {
        ans = mid;
        high = mid - 1;
      } else {
        low = mid + 1;
      }
    }
    return ans;
  }

  function computeRange() {
    if (items.length === 0) {
      return { start: 0, end: -1 };
    }
    const scrollTop = Math.max(0, container.scrollTop || 0);
    const viewportBottom = scrollTop + getViewportHeight();
    const firstVisible = findFirstVisibleIndex(scrollTop);

    let lastVisible = firstVisible;
    while (lastVisible < items.length - 1 && offsets[lastVisible] <= viewportBottom) {
      lastVisible++;
    }

    const start = Math.max(0, firstVisible - overscan);
    const end = Math.min(items.length - 1, lastVisible + overscan);
    return { start, end };
  }

  function updateSpacers(start, end) {
    if (items.length === 0 || end < start) {
      topSpacerEl.style.height = '0px';
      bottomSpacerEl.style.height = '0px';
      if (topSpacerEl.parentNode === container) container.removeChild(topSpacerEl);
      if (bottomSpacerEl.parentNode === container) container.removeChild(bottomSpacerEl);
      return;
    }

    const topHeight = start > 0 ? Math.max(0, offsets[start] - ITEM_GAP) : 0;
    const renderedBottom = offsets[end] + heights[end];
    const bottomHeight = end < items.length - 1 ? Math.max(0, totalHeight - renderedBottom - ITEM_GAP) : 0;

    if (topHeight > 0) {
      topSpacerEl.style.height = `${topHeight}px`;
      if (container.children[0] !== topSpacerEl) {
        container.insertBefore(topSpacerEl, container.firstChild || null);
      }
    } else {
      topSpacerEl.style.height = '0px';
      if (topSpacerEl.parentNode === container) {
        container.removeChild(topSpacerEl);
      }
    }

    if (bottomHeight > 0) {
      bottomSpacerEl.style.height = `${bottomHeight}px`;
      if (container.children[container.children.length - 1] !== bottomSpacerEl) {
        container.appendChild(bottomSpacerEl);
      }
    } else {
      bottomSpacerEl.style.height = '0px';
      if (bottomSpacerEl.parentNode === container) {
        container.removeChild(bottomSpacerEl);
      }
    }
  }

  function renderWindow(force = false) {
    const { start, end } = computeRange();
    if (!force && start === renderedStart && end === renderedEnd) {
      return;
    }

    if (items.length === 0 || end < start) {
      renderedStart = start;
      renderedEnd = end;
      renderedNodesById = new Map();
      container.innerHTML = '';
      updateSpacers(start, end);
      return;
    }

    const canReconcile =
      !force &&
      renderedNodesById.size > 0 &&
      renderedStart !== -1 &&
      start <= renderedEnd &&
      end >= renderedStart;

    const newlyMounted = [];

    if (canReconcile) {
      const nextIds = new Set();
      for (let i = start; i <= end; i++) {
        nextIds.add(items[i].id);
      }

      // Remove only nodes that scrolled out of [start, end]
      for (const [id, node] of renderedNodesById.entries()) {
        if (!nextIds.has(id)) {
          if (node.parentNode === container) {
            container.removeChild(node);
          }
          renderedNodesById.delete(id);
        }
      }

      // Position top/bottom spacers before reconciling surviving cards
      updateSpacers(start, end);

      // Reconcile [start, end] in-place between topSpacerEl and bottomSpacerEl
      const nextNodesById = new Map();
      let cursorIndex = topSpacerEl.parentNode === container ? 1 : 0;
      for (let i = start; i <= end; i++) {
        const item = items[i];
        let node = renderedNodesById.get(item.id);
        if (node) {
          if (highlightedId !== null && item.id === highlightedId) {
            node.classList.add('highlighted');
          } else {
            node.classList.remove('highlighted');
          }
          const currentAtCursor = container.children[cursorIndex];
          if (currentAtCursor !== node) {
            container.insertBefore(node, currentAtCursor || null);
          }
        } else {
          node = renderItemElement(item, doc);
          if (highlightedId !== null && item.id === highlightedId) {
            node.classList.add('highlighted');
          }
          const refNode = container.children[cursorIndex] || null;
          if (refNode) {
            container.insertBefore(node, refNode);
          } else {
            container.appendChild(node);
          }
          newlyMounted.push({ index: i, item, node });
        }
        nextNodesById.set(item.id, node);
        cursorIndex++;
      }

      renderedStart = start;
      renderedEnd = end;
      renderedNodesById = nextNodesById;
      updateSpacers(start, end);
    } else {
      // Update spacers first so scrollHeight never collapses to 0 while swapping cards
      updateSpacers(start, end);

      for (const node of renderedNodesById.values()) {
        if (node.parentNode === container) {
          container.removeChild(node);
        }
      }

      renderedStart = start;
      renderedEnd = end;
      renderedNodesById = new Map();

      const fragment = doc.createDocumentFragment();
      for (let i = start; i <= end; i++) {
        const item = items[i];
        const node = renderItemElement(item, doc);
        if (highlightedId !== null && item.id === highlightedId) {
          node.classList.add('highlighted');
        }
        renderedNodesById.set(item.id, node);
        newlyMounted.push({ index: i, item, node });
        fragment.appendChild(node);
      }

      if (bottomSpacerEl.parentNode === container) {
        container.insertBefore(fragment, bottomSpacerEl);
      } else {
        container.appendChild(fragment);
      }
    }

    // Opportunistically record real rendered heights for newly mounted nodes
    const firstVisible = findFirstVisibleIndex(Math.max(0, container.scrollTop || 0));
    let heightsChanged = false;
    let aboveViewportDelta = 0;
    for (const { index, item, node } of newlyMounted) {
      if (node && node.offsetHeight > 0 && node.offsetHeight !== heights[index]) {
        const delta = node.offsetHeight - heights[index];
        measuredHeights.set(item.id, node.offsetHeight);
        if (canReconcile && index < firstVisible) {
          aboveViewportDelta += delta;
        }
        heightsChanged = true;
      }
    }
    if (heightsChanged) {
      rebuildMetrics();
      updateSpacers(renderedStart, renderedEnd);
      if (aboveViewportDelta !== 0) {
        container.scrollTop = Math.max(0, (container.scrollTop || 0) + aboveViewportDelta);
      }
    }
  }

  function clearImageLoadListener() {
    if (imageLoadCleanup) {
      imageLoadCleanup();
      imageLoadCleanup = null;
    }
  }

  function clearHighlight() {
    if (highlightTimerId !== null) {
      clearTimeout(highlightTimerId);
      highlightTimerId = null;
    }
    clearImageLoadListener();

    if (highlightedId !== null) {
      const activeNode = renderedNodesById.get(highlightedId);
      if (activeNode) {
        activeNode.classList.remove('highlighted');
      }
      highlightedId = null;
    }
  }

  function centerScrollOnIndex(index) {
    const viewportHeight = getViewportHeight();
    const itemTop = LIST_PADDING + offsets[index];
    const itemHeight = heights[index];
    const maxScrollTop = Math.max(0, totalHeight + LIST_PADDING * 2 - viewportHeight);
    const centered = itemTop - (viewportHeight - itemHeight) / 2;
    container.scrollTop = Math.max(0, Math.min(maxScrollTop, centered));
  }

  // Center a mounted card exclusively within container.scrollTop (never scrolling ancestor overflow:hidden views)
  function alignNodeInContainer(node) {
    if (!node || typeof node.getBoundingClientRect !== 'function' || typeof container.getBoundingClientRect !== 'function') {
      return;
    }
    const containerRect = container.getBoundingClientRect();
    const nodeRect = node.getBoundingClientRect();
    if (containerRect.height <= 0 || nodeRect.height <= 0) {
      return;
    }
    const targetScrollTop =
      (container.scrollTop || 0) +
      (nodeRect.top - containerRect.top) -
      (containerRect.height - nodeRect.height) / 2;
    container.scrollTop = Math.max(0, targetScrollTop);
  }

  function setItems(nextItems) {
    items = Array.isArray(nextItems) ? nextItems : [];
    itemIndexById = new Map();
    for (let i = 0; i < items.length; i++) {
      itemIndexById.set(items[i].id, i);
    }
    if (highlightedId !== null && !itemIndexById.has(highlightedId)) {
      clearHighlight();
    }
    rebuildMetrics();
    const maxScrollTop = Math.max(0, totalHeight - getViewportHeight());
    if ((container.scrollTop || 0) > maxScrollTop) {
      container.scrollTop = maxScrollTop;
    }
    renderWindow(true);
  }

  function scrollToAndHighlight(itemId) {
    const index = itemIndexById.get(itemId);
    if (index === undefined) {
      return false;
    }

    clearHighlight();
    highlightedId = itemId;
    centerScrollOnIndex(index);
    renderWindow(true);
    centerScrollOnIndex(index);
    renderWindow(false);

    const mountedNode = renderedNodesById.get(itemId);
    if (mountedNode) {
      alignNodeInContainer(mountedNode);
      const img = mountedNode.querySelector('img');
      if (img && img.complete === false) {
        const onImageLoad = () => {
          if (highlightedId !== itemId) return;
          const currentIdx = itemIndexById.get(itemId);
          if (currentIdx === undefined) return;
          if (mountedNode.offsetHeight > 0 && mountedNode.offsetHeight !== heights[currentIdx]) {
            measuredHeights.set(itemId, mountedNode.offsetHeight);
            rebuildMetrics();
          }
          centerScrollOnIndex(currentIdx);
          renderWindow(false);
          const refreshedNode = renderedNodesById.get(itemId);
          alignNodeInContainer(refreshedNode);
        };
        img.addEventListener('load', onImageLoad, { once: true });
        imageLoadCleanup = () => {
          img.removeEventListener('load', onImageLoad);
        };
      }
    }

    highlightTimerId = setTimeout(() => {
      if (highlightedId === itemId) {
        clearHighlight();
      }
    }, highlightDuration);

    return true;
  }

  function handleScroll() {
    renderWindow(false);
  }

  function handleClick(e) {
    const target = e.target;
    if (!target || typeof target.closest !== 'function') return;

    const tagEl = target.closest('.item-tag');
    if (tagEl) {
      e.stopPropagation();
      if (onTagClick) {
        onTagClick(tagEl.dataset.tag, e);
      }
      return;
    }

    const li = target.closest('.listItem');
    if (li && onItemClick) {
      const idx = itemIndexById.get(li.dataset.id);
      if (idx !== undefined) {
        onItemClick(items[idx], e);
      }
    }
  }

  function handleContextMenu(e) {
    const target = e.target;
    if (!target || typeof target.closest !== 'function') return;

    const li = target.closest('.listItem');
    if (li) {
      e.preventDefault();
      if (onItemContextMenu) {
        const idx = itemIndexById.get(li.dataset.id);
        if (idx !== undefined) {
          onItemContextMenu(items[idx], e);
        }
      }
    }
  }

  container.addEventListener('scroll', handleScroll);
  container.addEventListener('click', handleClick);
  container.addEventListener('contextmenu', handleContextMenu);

  function destroy() {
    clearHighlight();
    container.removeEventListener('scroll', handleScroll);
    container.removeEventListener('click', handleClick);
    container.removeEventListener('contextmenu', handleContextMenu);
    items = [];
    itemIndexById.clear();
    renderedNodesById.clear();
    renderedStart = -1;
    renderedEnd = -1;
  }

  return {
    setItems,
    scrollToAndHighlight,
    clearHighlight,
    destroy
  };
}
