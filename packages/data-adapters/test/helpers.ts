import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { UploadedFile } from "../src/index.js";

export const FIXTURES = fileURLToPath(new URL("../../../fixtures/", import.meta.url));

export function fixture(relPath: string, id = "file-1"): UploadedFile {
  const buffer = new Uint8Array(readFileSync(`${FIXTURES}${relPath}`));
  return { id, name: relPath.split("/").pop()!, size: buffer.byteLength, buffer };
}

export function jsonFile(name: string, value: unknown, id = "file-x"): UploadedFile {
  const buffer = new TextEncoder().encode(JSON.stringify(value));
  return { id, name, size: buffer.byteLength, buffer };
}
