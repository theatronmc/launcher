import { useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { AuthUser } from "launcher/shared/core/auth.ts";
import type { LauncherState } from "launcher/shared/ipc.ts";
import { isTenantAdmin } from "launcher/shared/tenant-role.ts";
import { errorText } from "launcher/renderer/i18n/notice-error.ts";
import ambientImage from "launcher/renderer/assets/minecraft-img.jpg";
import { WorkspaceColumn } from "launcher/renderer/components/workspace-column.tsx";
import { LanguagePicker } from "launcher/renderer/features/account/components/language-picker.tsx";
import {
  activeProfile,
  usable,
} from "launcher/renderer/features/instance/utils/instance-labels.ts";
import { FleetPage } from "launcher/renderer/features/fleet/components/fleet-page.tsx";
import { InstallationDock } from "launcher/renderer/features/local-server/components/installation-dock.tsx";
import { canReuse } from "launcher/shared/reusable-server.ts";
import { LocalCreateDialog } from "launcher/renderer/features/local-server/components/local-create-dialog.tsx";
import { LocalFilesystemPage } from "launcher/renderer/features/local-server/components/local-filesystem-page.tsx";
import { LocalOnlyPage } from "launcher/renderer/features/local-server/components/local-only-page.tsx";
import { LocalMigrationNotice } from "launcher/renderer/features/local-server/components/local-migration-notice.tsx";
import { LocalServerPage } from "launcher/renderer/features/local-server/components/local-server-page.tsx";
import { OtherLocalServers } from "launcher/renderer/features/local-server/components/other-local-servers.tsx";
import { BedrockPanel } from "launcher/renderer/features/sharing/components/bedrock-panel.tsx";
import { OnlineSharingPanel } from "launcher/renderer/features/sharing/components/online-sharing-panel.tsx";
import { FeedbackAlert } from "launcher/renderer/app/feedback-alert.tsx";
import { LauncherSidebar } from "launcher/renderer/app/launcher-sidebar.tsx";
import type { useLauncherController } from "launcher/renderer/app/use-launcher-controller.ts";
import { useSound } from "launcher/renderer/hooks/use-sound.ts";
import { useLauncherIntl } from "launcher/renderer/i18n/use-launcher-intl.ts";

type Controller = ReturnType<typeof useLauncherController>;

/**
 * The signed-in launcher: the rail, the fleet or one local server, and the activity dock. Without
 * a user it shows this computer's servers alone, with what works from their files.
 */
export function LauncherWorkspace({
  user,
  state,
  feedbackText,
  busy,
  refreshing,
  setMessage,
  navigation,
  navigate,
  invokeLocked,
  invokeUnlocked,
  openLocal,
  onAddInstance,
  onLeaveLocal,
}: Pick<
  Controller,
  | "busy"
  | "refreshing"
  | "setMessage"
  | "navigation"
  | "navigate"
  | "invokeLocked"
  | "invokeUnlocked"
  | "openLocal"
> & {
  /** Null while no account answers for the instance: local control only. */
  user: AuthUser | null;
  state: LauncherState;
  feedbackText: string | null;
  onAddInstance: () => void;
  /** Back to signing in or choosing an instance, from the servers shown without a user. */
  onLeaveLocal?: () => void;
}) {
  const { play } = useSound();
  const { t } = useLauncherIntl();
  const homeContentRef = useRef<HTMLDivElement>(null);
  const [dockHeight, setDockHeight] = useState(0);
  const [createOpen, setCreateOpen] = useState(false);

  function setCreate(open: boolean) {
    setCreateOpen(open);
    play(open ? "open" : "close");
  }

  const selectedLocal =
    navigation.page === "server"
      ? state.localServers.find((local) => local.id === navigation.runtimeId)
      : undefined;
  const localPage = navigation.page === "server" ? navigation.section : "home";

  /** Opens the server's `launcher-logs/` in Finder/Explorer, under the same checks as Filesystem. */
  function openServerLogs(runtimeId: string) {
    invokeUnlocked({
      kind: "revealLocalPath",
      runtimeId,
      path: "launcher-logs",
    }).then(
      (result) => {
        if (!result.ok) setMessage(result.message);
      },
      (error: unknown) => {
        setMessage(errorText(error, t, "Launcher.logsUnavailable"));
      },
    );
  }

  const localActivity = user
    ? state.localServers.filter(
        (local) =>
          !local.earlier &&
          (!local.complete ||
            local.busy ||
            local.phase === "failed" ||
            !state.servers.some((server) => server.id === local.serverId)),
      )
    : [];
  const earlier = state.localServers.filter((local) => local.earlier);
  const active = activeProfile(state);

  let content: ReactNode;
  if (!selectedLocal && !user) {
    content = (
      <LocalOnlyPage
        servers={state.localServers}
        elsewhere={state.localElsewhere}
        instanceLabel={active?.label ?? null}
        reason={
          active
            ? (active.message ??
              t("LocalGroups.signedOut", { origin: active.panelOrigin }))
            : t("LocalGroups.noInstance")
        }
        actionLabel={
          usable(active)
            ? t("LocalGroups.signIn")
            : t("LocalGroups.chooseInstance")
        }
        onAction={() => {
          onLeaveLocal?.();
        }}
        busy={busy}
        invokeLocked={invokeLocked}
        onOpen={openLocal}
      />
    );
  } else if (!selectedLocal) {
    content = (
      <>
        <FleetPage
          state={state}
          busy={busy}
          refreshing={refreshing}
          invokeLocked={invokeLocked}
          openLocal={openLocal}
          openCreate={() => {
            setCreate(true);
          }}
          footer={
            <LanguagePicker
              language={state.language}
              busy={busy}
              invokeLocked={invokeLocked}
            />
          }
        />
        <OtherLocalServers
          earlier={earlier}
          elsewhere={state.localElsewhere}
          busy={busy}
          invokeLocked={invokeLocked}
          onOpen={openLocal}
        />
      </>
    );
  } else if (localPage === "filesystem") {
    content = (
      <LocalFilesystemPage
        key={`${user?.id ?? "local"}:${selectedLocal.id}`}
        local={selectedLocal}
        invokeUnlocked={invokeUnlocked}
      />
    );
  } else {
    const server = selectedLocal.earlier
      ? undefined
      : state.servers.find((row) => row.id === selectedLocal.serverId);
    const instanceActions = !!user && !selectedLocal.earlier;
    content = (
      <LocalServerPage
        local={selectedLocal}
        server={server}
        lines={
          state.localConsole?.runtimeId === selectedLocal.id
            ? state.localConsole.lines
            : []
        }
        busy={busy}
        invokeLocked={invokeLocked}
        invokeUnlocked={invokeUnlocked}
        onLogs={() => {
          openServerLogs(selectedLocal.id);
        }}
        instanceActions={instanceActions}
        sharing={
          instanceActions && (
            <>
              <OnlineSharingPanel
                local={selectedLocal}
                offered={active?.onlineSharing ?? false}
                invokeUnlocked={invokeUnlocked}
              />
              <BedrockPanel
                local={selectedLocal}
                server={server}
                canEdit={isTenantAdmin(
                  state.tenants.find(
                    (tenant) => tenant.id === state.selectedTenantId,
                  ),
                )}
                offline={state.connection === "unavailable"}
                invokeLocked={invokeLocked}
              />
            </>
          )
        }
      />
    );
  }

  return (
    <div className="bg-background h-[100dvh] overflow-hidden">
      <div
        className="app-ambient"
        aria-hidden
        style={
          {
            "--app-ambient-image": `url(${JSON.stringify(ambientImage)})`,
          } as CSSProperties
        }
      />
      <LauncherSidebar
        state={state}
        onAddInstance={onAddInstance}
        email={user?.email ?? null}
        busy={busy}
        invokeLocked={invokeLocked}
        server={
          selectedLocal
            ? { name: selectedLocal.name, section: localPage }
            : undefined
        }
        onBack={() => {
          navigate({ page: "fleet" });
        }}
        onSection={(section) => {
          navigate((current) =>
            current.page === "server" ? { ...current, section } : current,
          );
        }}
        onOpenLogs={() => {
          if (selectedLocal) openServerLogs(selectedLocal.id);
        }}
      />
      <main className="relative z-10 ml-[116px] flex h-full flex-col overflow-hidden">
        <WorkspaceColumn>
          <div
            ref={homeContentRef}
            data-testid="launcher-home-content"
            className="space-y-6"
            style={
              {
                paddingBottom: dockHeight,
                "--workspace-bottom-inset": `${String(dockHeight)}px`,
              } as CSSProperties
            }
          >
            {createOpen && state.localOptions && (
              <LocalCreateDialog
                key={JSON.stringify([
                  state.activeProfileId,
                  state.selectedTenantId,
                ])}
                existing={state.servers.filter(
                  (server) =>
                    canReuse(server) &&
                    !state.localServers.some(
                      (row) => row.serverId === server.id,
                    ),
                )}
                options={state.localOptions}
                commandBusy={busy}
                close={() => {
                  setCreate(false);
                }}
                invokeLocked={invokeLocked}
              />
            )}
            {feedbackText && <FeedbackAlert text={feedbackText} />}
            {state.localNotice && (
              <LocalMigrationNotice
                notice={state.localNotice}
                busy={busy}
                invokeLocked={invokeLocked}
              />
            )}
            {state.localRecoveryWarning && (
              <p
                role="alert"
                className="rounded-[28px] bg-surface-raised p-4 text-sm text-status-warning"
              >
                {state.localRecoveryWarning}
              </p>
            )}
            {state.connection === "unavailable" && (
              <p role="status" className="text-sm text-status-warning">
                {t("Launcher.unreachable")}
              </p>
            )}
            {content}
          </div>
        </WorkspaceColumn>
        <InstallationDock
          contentRef={homeContentRef}
          servers={localActivity}
          onConsole={openLocal}
          onLogs={openServerLogs}
          commandBusy={busy}
          invokeLocked={invokeLocked}
          onHeightChange={setDockHeight}
        />
      </main>
    </div>
  );
}
