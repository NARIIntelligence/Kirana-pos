import assert from 'node:assert/strict';
import test from 'node:test';
import type { UserProfile } from '../types/models';
import {
  AUTH_INIT_SAFETY_TIMEOUT_MS,
  buildCachedProfileSnapshot,
  CACHED_PROFILE_STORAGE_KEY,
  clearCachedProfile,
  hydrateProfileFromSnapshot,
  parseCachedProfile,
  readCachedProfile,
  type StorageLike,
  writeCachedProfile,
} from './profileCache';

function createMemoryStorage(): StorageLike & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
    removeItem(key: string) {
      store.delete(key);
    },
  };
}

test('buildCachedProfileSnapshot stores only minimal non-sensitive fields for retailers', () => {
  const fullProfile: UserProfile = {
    uid: 'ret-123',
    email: 'owner@sharmakirana.in',
    role: 'retailer',
    shopName: 'Sharma Kirana Mart',
    ownerName: 'Rajesh Sharma',
    phone: '+919876543210',
    address: '12 Main Market Road',
    gstin: '07AAAAA0000A1Z5',
    receiptFooter: 'Thanks for shopping!',
    subscriptionStatus: 'active',
    subscriptionExpiresAtMs: 1800000000000,
    createdAtMs: 1700000000000,
    updatedAtMs: 1750000000000,
  };

  const snap = buildCachedProfileSnapshot(fullProfile, {
    trialEndsAtMs: 1701209600000,
    nowMs: 1760000000000,
  });

  assert.equal(snap.uid, 'ret-123');
  assert.equal(snap.role, 'retailer');
  assert.equal(snap.shopName, 'Sharma Kirana Mart');
  assert.equal(snap.email, 'owner@sharmakirana.in');
  assert.equal(snap.subscriptionStatus, 'active');
  assert.equal(snap.expiresAtMs, 1800000000000);
  assert.equal(snap.trialEndsAtMs, 1701209600000);
  assert.equal(snap.createdAtMs, 1700000000000);
  assert.equal(snap.cachedAtMs, 1760000000000);

  const serialized = JSON.stringify(snap);
  assert.equal(serialized.includes('9876543210'), false);
  assert.equal(serialized.includes('07AAAAA0000A1Z5'), false);
  assert.equal(serialized.includes('Main Market Road'), false);
});

test('writeCachedProfile -> readCachedProfile -> clearCachedProfile roundtrip works', () => {
  const storage = createMemoryStorage();
  const profile: UserProfile = {
    uid: 'ret-456',
    email: 'shop@example.com',
    role: 'retailer',
    shopName: 'Patel Supermart',
    subscriptionStatus: 'active',
    subscriptionExpiresAtMs: 1850000000000,
    createdAtMs: 1710000000000,
    updatedAtMs: 1710000000000,
  };

  writeCachedProfile(profile, storage, { nowMs: 1720000000000 });
  assert.ok(storage.store.has(CACHED_PROFILE_STORAGE_KEY));

  const hydrated = readCachedProfile(storage);
  assert.ok(hydrated);
  assert.equal(hydrated.uid, 'ret-456');
  assert.equal(hydrated.role, 'retailer');
  assert.equal(hydrated.shopName, 'Patel Supermart');
  assert.equal(hydrated.email, 'shop@example.com');
  assert.equal(hydrated.subscriptionStatus, 'active');
  assert.equal(hydrated.subscriptionExpiresAtMs, 1850000000000);
  assert.equal(hydrated.createdAtMs, 1710000000000);

  clearCachedProfile(storage);
  assert.equal(storage.store.has(CACHED_PROFILE_STORAGE_KEY), false);
  assert.equal(readCachedProfile(storage), null);
});

test('manufacturer and reseller snapshots retain safe portal routing metadata', () => {
  const storage = createMemoryStorage();
  const mfg: UserProfile = {
    uid: 'mfg-1',
    email: 'brand@hul.in',
    role: 'manufacturer',
    shopName: 'Hindustan Unilever',
    manufacturerStatus: 'active',
    assignedCompanyName: 'HUL',
    approvedKeywords: ['surf', 'lux'],
    createdAtMs: 1700000000000,
    updatedAtMs: 1700000000000,
  };

  writeCachedProfile(mfg, storage);
  const hydratedMfg = readCachedProfile(storage);
  assert.ok(hydratedMfg);
  assert.equal(hydratedMfg.role, 'manufacturer');
  assert.equal(hydratedMfg.manufacturerStatus, 'active');
  assert.equal(hydratedMfg.assignedCompanyName, 'HUL');
  assert.deepEqual(hydratedMfg.approvedKeywords, ['surf', 'lux']);

  const reseller: UserProfile = {
    uid: 'res-1',
    email: 'partner@quickbill.in',
    role: 'reseller',
    shopName: 'Partner — Amit',
    fullName: 'Amit Verma',
    referralCode: 'QB-AMIT01',
    resellerStatus: 'active',
    upiId: 'amit@okaxis',
    createdAtMs: 1700000000000,
    updatedAtMs: 1700000000000,
  };

  writeCachedProfile(reseller, storage);
  const rawReseller = storage.getItem(CACHED_PROFILE_STORAGE_KEY) || '';
  assert.equal(rawReseller.includes('amit@okaxis'), false);

  const hydratedReseller = readCachedProfile(storage);
  assert.ok(hydratedReseller);
  assert.equal(hydratedReseller.role, 'reseller');
  assert.equal(hydratedReseller.referralCode, 'QB-AMIT01');
  assert.equal(hydratedReseller.fullName, 'Amit Verma');
});

test('parseCachedProfile safely rejects malformed JSON, missing uid, or unknown roles', () => {
  assert.equal(parseCachedProfile(null), null);
  assert.equal(parseCachedProfile(''), null);
  assert.equal(parseCachedProfile('{bad-json'), null);
  assert.equal(parseCachedProfile('[]'), null);
  assert.equal(parseCachedProfile(JSON.stringify({ uid: '', role: 'retailer' })), null);
  assert.equal(parseCachedProfile(JSON.stringify({ uid: 'u1', role: 'hacker' })), null);

  const minimal = parseCachedProfile(JSON.stringify({ uid: 'u2', role: 'super_admin' }));
  assert.ok(minimal);
  const hydrated = hydrateProfileFromSnapshot(minimal);
  assert.equal(hydrated.uid, 'u2');
  assert.equal(hydrated.role, 'super_admin');
  assert.equal(hydrated.shopName, 'My Retail Store');
});

test('storage helpers fail silently when localStorage throws', () => {
  const brokenStorage: StorageLike = {
    getItem() {
      throw new Error('SecurityError');
    },
    setItem() {
      throw new Error('QuotaExceededError');
    },
    removeItem() {
      throw new Error('SecurityError');
    },
  };

  assert.equal(readCachedProfile(brokenStorage), null);
  assert.doesNotThrow(() =>
    writeCachedProfile(
      {
        uid: 'u3',
        email: 'a@b.com',
        role: 'retailer',
        shopName: 'Store',
        createdAtMs: 0,
        updatedAtMs: 0,
      },
      brokenStorage,
    ),
  );
  assert.doesNotThrow(() => clearCachedProfile(brokenStorage));
  assert.equal(AUTH_INIT_SAFETY_TIMEOUT_MS, 3000);
});
