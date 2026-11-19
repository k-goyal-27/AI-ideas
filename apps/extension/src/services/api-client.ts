import {
  ApiErrorSchema,
  type HealthResponse,
  HealthResponseSchema,
  type InvestigationReport,
  InvestigationReportSchema,
} from "@afi/shared-types";

export class ApiClientError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

export async function fetchHealth(baseUrl: string): Promise<HealthResponse> {
  let res: Response;
  try {
    res = await fetch(`${trim(baseUrl)}/api/health`, { signal: AbortSignal.timeout(5000) });
  } catch {
    throw new ApiClientError(`Cannot reach the API at ${baseUrl}. Is the backend running?`, "UNREACHABLE");
  }
  if (!res.ok) throw new ApiClientError(`Health check failed (HTTP ${res.status}).`, "HEALTH_FAILED", res.status);
  const parsed = HealthResponseSchema.safeParse(await res.json());
  if (!parsed.success) throw new ApiClientError("The API returned an unexpected health response.", "BAD_RESPONSE");
  return parsed.data;
}

export interface AnalyzeParams {
  baseUrl: string;
  files: File[];
  useAI: boolean;
  onUploadProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

/**
 * Uploads files with XMLHttpRequest (unlike fetch, it reports real upload progress) and
 * validates the response against the shared report schema before the UI uses it.
 */
export function analyze({ baseUrl, files, useAI, onUploadProgress, signal }: AnalyzeParams): Promise<InvestigationReport> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    form.append("useAI", String(useAI));
    for (const file of files) form.append("files", file, file.name);

    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${trim(baseUrl)}/api/analyze`);
    xhr.responseType = "text";
    xhr.timeout = 180_000;

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onUploadProgress?.(e.loaded / e.total);
    };
    xhr.onerror = () => reject(new ApiClientError(`Cannot reach the API at ${baseUrl}.`, "UNREACHABLE"));
    xhr.ontimeout = () => reject(new ApiClientError("The analysis timed out.", "TIMEOUT"));
    xhr.onabort = () => reject(new ApiClientError("The analysis was cancelled.", "ABORTED"));
    xhr.onload = () => {
      let body: unknown;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        return reject(new ApiClientError(`The API returned a non-JSON response (HTTP ${xhr.status}).`, "BAD_RESPONSE", xhr.status));
      }
      if (xhr.status < 200 || xhr.status >= 300) {
        const err = ApiErrorSchema.safeParse(body);
        return reject(
          err.success
            ? new ApiClientError(err.data.error.message, err.data.error.code, xhr.status)
            : new ApiClientError(`Request failed (HTTP ${xhr.status}).`, "HTTP_ERROR", xhr.status),
        );
      }
      const report = InvestigationReportSchema.safeParse(body);
      if (!report.success) {
        return reject(new ApiClientError("The API response did not match the expected report format.", "BAD_RESPONSE"));
      }
      resolve(report.data);
    };

    signal?.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(form);
  });
}

function trim(url: string): string {
  return url.replace(/\/+$/, "");
}
