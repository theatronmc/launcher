/**
 * Clean artifact/Paper gate, not a qualification of cloud enrollment.
 * Runs the real LocalServers coordinator with the official private Java, pinned Paper and a built
 * plugin. Cloud admission is a fixture boundary; enrollment deliberately fails to prove that a
 * failed setup preserves a playable Paper process and its world without reporting cloud readiness.
 * No local-development setting, preloaded providers, system Java or existing world is used.
 *
 * Part of `bun run test:integration`: it downloads Java and Paper and takes minutes, and fails
 * without `LAUNCHER_REAL_PAPER=true` and a plugin target built in the core checkout
 * (`THEATRON_CORE_DIR`, default `../theatron`: `./gradlew -Ptarget=paper-1.21.4 ...`).
 */
import { beforeAll, describe, expect, test } from "bun:test";
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { PluginReleaseDownload } from "launcher/shared/core/plugin-releases.ts";
import type { RuntimeCloud } from "launcher/main/instance/runtime-cloud.ts";
import { LocalServers } from "launcher/main/local-servers/local-servers.ts";
import { minecraftClient } from "launcher-test/fixtures/minecraft-client.ts";
import { testInstance } from "launcher-test/fixtures/active-instance.ts";
import { childWorkerHost } from "launcher-test/fixtures/child-worker-host.ts";

interface PluginTarget {
  name: string;
  minecraftVersion: string;
  javaRelease: number;
  paperBuild: number;
  paperServerSha256: string;
  protocol: number;
}

interface LocalJournal {
  paperPort: number;
  minecraftPort: number;
}

const root = resolve(import.meta.dirname, "..");
const coreDir = resolve(
  process.env.THEATRON_CORE_DIR ?? join(root, "..", "theatron"),
);
const LANE = "paper-1.21.4";
const kernelFile = join(
  coreDir,
  "apps/plugin/build/targets",
  LANE,
  "libs",
  `theatron-plugin-${LANE}.jar`,
);

const never = (message: string) => () => Promise.reject(new Error(message));

describe("a clean local server on real Paper", () => {
  beforeAll(() => {
    if (process.env.LAUNCHER_REAL_PAPER !== "true")
      throw new Error(
        "The real Paper suite needs LAUNCHER_REAL_PAPER=true; it downloads Java and Paper and takes minutes.",
      );
    if (!existsSync(kernelFile))
      throw new Error(
        `The real Paper suite needs a built plugin at ${kernelFile}: build the ${LANE} target in the core checkout (THEATRON_CORE_DIR, default ../theatron).`,
      );
  });

  test(
    "boots before unavailable enrollment; failed setup retains the world and stops cleanly",
    async () => {
      const output = await mkdtemp(join(tmpdir(), "launcher-clean-paper-"));
      const matrix = JSON.parse(
        await readFile(join(coreDir, "apps/plugin/targets.json"), "utf8"),
      ) as { targets: PluginTarget[] };
      const lane = matrix.targets.find((candidate) => candidate.name === LANE);
      if (!lane) throw new Error(`No ${LANE} target`);
      const kernel = await readFile(kernelFile);
      const properties = await readFile(
        join(coreDir, "apps/plugin/gradle.properties"),
        "utf8",
      );
      const version = /^version\s*=\s*(.+)$/m.exec(properties)?.[1]?.trim();
      if (!version) throw new Error("No plugin version");
      const assetServer = createServer((_req, res) => {
        res.writeHead(200, { "Content-Length": kernel.length });
        res.end(kernel);
      });
      await new Promise<void>((done) =>
        assetServer.listen(0, "127.0.0.1", done),
      );
      const address = assetServer.address();
      if (!address || typeof address === "string")
        throw new Error("Missing address");
      const target: PluginReleaseDownload = {
        targetId: randomUUID(),
        target: lane.name,
        version,
        channel: "release",
        featured: true,
        minecraftVersion: lane.minecraftVersion,
        requiredJavaVersion: lane.javaRelease,
        paperBuild: lane.paperBuild,
        paperServerSha256: lane.paperServerSha256,
        jarUrl: `http://127.0.0.1:${String(address.port)}/kernel.jar`,
        jarSha256: createHash("sha256").update(kernel).digest("hex"),
        jarSize: kernel.length,
        certificationKind: "local-unverified",
      };
      const tenantId = randomUUID();
      const serverId = randomUUID();
      const requestId = randomUUID();
      let admissions = 0;
      let enrollments = 0;
      const cloud: RuntimeCloud = {
        authorize: () => Promise.resolve(),
        admit: () => {
          admissions++;
          return Promise.resolve({ id: serverId });
        },
        enrollment: () => {
          enrollments++;
          return Promise.reject(
            new Error("Fixture: cloud enrollment unavailable"),
          );
        },
        extensions: never("Extensions must not be queried without enrollment"),
        link: never("Link must not be queried without enrollment"),
        publicAddressToken: never("Online Sharing is off in this rehearsal"),
      };
      const instance = testInstance("http://127.0.0.1:1", null, null, [
        { minecraftVersion: lane.minecraftVersion, pluginVersion: version },
      ]);
      const manager = new LocalServers({
        root: join(output, "servers"),
        cloud,
        secret: () => ({
          read: () => Promise.resolve(null),
          write: never("No token issued by this fixture"),
          clear: () => Promise.resolve(),
        }),
        worker: childWorkerHost(
          fileURLToPath(
            new URL("../src/main/paper/paper-worker.ts", import.meta.url),
          ),
        ),
      });
      const evidence: Record<string, unknown> = {
        qualification:
          "clean Paper and failure retention only; enrollment/provider convergence unproven",
        platform: process.platform,
        architecture: process.arch,
        target: lane.name,
        output,
      };
      try {
        await manager.initialize();
        await manager.bindInstances([instance], instance.profileId);
        await manager.create(
          tenantId,
          {
            requestId,
            name: "Clean Paper rehearsal",
            ramMb: 1024,
            targetId: target.targetId,
            eulaAccepted: true,
          },
          target,
        );
        const deadline = Date.now() + 12 * 60_000;
        while (manager.views([tenantId])[0]?.busy) {
          if (Date.now() > deadline)
            throw new Error("Clean Paper setup deadline exceeded");
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }
        const view = manager.views([tenantId]).at(0);
        evidence.state = view;
        // A cloud failure is not an AuthoredError: the user sees the generic retry text.
        expect(view?.message).toBe("Preparation failed. Try again.");
        expect(view?.paperReady).toBe(true);
        expect(view?.running).toBe(true);
        expect(view?.complete).toBe(false);
        expect(view?.linked).toBe(false);
        expect(admissions).toBe(1);
        expect(enrollments).toBe(1);
        const runtime = join(output, "servers", requestId);
        const config = await readFile(
          join(runtime, "plugins/Theatron/config.yml"),
          "utf8",
        );
        expect(config).not.toMatch(/^local-development:\s*true/m);
        const journal = JSON.parse(
          await readFile(join(runtime, "launcher.json"), "utf8"),
        ) as LocalJournal;
        expect(journal.paperPort).not.toBe(journal.minecraftPort);
        const serverProperties = await readFile(
          join(runtime, "server.properties"),
          "utf8",
        );
        expect(serverProperties).toMatch(/^server-ip=127\.0\.0\.1$/m);
        expect(serverProperties).toMatch(
          new RegExp(`^server-port=${String(journal.paperPort)}$`, "m"),
        );
        expect(
          await readFile(join(runtime, "config/paper-global.yml"), "utf8"),
        ).toMatch(/^ {2}proxy-protocol: true$/m);
        expect(view?.address).toBe(
          `127.0.0.1:${String(journal.minecraftPort)}`,
        );
        // A server-list ping on the shown port answers only through the front door's PROXY header.
        const ping = minecraftClient({
          port: journal.minecraftPort,
          hostname: "127.0.0.1",
          next: 1,
        });
        const status = JSON.parse((await ping.reply) ?? "null") as {
          version: { protocol: number };
        } | null;
        ping.socket.destroy();
        expect(status?.version.protocol).toBe(lane.protocol);
        expect(
          await readFile(
            join(runtime, "plugins/dynmap/configuration.txt"),
            "utf8",
          ),
        ).toMatch(/^webserver-bindaddress: 127\.0\.0\.1$/m);
        await manager.stop(requestId, "user");
        expect(
          (await readFile(join(runtime, "world/level.dat"))).length,
        ).toBeGreaterThan(0);
        evidence.passed = true;
      } catch (error) {
        evidence.passed = false;
        evidence.failure =
          error instanceof Error ? error.message : String(error);
        throw error;
      } finally {
        await manager.shutdown();
        assetServer.closeAllConnections();
        assetServer.close();
        await mkdir(output, { recursive: true });
        await writeFile(
          join(output, "evidence.json"),
          JSON.stringify(evidence, null, 2),
        );
      }
    },
    15 * 60_000,
  );
});
