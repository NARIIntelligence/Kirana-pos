import test from 'node:test';
import assert from 'node:assert/strict';
import { formatReadableFirestoreError } from './firestoreErrorFormat';

test('formatReadableFirestoreError includes operation, path, role, and keys on CREATE permission-denied', () => {
  const err = new Error(
    JSON.stringify({
      error: 'Missing or insufficient permissions.',
      code: 'permission-denied',
      operationType: 'create',
      path: 'users/t6CNvZzpNtQ6yG6NeyPTXUhPs5C3',
      details: {
        attemptedRole: 'retailer',
        payloadKeys: [
          'email',
          'role',
          'shopName',
          'subscriptionStatus',
          'createdAt',
          'updatedAt',
        ],
        shopNameLen: 15,
      },
    }),
  );

  const formatted = formatReadableFirestoreError(err);
  assert.equal(
    formatted,
    'Permission denied (CREATE on users/t6CNvZzpNtQ6yG6NeyPTXUhPs5C3 · role: retailer · keys: email, role, shopName, subscriptionStatus, createdAt, updatedAt). Verify deployed Firestore rules.',
  );
});

test('formatReadableFirestoreError clearly distinguishes GET permission-denied errors', () => {
  const err = new Error(
    JSON.stringify({
      error: 'Missing or insufficient permissions.',
      code: 'permission-denied',
      operationType: 'get',
      path: 'users/t6CNvZzpNtQ6yG6NeyPTXUhPs5C3',
    }),
  );

  assert.equal(
    formatReadableFirestoreError(err),
    'Permission denied (GET on users/t6CNvZzpNtQ6yG6NeyPTXUhPs5C3). Verify deployed Firestore rules.',
  );
});

test('formatReadableFirestoreError handles quota exceeded and plain errors cleanly', () => {
  const quotaErr = new Error(
    JSON.stringify({
      error: 'Quota exceeded for quota metric.',
      operationType: 'get',
      path: 'users/abc',
    }),
  );
  assert.equal(
    formatReadableFirestoreError(quotaErr),
    'Daily Firestore quota exceeded. Quota resets at midnight Pacific time.',
  );

  assert.equal(formatReadableFirestoreError(new Error('Network timeout')), 'Network timeout');
  assert.equal(formatReadableFirestoreError('unknown'), 'Operation failed. Please try again.');
});
