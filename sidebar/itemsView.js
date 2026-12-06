// itemsView.js - 負責渲染項目列表、處理搜尋、過濾、右鍵選單
import { collectionStore, UNTAGGED_TAG } from './store.js';
import { tabAdapter } from '../tabAdapter.js';
import { createCollectionListViewport, renderItemElement } from './collectionListViewport.js';

export { renderItemElement };

// --- Local State for this view ---
let activeFilters = [];
let activeActorFilters = [];
let currentActorFilter = "";

// --- DOM Elements ---
let itemList, itemSearchInput, tagFilterContainer;
let actorFilterInput, actorFilterDatalist;
let addActorFilterButton, selectedActorFiltersContainer;
let callbacks = {};
let listViewport = null;
let searchDebounceTimer = null; // 用於搜尋防抖
let actorFilterDebounceTimer = null; // 用於 Actor 過濾防抖

/**
 * 初始化項目視圖
 */
export function initItemsView(injectedCallbacks) {
  callbacks = injectedCallbacks;

  itemList = document.getElementById('itemList');
  itemSearchInput = document.getElementById('itemSearchInput');
  tagFilterContainer = document.getElementById('tagFilterContainer');
  actorFilterInput = document.getElementById('actorFilterInput');
  actorFilterDatalist = document.getElementById('actorFilterDatalist');
  addActorFilterButton = document.getElementById('addActorFilterButton');
  selectedActorFiltersContainer = document.getElementById('selectedActorFiltersContainer');

  // 搜尋防抖：延遲執行 refreshItemsList
  if (itemSearchInput) {
    itemSearchInput.addEventListener('input', () => {
      cancelPendingSearch();
      searchDebounceTimer = setTimeout(() => {
        searchDebounceTimer = null;
        refreshItemsList();
      }, 300);
    });
  }

  bindClearableFilterInput({
    input: itemSearchInput,
    clearButton: document.getElementById('clearSearchButton'),
    hasValue: () => Boolean(itemSearchInput && itemSearchInput.value !== ''),
    onClear: () => {
      cancelPendingSearch();
      if (itemSearchInput) itemSearchInput.value = '';
      refreshItemsList();
    }
  });

  if (actorFilterInput) {
    actorFilterInput.addEventListener('input', (e) => {
      currentActorFilter = e.target.value.trim();
      cancelPendingActorFilter();
      actorFilterDebounceTimer = setTimeout(() => {
        actorFilterDebounceTimer = null;
        refreshItemsList();
      }, 300);
    });

    actorFilterInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleAddActorFilter();
      }
    });
  }

  bindClearableFilterInput({
    input: actorFilterInput,
    clearButton: document.getElementById('clearActorFilterButton'),
    hasValue: () => Boolean(
      (actorFilterInput && actorFilterInput.value !== '') || currentActorFilter !== ''
    ),
    onClear: () => {
      cancelPendingActorFilter();
      if (actorFilterInput) actorFilterInput.value = '';
      currentActorFilter = '';
      refreshItemsList();
    }
  });

  if (addActorFilterButton) {
    addActorFilterButton.addEventListener('click', handleAddActorFilter);
  }

  if (listViewport) {
    listViewport.destroy();
    listViewport = null;
  }

  if (itemList) {
    listViewport = createCollectionListViewport({
      container: itemList,
      doc: document,
      onItemClick: (item) => {
        if (item && item.url) {
          tabAdapter.openAdjacent(item.url);
        }
      },
      onItemContextMenu: (item, e) => {
        if (item) {
          showCustomContextMenu(item.id, e);
        }
      },
      onTagClick: (tag) => {
        toggleFilter(tag);
      }
    });
  }

  document.addEventListener('click', removeCustomContextMenu);

  const randomBtn = document.getElementById('randomButton');
  if (randomBtn) randomBtn.addEventListener('click', randomItem);

  const openAllBtn = document.getElementById('openAllButton');
  if (openAllBtn) openAllBtn.addEventListener('click', openAllItems);
}

function showCustomContextMenu(itemId, e) {
  removeCustomContextMenu();

  const menu = createCustomContextMenu(itemId);
  document.body.appendChild(menu);

  const menuHeight = menu.offsetHeight || 100;
  const windowHeight = window.innerHeight;

  let top = e.clientY;
  if (e.clientY + menuHeight > windowHeight) {
    top = e.clientY - menuHeight;
  }
  menu.style.top = `${top}px`;
  menu.style.left = `${e.clientX}px`;
}

export function refreshItemsView() {
  populateTagFilterBar();
  populateActorFilterOptions();
  renderActorFilterChips();
  refreshItemsList();
}

export function refreshTagFilterBar() {
  populateTagFilterBar();
}

export function refreshActorFilterOptions() {
  populateActorFilterOptions();
}

export function reconcileActiveTagFilters({ reset = false, renamed = null, deleted = null, validTags = null } = {}) {
  const prev = activeFilters;
  let next = prev;

  if (reset) {
    next = [];
  } else if (renamed) {
    next = prev.map(t => (t === renamed.from ? renamed.to : t));
  } else if (deleted) {
    next = prev.filter(t => t !== deleted);
  } else if (Array.isArray(validTags)) {
    const validSet = new Set(validTags);
    next = prev.filter(t => t === UNTAGGED_TAG || validSet.has(t));
  }

  const changed = next.length !== prev.length || next.some((t, idx) => t !== prev[idx]);
  if (changed) {
    activeFilters = next;
  }
  return changed;
}

export function displayItemsByTag(tag) {
  if (tag && tag !== "All Items") {
    activeFilters = [tag];
  } else {
    activeFilters = [];
  }
  refreshItemsView();
}

export function refreshItemsList() {
  renderFilteredList();
}

export function revealItem(itemId) {
  return listViewport ? listViewport.scrollToAndHighlight(itemId) : false;
}

// --- Internal Helper Functions ---

function cancelPendingSearch() {
  if (searchDebounceTimer) {
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = null;
  }
}

function cancelPendingActorFilter() {
  if (actorFilterDebounceTimer) {
    clearTimeout(actorFilterDebounceTimer);
    actorFilterDebounceTimer = null;
  }
}

function bindClearableFilterInput({ input, clearButton, hasValue, onClear }) {
  if (clearButton) {
    clearButton.addEventListener('click', onClear);
  }

  if (input) {
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || e.isComposing || !hasValue()) {
        return;
      }
      e.preventDefault();
      onClear();
    });
  }
}

function handleAddActorFilter() {
  cancelPendingActorFilter();
  const val = actorFilterInput ? actorFilterInput.value.trim() : '';
  if (!val) return;

  const names = val.split(',').map(s => s.trim()).filter(Boolean);
  names.forEach(name => {
    if (!activeActorFilters.includes(name)) {
      activeActorFilters.push(name);
    }
  });

  if (actorFilterInput) actorFilterInput.value = '';
  currentActorFilter = '';
  renderActorFilterChips();
  refreshItemsList();
}

function renderActorFilterChips() {
  if (!selectedActorFiltersContainer) return;
  selectedActorFiltersContainer.innerHTML = '';

  if (activeActorFilters.length === 0) {
    selectedActorFiltersContainer.style.display = 'none';
    return;
  }

  selectedActorFiltersContainer.style.display = 'flex';
  activeActorFilters.forEach(actor => {
    const chip = document.createElement('span');
    chip.className = 'actor-chip';

    const nameSpan = document.createElement('span');
    nameSpan.innerText = actor;

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'remove-actor-filter';
    removeBtn.innerHTML = '&times;';
    removeBtn.title = 'Remove actor filter';
    removeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      activeActorFilters = activeActorFilters.filter(a => a !== actor);
      renderActorFilterChips();
      refreshItemsList();
    });

    chip.appendChild(nameSpan);
    chip.appendChild(removeBtn);
    selectedActorFiltersContainer.appendChild(chip);
  });
}

function populateActorFilterOptions() {
  const allActors = collectionStore.getAllActors();

  if (actorFilterDatalist) {
    actorFilterDatalist.innerHTML = '';
    const fragment = document.createDocumentFragment();
    allActors.forEach(actor => {
      const option = document.createElement('option');
      option.value = actor;
      fragment.appendChild(option);
    });
    actorFilterDatalist.appendChild(fragment);
  }
}

function populateTagFilterBar() {
  if (!tagFilterContainer) return;
  tagFilterContainer.innerHTML = '';

  const fragment = document.createDocumentFragment();

  // 1. Untagged 按鈕
  const untaggedBtn = createFilterButton('Untagged', activeFilters.includes(UNTAGGED_TAG), UNTAGGED_TAG);
  untaggedBtn.addEventListener('click', () => toggleFilter(UNTAGGED_TAG));
  fragment.appendChild(untaggedBtn);

  // 2. 一般標籤按鈕
  const tags = collectionStore.getTags();
  tags.forEach(tag => {
    const button = createFilterButton(tag, activeFilters.includes(tag), tag);
    button.addEventListener('click', () => toggleFilter(tag));
    fragment.appendChild(button);
  });

  tagFilterContainer.appendChild(fragment);
}

function createFilterButton(text, isSelected, filterKey) {
  const button = document.createElement('button');
  button.className = 'tag-button';
  button.innerText = text;
  button.dataset.tag = filterKey;
  if (isSelected) button.classList.add('selected');
  return button;
}

function syncTagFilterBarSelection() {
  if (!tagFilterContainer) return;
  const children = tagFilterContainer.children || [];
  for (let i = 0; i < children.length; i++) {
    const button = children[i];
    const key = button.dataset && button.dataset.tag;
    if (!key) continue;
    if (activeFilters.includes(key)) {
      button.classList.add('selected');
    } else {
      button.classList.remove('selected');
    }
  }
}

export function getActiveFilters() {
  return [...activeFilters];
}

export function resetFilters() {
  cancelPendingSearch();
  cancelPendingActorFilter();
  activeFilters = [];
  activeActorFilters = [];
  currentActorFilter = "";
  if (itemSearchInput) itemSearchInput.value = "";
  if (actorFilterInput) actorFilterInput.value = "";
}

export function toggleFilter(filterKey) {
  if (filterKey === UNTAGGED_TAG) {
    if (activeFilters.includes(UNTAGGED_TAG)) {
      activeFilters = [];
    } else {
      activeFilters = [UNTAGGED_TAG];
    }
  } else {
    if (activeFilters.includes(UNTAGGED_TAG)) {
      activeFilters = [];
    }
    if (activeFilters.includes(filterKey)) {
      activeFilters = activeFilters.filter(f => f !== filterKey);
    } else {
      activeFilters.push(filterKey);
    }
  }
  syncTagFilterBarSelection();
  refreshItemsList();
}

function getFilteredItems() {
  const searchTerm = itemSearchInput ? itemSearchInput.value : '';
  const actorsToQuery = [...activeActorFilters];
  if (currentActorFilter && !actorsToQuery.includes(currentActorFilter)) {
    actorsToQuery.push(currentActorFilter);
  }
  return collectionStore.queryItems({
    tags: activeFilters,
    actors: actorsToQuery,
    search: searchTerm,
    sortBy: 'addDate',
    sortOrder: 'desc'
  });
}

function renderFilteredList() {
  if (!listViewport) return;
  const itemsToDisplay = getFilteredItems();
  listViewport.setItems(itemsToDisplay);
}

function createCustomContextMenu(itemId) {
  const menu = document.createElement('div');
  menu.id = 'customContextMenu';

  const editItem = document.createElement('div');
  editItem.className = 'context-menu-item';
  editItem.innerText = 'Edit';
  editItem.addEventListener('click', () => {
    if (callbacks.onEditItem) callbacks.onEditItem(itemId);
  });

  const deleteItem = document.createElement('div');
  deleteItem.className = 'context-menu-item';
  deleteItem.innerText = 'Delete';
  deleteItem.addEventListener('click', async () => {
    if (confirm("Are you sure you want to delete this item?")) {
      await collectionStore.deleteItem(itemId);
    }
  });

  menu.appendChild(editItem);
  menu.appendChild(deleteItem);
  return menu;
}

function removeCustomContextMenu() {
  const existingMenu = document.getElementById('customContextMenu');
  if (existingMenu) existingMenu.remove();
}

async function openAllItems() {
  const itemsToOpen = getFilteredItems();
  if (itemsToOpen.length > 0) {
    if (confirm(`Open ${itemsToOpen.length} tabs?`)) {
      await tabAdapter.openBatchAdjacent(itemsToOpen.map(item => item.url), { active: false });
    }
  }
}

async function randomItem() {
  const searchTerm = itemSearchInput ? itemSearchInput.value : '';
  const actorsToQuery = [...activeActorFilters];
  if (currentActorFilter && !actorsToQuery.includes(currentActorFilter)) {
    actorsToQuery.push(currentActorFilter);
  }
  const selectedItem = collectionStore.getRandomItem({
    tags: activeFilters,
    actors: actorsToQuery,
    search: searchTerm
  });

  if (selectedItem && selectedItem.url) {
    revealItem(selectedItem.id);
    await tabAdapter.openAdjacent(selectedItem.url);
  }
}
