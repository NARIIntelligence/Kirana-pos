import assert from 'node:assert/strict';
import test from 'node:test';
import { safeTimestampToIso, safeTimestampToMillis } from './timestamp';

test('safeTimestampToMillis handles null, undefined, and empty/invalid inputs safely', () => {
  assert.equal(safeTimestampToMillis(undefined), 0);
  assert.equal(safeTimestampToMillis(null), 0);
  assert.equal(safeTimestampToMillis(''), 0);
  assert.equal(safeTimestampToMillis('not-a-date'), 0);
  assert.equal(safeTimestampToMillis(Number.NaN), 0);
  assert.equal(safeTimestampToMillis(Number.POSITIVE_INFINITY), 0);
  assert.equal(safeTimestampToMillis(-100), 0);
  assert.equal(safeTimestampToMillis(0), 0);
  assert.equal(safeTimestampToMillis({}), 0);
  assert.equal(safeTimestampToMillis({ foo: 'bar' }), 0);
  assert.equal(safeTimestampToMillis([]), 0);
  assert.equal(safeTimestampToMillis(true), 0);
  assert.equal(safeTimestampToMillis(new Date('invalid')), 0);
});

test('safeTimestampToMillis handles Firestore Admin, Client, method-bound, Date, ISO, and numeric timestamps', () => {
  // Admin SDK serialized { _seconds, _nanoseconds }
  assert.equal(
    safeTimestampToMillis({ _seconds: 1735210000, _nanoseconds: 250_000_000 }),
    1735210000250,
  );
  assert.equal(safeTimestampToMillis({ _seconds: 1735210000, _nanoseconds: 0 }), 1735210000000);

  // Client SDK serialized { seconds, nanoseconds }
  assert.equal(safeTimestampToMillis({ seconds: 1735210000 }), 1735210000000);
  assert.equal(
    safeTimestampToMillis({ seconds: 1735210000, nanoseconds: 500_000_000 }),
    1735210000500,
  );

  // Live Timestamp object that relies on `this._seconds` inside `toMillis()`
  const adminLikeTimestamp = {
    _seconds: 1735210000,
    _nanoseconds: 0,
    toMillis() {
      return this._seconds * 1000;
    },
  };
  assert.equal(safeTimestampToMillis(adminLikeTimestamp), 1735210000000);

  // Broken `toMillis()` throwing falls back safely to `_seconds`
  const throwingToMillisWithFallback = {
    _seconds: 1735210000,
    toMillis() {
      throw new TypeError("Cannot read properties of undefined (reading '_seconds')");
    },
  };
  assert.equal(safeTimestampToMillis(throwingToMillisWithFallback), 1735210000000);

  // toDate() object
  assert.equal(
    safeTimestampToMillis({ toDate: () => new Date('2025-12-26T10:00:00.000Z') }),
    Date.parse('2025-12-26T10:00:00.000Z'),
  );

  // Date & ISO strings
  assert.equal(
    safeTimestampToMillis(new Date('2025-12-26T10:00:00.000Z')),
    Date.parse('2025-12-26T10:00:00.000Z'),
  );
  assert.equal(
    safeTimestampToMillis('2025-12-26T10:00:00.000Z'),
    Date.parse('2025-12-26T10:00:00.000Z'),
  );

  // Numeric seconds vs milliseconds
  assert.equal(safeTimestampToMillis(1735210000), 1735210000000);
  assert.equal(safeTimestampToMillis(1735210000123), 1735210000123);
});

test('safeTimestampToIso converts valid timestamps to ISO strings and malformed ones to null', () => {
  assert.equal(safeTimestampToIso(undefined), null);
  assert.equal(safeTimestampToIso(null), null);
  assert.equal(safeTimestampToIso(0), null);
  assert.equal(safeTimestampToIso('bad-string'), null);
  assert.equal(safeTimestampToIso({ nope: true }), null);

  assert.equal(
    safeTimestampToIso({ _seconds: 1735210000, _nanoseconds: 0 }),
    '2024-12-26T10:46:40.000Z',
  );
  assert.equal(safeTimestampToIso({ seconds: 1735210000 }), '2024-12-26T10:46:40.000Z');
  assert.equal(safeTimestampToIso(1735210000), '2024-12-26T10:46:40.000Z');
  assert.equal(safeTimestampToIso(1735210000000), '2024-12-26T10:46:40.000Z');
  assert.equal(
    safeTimestampToIso({ toMillis: () => 1735210000000 }),
    '2024-12-26T10:46:40.000Z',
  );
  assert.equal(
    safeTimestampToIso(new Date('2025-12-26T10:00:00.000Z')),
    '2025-12-26T10:00:00.000Z',
  );
  assert.equal(safeTimestampToIso('2025-12-26T10:00:00.000Z'), '2025-12-26T10:00:00.000Z');
});
