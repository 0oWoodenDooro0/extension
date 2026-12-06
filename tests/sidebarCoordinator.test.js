import { describe, it } from 'node:test';
import assert from 'node:assert';
import { CollectionStore, MemoryStorageAdapter } from '../sidebar/store.js';
import { SidebarCoordinator } from '../sidebar/sidebarCoordinator.js';

function createTestHarness(initialData = { items: [], tags: [] }) {
  const adapter = new MemoryStorageAdapter(initialData);
  const store = new CollectionStore(adapter);
  const calls = [];
  let activeTagFilters = [];

  const views = {
    items: {
      refreshList: () => calls.push('items.refreshList'),
      refreshTagFilterBar: () => calls.push('items.refreshTagFilterBar'),
      refreshActorFilterOptions: () => calls.push('items.refreshActorFilterOptions'),
      reconcileTagFilters: (change) => {
        calls.push(['items.reconcileTagFilters', change]);
        const prev = JSON.stringify(activeTagFilters);
        if (change.reset) {
          activeTagFilters = [];
        } else if (change.renamed) {
          activeTagFilters = activeTagFilters.map(t => (t === change.renamed.from ? change.renamed.to : t));
        } else if (change.deleted) {
          activeTagFilters = activeTagFilters.filter(t => t !== change.deleted);
        } else if (Array.isArray(change.validTags)) {
          const valid = new Set(change.validTags);
          activeTagFilters = activeTagFilters.filter(t => t === '_UNTAGGED_' || valid.has(t));
        }
        return JSON.stringify(activeTagFilters) !== prev;
      },
      revealItem: (id) => {
        calls.push(['items.revealItem', id]);
        return true;
      }
    },
    add: {
      show: (itemId) => calls.push(['add.show', itemId])
    },
    manage: {
      renderTagList: () => calls.push('manage.renderTagList')
    }
  };

  const viewTransitions = [];
  const coordinator = new SidebarCoordinator({
    store,
    views,
    onViewChange: (viewName) => {
      viewTransitions.push(viewName);
      calls.push(['switchView', viewName]);
    }
  });

  return {
    adapter,
    store,
    calls,
    viewTransitions,
    coordinator,
    setActiveTagFilters: (next) => { activeTagFilters = [...next]; },
    getActiveTagFilters: () => [...activeTagFilters],
    clearCalls: () => { calls.length = 0; }
  };
}

describe('SidebarCoordinator', () => {
  it('flushes all dimensions once on initial displayMainLibrary and skips re-render on clean Cancel/Close', async () => {
    const { store, calls, coordinator, clearCalls } = createTestHarness({
      items: [{ id: 'i1', title: 'One', url: 'https://example.com/1', tags: ['Work'], actors: ['Alice'], addDate: 100 }],
      tags: ['Work']
    });
    await store.load();

    coordinator.displayMainLibrary();
    assert.deepStrictEqual(calls, [
      ['switchView', 'items'],
      ['items.reconcileTagFilters', { reset: true }],
      'items.refreshTagFilterBar',
      'items.refreshActorFilterOptions',
      'items.refreshList'
    ]);

    // Cancel from Add Item without changes -> 0ms switch, zero renders
    clearCalls();
    coordinator.openAddItem(null);
    coordinator.returnToItems();
    assert.deepStrictEqual(calls, [
      ['switchView', 'add'],
      ['add.show', null],
      ['switchView', 'items']
    ]);

    // Open Manage Tags -> renders tag list once; Close without changes -> zero itemsView renders
    clearCalls();
    coordinator.openManageTags();
    coordinator.returnToItems();
    assert.deepStrictEqual(calls, [
      ['switchView', 'manage'],
      'manage.renderTagList',
      ['switchView', 'items']
    ]);

    // Re-opening Manage Tags with unchanged tags -> skips renderTagList
    clearCalls();
    coordinator.openManageTags();
    assert.deepStrictEqual(calls, [
      ['switchView', 'manage']
    ]);

    coordinator.destroy();
  });

  it('defers itemsView flush while in add view and flushes only dirty sub-panels on save/delete', async () => {
    const { store, calls, coordinator, clearCalls } = createTestHarness({
      items: [{ id: 'i1', title: 'One', url: 'https://example.com/1', tags: ['Work'], actors: ['Alice'], addDate: 100 }],
      tags: ['Work']
    });
    await store.load();
    coordinator.displayMainLibrary();
    clearCalls();

    // Edit title only (actors unchanged) while in add view
    coordinator.openAddItem('i1');
    await store.saveItem({
      id: 'i1',
      title: 'One Updated',
      url: 'https://example.com/1',
      tags: ['Work'],
      actors: ['Alice']
    });
    // Nothing flushed to itemsView while add view is active
    assert.deepStrictEqual(calls, [
      ['switchView', 'add'],
      ['add.show', 'i1']
    ]);

    // Returning to itemsView flushes ONLY refreshList
    clearCalls();
    coordinator.returnToItems();
    assert.deepStrictEqual(calls, [
      ['switchView', 'items'],
      'items.refreshList'
    ]);

    // Saving with a new Actor flushes actors and items (still not tags)
    clearCalls();
    coordinator.openAddItem('i1');
    await store.saveItem({
      id: 'i1',
      title: 'One Updated',
      url: 'https://example.com/1',
      tags: ['Work'],
      actors: ['Alice', 'Bob']
    });
    coordinator.returnToItems();
    assert.deepStrictEqual(calls, [
      ['switchView', 'add'],
      ['add.show', 'i1'],
      ['switchView', 'items'],
      'items.refreshActorFilterOptions',
      'items.refreshList'
    ]);

    coordinator.destroy();
  });

  it('routes tag mutations in manage view without redundant renders and preserves unaffected active filters', async () => {
    const { store, calls, coordinator, setActiveTagFilters, getActiveTagFilters, clearCalls } = createTestHarness({
      items: [
        { id: 'i1', title: 'One', url: 'https://example.com/1', tags: ['Alpha', 'Beta'], actors: [], addDate: 100 }
      ],
      tags: ['Alpha', 'Beta']
    });
    await store.load();
    coordinator.displayMainLibrary();
    setActiveTagFilters(['Alpha', 'Beta']);
    clearCalls();

    // Adding a tag in manage view refreshes manage list once, and on close refreshes ONLY tag filter bar
    coordinator.openManageTags();
    clearCalls();
    await store.addTag('Gamma');
    assert.deepStrictEqual(calls, ['manage.renderTagList']);

    clearCalls();
    coordinator.returnToItems();
    assert.deepStrictEqual(calls, [
      ['switchView', 'items'],
      'items.refreshTagFilterBar'
    ]);
    assert.deepStrictEqual(getActiveTagFilters(), ['Alpha', 'Beta']);

    // Renaming a selected tag updates active filters in-place and refreshes tag bar + item list on close
    clearCalls();
    coordinator.openManageTags();
    await store.renameTag('Alpha', 'AlphaNew');
    assert.deepStrictEqual(getActiveTagFilters(), ['AlphaNew', 'Beta']);
    clearCalls();
    coordinator.returnToItems();
    assert.deepStrictEqual(calls, [
      ['switchView', 'items'],
      'items.refreshTagFilterBar',
      'items.refreshList'
    ]);

    // Deleting an unused but actively selected tag prunes it and still refreshes item list
    setActiveTagFilters(['Gamma', 'Beta']);
    coordinator.openManageTags();
    clearCalls();
    await store.deleteTag('Gamma');
    assert.deepStrictEqual(getActiveTagFilters(), ['Beta']);
    clearCalls();
    coordinator.returnToItems();
    assert.deepStrictEqual(calls, [
      ['switchView', 'items'],
      'items.refreshTagFilterBar',
      'items.refreshList'
    ]);

    coordinator.destroy();
  });

  it('refreshes tag bar, actor options, and item list on external sync while on items view', async () => {
    const { adapter, store, calls, coordinator, setActiveTagFilters, getActiveTagFilters, clearCalls } = createTestHarness({
      items: [{ id: 'i1', title: 'One', url: 'https://example.com/1', tags: ['OldTag'], actors: ['Alice'], addDate: 100 }],
      tags: ['OldTag']
    });
    await store.load();
    coordinator.displayMainLibrary();
    setActiveTagFilters(['OldTag']);
    clearCalls();

    await adapter.set({
      items: [{ id: 'i2', title: 'Two', url: 'https://example.com/2', tags: ['SyncedTag'], actors: ['Zoe'], addDate: 200 }],
      tags: ['SyncedTag']
    });

    assert.deepStrictEqual(getActiveTagFilters(), []);
    assert.deepStrictEqual(calls, [
      ['items.reconcileTagFilters', { validTags: ['SyncedTag'] }],
      'items.refreshTagFilterBar',
      'items.refreshActorFilterOptions',
      'items.refreshList'
    ]);

    coordinator.destroy();
  });

  it('reveals an item by switching to items view, resetting filters, and calling views.items.revealItem', async () => {
    const { store, calls, coordinator, setActiveTagFilters, clearCalls } = createTestHarness({
      items: [{ id: 'i1', title: 'One', url: 'https://example.com/1', tags: ['Work'], actors: [], addDate: 100 }],
      tags: ['Work']
    });
    await store.load();
    coordinator.displayMainLibrary();
    setActiveTagFilters(['Work']);
    coordinator.openAddItem('i1');
    clearCalls();

    coordinator.revealItem('i1');
    assert.deepStrictEqual(calls, [
      ['switchView', 'items'],
      ['items.reconcileTagFilters', { reset: true }],
      'items.refreshTagFilterBar',
      'items.refreshList',
      ['items.revealItem', 'i1']
    ]);

    coordinator.destroy();
  });

  it('stops reacting to store events after destroy()', async () => {
    const { store, calls, coordinator, clearCalls } = createTestHarness({ items: [], tags: [] });
    await store.load();
    coordinator.displayMainLibrary();
    clearCalls();

    coordinator.destroy();
    await store.addTag('AfterDestroy');
    assert.deepStrictEqual(calls, []);
  });
});
