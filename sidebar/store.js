// store.js - 深度資料模組 (Deep Collection Module)
// 封裝所有項目 CRUD、標籤串聯異動、項目去重、ID/時間戳生成與儲存持久化

export const UNTAGGED_TAG = '_UNTAGGED_';

let idCounter = 0;
function generateUniqueId() {
  idCounter = (idCounter + 1) % 100000;
  return `item-${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${idCounter}`;
}

/**
 * 記憶體儲存適配器 (適用於測試環境與無瀏覽器運行環境)
 */
export class MemoryStorageAdapter {
  constructor(initialData = {}) {
    this.data = {
      items: initialData.items ? JSON.parse(JSON.stringify(initialData.items)) : [],
      tags: initialData.tags ? JSON.parse(JSON.stringify(initialData.tags)) : [],
      ...JSON.parse(JSON.stringify(initialData))
    };
    this.listeners = [];
  }

  async get(keys) {
    const keyList = Array.isArray(keys) ? keys : [keys];
    const result = {};
    keyList.forEach(key => {
      if (this.data[key] !== undefined) {
        result[key] = JSON.parse(JSON.stringify(this.data[key]));
      }
    });
    return result;
  }

  async set(itemsObject) {
    const changes = {};
    for (const [key, val] of Object.entries(itemsObject)) {
      const oldVal = this.data[key];
      this.data[key] = JSON.parse(JSON.stringify(val));
      changes[key] = { oldValue: oldVal, newValue: this.data[key] };
    }
    this.listeners.forEach(fn => fn(changes, 'local'));
  }

  onChanged(callback) {
    this.listeners.push(callback);
    return () => {
      this.listeners = this.listeners.filter(cb => cb !== callback);
    };
  }
}

/**
 * 瀏覽器 Chrome Storage 適配器
 */
export class ChromeStorageAdapter {
  async get(keys) {
    return new Promise((resolve, reject) => {
      if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) {
        return resolve({});
      }
      chrome.storage.local.get(keys, (result) => {
        if (chrome.runtime && chrome.runtime.lastError) {
          reject(chrome.runtime.lastError);
        } else {
          resolve(result);
        }
      });
    });
  }

  async set(itemsObject) {
    return new Promise((resolve, reject) => {
      if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) {
        return resolve();
      }
      chrome.storage.local.set(itemsObject, () => {
        if (chrome.runtime && chrome.runtime.lastError) {
          reject(chrome.runtime.lastError);
        } else {
          resolve();
        }
      });
    });
  }

  onChanged(callback) {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
      const listener = (changes, area) => {
        if (area === 'local') {
          callback(changes, area);
        }
      };
      chrome.storage.onChanged.addListener(listener);
      return () => chrome.storage.onChanged.removeListener(listener);
    }
    return () => {};
  }
}

/**
 * CollectionStore 深度模組
 */
export class CollectionStore {
  constructor(storageAdapter = null) {
    this.adapter = storageAdapter || (typeof chrome !== 'undefined' && chrome.storage ? new ChromeStorageAdapter() : new MemoryStorageAdapter());
    this.items = [];
    this.tags = [];
    this.subscribers = new Set();
    this.isLoaded = false;
    this.isPersisting = false;

    // 內部索引結構 (Internal Indexes for O(1) lookups & sort-free queries)
    this._byId = new Map();
    this._byUrl = new Map();
    this._byLowerIdentifier = new Map();
    this._tagIndex = new Map();
    this._untaggedSet = new Set();
    this._searchIndex = new Map();
    this._sortedByAddDateDesc = [];
    this._itemsVersion = 0;
    this._tagsVersion = 0;
    this._actorsVersion = 0;
    this._cachedActorsVersion = -1;
    this._cachedActors = [];

    // 監聽外部/多視窗同步
    this.unsubscribeStorage = this.adapter.onChanged((changes) => {
      if (this.isPersisting) return;
      let itemsChanged = false;
      let tagsChanged = false;
      if (changes.items && changes.items.newValue) {
        this.items = changes.items.newValue;
        this._rebuildIndexes();
        this._itemsVersion++;
        itemsChanged = true;
      }
      if (changes.tags && changes.tags.newValue) {
        this.tags = changes.tags.newValue;
        this._tagsVersion++;
        tagsChanged = true;
      }
      if (itemsChanged || tagsChanged) {
        this.notify({ type: 'sync', source: 'external' });
      }
    });
  }

  // --- 內部索引維護 (Internal Index Maintenance) ---

  _haveSameActors(prevActors, nextActors) {
    const prev = Array.isArray(prevActors) ? prevActors.map(a => (a ? a.trim() : '')).filter(Boolean) : [];
    const next = Array.isArray(nextActors) ? nextActors : [];
    if (prev.length !== next.length) return false;
    for (let i = 0; i < prev.length; i++) {
      if (prev[i] !== next[i]) return false;
    }
    return true;
  }

  _normalizeIdentifier(identifier) {
    if (!identifier || typeof identifier !== 'string') return '';
    return identifier.trim().toLowerCase();
  }

  _buildSearchEntry(item) {
    return {
      title: item.title ? String(item.title).toLowerCase() : '',
      url: item.url ? String(item.url).toLowerCase() : '',
      actors: Array.isArray(item.actors)
        ? item.actors.map(a => (a ? String(a).toLowerCase() : ''))
        : [],
      identifier: item.identifier ? String(item.identifier).toLowerCase() : ''
    };
  }

  _addToIdentifierIndex(item) {
    const cleanIdent = this._normalizeIdentifier(item.identifier);
    if (!cleanIdent) return;
    let bucket = this._byLowerIdentifier.get(cleanIdent);
    if (!bucket) {
      bucket = new Set();
      this._byLowerIdentifier.set(cleanIdent, bucket);
    }
    bucket.add(item);
  }

  _removeFromIdentifierIndex(item, identifierValue) {
    const cleanIdent = this._normalizeIdentifier(identifierValue);
    if (!cleanIdent) return;
    const bucket = this._byLowerIdentifier.get(cleanIdent);
    if (!bucket) return;
    bucket.delete(item);
    if (bucket.size === 0) {
      this._byLowerIdentifier.delete(cleanIdent);
    }
  }

  _addToTagIndex(item) {
    if (!Array.isArray(item.tags) || item.tags.length === 0) {
      this._untaggedSet.add(item);
      return;
    }
    for (const tag of item.tags) {
      let bucket = this._tagIndex.get(tag);
      if (!bucket) {
        bucket = new Set();
        this._tagIndex.set(tag, bucket);
      }
      bucket.add(item);
    }
  }

  _removeFromTagIndex(item, tagsValue) {
    if (!Array.isArray(tagsValue) || tagsValue.length === 0) {
      this._untaggedSet.delete(item);
      return;
    }
    for (const tag of tagsValue) {
      const bucket = this._tagIndex.get(tag);
      if (bucket) {
        bucket.delete(item);
        if (bucket.size === 0) {
          this._tagIndex.delete(tag);
        }
      }
    }
  }

  _insertSortedByAddDateDesc(item) {
    const arr = this._sortedByAddDateDesc;
    const targetDate = item.addDate || 0;
    if (arr.length === 0 || targetDate > (arr[0].addDate || 0)) {
      arr.unshift(item);
      return;
    }
    let lo = 0;
    let hi = arr.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if ((arr[mid].addDate || 0) >= targetDate) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    arr.splice(lo, 0, item);
  }

  _rebuildIndexes() {
    this._byId.clear();
    this._byUrl.clear();
    this._byLowerIdentifier.clear();
    this._tagIndex.clear();
    this._untaggedSet.clear();
    this._searchIndex.clear();

    for (const item of this.items) {
      if (item.id !== undefined) {
        this._byId.set(item.id, item);
      }
      if (item.url !== undefined && !this._byUrl.has(item.url)) {
        this._byUrl.set(item.url, item);
      }
      this._addToIdentifierIndex(item);
      this._addToTagIndex(item);
      this._searchIndex.set(item, this._buildSearchEntry(item));
    }

    this._sortedByAddDateDesc = [...this.items].sort(
      (a, b) => (b.addDate || 0) - (a.addDate || 0)
    );
    this._actorsVersion++;
  }

  /**
   * 載入儲存資料
   */
  async load() {
    try {
      const data = await this.adapter.get(['items', 'tags']);
      this.items = Array.isArray(data.items) ? data.items : [];
      this.tags = Array.isArray(data.tags) ? data.tags : [];
      this._rebuildIndexes();
      this._itemsVersion++;
      this._tagsVersion++;
      this.isLoaded = true;
      return { items: this.items, tags: this.tags };
    } catch (err) {
      console.error('[CollectionStore] Failed to load data:', err);
      this.items = [];
      this.tags = [];
      this._rebuildIndexes();
      this._itemsVersion++;
      this._tagsVersion++;
      this.isLoaded = true;
      return { items: [], tags: [] };
    }
  }

  /**
   * 持久化資料到適配器
   */
  async persist() {
    this.isPersisting = true;
    try {
      await this.adapter.set({
        items: this.items,
        tags: this.tags
      });
    } finally {
      this.isPersisting = false;
    }
  }

  /**
   * 訂閱狀態變更通知
   */
  subscribe(listener) {
    this.subscribers.add(listener);
    return () => this.subscribers.delete(listener);
  }

  /**
   * 觸發訂閱者通知
   */
  notify(event) {
    this.subscribers.forEach(fn => {
      try {
        fn(event);
      } catch (err) {
        console.error('[CollectionStore] Error in subscriber callback:', err);
      }
    });
  }

  // --- 查詢介面 (Query Interface) ---

  getVersions() {
    return {
      items: this._itemsVersion,
      tags: this._tagsVersion,
      actors: this._actorsVersion
    };
  }

  getItems() {
    return [...this.items];
  }

  getTags() {
    return [...this.tags];
  }

  getItemById(id) {
    return this._byId.get(id);
  }

  getItemByUrl(url) {
    return this._byUrl.get(url);
  }

  /**
   * 依據 identifier 查找 Collection Item (不分大小寫、自動去除前後空白，可排除指定 itemId)
   * @param {string} identifier - 查找的識別碼
   * @param {string|null} excludeId - 欲排除的比對項目 ID (例如編輯模式時自身 ID)
   * @returns {Object|null} 匹配的 Collection Item 或 null
   */
  findItemByIdentifier(identifier, excludeId = null) {
    const clean = this._normalizeIdentifier(identifier);
    if (!clean) return null;

    const bucket = this._byLowerIdentifier.get(clean);
    if (!bucket) return null;

    const exclude = excludeId ? String(excludeId).trim() : null;
    for (const item of bucket) {
      if (exclude && item.id === exclude) continue;
      return item;
    }
    return null;
  }

  /**
   * 檢查是否存在重複的 identifier (不分大小寫、自動去除前後空白，可排除指定 itemId)
   * @param {string} identifier
   * @param {string|null} excludeId
   * @returns {boolean}
   */
  hasDuplicateIdentifier(identifier, excludeId = null) {
    return this.findItemByIdentifier(identifier, excludeId) !== null;
  }

  getAllActors() {
    if (this._cachedActorsVersion !== this._actorsVersion) {
      const actorSet = new Set();
      for (const item of this.items) {
        if (Array.isArray(item.actors)) {
          for (const actor of item.actors) {
            if (actor && actor.trim()) {
              actorSet.add(actor.trim());
            }
          }
        }
      }
      this._cachedActors = Array.from(actorSet).sort();
      this._cachedActorsVersion = this._actorsVersion;
    }
    return [...this._cachedActors];
  }

  _filterItems(options = {}, { preserveAddDateOrder = false, sortOrder = 'desc' } = {}) {
    const {
      tags = [],
      untagged = false,
      actor = '',
      actors = [],
      search = ''
    } = options;

    const isUntaggedRequested = untagged || (Array.isArray(tags) && tags.includes(UNTAGGED_TAG));
    const activeTags = (!isUntaggedRequested && Array.isArray(tags))
      ? tags.filter(t => t && t !== UNTAGGED_TAG)
      : [];

    const filterActors = [];
    if (Array.isArray(actors)) {
      for (const a of actors) {
        const clean = a ? String(a).trim().toLowerCase() : '';
        if (clean) filterActors.push(clean);
      }
    }
    if (actor && typeof actor === 'string') {
      const cleanSingle = actor.trim().toLowerCase();
      if (cleanSingle && !filterActors.includes(cleanSingle)) {
        filterActors.push(cleanSingle);
      }
    }

    const cleanSearch = (search || '').trim().toLowerCase();
    const searchTokens = cleanSearch ? cleanSearch.split(/\s+/) : [];
    const cleanIdent = options.identifier ? String(options.identifier).trim().toLowerCase() : '';

    // 選擇最小的候選集合 (Candidate Set Narrowing)
    let candidateSet = null;
    let identBucket = null;
    if (cleanIdent) {
      identBucket = this._byLowerIdentifier.get(cleanIdent);
      if (!identBucket || identBucket.size === 0) return [];
      candidateSet = identBucket;
    }

    if (isUntaggedRequested) {
      if (this._untaggedSet.size === 0) return [];
      if (!candidateSet || this._untaggedSet.size < candidateSet.size) {
        candidateSet = this._untaggedSet;
      }
    }

    const tagBuckets = [];
    for (const tag of activeTags) {
      const bucket = this._tagIndex.get(tag);
      if (!bucket || bucket.size === 0) return [];
      tagBuckets.push(bucket);
      if (!candidateSet || bucket.size < candidateSet.size) {
        candidateSet = bucket;
      }
    }

    const hasAdditionalChecks =
      (identBucket && identBucket !== candidateSet) ||
      (isUntaggedRequested && this._untaggedSet !== candidateSet) ||
      tagBuckets.some(b => b !== candidateSet) ||
      filterActors.length > 0 ||
      searchTokens.length > 0;

    const matches = (item) => {
      if (identBucket && identBucket !== candidateSet && !identBucket.has(item)) {
        return false;
      }
      if (isUntaggedRequested && this._untaggedSet !== candidateSet && !this._untaggedSet.has(item)) {
        return false;
      }
      for (const bucket of tagBuckets) {
        if (bucket !== candidateSet && !bucket.has(item)) {
          return false;
        }
      }
      if (filterActors.length > 0 || searchTokens.length > 0) {
        const entry = this._searchIndex.get(item);
        if (filterActors.length > 0) {
          for (const target of filterActors) {
            if (!entry.actors.some(a => a.includes(target))) {
              return false;
            }
          }
        }
        if (searchTokens.length > 0) {
          for (const token of searchTokens) {
            if (
              !entry.title.includes(token) &&
              !entry.url.includes(token) &&
              !entry.actors.some(a => a.includes(token)) &&
              !entry.identifier.includes(token)
            ) {
              return false;
            }
          }
        }
      }
      return true;
    };

    if (preserveAddDateOrder) {
      const sorted = this._sortedByAddDateDesc;
      if (!candidateSet && !hasAdditionalChecks) {
        return sortOrder === 'asc' ? [...sorted].reverse() : [...sorted];
      }
      // 當候選集合遠小於全量時，先過濾候選集再對小型結果排序
      if (candidateSet && candidateSet.size * 4 < sorted.length) {
        const results = [];
        for (const item of candidateSet) {
          if (!hasAdditionalChecks || matches(item)) {
            results.push(item);
          }
        }
        results.sort((a, b) => {
          const diff = (a.addDate || 0) - (b.addDate || 0);
          return sortOrder === 'asc' ? diff : -diff;
        });
        return results;
      }
      // 否則直接依預排序陣列單趟過濾 (Sort-Free)
      const results = [];
      if (sortOrder === 'asc') {
        for (let i = sorted.length - 1; i >= 0; i--) {
          const item = sorted[i];
          if (candidateSet && !candidateSet.has(item)) continue;
          if (!hasAdditionalChecks || matches(item)) {
            results.push(item);
          }
        }
      } else {
        for (let i = 0; i < sorted.length; i++) {
          const item = sorted[i];
          if (candidateSet && !candidateSet.has(item)) continue;
          if (!hasAdditionalChecks || matches(item)) {
            results.push(item);
          }
        }
      }
      return results;
    }

    const source = candidateSet || this.items;
    if (!hasAdditionalChecks) {
      return Array.from(source);
    }
    const results = [];
    for (const item of source) {
      if (matches(item)) {
        results.push(item);
      }
    }
    return results;
  }

  /**
   * 多維度查詢與過濾項目 (支援標籤交集、未分類、演員比對、全文模糊搜尋與排序)
   */
  queryItems(options = {}) {
    const { sortBy = 'addDate', sortOrder = 'desc' } = options;

    if (sortBy === 'addDate') {
      return this._filterItems(options, { preserveAddDateOrder: true, sortOrder });
    }

    const results = this._filterItems(options, { preserveAddDateOrder: false });
    results.sort((a, b) => {
      const valA = a[sortBy];
      const valB = b[sortBy];

      if (valA < valB) return sortOrder === 'asc' ? -1 : 1;
      if (valA > valB) return sortOrder === 'asc' ? 1 : -1;
      return 0;
    });

    return results;
  }

  /**
   * 根據查詢條件隨機取得一個項目 (無匹配項目時回傳 null)
   */
  getRandomItem(options = {}) {
    const matchedItems = this._filterItems(options, { preserveAddDateOrder: false });
    if (matchedItems.length === 0) {
      return null;
    }
    const randomIndex = Math.floor(Math.random() * matchedItems.length);
    return matchedItems[randomIndex];
  }

  // --- 項目異動介面 (Item Mutation Interface) ---

  /**
   * 新增或更新項目 (自動處理 ID 生成、addDate/updatedAt 時間戳、去重與持久化)
   */
  async saveItem({ id, title, url, tags = [], imageUrl = null, actors = [], identifier = undefined }) {
    if (!title || !url) {
      throw new Error('Item title and url are required.');
    }

    const cleanTitle = title.trim();
    const cleanUrl = url.trim();
    const cleanTags = Array.isArray(tags) ? [...tags] : [];
    const cleanActors = Array.isArray(actors) ? actors.map(a => a.trim()).filter(Boolean) : [];
    const cleanImageUrl = imageUrl ? imageUrl.trim() : null;
    const cleanIdentifier = (identifier !== undefined && identifier !== null)
      ? (String(identifier).trim() || null)
      : undefined;
    const now = Date.now();

    let targetItem = id
      ? this._byId.get(id)
      : this._byUrl.get(cleanUrl);

    if (targetItem) {
      const oldUrl = targetItem.url;
      const oldTags = targetItem.tags;
      const oldActors = targetItem.actors;
      const oldIdentifier = targetItem.identifier;

      // 編輯更新現有項目
      targetItem.title = cleanTitle;
      targetItem.url = cleanUrl;
      targetItem.tags = cleanTags;
      targetItem.imageUrl = cleanImageUrl;
      targetItem.actors = cleanActors;
      if (cleanIdentifier !== undefined) {
        targetItem.identifier = cleanIdentifier;
      }
      targetItem.updatedAt = now;

      if (oldUrl !== cleanUrl) {
        if (this._byUrl.get(oldUrl) === targetItem) {
          this._byUrl.delete(oldUrl);
        }
        this._byUrl.set(cleanUrl, targetItem);
      }
      if (cleanIdentifier !== undefined && oldIdentifier !== cleanIdentifier) {
        this._removeFromIdentifierIndex(targetItem, oldIdentifier);
        this._addToIdentifierIndex(targetItem);
      }
      this._removeFromTagIndex(targetItem, oldTags);
      this._addToTagIndex(targetItem);
      this._searchIndex.set(targetItem, this._buildSearchEntry(targetItem));
      this._itemsVersion++;
      if (!this._haveSameActors(oldActors, cleanActors)) {
        this._actorsVersion++;
      }
    } else {
      // 建立全新項目
      targetItem = {
        id: id || generateUniqueId(),
        title: cleanTitle,
        url: cleanUrl,
        tags: cleanTags,
        addDate: now,
        updatedAt: now,
        imageUrl: cleanImageUrl,
        actors: cleanActors,
        identifier: cleanIdentifier !== undefined ? cleanIdentifier : null
      };
      this.items.push(targetItem);
      this._byId.set(targetItem.id, targetItem);
      if (!this._byUrl.has(targetItem.url)) {
        this._byUrl.set(targetItem.url, targetItem);
      }
      this._addToIdentifierIndex(targetItem);
      this._addToTagIndex(targetItem);
      this._searchIndex.set(targetItem, this._buildSearchEntry(targetItem));
      this._insertSortedByAddDateDesc(targetItem);
      this._itemsVersion++;
      if (cleanActors.length > 0) {
        this._actorsVersion++;
      }
    }

    await this.persist();
    this.notify({ type: 'itemSaved', item: targetItem });
    return targetItem;
  }

  /**
   * 刪除項目
   */
  async deleteItem(id) {
    const targetItem = this._byId.get(id);
    if (!targetItem) return false;

    const index = this.items.indexOf(targetItem);
    if (index !== -1) {
      this.items.splice(index, 1);
    }
    const sortedIndex = this._sortedByAddDateDesc.indexOf(targetItem);
    if (sortedIndex !== -1) {
      this._sortedByAddDateDesc.splice(sortedIndex, 1);
    }

    this._byId.delete(targetItem.id);
    if (this._byUrl.get(targetItem.url) === targetItem) {
      this._byUrl.delete(targetItem.url);
    }
    this._removeFromIdentifierIndex(targetItem, targetItem.identifier);
    this._removeFromTagIndex(targetItem, targetItem.tags);
    this._searchIndex.delete(targetItem);
    this._itemsVersion++;
    if (Array.isArray(targetItem.actors) && targetItem.actors.some(a => a && a.trim())) {
      this._actorsVersion++;
    }

    await this.persist();
    this.notify({ type: 'itemDeleted', item: targetItem });
    return true;
  }

  // --- 標籤管理與串聯異動 (Tag Operations & Cascades) ---

  /**
   * 新增標籤
   */
  async addTag(tagName) {
    const cleanName = tagName ? tagName.trim() : '';
    if (!cleanName || this.tags.includes(cleanName)) {
      return false;
    }
    this.tags.push(cleanName);
    this._tagsVersion++;
    await this.persist();
    this.notify({ type: 'tagAdded', tag: cleanName });
    return true;
  }

  /**
   * 重新命名標籤 (自動串聯更新所有包含此標籤的項目)
   */
  async renameTag(oldName, newName) {
    const cleanOld = oldName ? oldName.trim() : '';
    const cleanNew = newName ? newName.trim() : '';

    if (!cleanOld || !cleanNew || cleanOld === cleanNew) return false;
    if (this.tags.includes(cleanNew)) return false; // 防止撞名

    const tagIndex = this.tags.indexOf(cleanOld);
    if (tagIndex === -1) return false;

    // 1. 更新標籤陣列
    this.tags[tagIndex] = cleanNew;
    this._tagsVersion++;

    // 2. 串聯更新所有包含此標籤的項目
    const now = Date.now();
    const affected = this._tagIndex.get(cleanOld);
    if (affected && affected.size > 0) {
      this._tagIndex.delete(cleanOld);
      let targetBucket = this._tagIndex.get(cleanNew);
      if (!targetBucket) {
        targetBucket = new Set();
        this._tagIndex.set(cleanNew, targetBucket);
      }
      for (const item of affected) {
        item.tags = item.tags.map(t => (t === cleanOld ? cleanNew : t));
        item.updatedAt = now;
        targetBucket.add(item);
      }
      this._itemsVersion++;
    }

    await this.persist();
    this.notify({ type: 'tagRenamed', oldTag: cleanOld, newTag: cleanNew });
    return true;
  }

  /**
   * 刪除標籤 (自動從所有項目中移除此標籤)
   */
  async deleteTag(tagName) {
    const cleanName = tagName ? tagName.trim() : '';
    if (!cleanName || !this.tags.includes(cleanName)) return false;

    // 1. 從標籤陣列中移除
    this.tags = this.tags.filter(t => t !== cleanName);
    this._tagsVersion++;

    // 2. 串聯從所有包含此標籤的項目中移除
    const now = Date.now();
    const affected = this._tagIndex.get(cleanName);
    if (affected && affected.size > 0) {
      this._tagIndex.delete(cleanName);
      for (const item of affected) {
        item.tags = item.tags.filter(t => t !== cleanName);
        item.updatedAt = now;
        if (item.tags.length === 0) {
          this._untaggedSet.add(item);
        }
      }
      this._itemsVersion++;
    }

    await this.persist();
    this.notify({ type: 'tagDeleted', tag: cleanName });
    return true;
  }

  /**
   * 標籤排序 (Drag & Drop)
   */
  async reorderTags(fromIndex, toIndex) {
    if (
      fromIndex < 0 ||
      fromIndex >= this.tags.length ||
      toIndex < 0 ||
      toIndex >= this.tags.length ||
      fromIndex === toIndex
    ) {
      return false;
    }

    const [movedTag] = this.tags.splice(fromIndex, 1);
    this.tags.splice(toIndex, 0, movedTag);
    this._tagsVersion++;

    await this.persist();
    this.notify({ type: 'tagsReordered' });
    return true;
  }

  // --- 資料匯出入 (Portability) ---

  exportData() {
    return {
      items: JSON.parse(JSON.stringify(this.items)),
      tags: JSON.parse(JSON.stringify(this.tags))
    };
  }

  async importData(data) {
    if (
      !data ||
      typeof data !== 'object' ||
      !Array.isArray(data.items) ||
      !Array.isArray(data.tags)
    ) {
      return false;
    }

    this.items = data.items;
    this.tags = data.tags;
    this._rebuildIndexes();
    this._itemsVersion++;
    this._tagsVersion++;
    await this.persist();
    this.notify({ type: 'imported' });
    return true;
  }
}

// 預設全域 Singleton 實例
export const collectionStore = new CollectionStore();

// 向後相容匯出函式
export function loadData() {
  return collectionStore.load();
}

export function saveData() {
  return collectionStore.persist();
}
