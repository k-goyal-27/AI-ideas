import { describe, expect, it } from "vitest";
import { REDACTED, redactSecrets, redactUrl, sanitizeReportText } from "../src/index.js";

describe("redactUrl", () => {
  it("removes query strings, fragments and credentials", () => {
    expect(redactUrl("https://user:pass@api.example.com/v1/items?token=abc#frag")).toBe(`https://api.example.com/v1/items?${REDACTED}`);
  });
  it("keeps URLs without a query unchanged", () => {
    expect(redactUrl("https://cdn.example.com/app.js")).toBe("https://cdn.example.com/app.js");
  });
  it("handles relative URLs", () => {
    expect(redactUrl("/api/me?session=1")).toBe("/api/me");
  });
});

describe("redactSecrets", () => {
  it.each([
    "Bearer abcdefghijklmnop.qrstu",
    "sk-proj-abcdefghijklmnopqrstuvwxyz123456",
    "AKIAABCDEFGHIJKLMNOP",
    "ghp_abcdefghijklmnopqrstuvwxyz0123456789AB",
    "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U",
    "AIzaSyA-abcdefghijklmnopqrstuvwxyz12345",
  ])("redacts %s", (secret) => {
    expect(redactSecrets(`value: ${secret} end`)).toBe(`value: ${REDACTED} end`);
  });
  it("leaves ordinary text alone", () => {
    expect(redactSecrets("main > section.hero > img")).toBe("main > section.hero > img");
  });
  it("sanitizeReportText truncates long text", () => {
    expect(sanitizeReportText("x".repeat(500), 10)).toHaveLength(10);
  });
});
