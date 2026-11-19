import type { UploadedFile } from "./adapter.js";

const jsonCache = new WeakMap<UploadedFile, { ok: true; value: unknown } | { ok: false }>();
const decoder = new TextDecoder("utf-8");

export function hasExtension(file: UploadedFile, ...exts: string[]): boolean {
  const lower = file.name.toLowerCase();
  return exts.some((ext) => lower.endsWith(ext));
}

/**
 * Parses the file as JSON once, so several adapters can sniff the same file cheaply.
 * Returns undefined when the content is not valid JSON.
 */
export function readJson(file: UploadedFile): unknown {
  let entry = jsonCache.get(file);
  if (!entry) {
    try {
      const text = decoder.decode(file.buffer).replace(/^﻿/, "");
      entry = { ok: true, value: JSON.parse(text) as unknown };
    } catch {
      entry = { ok: false };
    }
    jsonCache.set(file, entry);
  }
  return entry.ok ? entry.value : undefined;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** ZIP local file header magic bytes "PK\x03\x04". */
export function isZip(file: UploadedFile): boolean {
  const b = file.buffer;
  return b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
}
