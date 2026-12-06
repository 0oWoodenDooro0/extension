// sidebarCoordinator.js - Sidebar 導覽與 CollectionStore 型別事件協調器
// 負責依 CollectionStore 維度版本追蹤 dirty sub-panels，僅對當前 active view 進行最小化刷新。

export class SidebarCoordinator {
  constructor({ store, views, onViewChange }) {
    this.store = store;
    this.views = views;
    this.onViewChange = onViewChange;
    this.currentView = 'items';

    this._itemsRenderedVersions = { items: -1, tags: -1, actors: -1 };
    this._manageRenderedTagsVersion = -1;

    this._unsubscribe = this.store.subscribe((event) => {
      this._handleStoreEvent(event);
    });
  }

  getCurrentView() {
    return this.currentView;
  }

  displayMainLibrary() {
    this._switchView('items');
    if (this.views.items.reconcileTagFilters({ reset: true })) {
      this._itemsRenderedVersions.tags = -1;
      this._itemsRenderedVersions.items = -1;
    }
    this._flushItemsView();
  }

  openAddItem(itemId = null) {
    this._switchView('add');
    this.views.add.show(itemId);
  }

  openManageTags() {
    this._switchView('manage');
    this._flushManageView();
  }

  returnToItems() {
    this._switchView('items');
    this._flushItemsView();
  }

  revealItem(itemId) {
    this.displayMainLibrary();
    return this.views.items.revealItem(itemId);
  }

  destroy() {
    if (this._unsubscribe) {
      this._unsubscribe();
      this._unsubscribe = null;
    }
  }

  _switchView(viewName) {
    this.currentView = viewName;
    this.onViewChange(viewName);
  }

  _handleStoreEvent(event) {
    if (!event) return;

    let filtersChanged = false;
    if (event.type === 'tagRenamed') {
      filtersChanged = this.views.items.reconcileTagFilters({
        renamed: { from: event.oldTag, to: event.newTag }
      });
    } else if (event.type === 'tagDeleted') {
      filtersChanged = this.views.items.reconcileTagFilters({
        deleted: event.tag
      });
    } else if (event.type === 'sync' || event.type === 'imported') {
      filtersChanged = this.views.items.reconcileTagFilters({
        validTags: this.store.getTags()
      });
    }

    if (filtersChanged) {
      this._itemsRenderedVersions.tags = -1;
      this._itemsRenderedVersions.items = -1;
    }

    if (this.currentView === 'items') {
      this._flushItemsView();
    } else if (this.currentView === 'manage') {
      this._flushManageView();
    }
  }

  _flushItemsView() {
    const versions = this.store.getVersions();

    if (versions.tags !== this._itemsRenderedVersions.tags) {
      this.views.items.refreshTagFilterBar();
      this._itemsRenderedVersions.tags = versions.tags;
    }

    if (versions.actors !== this._itemsRenderedVersions.actors) {
      this.views.items.refreshActorFilterOptions();
      this._itemsRenderedVersions.actors = versions.actors;
    }

    if (versions.items !== this._itemsRenderedVersions.items) {
      this.views.items.refreshList();
      this._itemsRenderedVersions.items = versions.items;
    }
  }

  _flushManageView() {
    const versions = this.store.getVersions();
    if (versions.tags !== this._manageRenderedTagsVersion) {
      this.views.manage.renderTagList();
      this._manageRenderedTagsVersion = versions.tags;
    }
  }
}
