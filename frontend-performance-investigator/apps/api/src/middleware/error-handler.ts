import type { ApiError } from "@afi/shared-types";
import type { FastifyError, FastifyInstance } from "fastify";
import { AppError } from "../utils/errors.js";

/** Maps known Fastify/plugin error codes to stable API error codes. */
const KNOWN_CODES: Record<string, { status: number; code: string }> = {
  FST_REQ_FILE_TOO_LARGE: { status: 413, code: "FILE_TOO_LARGE" },
  FST_FILES_LIMIT: { status: 413, code: "TOO_MANY_FILES" },
  FST_PARTS_LIMIT: { status: 413, code: "TOO_MANY_PARTS" },
  FST_FIELDS_LIMIT: { status: 413, code: "TOO_MANY_FIELDS" },
  FST_INVALID_MULTIPART_CONTENT_TYPE: { status: 415, code: "MULTIPART_REQUIRED" },
  FST_ERR_CTP_INVALID_MEDIA_TYPE: { status: 415, code: "UNSUPPORTED_MEDIA_TYPE" },
};

export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((err: FastifyError | AppError, request, reply) => {
    let status = 500;
    let body: ApiError = { error: { code: "INTERNAL_ERROR", message: "An unexpected error occurred." } };

    if (err instanceof AppError) {
      status = err.statusCode;
      body = { error: { code: err.code, message: err.message, details: err.details } };
    } else if (err.code && KNOWN_CODES[err.code]) {
      const known = KNOWN_CODES[err.code]!;
      status = known.status;
      body = { error: { code: known.code, message: err.message } };
    } else if (err.statusCode === 429) {
      status = 429;
      body = { error: { code: "RATE_LIMITED", message: err.message } };
    } else if (err.statusCode && err.statusCode >= 400 && err.statusCode < 500) {
      status = err.statusCode;
      body = { error: { code: err.code ?? "BAD_REQUEST", message: err.message } };
    }

    if (status >= 500) request.log.error({ err }, "Unhandled error");
    else request.log.info({ code: body.error.code }, "Request rejected");

    void reply.status(status).send(body);
  });

  app.setNotFoundHandler((request, reply) => {
    void reply.status(404).send({ error: { code: "NOT_FOUND", message: `Route ${request.method} ${request.url} not found.` } });
  });
}
