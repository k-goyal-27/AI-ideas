import { randomUUID } from "node:crypto";
import type { UploadedFile } from "@afi/data-adapters";
import { AnalyzeFieldsSchema, SOURCE_BUNDLE_FILE_SUFFIX } from "@afi/shared-types";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { AppConfig } from "../config/env.js";
import type { InvestigationService } from "../services/investigation.service.js";
import { AppError } from "../utils/errors.js";

const ALLOWED_EXTENSIONS = [".json", ".har", ".zip"];
const SAFE_NAME = /[^\w.\- ()[\]]/g;

/**
 * Reads the multipart upload fully into memory (nothing is written to disk), enforces the
 * per-type limits, and hands the files to the investigation service.
 */
export function createAnalyzeController(service: InvestigationService, config: AppConfig) {
  return async function analyze(request: FastifyRequest, reply: FastifyReply) {
    if (!request.isMultipart()) {
      throw new AppError(415, "MULTIPART_REQUIRED", "Send files as multipart/form-data in the \"files\" field.");
    }

    const files: UploadedFile[] = [];
    const fields: Record<string, string> = {};

    for await (const part of request.parts()) {
      if (part.type === "field") {
        if (typeof part.value === "string") fields[part.fieldname] = part.value;
        continue;
      }
      const name = sanitizeFileName(part.filename);
      const lower = name.toLowerCase();
      if (!ALLOWED_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
        part.file.resume(); // drain the stream
        throw new AppError(415, "UNSUPPORTED_FILE_TYPE", `"${name}" is not a supported file type. Allowed: ${ALLOWED_EXTENSIONS.join(", ")}.`);
      }
      const buffer = await part.toBuffer();
      const limit = lower.endsWith(SOURCE_BUNDLE_FILE_SUFFIX)
        ? config.limits.maxSourceBundleBytes
        : lower.endsWith(".zip")
          ? config.limits.maxZipFileBytes
          : config.limits.maxJsonFileBytes;
      if (buffer.byteLength > limit) {
        throw new AppError(413, "FILE_TOO_LARGE", `"${name}" is ${(buffer.byteLength / 1048576).toFixed(1)} MB; the limit for this type is ${(limit / 1048576).toFixed(0)} MB.`);
      }
      if (buffer.byteLength === 0) {
        throw new AppError(400, "EMPTY_FILE", `"${name}" is empty.`);
      }
      files.push({ id: `file-${files.length + 1}-${randomUUID().slice(0, 8)}`, name, size: buffer.byteLength, mimeType: part.mimetype, buffer });
    }

    if (files.length === 0) {
      throw new AppError(400, "NO_FILES", "Upload at least one report file in the \"files\" field.");
    }

    const parsedFields = AnalyzeFieldsSchema.safeParse(fields);
    if (!parsedFields.success) {
      throw new AppError(400, "INVALID_FIELDS", "Invalid form fields.", parsedFields.error.issues);
    }

    const report = await service.investigate(files, {
      useAI: parsedFields.data.useAI,
      projectName: parsedFields.data.projectName,
    });
    // Buffers go out of scope here; uploads are never persisted.
    return reply.send(report);
  };
}

/** Keeps only the base name and a conservative character set; prevents path-like names. */
export function sanitizeFileName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? "upload";
  const cleaned = base.replace(SAFE_NAME, "_").replace(/^\.+/, "").slice(0, 120);
  return cleaned || "upload";
}
