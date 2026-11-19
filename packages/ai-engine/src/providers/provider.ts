export interface LLMRequest {
  system: string;
  user: string;
}

/**
 * Minimal provider abstraction. Providers return the raw text of a JSON response;
 * parsing and validation happen in the recommendation service, not in providers.
 */
export interface LLMProvider {
  readonly name: string;
  readonly model: string;
  /** True when requests never leave the developer's machine (e.g. Ollama on localhost). */
  readonly isLocal: boolean;
  generateJSON(request: LLMRequest): Promise<string>;
}

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]", "0.0.0.0", "host.docker.internal"]);

export function isLocalUrl(url: string): boolean {
  try {
    return LOCAL_HOSTS.has(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** Reads an error body for diagnostics without leaking huge or sensitive payloads. */
export async function describeHttpError(res: Response): Promise<string> {
  let body = "";
  try {
    body = (await res.text()).slice(0, 300);
  } catch {
    // ignore
  }
  return `HTTP ${res.status}${body ? `: ${body}` : ""}`;
}
