import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeCatalogFieldDiffs,
  computeConsensusProduct,
  isEligibleConsensusBarcode,
  normalizeConsensusContributor,
  shouldEnqueueConsensusProposal,
} from './catalogApproval';

test('isEligibleConsensusBarcode accepts valid barcodes and rejects synthetic LOOSE_/ADHOC_ codes', () => {
  assert.equal(isEligibleConsensusBarcode('8901058851234'), true);
  assert.equal(isEligibleConsensusBarcode('SKU-102_A'), true);
  assert.equal(isEligibleConsensusBarcode('LOOSE_ATTA_1'), false);
  assert.equal(isEligibleConsensusBarcode('loose_sugar_99'), false);
  assert.equal(isEligibleConsensusBarcode('ADHOC_OIL_42'), false);
  assert.equal(isEligibleConsensusBarcode(''), false);
  assert.equal(isEligibleConsensusBarcode('ab'), false);
  assert.equal(isEligibleConsensusBarcode('BAD BARCODE!'), false);
});

test('shouldEnqueueConsensusProposal requires >= 2 distinct retailers (same retailer twice stays 1)', () => {
  // Single retailer submission -> NEVER enqueues
  const map1: Record<string, ReturnType<typeof normalizeConsensusContributor>> = {};
  map1['ret_1'] = normalizeConsensusContributor(
    'ret_1',
    'Sharma Kirana',
    { name: 'Local Besan 500g', brand: 'Desi Mills', category: 'Atta & Flours', mrp: 60, unit: '500g' },
    1000,
  );
  assert.equal(
    shouldEnqueueConsensusProposal({
      distinctRetailerCount: Object.keys(map1).length,
      latestSubmissionMs: 1000,
      hasPendingProposal: false,
    }),
    false,
  );

  // Same retailer saves a second time -> still 1 distinct retailer -> NEVER enqueues
  map1['ret_1'] = normalizeConsensusContributor(
    'ret_1',
    'Sharma Kirana',
    { name: 'Local Besan 500g', brand: 'Desi Mills', category: 'Atta & Flours', mrp: 65, unit: '500g' },
    2000,
  );
  assert.equal(Object.keys(map1).length, 1);
  assert.equal(
    shouldEnqueueConsensusProposal({
      distinctRetailerCount: Object.keys(map1).length,
      latestSubmissionMs: 2000,
      hasPendingProposal: false,
    }),
    false,
  );

  // Second distinct retailer submits same barcode -> DOES enqueue
  map1['ret_2'] = normalizeConsensusContributor(
    'ret_2',
    'Verma Mart',
    { name: 'Local Besan 500g', brand: 'Desi Mills', category: 'Atta & Flours', mrp: 62, unit: '500g' },
    3000,
  );
  assert.equal(Object.keys(map1).length, 2);
  assert.equal(
    shouldEnqueueConsensusProposal({
      distinctRetailerCount: Object.keys(map1).length,
      latestSubmissionMs: 3000,
      hasPendingProposal: false,
    }),
    true,
  );

  // Already approved at t=3500 with no newer submission -> does NOT re-enqueue
  assert.equal(
    shouldEnqueueConsensusProposal({
      distinctRetailerCount: 2,
      latestSubmissionMs: 3000,
      hasPendingProposal: false,
      lastApprovedAtMs: 3500,
    }),
    false,
  );

  // Newer submission arrives at t=4000 after approval at t=3500 -> DOES re-enqueue
  assert.equal(
    shouldEnqueueConsensusProposal({
      distinctRetailerCount: 2,
      latestSubmissionMs: 4000,
      hasPendingProposal: false,
      lastApprovedAtMs: 3500,
    }),
    true,
  );
});

test('computeConsensusProduct chooses mode (tie-broken by latest) and median MRP', () => {
  const contributors = [
    normalizeConsensusContributor(
      'r1',
      'Shop A',
      { name: 'Chakki Fresh Atta 5kg', brand: 'Swastik', category: 'Staples', mrp: 240, unit: '5 kg' },
      1000,
    ),
    normalizeConsensusContributor(
      'r2',
      'Shop B',
      { name: 'Swastik Chakki Atta 5kg', brand: 'Swastik', category: 'Atta & Flours', mrp: 260, unit: '5 kg' },
      2000,
    ),
    normalizeConsensusContributor(
      'r3',
      'Shop C',
      { name: 'Swastik Chakki Atta 5kg', brand: 'Swastik', category: 'Staples', mrp: 250, unit: '5 kg' },
      1500,
    ),
  ];

  const consensus = computeConsensusProduct('8909998887771', contributors);
  assert.ok(consensus);
  assert.equal(consensus.name, 'Swastik Chakki Atta 5kg'); // 2 vs 1
  assert.equal(consensus.category, 'Staples'); // 2 vs 1
  assert.equal(consensus.mrp, 250); // median of [240, 250, 260]
  assert.equal(consensus.basePrice, 250);

  // Even count median + latest tie-break
  const twoContribs = [
    normalizeConsensusContributor(
      'r1',
      'Shop A',
      { name: 'Older Name', brand: 'BrandA', category: 'Snacks', mrp: 100, unit: '100g' },
      1000,
    ),
    normalizeConsensusContributor(
      'r2',
      'Shop B',
      { name: 'Newer Name', brand: 'BrandB', category: 'Snacks', mrp: 120, unit: '100g' },
      5000,
    ),
  ];
  const tieConsensus = computeConsensusProduct('8909998887772', twoContribs);
  assert.ok(tieConsensus);
  assert.equal(tieConsensus.name, 'Newer Name');
  assert.equal(tieConsensus.brand, 'BrandB');
  assert.equal(tieConsensus.mrp, 110);
});

test('computeCatalogFieldDiffs highlights changed fields vs currentGlobal', () => {
  const diffs = computeCatalogFieldDiffs(
    {
      barcode: '8901234',
      name: 'Old Soap',
      brand: 'Lux',
      category: 'Personal Care',
      mrp: 35,
      basePrice: 30,
      unit: '100g',
    },
    {
      barcode: '8901234',
      name: 'New Soap',
      brand: 'Lux',
      category: 'Personal Care',
      mrp: 40,
      basePrice: 30,
      mfgDate: '',
      expiryDate: '',
      unit: '100g',
    },
  );
  const nameDiff = diffs.find((d) => d.field === 'name');
  const brandDiff = diffs.find((d) => d.field === 'brand');
  const mrpDiff = diffs.find((d) => d.field === 'mrp');
  assert.equal(nameDiff?.changed, true);
  assert.equal(brandDiff?.changed, false);
  assert.equal(mrpDiff?.changed, true);
  assert.equal(mrpDiff?.currentValue, '₹35.00');
  assert.equal(mrpDiff?.proposedValue, '₹40.00');
});
