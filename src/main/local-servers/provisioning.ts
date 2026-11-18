import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { LocalPhase } from "launcher/shared/local-servers.ts";
import type { ActiveInstance } from "launcher/main/instance/active-instance.ts";
import {
  discoveryProblemMessage,
  type DiscoveryProblem,
} from "launcher/main/instance/discovery-problem.ts";
import { checkLinkCode } from "launcher/main/instance/link-code.ts";
import type { RuntimeCloud } from "launcher/main/instance/runtime-cloud.ts";
import { AuthoredError } from "launcher/main/platform/authored-error.ts";
import { t } from "launcher/main/platform/language.ts";
import { log } from "launcher/main/platform/logger.ts";
import type { SecretFile } from "launcher/main/platform/secret-file.ts";
import type { PaperProcess } from "launcher/main/paper/paper-process.ts";
import {
  exists,
  type Journal,
} from "launcher/main/local-servers/local-journal.ts";

const LINK_COMMAND_PREFIX = "/theatron link th1_";

/** What provisioning needs from the runtime it links; the supervisor supplies it. */
export interface ProvisioningHost {
  journal: Journal;
  directory: string;
  paper: PaperProcess;
  cloud: RuntimeCloud;
  /** The instance the server belongs to; its link code must name this one. */
  instance: () => ActiveInstance;
  secret: (path: string) => SecretFile;
  signal: AbortSignal;
  setPhase(phase: LocalPhase): Promise<void>;
  setLinked(linked: boolean): void;
  /** Reinstalls what Paper needs and starts it again, after `paper` has stopped. */
  relaunch(): Promise<void>;
}

const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error("Preparation stopped."));
      return;
    }
    const abort = () => {
      clearTimeout(timer);
      reject(new Error("Preparation stopped."));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    signal.addEventListener("abort", abort, { once: true });
  });

interface StoredEnrollment {
  token: string;
  expiresAt: string;
  linkCommand?: string;
}

/** An engine-issued code the launcher refuses is the instance's doing: nothing to copy or paste. */
function issuedCodeMessage(problem: DiscoveryProblem, origin: string): string {
  switch (problem.code) {
    case "invalid-link-code":
      return t("Main.local.linkCodeUnreadable", { origin });
    case "foreign-link-code":
      return t("Main.local.linkCodeForeign", { origin });
    case "untrusted-instance":
      return t("Main.local.linkCodeUntrusted", { origin });
    default:
      return discoveryProblemMessage(problem);
  }
}

/** Sends the link code to the running plugin, reusing a stored one that is still valid. */
async function enroll(host: ProvisioningHost, vault: SecretFile) {
  const { journal, cloud, signal } = host;
  const { apiOrigin, rootFingerprint } = host.instance();
  const admittedRoot = journal.instance?.rootFingerprint;
  if (admittedRoot && admittedRoot !== rootFingerprint) {
    await vault.clear();
    log.warn("local", "Trust root changed since the server was admitted", {
      runtime: journal.id,
    });
    throw new AuthoredError("Main.local.rootChanged", { origin: apiOrigin });
  }
  const stored = await vault.read();
  const kept = stored ? (JSON.parse(stored) as StoredEnrollment) : null;
  let linkCommand: string;
  // A token stored before link codes carries no code: issue a new one.
  if (
    kept?.linkCommand?.startsWith(LINK_COMMAND_PREFIX) &&
    Date.parse(kept.expiresAt) > Date.now() + 30_000
  ) {
    linkCommand = kept.linkCommand;
  } else {
    const issued = await cloud.enrollment(
      journal.tenantId,
      journal.serverId ?? "",
    );
    linkCommand = issued.linkCommand;
    await vault.write(
      JSON.stringify({
        token: issued.token,
        expiresAt: issued.expiresAt,
        linkCommand,
      }),
    );
  }
  signal.throwIfAborted();
  const code = linkCommand.slice("/theatron link ".length);
  const checked = checkLinkCode(code, {
    apiOrigin,
    trust: rootFingerprint === null ? null : { rootFingerprint },
  });
  if (!checked.ok) {
    await vault.clear();
    log.warn("local", "Link code refused before it reached the plugin", {
      runtime: journal.id,
      problem: checked.problem.code,
    });
    throw AuthoredError.worded(issuedCodeMessage(checked.problem, apiOrigin));
  }
  host.paper.sendEnrollment(code);
}

/**
 * Links the running plugin to its server and waits until the instance sees the installation
 * complete, restarting Paper when the plugin or an extension asks for it.
 */
export async function provision(host: ProvisioningHost): Promise<void> {
  const { journal: j, directory, paper, cloud, signal } = host;
  const serverId = j.serverId;
  if (!serverId) throw new Error("Missing server id");
  const pluginDirectory = join(directory, "plugins", "Theatron");
  const identityFile = join(pluginDirectory, "installation.json");
  const pendingFiles = [
    "pending-enrollment.json",
    "pending-installation.json",
  ].map((name) => join(pluginDirectory, name));
  const vault = host.secret(join(directory, "enrollment.enc"));
  await host.setPhase("linking");
  if (
    !(await exists(identityFile)) &&
    !(await Promise.all(pendingFiles.map(exists))).some(Boolean)
  )
    await enroll(host, vault);
  await host.setPhase("provisioning");
  let restarts = 0;
  const restartForProvisioning = async (reason: string) => {
    log.info("local", "Restarting for provisioning", {
      runtime: j.id,
      attempt: restarts + 1,
      reason,
    });
    if (++restarts > 3)
      throw new AuthoredError("Main.local.installNotConverging");
    await host.setPhase("restarting");
    await paper.stop();
    await host.relaunch();
    await host.setPhase("provisioning");
  };
  const deadline = Date.now() + 15 * 60_000;
  while (Date.now() < deadline) {
    signal.throwIfAborted();
    if (!paper.snapshot().running)
      throw new AuthoredError("Main.local.paperStoppedDuringPrep");
    const enrollmentFailure = paper.enrollmentError();
    if (enrollmentFailure) throw AuthoredError.worded(enrollmentFailure);
    const install = await paper.queryInstallationState();
    if (install === "restart-required") {
      await restartForProvisioning("plugin installation requires a restart");
      continue;
    }
    if (
      ["failed", "failed-rollback", "plan-conflict", "degraded"].includes(
        install,
      )
    )
      throw new AuthoredError("Main.local.componentsIncomplete");
    if (await exists(identityFile)) {
      const identity = JSON.parse(await readFile(identityFile, "utf8")) as {
        tenantId: string;
        serverId: string;
      };
      if (identity.tenantId !== j.tenantId || identity.serverId !== serverId)
        throw new AuthoredError("Main.local.identityMismatch");
      await vault.clear();
      const link = await cloud.link(j.tenantId, serverId);
      const linked = link?.status === "online";
      host.setLinked(linked);
      const health = link?.moduleHealth;
      const extensions = linked
        ? await cloud.extensions(j.tenantId, serverId)
        : null;
      if (extensions?.runtime.state === "restart_required") {
        await restartForProvisioning("extensions require a restart");
        continue;
      }
      if (extensions?.runtime.state === "blocked")
        throw new AuthoredError("Main.local.extensionsBlocked");
      if (
        (install === "ready" || install === "ready-with-advisories") &&
        linked &&
        extensions &&
        (!extensions.desired || extensions.runtime.state === "ready") &&
        health &&
        health.desired > 0 &&
        health.loaded.length >= health.desired &&
        !Object.keys(health.failed).length &&
        !Object.keys(health.quarantined).length &&
        !(health.providers ?? []).some(
          (provider) =>
            provider.state !== "certified" && provider.state !== "unverified",
        )
      ) {
        j.complete = true;
        await host.setPhase("ready");
        return;
      }
    }
    await pause(3000, signal);
  }
  throw new AuthoredError("Main.local.prepTimeout");
}
