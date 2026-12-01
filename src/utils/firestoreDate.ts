/**
 * Pure Firestore date deserialization helpers (React Native & Node-test safe).
 * Prevents edited/legacy numeric timestamps, plain serialized `{ seconds, nanoseconds }`
 * objects, or ISO strings from silently falling back to `new Date()` (current date)
 * during sync or cold-start hydration.
 */

function numericTimestampToDate(raw: number): Date | null {
  if (!Number.isFinite(raw)) return null;
  // Unix timestamps in seconds (~1.7e9 in 2020s) vs milliseconds (~1.7e12).
  const ms = Math.abs(raw) >= 1e8 && Math.abs(raw) < 1e11 ? raw * 1000 : raw;
  const parsed = new Date(ms);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Parses any Firestore date representation into a valid `Date` or `undefined` if absent/invalid.
 */
export function parseOptionalFirestoreDate(value: unknown): Date | undefined {
  if (value === null || value === undefined) {
    return undefined;
  }

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? undefined : value;
  }

  if (typeof value === 'number') {
    return numericTimestampToDate(value) ?? undefined;
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
      return numericTimestampToDate(Number(trimmed)) ?? undefined;
    }
    const parsed = new Date(trimmed);
    return Number.isNaN(parsed.getTime()) ? undefined : parsed;
  }

  if (typeof value === 'object') {
    const obj = value as Record<string, any>;
    if (typeof obj.toDate === 'function') {
      try {
        const d = obj.toDate();
        if (d instanceof Date && !Number.isNaN(d.getTime())) {
          return d;
        }
      } catch {
        // Fall through to object field checks
      }
    }

    if (typeof obj.toMillis === 'function') {
      try {
        const ms = Number(obj.toMillis());
        return numericTimestampToDate(ms) ?? undefined;
      } catch {
        // Fall through to seconds check
      }
    }

    const rawSeconds =
      typeof obj.seconds === 'number'
        ? obj.seconds
        : typeof obj._seconds === 'number'
        ? obj._seconds
        : null;
    if (rawSeconds !== null && Number.isFinite(rawSeconds)) {
      const rawNano =
        typeof obj.nanoseconds === 'number'
          ? obj.nanoseconds
          : typeof obj._nanoseconds === 'number'
          ? obj._nanoseconds
          : 0;
      const d = new Date(rawSeconds * 1000 + Math.floor(rawNano / 1e6));
      return Number.isNaN(d.getTime()) ? undefined : d;
    }
  }

  return undefined;
}

/**
 * Parses a Firestore date value into a valid `Date`, falling back to `fallback` (or current time)
 * only when the underlying value is genuinely missing or unparseable.
 */
export function parseFirestoreDate(value: unknown, fallback?: Date): Date {
  return parseOptionalFirestoreDate(value) ?? fallback ?? new Date();
}
