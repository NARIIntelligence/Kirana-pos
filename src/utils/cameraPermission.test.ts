import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CAMERA_GRANTED_KEY,
  CAMERA_SETUP_PROMPTED_KEY,
  buildBlockedCameraError,
  classifyCameraError,
  hasCameraPermissionBeenGranted,
  hasCameraSetupBeenPrompted,
  markCameraPermissionGranted,
  markCameraSetupPrompted,
  queryCameraPermissionState,
  shouldShowOneTimeCameraSetupBanner,
  type StorageLike,
} from './cameraPermission.ts';

function createMemoryStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem(key: string) {
      return data.has(key) ? (data.get(key) ?? null) : null;
    },
    setItem(key: string, value: string) {
      data.set(key, value);
    },
  };
}

test('one-time camera setup banner shows once on mobile and never again after dismiss or grant', () => {
  const store = createMemoryStorage();

  // Desktop should never show the mobile one-time banner
  assert.equal(shouldShowOneTimeCameraSetupBanner({ isMobileViewport: false, storage: store }), false);

  // First open on mobile with clean storage -> shows banner
  assert.equal(shouldShowOneTimeCameraSetupBanner({ isMobileViewport: true, storage: store }), true);

  // Dismissing ("Later") sets prompted flag and hides banner permanently
  markCameraSetupPrompted(store);
  assert.equal(store.getItem(CAMERA_SETUP_PROMPTED_KEY), '1');
  assert.equal(hasCameraSetupBeenPrompted(store), true);
  assert.equal(hasCameraPermissionBeenGranted(store), false);
  assert.equal(shouldShowOneTimeCameraSetupBanner({ isMobileViewport: true, storage: store }), false);

  // Granting camera on a fresh store sets both flags and hides banner permanently
  const store2 = createMemoryStorage();
  markCameraPermissionGranted(store2);
  assert.equal(store2.getItem(CAMERA_GRANTED_KEY), '1');
  assert.equal(store2.getItem(CAMERA_SETUP_PROMPTED_KEY), '1');
  assert.equal(hasCameraPermissionBeenGranted(store2), true);
  assert.equal(shouldShowOneTimeCameraSetupBanner({ isMobileViewport: true, storage: store2 }), false);
});

test('queryCameraPermissionState safely handles granted, prompt, denied, and unsupported WebViews', async () => {
  assert.equal(
    await queryCameraPermissionState({ query: async () => ({ state: 'granted' }) }),
    'granted',
  );
  assert.equal(
    await queryCameraPermissionState({ query: async () => ({ state: 'prompt' }) }),
    'prompt',
  );
  assert.equal(
    await queryCameraPermissionState({ query: async () => ({ state: 'denied' }) }),
    'denied',
  );
  assert.equal(
    await queryCameraPermissionState({
      query: async () => {
        throw new TypeError('camera permission descriptor unsupported');
      },
    }),
    'unsupported',
  );
  assert.equal(await queryCameraPermissionState(null), 'unsupported');
});

test('classifyCameraError distinguishes site-blocked denied vs dismissed prompt vs busy camera', () => {
  const blocked = classifyCameraError({ name: 'NotAllowedError' }, 'denied');
  assert.equal(blocked.kind, 'denied');
  assert.equal(blocked.permissionState, 'denied');
  assert.match(blocked.detail, /blocked in your browser\/app site settings/i);

  const dismissed = classifyCameraError({ name: 'NotAllowedError' }, 'prompt');
  assert.equal(dismissed.kind, 'denied');
  assert.equal(dismissed.permissionState, 'prompt');
  assert.match(dismissed.detail, /Retry camera/i);

  const busy = classifyCameraError({ name: 'NotReadableError' }, 'granted');
  assert.equal(busy.kind, 'in_use');

  const directBlocked = buildBlockedCameraError('denied');
  assert.equal(directBlocked.kind, 'denied');
  assert.match(directBlocked.detail, /Open Site \/ App Settings Help/i);
});
