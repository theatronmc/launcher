import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { discoverInstance } from "launcher/main/instance/discover-instance.ts";
import { InstanceProfiles } from "launcher/main/instance/instance-profiles.ts";
import {
  fakeInstance,
  type FakeInstance,
} from "launcher-test/fixtures/fake-instance.ts";
import { rejection } from "launcher-test/fixtures/rejection.ts";

const ID_A = "0a6f1b52-3c4d-4e5f-8a9b-0c1d2e3f4a5b";
const ID_B = "1b7a2c63-4d5e-4f6a-9b0c-1d2e3f4a5b6c";

let directory: string;
const instances: FakeInstance[] = [];

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "launcher-profiles-"));
});
afterEach(async () => {
  for (const instance of instances.splice(0)) instance.stop();
  await rm(directory, { recursive: true, force: true });
});

function serve(tag: string, instanceId = ID_A): FakeInstance {
  const instance = fakeInstance({ tag, instanceId });
  instances.push(instance);
  return instance;
}

async function loaded(): Promise<InstanceProfiles> {
  const profiles = new InstanceProfiles({ directory });
  await profiles.load();
  return profiles;
}

async function saved(profiles: InstanceProfiles, origin: string) {
  const found = await discoverInstance(origin);
  if (!found.ok) throw new Error(found.problem.code);
  return profiles.save(found.instance);
}

describe("the profile store", () => {
  test("keeps profiles and the active one across restarts", async () => {
    const a = serve("a");
    const profiles = await loaded();
    const profile = await saved(profiles, a.origin);
    await profiles.select(profile.id);

    const again = await loaded();
    expect(again.active).toEqual(profile);
    expect(again.views()).toEqual([
      {
        id: profile.id,
        label: new URL(a.origin).host,
        panelOrigin: a.origin,
        apiOrigin: a.origin,
        instanceId: ID_A,
        status: "ready",
        message: null,
        onlineSharing: true,
      },
    ]);
    const file = JSON.parse(
      await readFile(join(directory, "profiles.json"), "utf8"),
    ) as { version: number; activeProfileId: string };
    expect(file.version).toBe(1);
    expect(file.activeProfileId).toBe(profile.id);
  });

  test("saves an instance once, however often it is added", async () => {
    const a = serve("a");
    const profiles = await loaded();
    const first = await saved(profiles, a.origin);
    await mkdir(profiles.directoryOf(first.id), { recursive: true });
    await writeFile(join(profiles.directoryOf(first.id), "session.enc"), "x");
    const second = await saved(profiles, `${a.origin}/workspace/servers`);
    expect(second.id).toBe(first.id);
    expect(second.addedAt).toBe(first.addedAt);
    expect(profiles.views()).toHaveLength(1);
    expect(
      existsSync(join(profiles.directoryOf(first.id), "session.enc")),
    ).toBe(true);
  });

  test("refuses the same instance at another address and keeps the saved one", async () => {
    const a = serve("a");
    const impostor = serve("impostor");
    const profiles = await loaded();
    const profile = await saved(profiles, a.origin);
    expect(await rejection(saved(profiles, impostor.origin))).toBe(
      `This instance is already saved as ${a.origin}. Remove that one first to use the new address.`,
    );
    expect(profiles.get(profile.id)).toEqual(profile);
    expect((await loaded()).get(profile.id)).toEqual(profile);
  });

  test.each([
    ["not JSON", "{ nope"],
    [
      "an unknown version",
      JSON.stringify({ version: 2, profiles: [], activeProfileId: null }),
    ],
    [
      "an active profile that is not saved",
      JSON.stringify({ version: 1, profiles: [], activeProfileId: ID_B }),
    ],
  ])(
    "moves aside a file holding %s, never overwriting it",
    async (_name, text) => {
      await writeFile(join(directory, "profiles.json"), text);
      const profiles = await loaded();
      expect(profiles.views()).toEqual([]);
      expect(profiles.recoveryWarning).not.toBeNull();
      const moved = (await readdir(directory)).filter((name) =>
        name.startsWith("profiles.json.corrupt-"),
      );
      expect(moved).toHaveLength(1);
      expect(await readFile(join(directory, moved[0] ?? ""), "utf8")).toBe(
        text,
      );
      expect(existsSync(join(directory, "profiles.json"))).toBe(false);
    },
  );

  test("refuses two profiles of one instance in the file", async () => {
    const a = serve("a");
    const profiles = await loaded();
    const profile = await saved(profiles, a.origin);
    const file = JSON.parse(
      await readFile(join(directory, "profiles.json"), "utf8"),
    ) as { profiles: unknown[] };
    file.profiles.push({ ...profile, id: ID_B });
    await writeFile(join(directory, "profiles.json"), JSON.stringify(file));
    expect((await loaded()).recoveryWarning).not.toBeNull();
  });

  test("removing a profile deletes its directory and session", async () => {
    const a = serve("a");
    const profiles = await loaded();
    const profile = await saved(profiles, a.origin);
    await profiles.select(profile.id);
    const own = profiles.directoryOf(profile.id);
    await mkdir(own, { recursive: true });
    await writeFile(join(own, "session.enc"), "x");
    await profiles.remove(profile.id);
    expect(existsSync(own)).toBe(false);
    expect(profiles.active).toBeNull();
    expect((await loaded()).views()).toEqual([]);
  });
});

describe("checking a saved profile again", () => {
  test("the same instance updates the saved document", async () => {
    const a = serve("a");
    let now = new Date("2026-01-01T00:00:00.000Z");
    const profiles = new InstanceProfiles({ directory, now: () => now });
    await profiles.load();
    const found = await discoverInstance(a.origin, { now: () => now });
    if (!found.ok) throw new Error(found.problem.code);
    const profile = await profiles.save(found.instance);
    now = new Date("2026-02-01T00:00:00.000Z");
    const later = new InstanceProfiles({
      directory,
      now: () => now,
      discover: (address) => discoverInstance(address, { now: () => now }),
    });
    await later.load();
    expect(await later.recheck(profile.id)).toBe("ready");
    expect(later.get(profile.id)?.lastDiscoveredAt).toBe(now.toISOString());
    expect(later.get(profile.id)?.addedAt).toBe(profile.addedAt);
  });

  test("another instance at the address blocks the profile and keeps it", async () => {
    const a = serve("a");
    const profiles = await loaded();
    const profile = await saved(profiles, a.origin);
    a.becomes(ID_B);
    expect(await profiles.recheck(profile.id)).toBe("blocked");
    expect(profiles.get(profile.id)?.instanceId).toBe(ID_A);
    expect(profiles.message(profile.id)).toContain(a.origin);
    expect((await loaded()).get(profile.id)?.instanceId).toBe(ID_A);
  });

  test("the same instance at other origins is a problem and keeps its saved origins", async () => {
    const a = serve("a");
    const api = fakeInstance({
      tag: "api",
      instanceId: ID_A,
      relayEndpoint: "relay-a.example:7443",
    });
    instances.push(api);
    const profiles = await loaded();
    const profile = await saved(profiles, a.origin);
    const origins = { panelOrigin: a.origin, apiOrigin: api.origin };
    a.declares(origins);
    api.declares(origins);
    expect(await profiles.recheck(profile.id)).toBe("problem");
    expect(profiles.get(profile.id)).toEqual(profile);
    expect(profiles.message(profile.id)).toContain(
      "now answers at a different address",
    );
  });

  test("an unreachable instance is offline and keeps its last document", async () => {
    const a = serve("a");
    const profiles = await loaded();
    const profile = await saved(profiles, a.origin);
    a.stop();
    expect(await profiles.recheck(profile.id)).toBe("offline");
    expect(profiles.get(profile.id)).toEqual(profile);
  });

  test("any other refusal is a problem, worded", async () => {
    const a = serve("a");
    const profiles = await loaded();
    const profile = await saved(profiles, a.origin);
    const refusing = new InstanceProfiles({
      directory,
      discover: () =>
        Promise.resolve({
          ok: false,
          problem: { code: "launcher-too-old", minimum: 9 },
        }),
    });
    await refusing.load();
    expect(await refusing.recheck(profile.id)).toBe("problem");
    expect(refusing.views()[0]?.message).toContain("newer launcher");
  });
});
