// collectionListViewport.js - Deep Collection List Viewport:
// Virtualized rendering, single-container event delegation, and offset-based scroll-to-highlight lifecycle.

const ITEM_GAP = 10;
const LIST_PADDING = 12;
const DEFAULT_VIEWPORT_HEIGHT = 600;
const ESTIMATED_IMAGE_ITEM_HEIGHT = 142;
const ESTIMATED_TEXT_ITEM_HEIGHT = 84;
const DEFAULT_OVERSCAN = 6;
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
      container.style.paddingTop = '';
      container.style.paddingBottom = '';
      return;
    }
    const topSpacer = start > 0 ? offsets[start] : 0;
    const renderedBottom = offsets[end] + heights[end];
    const bottomSpacer = end < items.length - 1 ? Math.max(0, totalHeight - renderedBottom) : 0;

    container.style.paddingTop = topSpacer > 0 ? `${LIST_PADDING + topSpacer}px` : '';
    container.style.paddingBottom = bottomSpacer > 0 ? `${LIST_PADDING + bottomSpacer}px` : '';
  }

  function renderWindow(force = false) {
    const { start, end } = computeRange();
    if (!force && start === renderedStart && end === renderedEnd) {
      return;
    }

    renderedStart = start;
    renderedEnd = end;
    renderedNodesById = new Map();

    container.innerHTML = '';
    updateSpacers(start, end);

    if (items.length === 0 || end < start) {
      return;
    }

    const fragment = doc.createDocumentFragment();
    for (let i = start; i <= end; i++) {
      const item = items[i];
      const node = renderItemElement(item, doc);
      if (highlightedId !== null && item.id === highlightedId) {
        node.classList.add('highlighted');
      }
      renderedNodesById.set(item.id, node);
      fragment.appendChild(node);
    }
    container.appendChild(fragment);

    // Opportunistically record real rendered heights in browser environments
    let heightsChanged = false;
    for (let i = start; i <= end; i++) {
      const item = items[i];
      const node = renderedNodesById.get(item.id);
      if (node && node.offsetHeight > 0 && node.offsetHeight !== heights[i]) {
        measuredHeights.set(item.id, node.offsetHeight);
        heightsChanged = true;
      }
    }
    if (heightsChanged) {
      rebuildMetrics();
      updateSpacers(renderedStart, renderedEnd);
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
    const itemTop = offsets[index];
    const itemHeight = heights[index];
    const maxScrollTop = Math.max(0, totalHeight - viewportHeight);
    const centered = itemTop - (viewportHeight - itemHeight) / 2;
    container.scrollTop = Math.max(0, Math.min(maxScrollTop, centered));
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

    const mountedNode = renderedNodesById.get(itemId);
    if (mountedNode && typeof mountedNode.querySelector === 'function') {
      const img = mountedNode.querySelector('img');
      if (img && img.complete === false && typeof img.addEventListener === 'function') {
        const onImageLoad = () => {
          if (highlightedId !== itemId) return;
          const currentIdx = itemIndexById.get(itemId);
          if (currentIdx === undefined) return;
          if (mountedNode.offsetHeight > 0 && mountedNode.offsetHeight !== heights[currentIdx]) {
            measuredHeights.set(itemId, mountedNode.offsetHeight);
            rebuildMetrics();
          }
          centerScrollOnIndex(currentIdx);
          renderWindow(true);
        };
        img.addEventListener('load', onImageLoad, { once: true });
        imageLoadCleanup = () => {
          if (typeof img.removeEventListener === 'function') {
            img.removeEventListener('load', onImageLoad);
          }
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
    const tagEl = e.target && typeof e.target.closest === 'function'
      ? e.target.closest('.item-tag')
      : null;
    if (tagEl) {
      if (typeof e.stopPropagation === 'function') {
        e.stopPropagation();
      }
      if (onTagClick) {
        onTagClick(tagEl.dataset.tag, e);
      }
      return;
    }

    const li = e.target && typeof e.target.closest === 'function'
      ? e.target.closest('.listItem')
      : null;
    if (li && onItemClick) {
      const idx = itemIndexById.get(li.dataset.id);
      if (idx !== undefined) {
        onItemClick(items[idx], e);
      }
    }
  }

  function handleContextMenu(e) {
    const li = e.target && typeof e.target.closest === 'function'
      ? e.target.closest('.listItem')
      : null;
    if (li) {
      if (typeof e.preventDefault === 'function') {
        e.preventDefault();
      }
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
