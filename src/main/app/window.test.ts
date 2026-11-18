import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Session, WebContents } from "electron";
import launcherPackage from "launcher-package" with { type: "json" };
import {
  isTrustedSender,
  permissionGranted,
  restrictNavigation,
  windowOptions,
} from "launcher/main/app/window.ts";

const rendererUrl = "file:///app/dist/renderer/index.html";
const mainFrame = { url: rendererUrl };
const contents = { mainFrame } as unknown as WebContents;
const window = { webContents: contents };

describe("the window's options", () => {
  const options = windowOptions(
    "/app/dist/main/preload.cjs",
    {} as unknown as Session,
  );

  test("run the renderer sandboxed, isolated and without Node", () => {
    expect(options.webPreferences).toMatchObject({
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      preload: "/app/dist/main/preload.cjs",
    });
  });

  test("do not relax any other web preference", () => {
    expect(Object.keys(options.webPreferences ?? {}).sort()).toEqual([
      "contextIsolation",
      "nodeIntegration",
      "preload",
      "sandbox",
      "session",
    ]);
  });
});

describe("the IPC sender check", () => {
  test("accepts the launcher's page in the window's top frame", () => {
    const event = { sender: contents, senderFrame: mainFrame };
    expect(isTrustedSender(event, window, rendererUrl)).toBe(true);
  });

  test("refuses another web contents", () => {
    const event = {
      sender: {} as unknown as WebContents,
      senderFrame: mainFrame,
    };
    expect(isTrustedSender(event, window, rendererUrl)).toBe(false);
  });

  test("refuses a sub-frame of the page", () => {
    const event = { sender: contents, senderFrame: { url: rendererUrl } };
    expect(isTrustedSender(event, window, rendererUrl)).toBe(false);
  });

  test("refuses a page that is not the launcher's", () => {
    const frame = { url: "https://example.org/" };
    const other = {
      webContents: { mainFrame: frame } as unknown as WebContents,
    };
    const event = { sender: other.webContents, senderFrame: frame };
    expect(isTrustedSender(event, other, rendererUrl)).toBe(false);
  });

  test("refuses everything without a window or a frame", () => {
    expect(
      isTrustedSender(
        { sender: contents, senderFrame: mainFrame },
        null,
        rendererUrl,
      ),
    ).toBe(false);
    expect(
      isTrustedSender(
        { sender: contents, senderFrame: null },
        window,
        rendererUrl,
      ),
    ).toBe(false);
  });
});

describe("navigation", () => {
  test("never opens windows, navigates away or attaches webviews", () => {
    let openHandler: (() => { action: string }) | undefined;
    const handlers = new Map<
      string,
      (event: { preventDefault(): void }) => void
    >();
    restrictNavigation({
      setWindowOpenHandler: (handler: () => { action: string }) => {
        openHandler = handler;
      },
      on: (
        name: string,
        handler: (event: { preventDefault(): void }) => void,
      ) => {
        handlers.set(name, handler);
      },
    } as unknown as WebContents);

    expect(openHandler?.()).toEqual({ action: "deny" });
    for (const name of ["will-navigate", "will-attach-webview"]) {
      let prevented = false;
      handlers.get(name)?.({
        preventDefault: () => {
          prevented = true;
        },
      });
      expect(prevented).toBe(true);
    }
  });

  test("grants only copying to the clipboard", () => {
    expect(permissionGranted("clipboard-sanitized-write")).toBe(true);
    for (const permission of [
      "clipboard-read",
      "media",
      "geolocation",
      "notifications",
      "openExternal",
    ])
      expect(permissionGranted(permission)).toBe(false);
  });
});

describe("the packaged application's fuses", () => {
  const { electronFuses } = launcherPackage.build;

  test("keep Node's debugging and option switches off and the app inside its asar", () => {
    expect(electronFuses).toMatchObject({
      enableNodeOptionsEnvironmentVariable: false,
      enableNodeCliInspectArguments: false,
      enableCookieEncryption: true,
      enableEmbeddedAsarIntegrityValidation: true,
      onlyLoadAppFromAsar: true,
    });
  });

  test("leave runAsNode on, which the Paper supervisor runs under", () => {
    expect(electronFuses.runAsNode).toBe(true);
  });
});

describe("the renderer page", () => {
  const page = join(import.meta.dir, "../../renderer/index.html");

  test.skipIf(!existsSync(page))(
    "carries a Content-Security-Policy that allows no remote content",
    () => {
      const policy =
        /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(
          readFileSync(page, "utf8"),
        )?.[1];
      expect(policy).toBeDefined();
      expect(policy).toContain("default-src 'none'");
      expect(policy).toContain("script-src 'self'");
      expect(policy).toContain("connect-src 'none'");
      expect(policy).toContain("object-src 'none'");
      expect(policy).toContain("frame-src 'none'");
      expect(policy).not.toContain("unsafe-eval");
    },
  );
});
