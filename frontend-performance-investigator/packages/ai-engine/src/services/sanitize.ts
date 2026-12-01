import { redactSecrets } from "@afi/data-adapters";

const MAX_STRING = 600;

/** Deep-copies a JSON-like value, redacting secrets and truncating long strings. */
export function sanitizeForPrompt<T>(value: T): T {
  return walk(value) as T;
}

function walk(value: unknown): unknown {
  if (typeof value === "string") {
    const redacted = redactSecrets(value);
    return redacted.length > MAX_STRING ? `${redacted.slice(0, MAX_STRING)}…` : redacted;
  }
  if (Array.isArray(value)) return value.map(walk);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => [k, walk(v)]),
    );
  }
  return value;
}
