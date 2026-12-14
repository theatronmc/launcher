import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  moveLegacySession,
  sessionStore,
} from "launcher/main/account/session-store.ts";
import { InstanceProfiles } from "launcher/main/instance/instance-profiles.ts";
import {
  fakeInstance,
  plainSecret,
  type FakeInstance,
} from "launcher-test/fixtures/fake-instance.ts";

const INSTANCE_ID = "2c8b3d74-5e6f-4a7b-8c9d-2e3f4a5b6c7d";
/** What an earlier launcher stored: no API origin, it only ever knew one. */
const SESSION = JSON.stringify({ refreshToken: "refresh-old", tenantId: null });

let directory: string;
let legacyFile: string;
let instance: FakeInstance;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "launcher-migration-"));
  legacyFile = join(directory, "session.enc");
  await writeFile(legacyFile, SESSION);
  instance = fakeInstance({ tag: "cloud", instanceId: INSTANCE_ID });
});
afterEach(async () => {
  instance.stop();
  await rm(directory, { recursive: true, force: true });
});

async function start(legacy: {
  defaultInstance: string | null;
  apiOrigin: string | null;
}): Promise<InstanceProfiles> {
  const profiles = new InstanceProfiles({
    directory,
    legacySession: {
      file: legacyFile,
      ...legacy,
      moveTo: (target, apiOrigin) =>
        moveLegacySession(
          plainSecret(legacyFile),
          sessionStore(target, plainSecret),
          apiOrigin,
        ),
    },
  });
  await profiles.load();
  return profiles;
}

async function marker(): Promise<unknown> {
  const path = join(directory, "profiles.json");
  if (!existsSync(path)) return undefined;
  return (
    JSON.parse(await readFile(path, "utf8")) as { legacySession?: unknown }
  ).legacySession;
}

describe("an earlier launcher's session", () => {
  test("moves into the default instance's profile when the API origin matches, bound to it", async () => {
    const profiles = await start({
      defaultInstance: instance.origin,
      apiOrigin: instance.origin,
    });
    const active = profiles.active;
    expect(active?.instanceId).toBe(INSTANCE_ID);
    expect(active?.apiOrigin).toBe(instance.origin);
    const moved = await sessionStore(
      profiles.directoryOf(active?.id ?? ""),
      plainSecret,
    ).read();
    expect(moved).toEqual({
      apiOrigin: instance.origin,
      refreshToken: "refresh-old",
      tenantId: null,
    });
    expect(existsSync(legacyFile)).toBe(false);
    expect(await marker()).toBe("moved");
    // Nothing but discovery: the session itself is never sent anywhere by the move.
    expect(instance.requests.map((request) => request.path)).toEqual([
      "/.well-known/theatron-instance",
    ]);
  });

  test("stays in place when the default instance has another API origin", async () => {
    const profiles = await start({
      defaultInstance: instance.origin,
      apiOrigin: "https://api.elsewhere.example",
    });
    expect(profiles.active).toBeNull();
    expect(profiles.views()).toEqual([]);
    expect(await readFile(legacyFile, "utf8")).toBe(SESSION);
    expect(await marker()).toBe("kept");
  });

  test("stays in place when the build offers no default instance", async () => {
    await start({ defaultInstance: null, apiOrigin: instance.origin });
    expect(await readFile(legacyFile, "utf8")).toBe(SESSION);
    expect(await marker()).toBe("kept");
    expect(instance.requests).toEqual([]);
  });

  test("stays in place when the default instance's profile is already signed in", async () => {
    const first = await start({ defaultInstance: null, apiOrigin: null });
    expect(first.views()).toEqual([]);
    await rm(join(directory, "profiles.json"));
    const seeded = new InstanceProfiles({ directory });
    await seeded.load();
    const found = await seeded.discover(instance.origin);
    if (!found.ok) throw new Error(found.problem.code);
    const profile = await seeded.save(found.instance);
    await mkdir(seeded.directoryOf(profile.id), { recursive: true });
    await writeFile(
      join(seeded.directoryOf(profile.id), "session.enc"),
      "newer",
    );

    await start({
      defaultInstance: instance.origin,
      apiOrigin: instance.origin,
    });
    expect(await readFile(legacyFile, "utf8")).toBe(SESSION);
    expect(
      await readFile(
        join(seeded.directoryOf(profile.id), "session.enc"),
        "utf8",
      ),
    ).toBe("newer");
    expect(await marker()).toBe("kept");
  });

  test("waits for an unreachable instance and moves at a later start", async () => {
    const origin = instance.origin;
    instance.stop();
    const offline = await start({ defaultInstance: origin, apiOrigin: origin });
    expect(offline.active).toBeNull();
    expect(await readFile(legacyFile, "utf8")).toBe(SESSION);
    expect(await marker()).toBeUndefined();

    instance.start();
    const online = await start({ defaultInstance: origin, apiOrigin: origin });
    expect(online.active?.instanceId).toBe(INSTANCE_ID);
    expect(existsSync(legacyFile)).toBe(false);
    expect(await marker()).toBe("moved");
  });

  test("is decided once: a kept session is not looked at again", async () => {
    await start({
      defaultInstance: instance.origin,
      apiOrigin: "https://other.example",
    });
    const seen = instance.requests.length;
    await start({
      defaultInstance: instance.origin,
      apiOrigin: instance.origin,
    });
    expect(instance.requests.length).toBe(seen);
    expect(await readFile(legacyFile, "utf8")).toBe(SESSION);
  });
});
