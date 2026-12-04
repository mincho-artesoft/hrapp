// Polling returns fresh JSON objects. Keep signal identities stable for unchanged
// snapshots, including when the server returns object keys in a different order.
export function sameCalendarSnapshot(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a)) {
    return Array.isArray(b) && a.length === b.length && a.every((value,i) => sameCalendarSnapshot(value,b[i]));
  }
  if (Object.getPrototypeOf(a) !== Object.prototype || Object.getPrototypeOf(b) !== Object.prototype) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key =>
    Object.prototype.hasOwnProperty.call(b,key) &&
    sameCalendarSnapshot((a as Record<string,unknown>)[key],(b as Record<string,unknown>)[key]));
}

// Never retain private results on a refusal, cancellation or missing resource.
export function temporaryCalendarFailure(error: unknown): boolean {
  if (error instanceof TypeError || (error instanceof Error && error.name === 'TimeoutError')) return true;
  if (!error || typeof error !== 'object' || !('status' in error)) return false;
  const status = error.status;
  return status === 408 || status === 429 || (typeof status === 'number' && status >= 500 && status < 600);
}

// Provider requests finish independently. Replace a group in place so an
// unchanged refresh never moves its calendars or events after the other group.
export function replaceProviderRows<T extends {provider?: string}>(
  current: T[], provider: string, incoming: T[],
): T[] {
  const existing = current.filter(row => row.provider === provider);
  if (sameCalendarSnapshot(existing, incoming)) return current;
  const start = current.findIndex(row => row.provider === provider);
  if (start < 0) return [...current, ...incoming];
  return [...current.slice(0, start), ...incoming, ...current.slice(start).filter(row => row.provider !== provider)];
}
