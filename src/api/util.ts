import {KINDS, type Kind, MODES, type Mode, REFERENCE} from './model.js';

/** Whether `value` is an object, neither an array nor null. */
export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Whether `value` is a mode a file may have. */
export function isMode(value: unknown): value is Mode {
  return (MODES as readonly unknown[]).includes(value);
}

/** Whether `value` is a kind a file may be. */
export function isKind(value: unknown): value is Kind {
  return (KINDS as readonly unknown[]).includes(value);
}

/** Whether `value` is a reference, `<scheme>:<rest>`. */
export function isReference(value: unknown): value is string {
  return typeof value === 'string' && REFERENCE.test(value);
}

/** A kind with its article, as a problem names it: `a file`, `a directory`. */
export function article(kind: Kind): string {
  return kind === 'dir' ? 'a directory' : 'a file';
}

/** What a thrown value says: an error's message, or the value as a string. */
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Refuses the first key of `rest`, what is left of an object once its known
 * keys are taken.
 */
export function refuseKeys(rest: Record<string, unknown>, where: string): void {
  const [key] = Object.keys(rest);
  if (key !== undefined) {
    throw new TypeError(`${where}: unknown key ${JSON.stringify(key)}`);
  }
}

/** Compare `a` and `b` for a sort, by their characters' codes. */
export function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}
