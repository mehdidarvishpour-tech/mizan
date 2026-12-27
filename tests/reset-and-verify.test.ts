import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_RESET_CATEGORY_IDS,
  DOCUMENTS_ONLY_RESET_IDS,
  normalizeResetCategorySelection,
} from '../shared/resetCategories.ts';

test('normalizeResetCategorySelection expands parent FK dependencies safely', () => {
  const expandedContacts = normalizeResetCategorySelection(['contacts']);
  assert.ok(expandedContacts.includes('contacts'));
  assert.ok(expandedContacts.includes('invoices'));
  assert.ok(expandedContacts.includes('transactions'));
  assert.ok(expandedContacts.includes('checks'));
  assert.ok(!expandedContacts.includes('products'));

  const expandedProducts = normalizeResetCategorySelection(['products']);
  assert.ok(expandedProducts.includes('products'));
  assert.ok(expandedProducts.includes('invoices'));
  assert.ok(expandedProducts.includes('inventoryVouchers'));
  assert.ok(expandedProducts.includes('warehouseTransfers'));
  assert.ok(expandedProducts.includes('stockMovements'));
});

test('normalizeResetCategorySelection filters unknown IDs and keeps documents-only subset clean', () => {
  const filtered = normalizeResetCategorySelection(['invoices', 'unknown_table', 123, null]);
  assert.deepEqual(filtered, ['invoices']);

  const docsOnly = normalizeResetCategorySelection([...DOCUMENTS_ONLY_RESET_IDS]);
  assert.ok(docsOnly.includes('invoices'));
  assert.ok(docsOnly.includes('journalVouchers'));
  assert.ok(!docsOnly.includes('contacts'));
  assert.ok(!docsOnly.includes('products'));
  assert.ok(!docsOnly.includes('accounts'));

  const all = normalizeResetCategorySelection([...ALL_RESET_CATEGORY_IDS]);
  assert.equal(all.length, ALL_RESET_CATEGORY_IDS.length);
});
