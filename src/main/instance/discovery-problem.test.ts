import { describe, expect, test } from "bun:test";
import {
  discoveryProblemMessage,
  type DiscoveryProblem,
} from "launcher/main/instance/discovery-problem.ts";
import { setMainLanguage } from "launcher/main/platform/language.ts";

const problems: DiscoveryProblem[] = [
  { code: "invalid-address" },
  { code: "credentials-in-address" },
  { code: "unsupported-scheme" },
  { code: "insecure-origin", origin: "http://a.example" },
  {
    code: "redirected",
    origin: "https://a.example",
    location: "https://b.example",
  },
  { code: "redirected", origin: "https://a.example", location: null },
  { code: "tls", origin: "https://a.example" },
  { code: "unreachable", origin: "https://a.example" },
  { code: "timeout", origin: "https://a.example" },
  { code: "not-theatron", origin: "https://a.example" },
  { code: "http-error", origin: "https://a.example", status: 503 },
  { code: "invalid-document", origin: "https://a.example" },
  { code: "unsupported-schema", origin: "https://a.example" },
  {
    code: "origin-mismatch",
    entered: "https://a.example",
    declared: "https://b.example",
  },
  { code: "identity-mismatch", origin: "https://a.example" },
  { code: "launcher-too-old", minimum: 3 },
  { code: "instance-too-old", origin: "https://a.example" },
  { code: "no-plugin-target", origin: "https://a.example" },
  { code: "missing-plugin-target", minecraftVersion: "1.21.10" },
  {
    code: "plugin-version-not-offered",
    minecraftVersion: "1.21.10",
    pluginVersion: "0.4.3",
  },
  {
    code: "unverified-plugin-release",
    minecraftVersion: "1.21.10",
    pluginVersion: "0.4.3",
  },
  { code: "invalid-link-code" },
  { code: "foreign-link-code", origin: "https://a.example" },
  { code: "untrusted-instance", origin: "https://a.example" },
];

describe("discoveryProblemMessage", () => {
  test.each(["en", "it"] as const)("words every problem in %s", (language) => {
    setMainLanguage(language);
    try {
      for (const problem of problems) {
        const message = discoveryProblemMessage(problem);
        expect(message).not.toStartWith("Instance.problem.");
        expect(message).not.toContain("{");
      }
    } finally {
      setMainLanguage("en");
    }
  });

  test("names the origins a refusal is about", () => {
    expect(
      discoveryProblemMessage({
        code: "redirected",
        origin: "https://a.example",
        location: "https://b.example",
      }),
    ).toContain("https://b.example");
    expect(
      discoveryProblemMessage({
        code: "missing-plugin-target",
        minecraftVersion: "26.3",
      }),
    ).toContain("26.3");
  });
});
