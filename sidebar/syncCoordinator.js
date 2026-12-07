// syncCoordinator.js - 雲端多裝置同步協調器 (Cloud Sync Coordinator)
// 封裝雙向與三向智慧合併 (Smart 3-Way Merge)、基準快照 (Base Snapshot)、防抖自動保存 (Debounced Auto-Sync)、關閉立即 Flush 與自動登入

import { validateBackupPayload, createUnifiedBackup, restoreUnifiedBackup } from './backupCoordinator.js';

export const SYNC_STATUS = {
  IDLE: 'idle',
  SYNCING: 'syncing',
  SUCCESS: 'success',
  ERROR: 'error'
};

function arraysEqual(arr1, arr2) {
  if (!Array.isArray(arr1) || !Array.isArray(arr2)) return arr1 === arr2;
  const len = arr1.length;
  if (len !== arr2.length) return false;
  if (len === 0) return true;
  if (len === 1) return arr1[0] === arr2[0];

  let sameOrder = true;
  for (let i = 0; i < len; i++) {
    if (arr1[i] !== arr2[i]) {
      sameOrder = false;
      break;
    }
  }
  if (sameOrder) return true;

  const s1 = [...arr1].sort();
  const s2 = [...arr2].sort();
  for (let i = 0; i < len; i++) {
    if (s1[i] !== s2[i]) return false;
  }
  return true;
}

function isItemContentEqual(a, b) {
  if (!a || !b) return a === b;
  if (a.title !== b.title) return false;
  if (a.url !== b.url) return false;
  if ((a.imageUrl || null) !== (b.imageUrl || null)) return false;
  if ((a.identifier || null) !== (b.identifier || null)) return false;
  if (!arraysEqual(a.tags, b.tags)) return false;
  if (!arraysEqual(a.actors, b.actors)) return false;
  return true;
}

function isEngineContentEqual(a, b) {
  if (!a || !b) return a === b;
  if (a.title !== b.title) return false;
  if (a.urlTemplate !== b.urlTemplate) return false;
  if ((a.queryRegex || null) !== (b.queryRegex || null)) return false;
  if ((a.queryReplacement || null) !== (b.queryReplacement || null)) return false;
  if ((a.shortcut || null) !== (b.shortcut || null)) return false;
  return true;
}

function isRuleContentEqual(a, b) {
  if (!a || !b) return a === b;
  if (a.name !== b.name) return false;
  if ((a.urlPattern || null) !== (b.urlPattern || null)) return false;
  if ((a.extractionRegex || null) !== (b.extractionRegex || null)) return false;
  if ((a.captureGroup || 1) !== (b.captureGroup || 1)) return false;
  if ((a.replacementTemplate || null) !== (b.replacementTemplate || null)) return false;
  if ((a.enabled !== false) !== (b.enabled !== false)) return false;
  return true;
}

const ITEM_ENTITY = {
  getKey: (item) => item && (item.id || item.url),
  getTimestamp: (item) => Number(item.updatedAt || item.addDate || 0),
  isContentEqual: isItemContentEqual
};

const ENGINE_ENTITY = {
  getKey: (eng) => eng && (eng.id || eng.urlTemplate),
  getTimestamp: (eng) => Number(eng.updatedAt || 0),
  isContentEqual: isEngineContentEqual
};

const RULE_ENTITY = {
  getKey: (rule) => rule && rule.id,
  getTimestamp: (rule) => Number(rule.updatedAt || 0),
  isContentEqual: isRuleContentEqual
};

function isEntityModified(entity, baseEntity, descriptor) {
  if (!entity && !baseEntity) return false;
  if (!entity || !baseEntity) return true;
  if (descriptor.getTimestamp(entity) > descriptor.getTimestamp(baseEntity)) return true;
  return !descriptor.isContentEqual(entity, baseEntity);
}

function isEntityEqual(a, b, descriptor) {
  if (!a || !b) return a === b;
  if (descriptor.getTimestamp(a) !== descriptor.getTimestamp(b)) return false;
  return descriptor.isContentEqual(a, b);
}

function areEntityListsEqual(listA, listB, descriptor) {
  const arrA = Array.isArray(listA) ? listA : [];
  const arrB = Array.isArray(listB) ? listB : [];
  const len = arrA.length;
  if (len !== arrB.length) return false;
  if (len === 0) return true;

  // Fast path when both arrays share the same order (avoids allocating a Map)
  let aligned = true;
  for (let i = 0; i < len; i++) {
    const a = arrA[i];
    const b = arrB[i];
    const keyA = descriptor.getKey(a);
    const keyB = descriptor.getKey(b);
    if (!keyA || keyA !== keyB) {
      aligned = false;
      break;
    }
    if (!isEntityEqual(a, b, descriptor)) {
      return false;
    }
  }
  if (aligned) return true;

  const mapB = new Map();
  for (const entity of arrB) {
    const key = descriptor.getKey(entity);
    if (key) {
      mapB.set(key, entity);
    }
  }
  for (const entityA of arrA) {
    const key = descriptor.getKey(entityA);
    const entityB = mapB.get(key);
    if (!entityB || !isEntityEqual(entityA, entityB, descriptor)) {
      return false;
    }
  }
  return true;
}

function twoWayMergeEntityList(localList, cloudList, descriptor) {
  const localArr = Array.isArray(localList) ? localList : [];
  const cloudArr = Array.isArray(cloudList) ? cloudList : [];
  const entityMap = new Map();

  for (const cloudEntity of cloudArr) {
    const key = descriptor.getKey(cloudEntity);
    if (key) {
      entityMap.set(key, { ...cloudEntity });
    }
  }

  for (const localEntity of localArr) {
    const key = descriptor.getKey(localEntity);
    if (!key) continue;
    if (!entityMap.has(key)) {
      entityMap.set(key, { ...localEntity });
    } else {
      const cloudEntity = entityMap.get(key);
      if (descriptor.getTimestamp(localEntity) >= descriptor.getTimestamp(cloudEntity)) {
        entityMap.set(key, { ...cloudEntity, ...localEntity });
      }
    }
  }

  return Array.from(entityMap.values());
}

function threeWayMergeEntityList(localList, cloudList, baseList, descriptor) {
  const localArr = Array.isArray(localList) ? localList : [];
  const cloudArr = Array.isArray(cloudList) ? cloudList : [];
  const baseArr = Array.isArray(baseList) ? baseList : [];

  const localMap = new Map();
  for (const entity of localArr) {
    const key = descriptor.getKey(entity);
    if (key) localMap.set(key, entity);
  }

  const cloudMap = new Map();
  for (const entity of cloudArr) {
    const key = descriptor.getKey(entity);
    if (key) cloudMap.set(key, entity);
  }

  const baseMap = new Map();
  for (const entity of baseArr) {
    const key = descriptor.getKey(entity);
    if (key) baseMap.set(key, entity);
  }

  const allKeys = new Set(localMap.keys());
  for (const key of cloudMap.keys()) allKeys.add(key);
  for (const key of baseMap.keys()) allKeys.add(key);

  const merged = [];

  for (const key of allKeys) {
    const localEntity = localMap.get(key);
    const cloudEntity = cloudMap.get(key);
    const baseEntity = baseMap.get(key);

    if (localEntity && cloudEntity && baseEntity) {
      const localMod = isEntityModified(localEntity, baseEntity, descriptor);
      const cloudMod = isEntityModified(cloudEntity, baseEntity, descriptor);

      if (!cloudMod) {
        merged.push({ ...localEntity });
      } else if (!localMod) {
        merged.push({ ...cloudEntity });
      } else if (descriptor.getTimestamp(localEntity) >= descriptor.getTimestamp(cloudEntity)) {
        merged.push({ ...cloudEntity, ...localEntity });
      } else {
        merged.push({ ...localEntity, ...cloudEntity });
      }
    } else if (!localEntity && cloudEntity && baseEntity) {
      if (isEntityModified(cloudEntity, baseEntity, descriptor)) {
        merged.push({ ...cloudEntity });
      }
    } else if (localEntity && !cloudEntity && baseEntity) {
      if (isEntityModified(localEntity, baseEntity, descriptor)) {
        merged.push({ ...localEntity });
      }
    } else if (localEntity && !cloudEntity && !baseEntity) {
      merged.push({ ...localEntity });
    } else if (!localEntity && cloudEntity && !baseEntity) {
      merged.push({ ...cloudEntity });
    } else if (localEntity && cloudEntity && !baseEntity) {
      if (descriptor.getTimestamp(localEntity) >= descriptor.getTimestamp(cloudEntity)) {
        merged.push({ ...cloudEntity, ...localEntity });
      } else {
        merged.push({ ...localEntity, ...cloudEntity });
      }
    }
  }

  return merged;
}

function cloneCollectionItem(item) {
  if (!item || typeof item !== 'object') return item;
  const copy = { ...item };
  if (Array.isArray(item.tags)) copy.tags = [...item.tags];
  if (Array.isArray(item.actors)) copy.actors = [...item.actors];
  return copy;
}

function cloneUnifiedBackup(data) {
  if (!data || typeof data !== 'object') return null;
  return {
    version: data.version || 1,
    items: Array.isArray(data.items) ? data.items.map(cloneCollectionItem) : [],
    tags: Array.isArray(data.tags) ? [...data.tags] : [],
    searchEngines: Array.isArray(data.searchEngines) ? data.searchEngines.map(e => ({ ...e })) : [],
    identifierRules: Array.isArray(data.identifierRules) ? data.identifierRules.map(r => ({ ...r })) : []
  };
}

/**
 * 比對兩份統一備份資料內容是否完全一致 (用於判斷是否有未同步變更)
 */
export function isUnifiedDataEqual(dataA, dataB) {
  if (!dataA || !dataB) return dataA === dataB;

  const tagsA = Array.isArray(dataA.tags) ? dataA.tags : [];
  const tagsB = Array.isArray(dataB.tags) ? dataB.tags : [];
  if (tagsA.length !== tagsB.length || !tagsA.every((t, i) => t === tagsB[i])) return false;

  if (!areEntityListsEqual(dataA.items, dataB.items, ITEM_ENTITY)) return false;
  if (!areEntityListsEqual(dataA.searchEngines, dataB.searchEngines, ENGINE_ENTITY)) return false;
  if (!areEntityListsEqual(dataA.identifierRules, dataB.identifierRules, RULE_ENTITY)) return false;

  return true;
}

/**
 * 舊版雙向合併 (Smart 2-Way Merge)
 * 用於無基準快照 (首次同步或升級過渡) 時進行聯集保護，防止資料誤刪
 */
export function twoWayMergeUnifiedData(localData, cloudData) {
  const localTags = Array.isArray(localData?.tags) ? localData.tags : [];
  const cloudTags = Array.isArray(cloudData?.tags) ? cloudData.tags : [];
  const tagSet = new Set(localTags);
  for (const tag of cloudTags) {
    if (tag && typeof tag === 'string') {
      tagSet.add(tag);
    }
  }

  return {
    version: 1,
    items: twoWayMergeEntityList(localData?.items, cloudData?.items, ITEM_ENTITY),
    tags: Array.from(tagSet),
    searchEngines: twoWayMergeEntityList(localData?.searchEngines, cloudData?.searchEngines, ENGINE_ENTITY),
    identifierRules: twoWayMergeEntityList(localData?.identifierRules, cloudData?.identifierRules, RULE_ENTITY)
  };
}

/**
 * 三向合併演算法 (Smart 3-Way Merge)
 * 根據本機 (Local)、雲端 (Cloud) 與上次同步基準 (Base) 快照進行精準比對：
 * 1. 本機刪除 (在 Base 但不在 Local，且 Cloud 未被異動) -> 雲端同步刪除，不重新復活。
 * 2. 雲端刪除 (在 Base 但不在 Cloud，且 Local 未被異動) -> 本機同步刪除。
 * 3. 雙方新增或各自修改 -> 保留或依照 updatedAt 解決衝突 (修改勝過刪除)。
 * @param {Object} localData - 本機目前資料
 * @param {Object} cloudData - 雲端下載資料
 * @param {Object} baseData - 上次同步基準快照
 * @returns {Object} 合併後物件 { items, tags, searchEngines, identifierRules }
 */
export function threeWayMergeUnifiedData(localData, cloudData, baseData) {
  if (!baseData) {
    return twoWayMergeUnifiedData(localData, cloudData);
  }

  // --- Tags 3-Way Merge ---
  const localTags = Array.isArray(localData?.tags) ? localData.tags : [];
  const cloudTags = Array.isArray(cloudData?.tags) ? cloudData.tags : [];
  const baseTags = Array.isArray(baseData?.tags) ? baseData.tags : [];

  const localTagSet = new Set(localTags);
  const cloudTagSet = new Set(cloudTags);
  const baseTagSet = new Set(baseTags);

  const allTagKeys = new Set([...localTagSet, ...cloudTagSet, ...baseTagSet]);
  const finalTagSet = new Set();

  for (const tag of allTagKeys) {
    if (!tag || typeof tag !== 'string') continue;
    const inLocal = localTagSet.has(tag);
    const inCloud = cloudTagSet.has(tag);
    const inBase = baseTagSet.has(tag);

    if ((inLocal && inCloud && inBase) || (inLocal && !inBase) || (inCloud && !inBase)) {
      finalTagSet.add(tag);
    }
  }

  // 保持本機順序，並將雲端新增的標籤追加至末尾
  const mergedTags = [];
  const addedTags = new Set();
  for (const tag of localTags) {
    if (finalTagSet.has(tag) && !addedTags.has(tag)) {
      mergedTags.push(tag);
      addedTags.add(tag);
    }
  }
  for (const tag of cloudTags) {
    if (finalTagSet.has(tag) && !addedTags.has(tag)) {
      mergedTags.push(tag);
      addedTags.add(tag);
    }
  }

  return {
    version: 1,
    items: threeWayMergeEntityList(localData?.items, cloudData?.items, baseData?.items, ITEM_ENTITY),
    tags: mergedTags,
    searchEngines: threeWayMergeEntityList(
      localData?.searchEngines,
      cloudData?.searchEngines,
      baseData?.searchEngines,
      ENGINE_ENTITY
    ),
    identifierRules: threeWayMergeEntityList(
      localData?.identifierRules,
      cloudData?.identifierRules,
      baseData?.identifierRules,
      RULE_ENTITY
    )
  };
}

/**
 * 智慧合併統一入口
 * 若有提供 baseData 則採用 Smart 3-Way Merge，否則退回 2-Way Merge
 * @param {Object} localData - 本機備份物件 { items, tags, searchEngines }
 * @param {Object} cloudData - 雲端備份物件 { items, tags, searchEngines }
 * @param {Object} [baseData=null] - 上次同步基準快照
 * @returns {Object} 合併後物件 { items, tags, searchEngines }
 */
export function mergeUnifiedData(localData, cloudData, baseData = null) {
  if (baseData && typeof baseData === 'object') {
    return threeWayMergeUnifiedData(localData, cloudData, baseData);
  }
  return twoWayMergeUnifiedData(localData, cloudData);
}

/**
 * 雲端同步管理類別 (SyncCoordinator)
 */
export class SyncCoordinator {
  /**
   * @param {Object} options
   * @param {Object} options.cloudAdapter - 雲端適配器 (實作 findFile, downloadJson, uploadJson, isAuthenticated)
   * @param {Object} options.collectionStore - CollectionStore 實例
   * @param {Object} options.searchEngineStore - SearchEngineStore 實例
   * @param {Object} [options.identifierRuleStore] - IdentifierRuleStore 實例
   * @param {Object} [options.storage] - 本地儲存 (記錄 last_sync_time, last_sync_base, sync_dirty 等)
   * @param {number} [options.autoSyncDebounceMs=3000] - 自動防抖同步延遲毫秒數
   */
  constructor({
    cloudAdapter,
    collectionStore,
    searchEngineStore,
    identifierRuleStore = null,
    storage = null,
    autoSyncDebounceMs = 3000
  } = {}) {
    this.cloudAdapter = cloudAdapter;
    this.collectionStore = collectionStore;
    this.searchEngineStore = searchEngineStore;
    this.identifierRuleStore = identifierRuleStore;
    this.storage = storage;
    this.autoSyncDebounceMs = autoSyncDebounceMs;
    this.status = SYNC_STATUS.IDLE;
    this.lastSyncTime = null;
    this.baseData = null;
    this._baseDataLoaded = false;
    this._hasBaseSnapshot = false;
    this.isDirty = false;
    this.isApplyingRemoteSync = false;
    this._syncPromise = null;
    this._pendingSyncAfterCurrent = false;
    this._pendingSyncOptions = null;
    this._autoSyncTimer = null;
    this._unsubscribeStores = [];
    this.listeners = [];

    if (this.storage && typeof this.storage.onChanged === 'function') {
      this._unsubscribeStorage = this.storage.onChanged((changes) => {
        if (changes.last_sync_time && changes.last_sync_time.newValue) {
          this.lastSyncTime = changes.last_sync_time.newValue;
        }
        if (changes.last_sync_base !== undefined) {
          this.baseData = changes.last_sync_base.newValue || null;
          this._baseDataLoaded = true;
          this._hasBaseSnapshot = Boolean(this.baseData);
        }
        if (changes.has_sync_base !== undefined) {
          this._hasBaseSnapshot = !!changes.has_sync_base.newValue;
          if (!this._hasBaseSnapshot) {
            this.baseData = null;
            this._baseDataLoaded = true;
          }
        }
        if (changes.sync_dirty !== undefined) {
          this.isDirty = !!changes.sync_dirty.newValue;
        }
        if (changes.last_sync_status && changes.last_sync_status.newValue) {
          const { status, detail, lastSyncTime } = changes.last_sync_status.newValue;
          if (lastSyncTime) this.lastSyncTime = lastSyncTime;
          if (status && status !== this.status) {
            this.status = status;
            this.listeners.forEach(cb => cb({ status, detail, lastSyncTime: this.lastSyncTime }));
          }
        }
      });
    }
  }

  onStatusChange(callback) {
    this.listeners.push(callback);
    return () => {
      this.listeners = this.listeners.filter(cb => cb !== callback);
    };
  }

  _setStatus(status, detail = null) {
    this.status = status;
    this.listeners.forEach(cb => cb({ status, detail, lastSyncTime: this.lastSyncTime }));
    if (this.storage) {
      this.storage.set({
        last_sync_status: {
          status,
          detail,
          lastSyncTime: this.lastSyncTime,
          updatedAt: Date.now()
        }
      }).catch(() => {});
    }
  }

  async init() {
    if (this.storage) {
      const data = await this.storage.get(['last_sync_time', 'sync_dirty', 'has_sync_base']);
      if (data.last_sync_time) {
        this.lastSyncTime = data.last_sync_time;
      }
      if (data.sync_dirty !== undefined) {
        this.isDirty = !!data.sync_dirty;
      }
      if (data.has_sync_base !== undefined) {
        this._hasBaseSnapshot = !!data.has_sync_base;
      } else if (data.last_sync_time) {
        this._hasBaseSnapshot = true;
      }
    }
  }

  async _ensureBaseSnapshotLoaded({ forceReload = false } = {}) {
    if (!this.storage) {
      return this.baseData;
    }
    if (forceReload || !this._baseDataLoaded || !this._unsubscribeStorage) {
      const storedState = await this.storage.get(['last_sync_base']);
      this.baseData = (storedState && storedState.last_sync_base) || null;
      this._baseDataLoaded = true;
      this._hasBaseSnapshot = Boolean(this.baseData);
    }
    return this.baseData;
  }

  /**
   * 啟用資料異動監聽自動同步 (當 CollectionStore 或 SearchEngineStore 發生本地修改時自動排程同步)
   */
  enableAutoSync({ debounceMs = this.autoSyncDebounceMs } = {}) {
    this.disableAutoSync();

    const handleStoreMutation = (event) => {
      if (this.isApplyingRemoteSync) return;
      if (event && event.type === 'sync' && event.source === 'external') return;
      this.scheduleAutoSync(debounceMs);
    };

    if (this.collectionStore && typeof this.collectionStore.subscribe === 'function') {
      this._unsubscribeStores.push(this.collectionStore.subscribe(handleStoreMutation));
    }
    if (this.searchEngineStore && typeof this.searchEngineStore.subscribe === 'function') {
      this._unsubscribeStores.push(this.searchEngineStore.subscribe(handleStoreMutation));
    }
    if (this.identifierRuleStore && typeof this.identifierRuleStore.subscribe === 'function') {
      this._unsubscribeStores.push(this.identifierRuleStore.subscribe(handleStoreMutation));
    }

    return () => this.disableAutoSync();
  }

  disableAutoSync() {
    if (this._autoSyncTimer) {
      clearTimeout(this._autoSyncTimer);
      this._autoSyncTimer = null;
    }
    this._unsubscribeStores.forEach(unsub => {
      if (typeof unsub === 'function') unsub();
    });
    this._unsubscribeStores = [];
  }

  /**
   * 標記本地有未同步至雲端的變更
   */
  async markDirty() {
    this.isDirty = true;
    if (this.storage) {
      await this.storage.set({ sync_dirty: true });
    }
  }

  /**
   * 檢查目前本地資料是否與基準快照 (baseData) 有差異或標記為 dirty
   */
  async hasUnsyncedChanges() {
    if (this.isDirty) return true;
    await this._ensureBaseSnapshotLoaded();
    const localData = await createUnifiedBackup(
      this.collectionStore,
      this.searchEngineStore,
      this.identifierRuleStore
    );
    if (!this.baseData) {
      return (
        localData.items.length > 0 ||
        localData.tags.length > 0 ||
        localData.searchEngines.length > 0 ||
        (localData.identifierRules && localData.identifierRules.length > 0)
      );
    }
    return !isUnifiedDataEqual(localData, this.baseData);
  }

  /**
   * 防抖排程自動同步
   */
  scheduleAutoSync(delayMs = this.autoSyncDebounceMs, options = {}) {
    if (this.isApplyingRemoteSync) return;
    this.markDirty().catch(() => {});

    if (this._autoSyncTimer) {
      clearTimeout(this._autoSyncTimer);
    }

    this._autoSyncTimer = setTimeout(async () => {
      this._autoSyncTimer = null;
      const canSync = await this._canPerformAutoSync();
      if (canSync) {
        await this.sync(options);
      }
    }, delayMs);
  }

  async _canPerformAutoSync() {
    if (!this.cloudAdapter) return false;
    if (typeof this.cloudAdapter.canAutoConnect === 'function') {
      return await this.cloudAdapter.canAutoConnect();
    }
    if (typeof this.cloudAdapter.isAuthenticated === 'function') {
      return await this.cloudAdapter.isAuthenticated();
    }
    return false;
  }

  /**
   * 關閉 Extension 或瀏覽器時立即 Flush 保存未同步變更
   */
  async flushPendingSync(options = {}) {
    const hadPendingTimer = !!this._autoSyncTimer;
    if (this._autoSyncTimer) {
      clearTimeout(this._autoSyncTimer);
      this._autoSyncTimer = null;
    }

    const canSync = await this._canPerformAutoSync();
    if (!canSync) {
      return { success: false, skipped: true, reason: 'not_connected' };
    }

    if (!hadPendingTimer && !this.isDirty && !options.force) {
      if (this.storage) {
        const meta = await this.storage.get(['sync_dirty', 'has_sync_base', 'last_sync_time']);
        if (meta.sync_dirty !== undefined) {
          this.isDirty = !!meta.sync_dirty;
        }
        const hasBase =
          Boolean(this.baseData) ||
          this._hasBaseSnapshot ||
          meta.has_sync_base === true ||
          (meta.has_sync_base === undefined && Boolean(meta.last_sync_time));
        if (hasBase) {
          this._hasBaseSnapshot = true;
        }
        if (!this.isDirty && hasBase) {
          return { success: true, skipped: true, reason: 'already_in_sync' };
        }
      }

      if (!this.isDirty && !(await this.hasUnsyncedChanges())) {
        return { success: true, skipped: true, reason: 'already_in_sync' };
      }
    }

    return await this.sync(options);
  }

  /**
   * 開啟瀏覽器或開啟 Extension 時自動登入並執行 3-Way Sync
   */
  async autoLoginAndSync({ allowInteractiveFallback = true } = {}) {
    const canSync = await this._canPerformAutoSync();
    if (!canSync) {
      return { success: false, skipped: true, reason: 'not_connected' };
    }

    let isAuth = false;
    if (typeof this.cloudAdapter.ensureAuthenticated === 'function') {
      isAuth = await this.cloudAdapter.ensureAuthenticated({ allowInteractiveFallback });
    } else if (typeof this.cloudAdapter.isAuthenticated === 'function') {
      isAuth = await this.cloudAdapter.isAuthenticated();
    }

    if (!isAuth) {
      const errorMsg = 'Cloud auto-login failed or requires authorization.';
      this._setStatus(SYNC_STATUS.ERROR, errorMsg);
      return { success: false, error: errorMsg };
    }

    return await this.sync({ allowInteractiveFallback });
  }

  getBaseData() {
    return cloneUnifiedBackup(this.baseData);
  }

  async resetBase() {
    this.baseData = null;
    this._baseDataLoaded = true;
    this._hasBaseSnapshot = false;
    if (this.storage) {
      await this.storage.set({ last_sync_base: null, has_sync_base: false });
    }
  }

  async _saveSyncState(time, baseData, { writeBase = true } = {}) {
    const hasBase = Boolean(baseData);
    this.lastSyncTime = time;
    this.baseData = baseData || null;
    this._baseDataLoaded = true;
    this._hasBaseSnapshot = hasBase;
    this.isDirty = false;
    if (this.storage) {
      const payload = {
        last_sync_time: time,
        sync_dirty: false,
        has_sync_base: hasBase
      };
      if (writeBase) {
        payload.last_sync_base = this.baseData;
      }
      await this.storage.set(payload);
    }
  }

  /**
   * 執行同步：讀取雲端、比對合併 (Smart 3-Way Merge)、更新本地、推回雲端
   * 具備 Single-Flight 防重入鎖定，若同步期間有新請求將自動排隊接續執行
   * @param {Object} [options]
   * @returns {Promise<{ success: boolean, stats?: Object, error?: string }>}
   */
  async sync(options = {}) {
    if (this._autoSyncTimer) {
      clearTimeout(this._autoSyncTimer);
      this._autoSyncTimer = null;
    }

    if (this._syncPromise) {
      this._pendingSyncAfterCurrent = true;
      this._pendingSyncOptions = options;
      return this._syncPromise;
    }

    this._syncPromise = (async () => {
      let result = await this._executeSync(options);
      while (this._pendingSyncAfterCurrent) {
        const nextOptions = this._pendingSyncOptions || {};
        this._pendingSyncAfterCurrent = false;
        this._pendingSyncOptions = null;
        result = await this._executeSync(nextOptions);
      }
      return result;
    })();

    try {
      return await this._syncPromise;
    } finally {
      this._syncPromise = null;
    }
  }

  async _executeSync(options = {}) {
    const allowInteractiveFallback =
      options.allowInteractiveFallback !== undefined ? options.allowInteractiveFallback : true;

    const isAuth = typeof this.cloudAdapter.ensureAuthenticated === 'function'
      ? await this.cloudAdapter.ensureAuthenticated({ allowInteractiveFallback })
      : await this.cloudAdapter.isAuthenticated();

    if (!isAuth) {
      const errorMsg = 'Cloud adapter is not authenticated.';
      this._setStatus(SYNC_STATUS.ERROR, errorMsg);
      return { success: false, error: errorMsg };
    }

    this._setStatus(SYNC_STATUS.SYNCING, 'Checking cloud files...');

    try {
      // 1. 檢查雲端是否有舊有備份檔案
      const cloudFile = await this.cloudAdapter.findFile();

      if (!cloudFile) {
        // 雲端無檔案：取得本地最新資料並推送至雲端
        const localData = await createUnifiedBackup(
          this.collectionStore,
          this.searchEngineStore,
          this.identifierRuleStore
        );
        this._setStatus(SYNC_STATUS.SYNCING, 'Uploading initial data to cloud...');
        const uploadResult = await this.cloudAdapter.uploadJson(localData);

        const now = Date.now();
        await this._saveSyncState(now, localData);

        this._setStatus(SYNC_STATUS.SUCCESS, 'Initial upload complete');
        return {
          success: true,
          action: 'uploaded_initial',
          stats: {
            itemsCount: localData.items.length,
            tagsCount: localData.tags.length,
            searchEnginesCount: localData.searchEngines.length,
            identifierRulesCount: localData.identifierRules ? localData.identifierRules.length : 0,
            modifiedTime: uploadResult.modifiedTime
          }
        };
      }

      // 2. 雲端有檔案：下載內容並按需載入 Base Snapshot
      this._setStatus(SYNC_STATUS.SYNCING, 'Downloading cloud data...');
      const [cloudData] = await Promise.all([
        this.cloudAdapter.downloadJson(cloudFile.id),
        this._ensureBaseSnapshotLoaded()
      ]);

      const validation = validateBackupPayload(cloudData);
      if (!validation.valid) {
        throw new Error(`Cloud data corrupted or invalid format: ${validation.error}`);
      }

      // 3. 在網路請求完成後，立即讀取當前「最新、最即時」的本地快照（避免網路請求期間使用者新增的資料被覆寫）
      const localData = await createUnifiedBackup(
        this.collectionStore,
        this.searchEngineStore,
        this.identifierRuleStore
      );

      // 4. 智慧三向合併 (Smart 3-Way Merge)
      const mergedData = mergeUnifiedData(localData, cloudData, this.baseData);

      const localChanged = !isUnifiedDataEqual(mergedData, localData);
      const cloudChanged = !isUnifiedDataEqual(mergedData, cloudData);
      const baseChanged = !this.baseData || !isUnifiedDataEqual(mergedData, this.baseData);

      // 5. 僅在本機資料有變更時更新本地 Store (標記 isApplyingRemoteSync 與 sync_in_progress 防止觸發循環自動同步)
      if (localChanged) {
        this.isApplyingRemoteSync = true;
        if (this.storage) {
          await this.storage.set({ sync_in_progress: true });
        }
        try {
          await restoreUnifiedBackup(mergedData, {
            collectionStore: this.collectionStore,
            searchEngineStore: this.searchEngineStore,
            identifierRuleStore: this.identifierRuleStore
          });
        } finally {
          this.isApplyingRemoteSync = false;
          if (this.storage) {
            await this.storage.set({ sync_in_progress: false });
          }
        }
      }

      // 6. 僅在雲端資料有變更時上傳合併結果，並按需更新基準快照
      let modifiedTime = cloudFile.modifiedTime;
      if (cloudChanged) {
        this._setStatus(SYNC_STATUS.SYNCING, 'Updating cloud data with merged result...');
        const uploadResult = await this.cloudAdapter.uploadJson(mergedData);
        modifiedTime = uploadResult.modifiedTime;
      }

      const now = Date.now();
      await this._saveSyncState(now, mergedData, { writeBase: baseChanged });

      this._setStatus(SYNC_STATUS.SUCCESS, 'Sync complete');
      return {
        success: true,
        action: (!localChanged && !cloudChanged) ? 'already_in_sync' : 'merged_sync',
        stats: {
          itemsCount: mergedData.items.length,
          tagsCount: mergedData.tags.length,
          searchEnginesCount: mergedData.searchEngines.length,
          identifierRulesCount: mergedData.identifierRules ? mergedData.identifierRules.length : 0,
          modifiedTime
        }
      };
    } catch (err) {
      const errorMsg = err.message || 'Sync failed unexpectedly.';
      this._setStatus(SYNC_STATUS.ERROR, errorMsg);
      return { success: false, error: errorMsg };
    }
  }

  /**
   * 強制從雲端拉取並覆蓋本地 (Force Download / Pull)
   */
  async pullFromCloud() {
    const isAuth = typeof this.cloudAdapter.ensureAuthenticated === 'function'
      ? await this.cloudAdapter.ensureAuthenticated({ allowInteractiveFallback: true })
      : await this.cloudAdapter.isAuthenticated();
    if (!isAuth) throw new Error('Not authenticated.');

    this._setStatus(SYNC_STATUS.SYNCING, 'Fetching cloud file...');
    const cloudFile = await this.cloudAdapter.findFile();
    if (!cloudFile) throw new Error('No cloud backup found to restore.');

    const cloudData = await this.cloudAdapter.downloadJson(cloudFile.id);
    this.isApplyingRemoteSync = true;
    if (this.storage) {
      await this.storage.set({ sync_in_progress: true });
    }
    let result;
    try {
      result = await restoreUnifiedBackup(cloudData, {
        collectionStore: this.collectionStore,
        searchEngineStore: this.searchEngineStore,
        identifierRuleStore: this.identifierRuleStore
      });
    } finally {
      this.isApplyingRemoteSync = false;
      if (this.storage) {
        await this.storage.set({ sync_in_progress: false });
      }
    }

    if (result.success) {
      const now = Date.now();
      await this._saveSyncState(now, cloudData);
      this._setStatus(SYNC_STATUS.SUCCESS, 'Restored from cloud');
    } else {
      this._setStatus(SYNC_STATUS.ERROR, result.error);
    }
    return result;
  }

  /**
   * 強制用本地資料覆蓋雲端 (Force Upload / Push)
   */
  async pushToCloud() {
    const isAuth = typeof this.cloudAdapter.ensureAuthenticated === 'function'
      ? await this.cloudAdapter.ensureAuthenticated({ allowInteractiveFallback: true })
      : await this.cloudAdapter.isAuthenticated();
    if (!isAuth) throw new Error('Not authenticated.');

    this._setStatus(SYNC_STATUS.SYNCING, 'Uploading local data to cloud...');
    const localData = await createUnifiedBackup(
      this.collectionStore,
      this.searchEngineStore,
      this.identifierRuleStore
    );
    const uploadResult = await this.cloudAdapter.uploadJson(localData);

    const now = Date.now();
    await this._saveSyncState(now, localData);
    this._setStatus(SYNC_STATUS.SUCCESS, 'Pushed local to cloud');

    return { success: true, modifiedTime: uploadResult.modifiedTime };
  }
}
