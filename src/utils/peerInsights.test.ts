import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computePackSizeTiers,
  computePeerCompanyInsights,
  findForbiddenPeerFields,
  FORBIDDEN_PEER_FIELDS,
  type PeerInternalSignalsInput,
} from './peerInsights';

test('computePackSizeTiers buckets MRPs accurately', () => {
  assert.deepEqual(computePackSizeTiers([10, 30, 31, 150, 151, 499]), {
    entryLe30: 2,
    mid31To150: 2,
    premiumGt150: 2,
  });
});

test('computePeerCompanyInsights enforces k-anonymity gate and strips all forbidden sales/store fields', () => {
  const internalMap = new Map<string, PeerInternalSignalsInput>([
    [
      'itc limited',
      {
        companyKey: 'itc limited',
        activeStoreCount: 5, // passes >= 3
        statesCoveredCount: 2,
        districtsCoveredCount: 3,
        inStockRecordCount: 9,
        totalStockRecordCount: 10,
        currentPeriodActivityIndex: 130,
        priorPeriodActivityIndex: 100,
        categoryActiveStoresTotal: 8,
      },
    ],
    [
      'dabur india',
      {
        companyKey: 'dabur india',
        activeStoreCount: 2, // FAILS >= 3
        statesCoveredCount: 1,
        districtsCoveredCount: 1,
        inStockRecordCount: 1,
        totalStockRecordCount: 4,
        currentPeriodActivityIndex: 50,
        priorPeriodActivityIndex: 20,
        categoryActiveStoresTotal: 8,
      },
    ],
  ]);

  const res = computePeerCompanyInsights({
    ownCompanyName: 'Hindustan Unilever',
    ownProducts: [
      { barcode: 'H1', companyName: 'Hindustan Unilever', brand: 'Lux', category: 'Personal Care', mrp: 40 },
      { barcode: 'H2', companyName: 'Hindustan Unilever', brand: 'Dove', category: 'Personal Care', mrp: 160 },
    ],
    allCatalogProducts: [
      { barcode: 'H1', companyName: 'Hindustan Unilever', brand: 'Lux', category: 'Personal Care', mrp: 40 },
      { barcode: 'I1', companyName: 'ITC Limited', brand: 'Fiama', category: 'Personal Care', mrp: 20 },
      { barcode: 'I2', companyName: 'ITC Limited', brand: 'Vivel', category: 'Personal Care', mrp: 30 },
      { barcode: 'I3', companyName: 'ITC Limited', brand: 'Engage', category: 'Personal Care', mrp: 220 },
      { barcode: 'D1', companyName: 'Dabur India', brand: 'Vatika', category: 'Personal Care', mrp: 90 },
      { barcode: 'X1', companyName: 'Unrelated Co', brand: 'CementX', category: 'Hardware', mrp: 400 },
    ],
    internalSignalsByCompanyKey: internalMap,
  });

  // Only overlapping category peers discovered dynamically
  assert.deepEqual(res.availablePeers.sort(), ['Dabur India', 'ITC Limited']);
  assert.equal(res.peers.length, 2);

  const itc = res.peers.find((p) => p.companyName === 'ITC Limited');
  assert.ok(itc);
  assert.equal(itc.densityGatePassed, true);
  assert.equal(itc.geographicFootprint.presenceLevel, 'Strong');
  assert.equal(itc.shelfAvailabilitySignal, 'High Availability');
  assert.equal(itc.marketMomentumSignal, 'Accelerating');
  assert.equal(itc.packSizeTiers.entryLe30, 2);

  const dabur = res.peers.find((p) => p.companyName === 'Dabur India');
  assert.ok(dabur);
  assert.equal(dabur.densityGatePassed, false);
  assert.equal(dabur.geographicFootprint.presenceLevel, 'Limited Data');
  assert.equal(dabur.geographicFootprint.statesCoveredCount, 0);
  assert.equal(dabur.shelfAvailabilitySignal, 'Limited Data');
  assert.equal(dabur.marketMomentumSignal, 'Limited Data');
  assert.match(dabur.densityNote || '', /Insufficient store density/);

  // Explicit hard firewall check across the entire serialized response
  assert.deepEqual(findForbiddenPeerFields(res), []);
  for (const field of FORBIDDEN_PEER_FIELDS) {
    assert.equal(
      JSON.stringify(res).includes(`"${field}"`),
      false,
      `Forbidden field "${field}" must never appear in peer response`,
    );
  }
});

test('findForbiddenPeerFields detects accidental sales key leaks', () => {
  const leaks = findForbiddenPeerFields({
    peers: [{ companyName: 'X', revenue: 1234, nested: { unitsSold: 5 } }],
  });
  assert.deepEqual(leaks, ['root.peers[0].revenue', 'root.peers[0].nested.unitsSold']);
});
