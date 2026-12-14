import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { LocalPhase } from "launcher/shared/local-servers.ts";
import { AuthoredError } from "launcher/main/platform/authored-error.ts";
import { errorCode } from "launcher/main/platform/logger.ts";
import { t } from "launcher/main/platform/language.ts";
import {
  downloadArtifact,
  installJava,
  type RuntimeArtifacts,
} from "launcher/main/paper/artifacts.ts";
import { removePerServerJava } from "launcher/main/local-servers/java-cleanup.ts";
import type { Journal } from "launcher/main/local-servers/local-journal.ts";

/**
 * Downloads and installs Java, Paper and the plugin as needed, and returns the Java executable.
 * `setProgress` receives the overall percentage of the bytes still to download.
 */
export async function installServer({
  directory: dir,
  journal: j,
  artifacts,
  javaDirectory,
  signal,
  setPhase,
  setProgress,
}: {
  directory: string;
  journal: Journal;
  artifacts: RuntimeArtifacts;
  javaDirectory: string;
  signal: AbortSignal;
  setPhase: (phase: LocalPhase) => Promise<void>;
  setProgress: (percent: number) => void;
}): Promise<string> {
  await setPhase("downloading");
  const totalBytes =
    artifacts.java.size +
    (j.complete ? 0 : artifacts.paper.size) +
    (j.runtimeInstalled ? 0 : artifacts.plugin.size);
  let completedBytes = 0;
  const component = async <T>(
    label: string,
    size: number,
    run: (progress: (done: number, total: number) => void) => Promise<T>,
  ): Promise<T> => {
    try {
      const result = await run((done) => {
        setProgress(Math.floor(((completedBytes + done) * 100) / totalBytes));
      });
      completedBytes += size;
      setProgress(Math.floor((completedBytes * 100) / totalBytes));
      return result;
    } catch (error) {
      // The code (ETIMEDOUT, EPERM…) is what support asks for first; the log has the rest.
      const code = errorCode(error);
      throw new AuthoredError(
        "Main.local.componentFailed",
        {
          label,
          reason:
            error instanceof AuthoredError
              ? error.message
              : t("Main.local.downloadFailed", {
                  hasCode: code ? "true" : "false",
                  code: code ?? "",
                }),
        },
        { cause: error },
      );
    }
  };
  await removePerServerJava(dir, j.id);
  const java = await component("Java", artifacts.java.size, (progress) =>
    installJava(artifacts.java, javaDirectory, signal, progress),
  );
  if (!j.complete)
    await component("Paper", artifacts.paper.size, (progress) =>
      downloadArtifact(
        artifacts.paper,
        join(dir, "paper.jar"),
        signal,
        progress,
      ),
    );
  await mkdir(join(dir, "plugins"), { recursive: true });
  if (!j.runtimeInstalled)
    await component("Theatron", artifacts.plugin.size, (progress) =>
      downloadArtifact(
        artifacts.plugin,
        join(dir, "plugins", "Theatron.jar"),
        signal,
        progress,
      ),
    );
  return java;
}
