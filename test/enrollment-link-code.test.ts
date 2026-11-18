import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ActiveInstance } from "launcher/main/instance/active-instance.ts";
import type { RuntimeCloud } from "launcher/main/instance/runtime-cloud.ts";
import type { Journal } from "launcher/main/local-servers/local-journal.ts";
import { provision } from "launcher/main/local-servers/provisioning.ts";
import type { PaperProcess } from "launcher/main/paper/paper-process.ts";
import { readCoreFixture } from "launcher-test/fixtures/core-fixtures.ts";
import { rejection } from "launcher-test/fixtures/rejection.ts";

interface Vectors {
  valid: { engineUrl: string; rootFingerprint: string; code: string }[];
}

const [vector] = (readCoreFixture("2026-11-18/link-code-v1.json") as Vectors)
  .valid as [Vectors["valid"][number]];

const own: ActiveInstance = {
  profileId: "6a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
  instanceId: "7b2c3d4e-5f6a-4b7c-9d8e-0f1a2b3c4d5e",
  panelOrigin: vector.engineUrl,
  apiOrigin: vector.engineUrl,
  relayEndpoint: null,
  rootFingerprint: vector.rootFingerprint,
};

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "launcher-enrollment-"));
});
afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

/** Provisions a server of `instance` with an engine that issues the vector's link code. */
async function enroll(instance: ActiveInstance) {
  const sent: string[] = [];
  let vault: string | null = null;
  const paper = {
    sendEnrollment: (code: string) => sent.push(code),
    snapshot: () => ({ running: false }),
  } as unknown as PaperProcess;
  const cloud = {
    enrollment: () =>
      Promise.resolve({
        token: "issued",
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
        linkCommand: `/theatron link ${vector.code}`,
      }),
  } as unknown as RuntimeCloud;
  const message = await rejection(
    provision({
      journal: {
        id: crypto.randomUUID(),
        tenantId: crypto.randomUUID(),
        serverId: crypto.randomUUID(),
      } as Journal,
      directory,
      paper,
      cloud,
      instance: () => instance,
      secret: () => ({
        read: () => Promise.resolve(vault),
        write: (value) => {
          vault = value;
          return Promise.resolve();
        },
        clear: () => {
          vault = null;
          return Promise.resolve();
        },
      }),
      signal: new AbortController().signal,
      setPhase: () => Promise.resolve(),
      setLinked: () => undefined,
      relaunch: () => Promise.resolve(),
    }),
  );
  return { sent, message, vault };
}

test("a link code for the server's own instance reaches the plugin", async () => {
  const { sent, message } = await enroll(own);
  expect(sent).toEqual([vector.code]);
  expect(message).toBe(
    "Paper stopped during preparation. Files kept; try again.",
  );
});

test("a link code pinning another root never reaches the plugin", async () => {
  const { sent, message, vault } = await enroll({
    ...own,
    rootFingerprint: "00".repeat(32),
  });
  expect(sent).toEqual([]);
  expect(message).toBe(
    `This link code belongs to another instance, not ${vector.engineUrl}. Copy it from the panel of this instance.`,
  );
  expect(vault).toBeNull();
});

test("a link code for another engine never reaches the plugin", async () => {
  const { sent, message } = await enroll({
    ...own,
    apiOrigin: "https://api.theatron.example.org",
  });
  expect(sent).toEqual([]);
  expect(message).toContain("belongs to another instance");
});

test("an instance that publishes no root links no server", async () => {
  const { sent, message } = await enroll({ ...own, rootFingerprint: null });
  expect(sent).toEqual([]);
  expect(message).toContain("has no trust root");
});
