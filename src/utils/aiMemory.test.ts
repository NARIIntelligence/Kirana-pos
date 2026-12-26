import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildAutoSignalsFromSnapshot,
  buildMemoryDedupKey,
  capMemoryEntries,
  formatMemoryForPrompt,
  retrieveRelevantMemoryEntries,
  type AiMemoryEntry,
} from './aiMemory';

function makeEntry(overrides: Partial<AiMemoryEntry>): AiMemoryEntry {
  const now = new Date().toISOString();
  return {
    id: overrides.id || 'e1',
    type: overrides.type || 'auto_signal',
    title: overrides.title || 'Signal',
    summary: overrides.summary || 'Summary',
    tags: overrides.tags || [],
    confidence: overrides.confidence || 'verified_data',
    createdAt: overrides.createdAt || now,
    updatedAt: overrides.updatedAt || now,
    lastUsedAt: overrides.lastUsedAt || now,
    ...overrides,
  };
}

test('retrieveRelevantMemoryEntries prioritizes matching pincode, tags, pinned, and feedback', () => {
  const entries: AiMemoryEntry[] = [
    makeEntry({ id: 'a', title: 'Delhi sales trend', summary: 'Slow in north', geoScope: 'Delhi', tags: ['delhi'] }),
    makeEntry({
      id: 'b',
      title: 'OOS Hotspot 400053',
      summary: 'Shampoo out of stock in Andheri',
      geoScope: '400053',
      tags: ['oos', '400053', 'shampoo'],
    }),
    makeEntry({
      id: 'c',
      type: 'user_note',
      title: 'Distributor delay',
      summary: '400053 replenishment delayed by 3 days',
      pinned: true,
      confidence: 'user_provided',
    }),
  ];

  const top = retrieveRelevantMemoryEntries(
    entries,
    { query: 'Why is shampoo OOS in 400053?', pincodes: ['400053'] },
    2,
  );
  assert.equal(top.length, 2);
  assert.deepEqual(new Set(top.map((t) => t.id)), new Set(['b', 'c']));
});

test('capMemoryEntries preserves pinned/user notes ahead of older auto_signals', () => {
  const list: AiMemoryEntry[] = [
    makeEntry({ id: 'old1', type: 'auto_signal', updatedAt: '2025-01-01T00:00:00Z' }),
    makeEntry({ id: 'old2', type: 'auto_signal', updatedAt: '2025-01-02T00:00:00Z' }),
    makeEntry({ id: 'note1', type: 'user_note', updatedAt: '2024-01-01T00:00:00Z' }),
    makeEntry({ id: 'pin1', type: 'generated_insight', pinned: true, updatedAt: '2024-01-01T00:00:00Z' }),
  ];

  const { kept, evictedIds } = capMemoryEntries(list, 3);
  assert.equal(kept.length, 3);
  assert.deepEqual(evictedIds, ['old1']);
  assert.ok(kept.some((e) => e.id === 'note1'));
  assert.ok(kept.some((e) => e.id === 'pin1'));
});

test('buildAutoSignalsFromSnapshot builds bounded verified signals without peer sales figures', () => {
  const signals = buildAutoSignalsFromSnapshot({
    ownRevenue: 50000,
    ownUnitsSold: 420,
    ownGrowthPct: 12.5,
    topSkuName: 'Lux Soap',
    topSkuRevenue: 12000,
    dormantSkuCount: 4,
    mrpLeakageCount: 2,
    pricingRealizationPct: 91.2,
    pricingTotalLeakageRs: 1850,
    pricingBelowMrpPairs: 3,
    pricingAboveMrpPairs: 1,
    topDiscountStoreSku: {
      shopName: 'Prabu Store',
      productName: 'Maggi Noodles',
      mrp: 60,
      effectiveSellingPrice: 50,
      priceDiffPct: -16.7,
      area: 'Gomti Nagar',
      pincode: '226010',
    },
    topOverchargeStoreSku: {
      shopName: 'City Mart',
      productName: 'Lux Soap',
      mrp: 40,
      effectiveSellingPrice: 44,
      priceDiffPct: 10,
      area: 'Indiranagar',
      pincode: '226016',
    },
    stockInRatePct: 82.4,
    stockOosCount: 3,
    stockLowCount: 5,
    topOosHotspot: { productName: 'Dove 180ml', area: 'Andheri West', pincode: '400053', oosStores: 2 },
    peerSignals: [
      {
        companyName: 'ITC Limited',
        pricePositioningSignal: 'Value-Led',
        shelfAvailabilitySignal: 'High Availability',
        marketMomentumSignal: 'Steady',
        densityGatePassed: true,
      },
    ],
  });

  assert.ok(signals.length >= 6);
  assert.ok(signals.length <= 15);
  const promptText = formatMemoryForPrompt(
    signals.map((s, i) => ({ ...s, id: `s-${i}` })),
  );
  assert.match(promptText, /VERIFIED_MEMORY/);
  assert.match(promptText, /ITC Limited/);
  assert.match(promptText, /Prabu Store/);
  assert.match(promptText, /City Mart/);
  assert.ok(buildMemoryDedupKey({ type: 'auto_signal', title: 'Test Key!' }).includes('auto_signal'));
});
