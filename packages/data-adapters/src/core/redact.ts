/*
 * Redaction helpers. Everything that may later reach an AI provider or a log line
 * goes through these first.
 */

const SECRET_PATTERNS: RegExp[] = [
  /\b(?:sk|pk|rk)[-_](?:live|test)?[-_]?[A-Za-z0-9]{16,}\b/g, // Stripe-style keys
  /\bsk-[A-Za-z0-9_-]{20,}\b/g, // OpenAI-style keys
  /\bAIza[0-9A-Za-z_-]{35}\b/g, // Google API keys
  /\bgh[pousr]_[A-Za-z0-9]{36,}\b/g, // GitHub tokens
  /\bAKIA[0-9A-Z]{16}\b/g, // AWS access key IDs
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, // JWTs
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
];

export const REDACTED = "[REDACTED]";

/** Removes credentials, query strings and fragments from a URL, keeping origin and path. */
export function redactUrl(raw: string): string {
  try {
    const url = new URL(raw);
    url.username = "";
    url.password = "";
    const hadQuery = url.search.length > 0;
    url.search = "";
    url.hash = "";
    return hadQuery ? `${url.toString()}?${REDACTED}` : url.toString();
  } catch {
    // Not an absolute URL (e.g. a data: URI fragment or a relative path); fall back to string redaction.
    return redactSecrets(raw.split(/[?#]/)[0] ?? "");
  }
}

export function redactSecrets(text: string): string {
  return SECRET_PATTERNS.reduce((acc, pattern) => acc.replace(pattern, REDACTED), text);
}

export function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

/** Applies secret redaction and length limits to free text taken from a report. */
export function sanitizeReportText(text: string, max = 300): string {
  return truncate(redactSecrets(text), max);
}
