import { ChromeStorageAdapter } from '../storageAdapter.js';
import { collectionStore } from './store.js';
import { searchEngineStore } from '../searchEngineStore.js';
import { identifierRuleStore } from '../identifierRuleStore.js';
import { tabAdapter } from '../tabAdapter.js';
import { exportBackupFile, restoreUnifiedBackup } from './backupCoordinator.js';
import { GoogleDriveAdapter } from './googleDriveAdapter.js';
import { SyncCoordinator } from './syncCoordinator.js';
import { initCloudSyncView } from './cloudSyncView.js';
import {
  initItemsView,
  refreshItemsList,
  refreshTagFilterBar,
  refreshActorFilterOptions,
  reconcileActiveTagFilters,
  revealItem
} from './itemsView.js';
import { initAddItemView, showAddItemView } from './addItemView.js';
import { initManageTagsView, displayManageTagList } from './manageTagsView.js';
import { SidebarCoordinator } from './sidebarCoordinator.js';

document.addEventListener('DOMContentLoaded', async () => {
  // --- Elements (Layout) ---
  const itemsView = document.getElementById('itemsView');
  const addItemView = document.getElementById('addItemView');
  const manageTagsView = document.getElementById('manageTagsView');

  // Toolbar Buttons
  const manageTagsButton = document.getElementById('manageTagsButton');
  const addItemButton = document.getElementById('addItemButton');
  const exportButton = document.getElementById('exportButton');
  const importButton = document.getElementById('importButton');
  const fileInput = document.getElementById('fileInput');

  // --- Cloud Sync Setup ---
  const storageAdapter = new ChromeStorageAdapter();
  const googleDriveAdapter = new GoogleDriveAdapter({
    storage: storageAdapter
  });
  const syncCoordinator = new SyncCoordinator({
    cloudAdapter: googleDriveAdapter,
    collectionStore,
    searchEngineStore,
    identifierRuleStore,
    storage: storageAdapter
  });

  // 建立生命週期長連線至 background.js，當關閉側邊欄或瀏覽器時自動觸發背景 Flush Sync
  if (typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.connect === 'function') {
    try {
      chrome.runtime.connect({ name: 'sidebar-lifecycle' });
    } catch {
      // ignore
    }
  }

  // 當頁面隱藏或關閉時，主動通知背景立即保存未同步的變更 (Flush Sync)
  const handleCloseFlush = () => {
    if (typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.sendMessage === 'function') {
      try {
        chrome.runtime.sendMessage({ action: 'flushSync' }, () => {
          if (chrome.runtime.lastError) {
            syncCoordinator.flushPendingSync().catch(() => {});
          }
        });
        return;
      } catch {
        // fallback below
      }
    }
    syncCoordinator.flushPendingSync().catch(() => {});
  };

  window.addEventListener('pagehide', handleCloseFlush);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      handleCloseFlush();
    }
  });

  const viewElements = {
    items: itemsView,
    add: addItemView,
    manage: manageTagsView
  };

  const coordinator = new SidebarCoordinator({
    store: collectionStore,
    views: {
      items: {
        refreshList: refreshItemsList,
        refreshTagFilterBar,
        refreshActorFilterOptions,
        reconcileTagFilters: reconcileActiveTagFilters,
        revealItem
      },
      add: {
        show: showAddItemView
      },
      manage: {
        renderTagList: displayManageTagList
      }
    },
    onViewChange: (viewName) => {
      Object.entries(viewElements).forEach(([name, el]) => {
        if (el) {
          el.style.display = name === viewName ? 'flex' : 'none';
        }
      });
    }
  });

  initCloudSyncView({
    googleDriveAdapter,
    syncCoordinator,
    onSyncComplete: () => {
      coordinator.displayMainLibrary();
    },
    onClose: () => {}
  });

  // --- Initialization ---

  // 1. 初始化項目列表視圖
  initItemsView({
    onEditItem: (itemId) => {
      coordinator.openAddItem(itemId);
    }
  });

  // 2. 初始化新增/編輯視圖
  initAddItemView({
    onSave: () => coordinator.returnToItems(),
    onCancel: () => coordinator.returnToItems(),
    onDelete: () => coordinator.returnToItems()
  });

  // 3. 初始化標籤管理視圖
  initManageTagsView({
    onClose: () => {
      coordinator.returnToItems();
    }
  });

  // --- Event Listeners (Main Navigation) ---
  if (manageTagsButton) {
    manageTagsButton.addEventListener('click', () => {
      coordinator.openManageTags();
    });
  }

  if (addItemButton) {
    addItemButton.addEventListener('click', () => {
      coordinator.openAddItem(null);
    });
  }

  if (exportButton) exportButton.addEventListener('click', exportData);
  if (importButton) importButton.addEventListener('click', () => fileInput && fileInput.click());
  if (fileInput) fileInput.addEventListener('change', importData);

  // --- Import/Export Logic ---
  async function exportData() {
    await exportBackupFile(collectionStore, searchEngineStore, tabAdapter, null, identifierRuleStore);
  }

  async function importData(event) {
    const file = event.target.files && event.target.files[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = async (e) => {
        try {
          const importedData = JSON.parse(e.target.result);
          const hasSearchEngines = importedData && Array.isArray(importedData.searchEngines);
          const hasIdentifierRules = importedData && Array.isArray(importedData.identifierRules);
          const confirmMsg = (hasSearchEngines || hasIdentifierRules)
            ? "Overwrite collections and search shortcuts?"
            : "Overwrite collections?";

          if (confirm(confirmMsg)) {
            const result = await restoreUnifiedBackup(importedData, {
              collectionStore,
              searchEngineStore,
              identifierRuleStore
            });
            if (result.success) {
              coordinator.displayMainLibrary();
            } else {
              alert(`Failed to import backup: ${result.error || 'Invalid format'}`);
            }
          }
        } catch {
          alert("Error reading backup file.");
        }
      };
      reader.readAsText(file);
    }
    if (fileInput) fileInput.value = '';
  }

  // --- Runtime Message Listener (reveal / focus item from in-page indicators) ---
  if (typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.onMessage?.addListener === 'function') {
    chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
      if (request && (request.action === 'revealItem' || request.action === 'focusItem')) {
        const targetId = request.itemId || (request.item && request.item.id);
        if (targetId) {
          coordinator.revealItem(targetId);
          if (typeof sendResponse === 'function') sendResponse({ success: true });
          return true;
        }
      }
    });
  }

  // --- Initial Load & Startup Auto-Login Sync ---
  try {
    await Promise.all([
      collectionStore.load(),
      identifierRuleStore.load()
    ]);
    coordinator.displayMainLibrary();

    await syncCoordinator.init();

    // 每次開啟側邊欄時，若已綁定雲端帳號則自動登入並執行 3-Way Sync
    if (typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.sendMessage === 'function') {
      chrome.runtime.sendMessage(
        { action: 'autoLoginAndSync', allowInteractiveFallback: true },
        (res) => {
          if (chrome.runtime.lastError || !res) {
            syncCoordinator.autoLoginAndSync({ allowInteractiveFallback: true }).catch(() => {});
          }
        }
      );
    } else {
      syncCoordinator.autoLoginAndSync({ allowInteractiveFallback: true }).catch(() => {});
    }
  } catch (e) {
    console.error("Failed to load data:", e);
  }
});
