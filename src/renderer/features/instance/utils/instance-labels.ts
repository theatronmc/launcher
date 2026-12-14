import type {
  InstanceProfileStatus,
  InstanceProfileView,
  LauncherState,
} from "launcher/shared/ipc.ts";
import type { MessageKey } from "launcher/shared/i18n/translator.ts";

const STATUS: Record<InstanceProfileStatus, MessageKey> = {
  ready: "Instance.status.ready",
  offline: "Instance.status.offline",
  blocked: "Instance.status.blocked",
  problem: "Instance.status.problem",
};

export function statusKey(status: InstanceProfileStatus): MessageKey {
  return STATUS[status];
}

/** The first block of an instance id: enough to tell two instances apart at a glance. */
export function shortInstanceId(instanceId: string): string {
  return instanceId.split("-")[0] ?? instanceId;
}

export function activeProfile(
  state: Pick<LauncherState, "profiles" | "activeProfileId">,
): InstanceProfileView | null {
  return (
    state.profiles.find((profile) => profile.id === state.activeProfileId) ??
    null
  );
}

/** Whether the active profile can be signed in to: offline still can, from its saved session. */
export function usable(profile: InstanceProfileView | null): boolean {
  return profile?.status === "ready" || profile?.status === "offline";
}
