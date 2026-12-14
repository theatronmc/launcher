import { describe, expect, test } from "bun:test";
import { readCoreFixture } from "launcher-test/fixtures/core-fixtures.ts";
import {
  isAuthUser,
  isSession,
  isTenantSummary,
} from "launcher/shared/core/auth.ts";
import { isExtensionInstallationView } from "launcher/shared/core/extensions.ts";
import { isInstanceDiscovery } from "launcher/shared/core/instance-discovery.ts";
import { isPagedResult } from "launcher/shared/core/pagination.ts";
import { isPluginReleaseDownload } from "launcher/shared/core/plugin-releases.ts";
import { isPublicAddressTokenResponse } from "launcher/shared/core/public-address.ts";
import { isServerLinkList } from "launcher/shared/core/server-links.ts";
import { isServerSummary } from "launcher/shared/core/servers.ts";

function sample(name: string): unknown {
  return readCoreFixture(`samples/${name}`);
}

function without(value: unknown, field: string): unknown {
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).filter(
      ([key]) => key !== field,
    ),
  );
}

describe("core contract samples", () => {
  test("auth", () => {
    expect(isAuthUser(sample("auth-user.json"))).toBe(true);
    expect(isSession(sample("session.json"))).toBe(true);
  });

  test("workspaces", () => {
    const page = sample("tenant-page.json") as { items: unknown[] };
    expect(page.items.every(isTenantSummary)).toBe(true);
  });

  test("servers", () => {
    expect(isPagedResult(sample("server-page.json"), isServerSummary)).toBe(
      true,
    );
  });

  test("server links", () => {
    expect(isServerLinkList(sample("server-link-list.json"))).toBe(true);
  });

  test("plugin releases", () => {
    const releases = sample("plugin-releases.json");
    expect(
      Array.isArray(releases) && releases.every(isPluginReleaseDownload),
    ).toBe(true);
  });

  test("public address token", () => {
    expect(
      isPublicAddressTokenResponse(
        sample("public-address-token-response.json"),
      ),
    ).toBe(true);
  });

  test("instance discovery", () => {
    expect(isInstanceDiscovery(sample("instance-discovery.json"))).toBe(true);
  });

  test("extension installation", () => {
    expect(
      isExtensionInstallationView(sample("extension-installation-view.json")),
    ).toBe(true);
  });
});

describe("shape guards reject drift", () => {
  test("an instance discovery document with an extra field", () => {
    const document = sample("instance-discovery.json");
    expect(isInstanceDiscovery(document)).toBe(true);
    expect(isInstanceDiscovery({ ...(document as object), extra: 1 })).toBe(
      false,
    );
  });

  test("a server without its Bedrock flag", () => {
    const page = sample("server-page.json") as { data: unknown[] };
    expect(isServerSummary(without(page.data[0], "bedrockSupport"))).toBe(
      false,
    );
  });

  test("a link with an unknown status", () => {
    const list = sample("server-link-list.json") as {
      data: Record<string, unknown>[];
    };
    const row = { ...list.data[0], status: "unknown" };
    expect(isServerLinkList({ data: [row] })).toBe(false);
  });

  test("a download whose channel is not a release channel", () => {
    const releases = sample("plugin-releases.json") as Record<
      string,
      unknown
    >[];
    expect(
      isPluginReleaseDownload({ ...releases[0], channel: "nightly" }),
    ).toBe(false);
  });

  test("a token response without its address", () => {
    expect(
      isPublicAddressTokenResponse(
        without(sample("public-address-token-response.json"), "address"),
      ),
    ).toBe(false);
  });
});
