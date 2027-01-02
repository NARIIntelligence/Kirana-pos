export const CAMERA_SETUP_PROMPTED_KEY = 'quickbill_camera_setup_prompted_v1';
export const CAMERA_GRANTED_KEY = 'quickbill_camera_granted_v1';

export type CameraPermissionQueryState = 'granted' | 'prompt' | 'denied' | 'unsupported';

export type CameraErrorKind = 'insecure' | 'denied' | 'not_found' | 'in_use' | 'unknown';

export interface CameraErrorState {
  kind: CameraErrorKind;
  title: string;
  detail: string;
  permissionState?: CameraPermissionQueryState;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function getSafeStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Storage unavailable (private browsing / restricted WebView)
  }
  return null;
}

export function hasCameraSetupBeenPrompted(storage?: StorageLike | null): boolean {
  const store = getSafeStorage(storage);
  if (!store) return false;
  try {
    return store.getItem(CAMERA_SETUP_PROMPTED_KEY) === '1';
  } catch {
    return false;
  }
}

export function hasCameraPermissionBeenGranted(storage?: StorageLike | null): boolean {
  const store = getSafeStorage(storage);
  if (!store) return false;
  try {
    return store.getItem(CAMERA_GRANTED_KEY) === '1';
  } catch {
    return false;
  }
}

export function markCameraSetupPrompted(storage?: StorageLike | null): void {
  const store = getSafeStorage(storage);
  if (!store) return;
  try {
    store.setItem(CAMERA_SETUP_PROMPTED_KEY, '1');
  } catch {
    // ignore storage errors
  }
}

export function markCameraPermissionGranted(storage?: StorageLike | null): void {
  const store = getSafeStorage(storage);
  if (!store) return;
  try {
    store.setItem(CAMERA_GRANTED_KEY, '1');
    store.setItem(CAMERA_SETUP_PROMPTED_KEY, '1');
  } catch {
    // ignore storage errors
  }
}

/**
 * Shows the one-time setup banner ONLY on mobile viewports when neither
 * `quickbill_camera_setup_prompted_v1` nor `quickbill_camera_granted_v1` is set.
 * Never auto-opens the camera modal.
 */
export function shouldShowOneTimeCameraSetupBanner(opts: {
  isMobileViewport: boolean;
  storage?: StorageLike | null;
}): boolean {
  if (!opts.isMobileViewport) return false;
  if (hasCameraPermissionBeenGranted(opts.storage)) return false;
  if (hasCameraSetupBeenPrompted(opts.storage)) return false;
  return true;
}

export interface PermissionsLike {
  query?: (descriptor: PermissionDescriptor) => Promise<{ state?: string }>;
}

/**
 * Safely queries camera permission state via navigator.permissions.query({ name: 'camera' }).
 * Returns 'unsupported' in browsers / WebViews that do not support camera permission queries.
 */
export async function queryCameraPermissionState(
  permissionsApi?: PermissionsLike | null,
): Promise<CameraPermissionQueryState> {
  const api =
    permissionsApi !== undefined
      ? permissionsApi
      : typeof navigator !== 'undefined'
        ? (navigator.permissions as PermissionsLike | undefined)
        : undefined;

  if (!api || typeof api.query !== 'function') {
    return 'unsupported';
  }

  try {
    const status = await api.query({ name: 'camera' as PermissionName });
    if (status?.state === 'granted' || status?.state === 'prompt' || status?.state === 'denied') {
      return status.state;
    }
    return 'unsupported';
  } catch {
    return 'unsupported';
  }
}

export function buildBlockedCameraError(
  permissionState: CameraPermissionQueryState = 'denied',
): CameraErrorState {
  return {
    kind: 'denied',
    title: 'Camera permission is blocked',
    detail:
      'Camera is blocked in your browser/app site settings. Tap Open Site / App Settings Help or Retry camera after enabling Camera permission, or use Scan from photo.',
    permissionState,
  };
}

/**
 * Classifies getUserMedia failures with awareness of the queried browser permission state
 * so a dismissed one-time prompt gives actionable retry guidance while a hard site block
 * points to Site / App Settings Help.
 */
export function classifyCameraError(
  err: unknown,
  permissionState: CameraPermissionQueryState = 'unsupported',
): CameraErrorState {
  const name =
    err && typeof err === 'object' && 'name' in err ? String((err as { name: unknown }).name) : '';
  const msg =
    err && typeof err === 'object' && 'message' in err
      ? String((err as { message: unknown }).message)
      : '';

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    if (permissionState === 'prompt') {
      return {
        kind: 'denied',
        title: 'Camera permission dismissed',
        detail:
          'Tap Retry camera to show the camera permission prompt again, or use Scan from photo below.',
        permissionState: 'prompt',
      };
    }
    return buildBlockedCameraError(permissionState === 'denied' ? 'denied' : permissionState);
  }

  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return {
      kind: 'not_found',
      title: 'No camera detected',
      detail:
        'This device does not appear to have an available camera. Use your USB/Bluetooth scanner or scan a barcode from a photo below.',
      permissionState,
    };
  }

  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return {
      kind: 'in_use',
      title: 'Camera is busy',
      detail:
        'Another app or browser tab is using the camera right now. Close it and tap Retry camera, or scan from a photo.',
      permissionState,
    };
  }

  return {
    kind: 'unknown',
    title: 'Unable to start camera',
    detail: msg || 'Could not open camera stream. Tap Retry camera or scan from a photo below.',
    permissionState,
  };
}
