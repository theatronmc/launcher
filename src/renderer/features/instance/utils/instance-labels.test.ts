import { describe, expect, test } from "bun:test";
import type { InstanceProfileView } from "launcher/shared/ipc.ts";
import {
  activeProfile,
  shortInstanceId,
  statusKey,
  usable,
} from "launcher/renderer/features/instance/utils/instance-labels.ts";

const profile = (
  id: string,
  status: InstanceProfileView["status"],
): InstanceProfileView => ({
  id,
  label: "panel.example",
  panelOrigin: "https://panel.example",
  apiOrigin: "https://panel.example",
  instanceId: "3f2b8c1e-7a4d-4e59-9b0a-5d6c1f8e2a47",
  status,
  message: null,
  onlineSharing: false,
});

describe("instance labels", () => {
  test("shortens an instance id to its first block", () => {
    expect(shortInstanceId("3f2b8c1e-7a4d-4e59-9b0a-5d6c1f8e2a47")).toBe(
      "3f2b8c1e",
    );
  });

  test("words every status", () => {
    expect(statusKey("blocked")).toBe("Instance.status.blocked");
    expect(statusKey("offline")).toBe("Instance.status.offline");
  });

  test("finds the active profile, if any", () => {
    const profiles = [profile("a", "ready"), profile("b", "blocked")];
    expect(activeProfile({ profiles, activeProfileId: "b" })?.id).toBe("b");
    expect(activeProfile({ profiles, activeProfileId: null })).toBeNull();
    expect(activeProfile({ profiles, activeProfileId: "gone" })).toBeNull();
  });

  test("an offline instance can still be used, a blocked one cannot", () => {
    expect(usable(profile("a", "offline"))).toBe(true);
    expect(usable(profile("a", "ready"))).toBe(true);
    expect(usable(profile("a", "blocked"))).toBe(false);
    expect(usable(profile("a", "problem"))).toBe(false);
    expect(usable(null)).toBe(false);
  });
});
