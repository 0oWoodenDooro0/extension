import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  MemoryStorageAdapter as CanonicalMemoryStorageAdapter,
  ChromeStorageAdapter as CanonicalChromeStorageAdapter
} from '../storageAdapter.js';
import {
  CollectionStore,
  MemoryStorageAdapter,
  ChromeStorageAdapter,
  UNTAGGED_TAG
} from '../sidebar/store.js';
import {
  MemoryStorageAdapter as SearchMemoryStorageAdapter,
  ChromeStorageAdapter as SearchChromeStorageAdapter
} from '../searchEngineStore.js';
import {
  MemoryStorageAdapter as RuleMemoryStorageAdapter,
  ChromeStorageAdapter as RuleChromeStorageAdapter
} from '../identifierRuleStore.js';

describe('CollectionStore (Collection Items, Tags & Actors)', () => {
  let adapter;
  let store;

  beforeEach(async () => {
    adapter = new MemoryStorageAdapter();
    store = new CollectionStore(adapter);
    await store.load();
  });

  describe('Collection Item CRUD & Deduplication', () => {
    it('creates a new Collection Item with generated ID and persists to storage', async () => {
      const item = await store.saveItem({
        title: 'Example Page',
        url: 'https://example.com',
        tags: ['Tech', 'News'],
        actors: ['Alice'],
        imageUrl: 'https://example.com/cover.jpg'
      });

      assert.ok(item.id.startsWith('item-'));
      assert.strictEqual(item.title, 'Example Page');
      assert.strictEqual(item.url, 'https://example.com');
      assert.deepStrictEqual(item.tags, ['Tech', 'News']);
      assert.deepStrictEqual(item.actors, ['Alice']);
      assert.ok(typeof item.addDate === 'number');

      assert.strictEqual(store.getItemById(item.id)?.title, 'Example Page');
      assert.strictEqual(store.getItemByUrl('https://example.com')?.id, item.id);

      const persisted = await adapter.get(['items', 'tags']);
      assert.strictEqual(persisted.items.length, 1);
      assert.strictEqual(persisted.items[0].id, item.id);
    });

    it('deduplicates by URL when saving without an ID, or updates in-place when saving with an existing ID', async () => {
      const created = await store.saveItem({
        title: 'First Save',
        url: 'https://example.com/page',
        tags: ['A']
      });

      // Saving same URL without ID updates existing record instead of creating a duplicate
      const deduped = await store.saveItem({
        title: 'Second Save Same URL',
        url: 'https://example.com/page',
        tags: ['A', 'B']
      });
      assert.strictEqual(store.getItems().length, 1);
      assert.strictEqual(deduped.id, created.id);
      assert.strictEqual(deduped.title, 'Second Save Same URL');
      assert.deepStrictEqual(deduped.tags, ['A', 'B']);

      // Saving with explicit ID can update the URL itself
      const updatedUrl = await store.saveItem({
        id: created.id,
        title: 'Moved URL',
        url: 'https://example.com/page-v2',
        tags: ['B']
      });
      assert.strictEqual(store.getItems().length, 1);
      assert.strictEqual(updatedUrl.url, 'https://example.com/page-v2');
    });

    it('deletes a Collection Item by ID and persists removal', async () => {
      const item = await store.saveItem({
        title: 'To Delete',
        url: 'https://example.com/delete'
      });

      assert.strictEqual(await store.deleteItem(item.id), true);
      assert.strictEqual(store.getItems().length, 0);
      assert.strictEqual(await store.deleteItem('non-existent'), false);

      const persisted = await adapter.get(['items']);
      assert.strictEqual(persisted.items.length, 0);
    });

    it('collects unique Actors across all Collection Items sorted alphabetically', async () => {
      await store.saveItem({
        title: 'Page 1',
        url: 'https://example.com/1',
        actors: ['Charlie', 'Alice']
      });
      await store.saveItem({
        title: 'Page 2',
        url: 'https://example.com/2',
        actors: ['Bob', 'Alice']
      });

      assert.deepStrictEqual(store.getAllActors(), ['Alice', 'Bob', 'Charlie']);
    });

    it('supports optional identifier across saveItem, updates, and persistence reload', async () => {
      const item = await store.saveItem({
        title: 'Identifier Test',
        url: 'https://example.com/ident',
        identifier: '  RFC-1234  '
      });

      assert.strictEqual(item.identifier, 'RFC-1234');
      assert.strictEqual(store.getItemById(item.id)?.identifier, 'RFC-1234');

      // Check persistence
      const persisted = await adapter.get(['items']);
      assert.strictEqual(persisted.items[0].identifier, 'RFC-1234');

      // Reload store from adapter
      const newStore = new CollectionStore(adapter);
      await newStore.load();
      assert.strictEqual(newStore.getItemById(item.id)?.identifier, 'RFC-1234');

      // Update identifier
      const updated = await store.saveItem({
        id: item.id,
        title: 'Identifier Test Updated',
        url: 'https://example.com/ident',
        identifier: 'RFC-5678'
      });
      assert.strictEqual(updated.identifier, 'RFC-5678');
      assert.strictEqual(store.getItemById(item.id)?.identifier, 'RFC-5678');

      // Clearing identifier with empty string or null sets it to null
      const cleared = await store.saveItem({
        id: item.id,
        title: 'Identifier Test Cleared',
        url: 'https://example.com/ident',
        identifier: '   '
      });
      assert.strictEqual(cleared.identifier, null);
    });

    it('provides case-insensitive duplicate identifier lookup excluding specified itemId', async () => {
      const item1 = await store.saveItem({
        title: 'Original RFC',
        url: 'https://example.com/rfc1',
        identifier: 'RFC-999'
      });
      const item2 = await store.saveItem({
        title: 'Second Spec',
        url: 'https://example.com/rfc2',
        identifier: 'SPEC-100'
      });

      // Exact and case-insensitive match
      assert.strictEqual(store.hasDuplicateIdentifier('RFC-999'), true);
      assert.strictEqual(store.hasDuplicateIdentifier('  rfc-999  '), true);
      assert.strictEqual(store.findItemByIdentifier('rfc-999')?.id, item1.id);
      assert.strictEqual(store.findItemByIdentifier('spec-100')?.title, 'Second Spec');

      // Exclude specified itemId (e.g. during item edit)
      assert.strictEqual(store.hasDuplicateIdentifier('RFC-999', item1.id), false);
      assert.strictEqual(store.findItemByIdentifier('RFC-999', item1.id), null);
      assert.strictEqual(store.hasDuplicateIdentifier('RFC-999', item2.id), true);

      // Non-existent or empty/whitespace identifiers
      assert.strictEqual(store.hasDuplicateIdentifier('NONEXISTENT'), false);
      assert.strictEqual(store.findItemByIdentifier('NONEXISTENT'), null);
      assert.strictEqual(store.hasDuplicateIdentifier(''), false);
      assert.strictEqual(store.hasDuplicateIdentifier('   '), false);
      assert.strictEqual(store.findItemByIdentifier(null), null);
    });
  });

  describe('Tag Management & Cascade Updates', () => {
    it('adds unique Tags, rejects duplicates, and supports reordering', async () => {
      assert.strictEqual(await store.addTag('Design'), true);
      assert.strictEqual(await store.addTag('Design'), false);
      await store.addTag('Engineering');
      await store.addTag('Product');

      await store.reorderTags(0, 2);
      assert.deepStrictEqual(store.getTags(), ['Engineering', 'Product', 'Design']);
    });

    it('renames a Tag and cascades the new name to all associated Collection Items while preventing name collisions', async () => {
      await store.addTag('OldTag');
      await store.addTag('ExistingTag');

      const item1 = await store.saveItem({
        title: 'Item 1',
        url: 'https://example.com/1',
        tags: ['OldTag', 'ExistingTag']
      });
      const item2 = await store.saveItem({
        title: 'Item 2',
        url: 'https://example.com/2',
        tags: ['ExistingTag']
      });

      // Collision with ExistingTag must be rejected
      assert.strictEqual(await store.renameTag('OldTag', 'ExistingTag'), false);

      assert.strictEqual(await store.renameTag('OldTag', 'NewTag'), true);
      assert.deepStrictEqual(store.getTags(), ['NewTag', 'ExistingTag']);
      assert.deepStrictEqual(store.getItemById(item1.id)?.tags, ['NewTag', 'ExistingTag']);
      assert.deepStrictEqual(store.getItemById(item2.id)?.tags, ['ExistingTag']);
    });

    it('deletes a Tag and cascades removal from all associated Collection Items', async () => {
      await store.addTag('TagToDelete');
      await store.addTag('KeepTag');

      const item = await store.saveItem({
        title: 'Tagged Item',
        url: 'https://example.com/1',
        tags: ['TagToDelete', 'KeepTag']
      });

      assert.strictEqual(await store.deleteTag('TagToDelete'), true);
      assert.deepStrictEqual(store.getTags(), ['KeepTag']);
      assert.deepStrictEqual(store.getItemById(item.id)?.tags, ['KeepTag']);
    });

    it('preserves updatedAt on unaffected Collection Items during deleteTag and moves newly untagged items to Untagged scope', async () => {
      await store.importData({
        tags: ['Obsolete', 'Keep'],
        items: [
          {
            id: 'affected-only-tag',
            title: 'Only Obsolete Tag',
            url: 'https://example.com/a',
            tags: ['Obsolete'],
            addDate: 1000,
            updatedAt: 1000
          },
          {
            id: 'unaffected-tagged',
            title: 'Unaffected Tagged',
            url: 'https://example.com/b',
            tags: ['Keep'],
            addDate: 2000,
            updatedAt: 2000
          },
          {
            id: 'unaffected-untagged',
            title: 'Unaffected Untagged',
            url: 'https://example.com/c',
            tags: [],
            addDate: 3000,
            updatedAt: 3000
          }
        ]
      });

      assert.strictEqual(await store.deleteTag('Obsolete'), true);

      assert.deepStrictEqual(store.getItemById('affected-only-tag')?.tags, []);
      assert.ok(store.getItemById('affected-only-tag').updatedAt > 1000);
      assert.strictEqual(store.getItemById('unaffected-tagged')?.updatedAt, 2000);
      assert.strictEqual(store.getItemById('unaffected-untagged')?.updatedAt, 3000);
      assert.deepStrictEqual(
        store.queryItems({ untagged: true }).map(i => i.id),
        ['unaffected-untagged', 'affected-only-tag']
      );
    });
  });

  describe('Query Interface (queryItems & getRandomItem)', () => {
    beforeEach(async () => {
      await store.importData({
        tags: ['Frontend', 'Backend', 'JavaScript', 'AI', 'Python'],
        items: [
          {
            id: 'item-1',
            title: 'React Documentation & Tutorial',
            url: 'https://react.dev',
            tags: ['Frontend', 'JavaScript'],
            actors: ['Dan Abramov'],
            addDate: 1000
          },
          {
            id: 'item-2',
            title: 'Node.js Backend Guide',
            url: 'https://nodejs.org/guide',
            tags: ['Backend', 'JavaScript'],
            actors: ['Ryan Dahl', 'Dan Abramov'],
            identifier: 'NODE-GUIDE-01',
            addDate: 2000
          },
          {
            id: 'item-3',
            title: 'Python Machine Learning',
            url: 'https://python.org',
            tags: ['AI', 'Python'],
            actors: ['Guido van Rossum'],
            addDate: 3000
          },
          {
            id: 'item-4',
            title: 'Untagged Article',
            url: 'https://example.com/untagged',
            tags: [],
            actors: ['Anonymous'],
            addDate: 4000
          }
        ]
      });
    });

    it('sorts Collection Items by addDate descending by default and supports ascending sort', () => {
      const descResults = store.queryItems();
      assert.deepStrictEqual(descResults.map(i => i.id), ['item-4', 'item-3', 'item-2', 'item-1']);

      const ascResults = store.queryItems({ sortBy: 'addDate', sortOrder: 'asc' });
      assert.deepStrictEqual(ascResults.map(i => i.id), ['item-1', 'item-2', 'item-3', 'item-4']);
    });

    it('filters by Tag intersection and Untagged scope', () => {
      const singleTag = store.queryItems({ tags: ['JavaScript'] });
      assert.strictEqual(singleTag.length, 2);

      const intersection = store.queryItems({ tags: ['JavaScript', 'Backend'] });
      assert.deepStrictEqual(intersection.map(i => i.id), ['item-2']);

      const untaggedByFlag = store.queryItems({ untagged: true });
      assert.deepStrictEqual(untaggedByFlag.map(i => i.id), ['item-4']);

      const untaggedByConstant = store.queryItems({ tags: [UNTAGGED_TAG] });
      assert.deepStrictEqual(untaggedByConstant.map(i => i.id), ['item-4']);
    });

    it('filters by multiple Actors using case-insensitive substring intersection while ignoring blank inputs', () => {
      const singleActor = store.queryItems({ actors: ['dan', '   ', null] });
      assert.strictEqual(singleActor.length, 2);

      const multiActorIntersection = store.queryItems({ actors: ['dan', 'ryan'] });
      assert.deepStrictEqual(multiActorIntersection.map(i => i.id), ['item-2']);

      const disjointActors = store.queryItems({ actors: ['Dan Abramov', 'Guido van Rossum'] });
      assert.strictEqual(disjointActors.length, 0);
    });

    it('combines Tag intersection, Actor intersection, and full-text search across title, URL, and Actors', () => {
      assert.deepStrictEqual(store.queryItems({ search: 'machine' }).map(i => i.id), ['item-3']);
      assert.deepStrictEqual(store.queryItems({ search: 'nodejs.org' }).map(i => i.id), ['item-2']);
      assert.deepStrictEqual(store.queryItems({ search: 'node-guide' }).map(i => i.id), ['item-2']);
      assert.deepStrictEqual(store.queryItems({ search: 'guido' }).map(i => i.id), ['item-3']);

      assert.deepStrictEqual(store.queryItems({ identifier: 'NODE-GUIDE-01' }).map(i => i.id), ['item-2']);
      assert.deepStrictEqual(store.queryItems({ identifier: '  node-guide-01  ' }).map(i => i.id), ['item-2']);
      assert.deepStrictEqual(store.queryItems({ identifier: 'nonexistent' }), []);

      const combined = store.queryItems({
        tags: ['JavaScript'],
        actors: ['Dan', 'Ryan'],
        search: 'guide'
      });
      assert.deepStrictEqual(combined.map(i => i.id), ['item-2']);
    });

    it('returns a matching Collection Item from getRandomItem or null when no items match', () => {
      const match = store.getRandomItem({ tags: ['JavaScript'], actors: ['Dan Abramov', 'Ryan Dahl'] });
      assert.strictEqual(match?.id, 'item-2');

      const empty = store.getRandomItem({ search: 'nonexistent-xyz' });
      assert.strictEqual(empty, null);
    });

    it('matches multi-term AND search across title, URL, Actors, and identifier with whitespace normalization', () => {
      assert.deepStrictEqual(store.queryItems({ search: 'dan react' }).map(i => i.id), ['item-1']);
      assert.deepStrictEqual(
        store.queryItems({ search: 'ryan nodejs.org node-guide-01' }).map(i => i.id),
        ['item-2']
      );
      assert.deepStrictEqual(
        store.queryItems({ search: '  GUIDE  \t \u3000  abramov  ' }).map(i => i.id),
        ['item-2']
      );
      assert.deepStrictEqual(
        store.queryItems({ search: 'python\u3000guido' }).map(i => i.id),
        ['item-3']
      );
    });

    it('excludes Collection Items when any search term misses or only matches Tags', () => {
      assert.deepStrictEqual(store.queryItems({ search: 'dan python' }), []);
      assert.deepStrictEqual(store.queryItems({ search: 'react nonexistent' }), []);
      assert.deepStrictEqual(store.queryItems({ search: 'frontend' }), []);
      assert.deepStrictEqual(store.queryItems({ search: 'react frontend' }), []);
      assert.deepStrictEqual(store.queryItems({ search: 'python ai' }), []);
    });

    it('returns all Collection Items for empty or whitespace-only search queries including full-width spaces', () => {
      const allIds = ['item-4', 'item-3', 'item-2', 'item-1'];
      assert.deepStrictEqual(store.queryItems({ search: '' }).map(i => i.id), allIds);
      assert.deepStrictEqual(store.queryItems({ search: '   \t  ' }).map(i => i.id), allIds);
      assert.deepStrictEqual(store.queryItems({ search: '\u3000 \u3000' }).map(i => i.id), allIds);
    });

    it('combines multi-term AND search with Tag and Actor filters and inherits it in getRandomItem', () => {
      const combined = store.queryItems({
        tags: ['JavaScript'],
        actors: ['Dan'],
        search: 'nodejs guide'
      });
      assert.deepStrictEqual(combined.map(i => i.id), ['item-2']);

      assert.strictEqual(store.getRandomItem({ search: 'ryan node-guide' })?.id, 'item-2');
      assert.strictEqual(store.getRandomItem({ search: 'dan react' })?.id, 'item-1');
      assert.strictEqual(store.getRandomItem({ search: 'dan python' }), null);
    });
  });

  describe('Cross-Window Synchronization & Subscriptions', () => {
    it('updates in-memory state and emits external sync notification when shared storage changes', async () => {
      const events = [];
      const unsubscribe = store.subscribe((event) => events.push(event));

      await store.addTag('LocalTag');
      assert.strictEqual(events.length, 1);
      assert.strictEqual(events[0].type, 'tagAdded');

      // Simulate an external context (e.g. background Quick Save or Sync) writing to storage
      await adapter.set({
        items: [{ id: 'ext-item', title: 'From Background', url: 'https://bg.com', tags: ['ExtTag'] }],
        tags: ['ExtTag']
      });

      assert.strictEqual(events.length, 2);
      assert.deepStrictEqual(events[1], { type: 'sync', source: 'external' });
      assert.strictEqual(store.getItemById('ext-item')?.title, 'From Background');
      assert.deepStrictEqual(store.getTags(), ['ExtTag']);

      unsubscribe();
      await store.addTag('IgnoredTag');
      assert.strictEqual(events.length, 2);
    });
  });

  describe('Index Consistency & 10k-Item Scale', () => {
    it('keeps lookups, Tag/Untagged scopes, Actor list, and search accurate across updates, deletes, duplicate identifiers, and external sync', async () => {
      const itemA = await store.saveItem({
        id: 'dup-a',
        title: 'Alpha Guide',
        url: 'https://example.com/alpha',
        tags: ['AlphaTag'],
        actors: ['Zoe', 'Amy'],
        identifier: 'SHARED-01'
      });
      await store.saveItem({
        id: 'dup-b',
        title: 'Beta Guide',
        url: 'https://example.com/beta',
        tags: [],
        actors: ['Ben'],
        identifier: 'shared-01'
      });

      // Duplicate identifier with excludeId must still find the other Collection Item
      assert.strictEqual(store.findItemByIdentifier('SHARED-01', 'dup-a')?.id, 'dup-b');
      assert.strictEqual(store.findItemByIdentifier('SHARED-01', 'dup-b')?.id, 'dup-a');
      assert.deepStrictEqual(store.queryItems({ identifier: 'shared-01' }).map(i => i.id).sort(), ['dup-a', 'dup-b']);

      // getAllActors returns a defensive copy whose mutation does not corrupt cached Actors
      const actorsSnapshot = store.getAllActors();
      assert.deepStrictEqual(actorsSnapshot, ['Amy', 'Ben', 'Zoe']);
      actorsSnapshot.push('CorruptedActor');
      assert.deepStrictEqual(store.getAllActors(), ['Amy', 'Ben', 'Zoe']);

      // Updating URL, tags (to Untagged), actors, title, and identifier updates all indexes
      await store.saveItem({
        id: itemA.id,
        title: 'Gamma Handbook',
        url: 'https://example.com/gamma',
        tags: [],
        actors: ['Cara'],
        identifier: 'GAMMA-99'
      });

      assert.strictEqual(store.getItemByUrl('https://example.com/alpha'), undefined);
      assert.strictEqual(store.getItemByUrl('https://example.com/gamma')?.id, 'dup-a');
      assert.strictEqual(store.findItemByIdentifier('SHARED-01')?.id, 'dup-b');
      assert.strictEqual(store.findItemByIdentifier('SHARED-01', 'dup-b'), null);
      assert.strictEqual(store.findItemByIdentifier('gamma-99')?.id, 'dup-a');
      assert.deepStrictEqual(store.queryItems({ tags: ['AlphaTag'] }), []);
      assert.deepStrictEqual(store.queryItems({ untagged: true }).map(i => i.id).sort(), ['dup-a', 'dup-b']);
      assert.deepStrictEqual(store.queryItems({ search: 'alpha' }), []);
      assert.deepStrictEqual(store.queryItems({ search: 'gamma cara' }).map(i => i.id), ['dup-a']);
      assert.deepStrictEqual(store.getAllActors(), ['Ben', 'Cara']);

      // Deleting an item removes it from all indexes and updates Actors
      await store.deleteItem('dup-a');
      assert.strictEqual(store.getItemById('dup-a'), undefined);
      assert.strictEqual(store.getItemByUrl('https://example.com/gamma'), undefined);
      assert.strictEqual(store.findItemByIdentifier('gamma-99'), null);
      assert.deepStrictEqual(store.queryItems({ untagged: true }).map(i => i.id), ['dup-b']);
      assert.deepStrictEqual(store.getAllActors(), ['Ben']);

      // External sync rebuilds all indexes cleanly
      await adapter.set({
        items: [
          {
            id: 'synced-1',
            title: 'Synced Entry',
            url: 'https://sync.example.com/1',
            tags: ['Cloud'],
            actors: ['Dana'],
            identifier: 'SYNC-1',
            addDate: 5000
          }
        ],
        tags: ['Cloud']
      });
      assert.strictEqual(store.getItemById('dup-b'), undefined);
      assert.strictEqual(store.getItemByUrl('https://sync.example.com/1')?.id, 'synced-1');
      assert.strictEqual(store.findItemByIdentifier('sync-1')?.id, 'synced-1');
      assert.deepStrictEqual(store.queryItems({ tags: ['Cloud'], search: 'synced dana' }).map(i => i.id), ['synced-1']);
      assert.deepStrictEqual(store.getAllActors(), ['Dana']);
    });

    it('maintains accurate O(1) lookups, cached Actors, and sort-free queries on 10,000 Collection Items', async () => {
      const total = 10000;
      const items = new Array(total);
      for (let i = 0; i < total; i++) {
        items[i] = {
          id: `item-${i}`,
          title: `Collection Entry ${i}`,
          url: `https://example.com/items/${i}`,
          tags: i % 50 === 0 ? [] : [`Tag-${i % 10}`, `Group-${i % 5}`],
          actors: [`Actor-${i % 20}`],
          identifier: `ID-${i}`,
          addDate: i * 10
        };
      }

      await store.importData({
        tags: ['Tag-0', 'Tag-1', 'Tag-2', 'Tag-3', 'Tag-4', 'Tag-5', 'Tag-6', 'Tag-7', 'Tag-8', 'Tag-9', 'Group-0', 'Group-1', 'Group-2', 'Group-3', 'Group-4'],
        items
      });

      // Exact O(1) lookups
      assert.strictEqual(store.getItemById('item-9999')?.title, 'Collection Entry 9999');
      assert.strictEqual(store.getItemByUrl('https://example.com/items/5432')?.id, 'item-5432');
      assert.strictEqual(store.findItemByIdentifier('id-7777')?.id, 'item-7777');
      assert.strictEqual(store.findItemByIdentifier('id-7777', 'item-7777'), null);

      // Cached sorted Actor list
      assert.strictEqual(store.getAllActors().length, 20);
      assert.strictEqual(store.getAllActors()[0], 'Actor-0');

      // Default addDate desc and asc queries
      const allDesc = store.queryItems();
      assert.strictEqual(allDesc.length, total);
      assert.strictEqual(allDesc[0].id, 'item-9999');
      assert.strictEqual(allDesc[total - 1].id, 'item-0');

      const allAsc = store.queryItems({ sortBy: 'addDate', sortOrder: 'asc' });
      assert.strictEqual(allAsc[0].id, 'item-0');
      assert.strictEqual(allAsc[total - 1].id, 'item-9999');

      // Untagged and Tag intersection queries
      const untagged = store.queryItems({ untagged: true });
      assert.strictEqual(untagged.length, total / 50);
      assert.strictEqual(untagged[0].id, 'item-9950');

      const intersected = store.queryItems({ tags: ['Tag-1', 'Group-1'] });
      assert.strictEqual(intersected.length, 1000);
      assert.strictEqual(intersected[0].id, 'item-9991');

      // Identifier + search + random queries
      assert.deepStrictEqual(store.queryItems({ identifier: 'id-4321' }).map(i => i.id), ['item-4321']);
      assert.deepStrictEqual(store.queryItems({ search: 'entry 8888 actor-8' }).map(i => i.id), ['item-8888']);
      const randomMatch = store.getRandomItem({ tags: ['Tag-1', 'Group-1'] });
      assert.ok(randomMatch && randomMatch.tags.includes('Tag-1') && randomMatch.tags.includes('Group-1'));

      // Repeated hot-path calls must stay well within interactive budget
      for (let i = 0; i < 100; i++) {
        assert.strictEqual(store.getItemById(`item-${i * 97}`)?.id, `item-${i * 97}`);
        assert.strictEqual(store.getItemByUrl(`https://example.com/items/${i * 97}`)?.id, `item-${i * 97}`);
        assert.strictEqual(store.findItemByIdentifier(`id-${i * 97}`)?.id, `item-${i * 97}`);
        assert.strictEqual(store.getAllActors().length, 20);
      }
      for (let i = 0; i < 10; i++) {
        assert.strictEqual(store.queryItems({ search: 'entry 9999' }).length, 1);
        assert.ok(store.getRandomItem({ untagged: true }));
      }
    });
  });

  describe('Dimension Version Tokens', () => {
    it('tracks items, tags, and actors versions independently across mutations and external sync', async () => {
      const adapter = new MemoryStorageAdapter({ items: [], tags: ['Alpha', 'Beta'] });
      const store = new CollectionStore(adapter);
      await store.load();

      const v0 = store.getVersions();
      assert.strictEqual(typeof v0.items, 'number');
      assert.strictEqual(typeof v0.tags, 'number');
      assert.strictEqual(typeof v0.actors, 'number');

      // Saving an item without actors bumps only items
      const saved = await store.saveItem({
        title: 'No Actor Item',
        url: 'https://example.com/no-actor',
        tags: ['Alpha'],
        actors: []
      });
      const v1 = store.getVersions();
      assert.strictEqual(v1.items, v0.items + 1);
      assert.strictEqual(v1.tags, v0.tags);
      assert.strictEqual(v1.actors, v0.actors);

      // Updating title without changing actors bumps only items
      await store.saveItem({
        id: saved.id,
        title: 'Updated Title',
        url: 'https://example.com/no-actor',
        tags: ['Alpha'],
        actors: []
      });
      const v2 = store.getVersions();
      assert.strictEqual(v2.items, v1.items + 1);
      assert.strictEqual(v2.actors, v1.actors);

      // Adding an actor bumps both items and actors
      await store.saveItem({
        id: saved.id,
        title: 'Updated Title',
        url: 'https://example.com/no-actor',
        tags: ['Alpha'],
        actors: ['Alice']
      });
      const v3 = store.getVersions();
      assert.strictEqual(v3.items, v2.items + 1);
      assert.strictEqual(v3.actors, v2.actors + 1);

      // Updating title while keeping the same actor does not bump actors
      await store.saveItem({
        id: saved.id,
        title: 'Updated Again',
        url: 'https://example.com/no-actor',
        tags: ['Alpha'],
        actors: ['Alice']
      });
      const v4 = store.getVersions();
      assert.strictEqual(v4.items, v3.items + 1);
      assert.strictEqual(v4.actors, v3.actors);

      // addTag and reorderTags bump tags only
      await store.addTag('Gamma');
      const v5 = store.getVersions();
      assert.strictEqual(v5.tags, v4.tags + 1);
      assert.strictEqual(v5.items, v4.items);
      assert.strictEqual(v5.actors, v4.actors);

      await store.reorderTags(2, 0);
      const v6 = store.getVersions();
      assert.strictEqual(v6.tags, v5.tags + 1);
      assert.strictEqual(v6.items, v5.items);

      // renameTag on an unused tag bumps tags only; on a used tag bumps tags and items
      await store.renameTag('Beta', 'BetaRenamed');
      const v7 = store.getVersions();
      assert.strictEqual(v7.tags, v6.tags + 1);
      assert.strictEqual(v7.items, v6.items);

      await store.renameTag('Alpha', 'AlphaRenamed');
      const v8 = store.getVersions();
      assert.strictEqual(v8.tags, v7.tags + 1);
      assert.strictEqual(v8.items, v7.items + 1);

      // deleteTag on a used tag bumps tags and items
      await store.deleteTag('AlphaRenamed');
      const v9 = store.getVersions();
      assert.strictEqual(v9.tags, v8.tags + 1);
      assert.strictEqual(v9.items, v8.items + 1);

      // deleteItem with actors bumps items and actors
      await store.deleteItem(saved.id);
      const v10 = store.getVersions();
      assert.strictEqual(v10.items, v9.items + 1);
      assert.strictEqual(v10.actors, v9.actors + 1);

      // External sync bumps matching versions and emits sync event
      const events = [];
      store.subscribe(e => events.push(e));
      await adapter.set({ tags: ['Gamma', 'BetaRenamed', 'ExternalTag'] });
      const v11 = store.getVersions();
      assert.strictEqual(v11.tags, v10.tags + 1);
      assert.strictEqual(v11.items, v10.items);
      assert.strictEqual(v11.actors, v10.actors);
      assert.deepStrictEqual(events[events.length - 1], {
        type: 'sync',
        source: 'external'
      });
    });
  });

  describe('Canonical Storage Adapter Seam & Scoped Persistence', () => {
    it('shares one canonical Storage Adapter implementation across all stores', () => {
      assert.strictEqual(MemoryStorageAdapter, CanonicalMemoryStorageAdapter);
      assert.strictEqual(ChromeStorageAdapter, CanonicalChromeStorageAdapter);
      assert.strictEqual(SearchMemoryStorageAdapter, CanonicalMemoryStorageAdapter);
      assert.strictEqual(SearchChromeStorageAdapter, CanonicalChromeStorageAdapter);
      assert.strictEqual(RuleMemoryStorageAdapter, CanonicalMemoryStorageAdapter);
      assert.strictEqual(RuleChromeStorageAdapter, CanonicalChromeStorageAdapter);
    });

    it('persists only tags for Tag-only mutations and only items for Collection Item mutations', async () => {
      const adapter = new MemoryStorageAdapter({
        items: [
          { id: 'item-1', title: 'Alpha', url: 'https://alpha.example', tags: ['Used'], actors: [] }
        ],
        tags: ['Used', 'Unused']
      });
      const writeLog = [];
      const origSet = adapter.set.bind(adapter);
      adapter.set = async (payload) => {
        writeLog.push(Object.keys(payload).sort());
        return origSet(payload);
      };

      const changedKeys = [];
      adapter.onChanged((changes) => {
        changedKeys.push(Object.keys(changes).sort());
      });

      const store = new CollectionStore(adapter);
      await store.load();

      await store.addTag('NewTag');
      await store.reorderTags(0, 2);
      await store.renameTag('Unused', 'StillUnused');
      await store.deleteTag('StillUnused');
      await store.saveItem({ title: 'Beta', url: 'https://beta.example', tags: [] });
      await store.deleteItem('item-1');

      assert.deepStrictEqual(writeLog, [
        ['tags'],
        ['tags'],
        ['tags'],
        ['tags'],
        ['items'],
        ['items']
      ]);
      assert.deepStrictEqual(changedKeys, [
        ['tags'],
        ['tags'],
        ['tags'],
        ['tags'],
        ['items'],
        ['items']
      ]);

      // Tag mutations that cascade to Collection Items persist both keys
      writeLog.length = 0;
      await store.saveItem({ id: 'item-2', title: 'Gamma', url: 'https://gamma.example', tags: ['Used'] });
      writeLog.length = 0;
      await store.renameTag('Used', 'RenamedUsed');
      await store.deleteTag('RenamedUsed');

      assert.deepStrictEqual(writeLog, [
        ['items', 'tags'],
        ['items', 'tags']
      ]);
    });
  });
});
