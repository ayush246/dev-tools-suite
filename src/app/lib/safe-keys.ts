/**
 * Safe property access for objects built from user data (CSV headers, JSON keys, protobuf map keys).
 *
 * `obj[key] = value` misbehaves when key is "__proto__": it swaps the object's prototype instead
 * of adding a field. Following a path like "__proto__.x" with plain `cur[part]` lookups even
 * writes onto Object.prototype, changing every object in the page (prototype pollution). A file
 * shared by someone else must never be able to do that, so these helpers only ever touch the
 * object's own properties.
 */

/** Adds or replaces an own, ordinary property, whatever the key is called. */
export function setOwn(obj: object, key: string, value: unknown): void {
  Object.defineProperty(obj, key, { value, writable: true, enumerable: true, configurable: true });
}

/** An own property's value, never one inherited from Object.prototype. */
export function getOwn(obj: object, key: string): unknown {
  return Object.hasOwn(obj, key) ? (obj as Record<string, unknown>)[key] : undefined;
}
