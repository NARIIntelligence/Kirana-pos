export interface ParsedFirestoreErrorPayload {
  error?: string;
  code?: string;
  details?: Record<string, unknown>;
  operationType?: string;
  path?: string | null;
}

function isPermissionMessage(message: string, code?: string): boolean {
  if (code === 'permission-denied') return true;
  const lower = message.toLowerCase();
  return lower.includes('permission') || lower.includes('insufficient permissions');
}

function formatPermissionDiagnostic(payload: ParsedFirestoreErrorPayload): string {
  const op =
    typeof payload.operationType === 'string' && payload.operationType.trim()
      ? payload.operationType.trim().toUpperCase()
      : 'ACCESS';
  const targetPath =
    typeof payload.path === 'string' && payload.path.trim()
      ? payload.path.trim()
      : 'database';

  const segments: string[] = [`${op} on ${targetPath}`];

  const details = payload.details;
  if (details && typeof details === 'object') {
    if (typeof details.attemptedRole === 'string' && details.attemptedRole.trim()) {
      segments.push(`role: ${details.attemptedRole.trim()}`);
    }
    if (Array.isArray(details.payloadKeys)) {
      const cleanKeys = details.payloadKeys
        .filter((k): k is string => typeof k === 'string' && k.trim().length > 0)
        .map((k) => k.trim());
      if (cleanKeys.length > 0) {
        segments.push(`keys: ${cleanKeys.join(', ')}`);
      }
    }
  }

  return `Permission denied (${segments.join(' · ')}). Verify deployed Firestore rules.`;
}

export function formatReadableFirestoreError(error: unknown): string {
  if (!(error instanceof Error)) return 'Operation failed. Please try again.';
  try {
    const parsed = JSON.parse(error.message) as ParsedFirestoreErrorPayload;
    if (parsed && typeof parsed === 'object' && typeof parsed.error === 'string' && parsed.error) {
      if (isPermissionMessage(parsed.error, parsed.code)) {
        return formatPermissionDiagnostic(parsed);
      }
      if (parsed.error.toLowerCase().includes('quota exceeded')) {
        return 'Daily Firestore quota exceeded. Quota resets at midnight Pacific time.';
      }
      return parsed.error;
    }
  } catch {
    // Plain error message
  }

  const rawCode =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code)
      : undefined;
  if (isPermissionMessage(error.message, rawCode)) {
    return 'Permission denied (ACCESS on database). Verify deployed Firestore rules.';
  }
  if (error.message.toLowerCase().includes('quota exceeded')) {
    return 'Daily Firestore quota exceeded. Quota resets at midnight Pacific time.';
  }
  return error.message;
}
