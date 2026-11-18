import { describe, expect, test } from "bun:test";
import { readCoreFixture } from "launcher-test/fixtures/core-fixtures.ts";
import {
  checkLinkCode,
  linkCodeFingerprint,
} from "launcher/main/instance/link-code.ts";

interface Vectors {
  valid: { engineUrl: string; rootFingerprint: string; code: string }[];
  invalid: { name: string; arguments: string }[];
}

const vectors = readCoreFixture("2026-11-18/link-code-v1.json") as Vectors;
const FINGERPRINT = vectors.valid[0].rootFingerprint;

describe("linkCodeFingerprint", () => {
  test.each(vectors.valid)("reads the code for $engineUrl", (vector) => {
    expect(linkCodeFingerprint(vector.code)).toEqual({
      fingerprint: vector.rootFingerprint,
      engineOrigin: vector.engineUrl,
    });
  });

  test.each(vectors.invalid)("refuses $name", (vector) => {
    expect(linkCodeFingerprint(vector.arguments)).toBeNull();
  });
});

describe("checkLinkCode", () => {
  const code = vectors.valid[0].code;
  const instance = {
    apiOrigin: "https://engine.theatronmc.com",
    trust: { rootFingerprint: FINGERPRINT },
  };

  test("accepts a code for this instance's root and API", () => {
    expect(checkLinkCode(code, instance)).toEqual({ ok: true });
  });

  test("refuses a code pinning another root", () => {
    expect(
      checkLinkCode(code, {
        ...instance,
        trust: { rootFingerprint: "00".repeat(32) },
      }),
    ).toEqual({
      ok: false,
      problem: { code: "foreign-link-code", origin: instance.apiOrigin },
    });
  });

  test("refuses a code for another engine origin", () => {
    expect(
      checkLinkCode(code, { ...instance, apiOrigin: "https://api.other.org" }),
    ).toEqual({
      ok: false,
      problem: { code: "foreign-link-code", origin: "https://api.other.org" },
    });
  });

  test("refuses every code when the instance publishes no root", () => {
    expect(checkLinkCode(code, { ...instance, trust: null })).toEqual({
      ok: false,
      problem: { code: "untrusted-instance", origin: instance.apiOrigin },
    });
  });

  test("refuses text that is not a link code", () => {
    expect(checkLinkCode("theatron_enroll_x", instance)).toEqual({
      ok: false,
      problem: { code: "invalid-link-code" },
    });
  });
});
