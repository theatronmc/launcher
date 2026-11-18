import { ArrowLeft, FileText, Folder, LogOut, Server } from "lucide-react";
import mark from "launcher/renderer/assets/theatron-mark.png";
import { BrandMark } from "launcher/renderer/components/brand-mark.tsx";
import { RailItem } from "launcher/renderer/components/rail-item.tsx";
import { SoundToggle } from "launcher/renderer/components/sound-toggle.tsx";
import type { LauncherState } from "launcher/shared/ipc.ts";
import { InstanceSwitcher } from "launcher/renderer/features/instance/components/instance-switcher.tsx";
import { useLauncherIntl } from "launcher/renderer/i18n/use-launcher-intl.ts";
import type { InvokeLocked } from "launcher/renderer/types/launcher.ts";

type ServerSection = "home" | "filesystem";

const RAIL_BUTTON =
  "text-muted-foreground hover:text-foreground transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)]";

export function LauncherSidebar({
  state,
  onAddInstance,
  email,
  busy,
  invokeLocked,
  server,
  onBack,
  onSection,
  onOpenLogs,
}: {
  state: Pick<LauncherState, "profiles" | "activeProfileId">;
  onAddInstance: () => void;
  /** The signed-in account; null shows no account controls. */
  email: string | null;
  busy: boolean;
  invokeLocked: InvokeLocked;
  /** The local server being managed, or undefined on the fleet page. */
  server: { name: string; section: ServerSection } | undefined;
  onBack: () => void;
  onSection: (section: ServerSection) => void;
  onOpenLogs: () => void;
}) {
  const { t } = useLauncherIntl();
  return (
    <aside
      aria-label={t("Rail.mainNavigation")}
      className="glass fixed top-0 left-0 z-40 flex h-[100dvh] w-[116px] flex-col items-center"
    >
      {server ? (
        <button
          type="button"
          aria-label={t("Rail.backToServers")}
          title={t("Rail.backToServers")}
          onClick={onBack}
          className={`flex h-[116px] w-full shrink-0 items-center justify-center ${RAIL_BUTTON}`}
        >
          <ArrowLeft className="size-7" aria-hidden />
        </button>
      ) : (
        <button
          type="button"
          aria-label="Theatron"
          disabled={busy}
          onClick={() => void invokeLocked({ kind: "state" })}
          className="flex h-[116px] shrink-0 items-center justify-center"
        >
          <BrandMark src={mark} size={40} />
        </button>
      )}
      <nav className="flex flex-1 flex-col items-center gap-1 overflow-y-auto px-2.5 py-2.5">
        {server ? (
          <>
            <RailItem
              icon={Server}
              label={t("Rail.home")}
              active={server.section === "home"}
              title={server.name}
              onClick={() => {
                onSection("home");
              }}
            />
            <RailItem
              icon={Folder}
              label={t("Rail.filesystem")}
              active={server.section === "filesystem"}
              onClick={() => {
                onSection("filesystem");
              }}
            />
            <RailItem
              icon={FileText}
              label={t("Rail.log")}
              active={false}
              title={t("Rail.openLogsFolder")}
              onClick={onOpenLogs}
            />
          </>
        ) : (
          <RailItem
            icon={Server}
            label={t("Rail.servers")}
            active
            onClick={onBack}
          />
        )}
      </nav>
      <div className="flex shrink-0 flex-col items-center gap-2 px-2.5 py-3.5">
        <div className="bg-border h-px w-12 shrink-0" aria-hidden />
        <InstanceSwitcher
          state={state}
          busy={busy}
          invokeLocked={invokeLocked}
          onAdd={onAddInstance}
        />
        <SoundToggle />
        {email !== null && (
          <>
            <button
              type="button"
              aria-label={t("Rail.accountSettings")}
              disabled={busy}
              title={email}
              onClick={() =>
                void invokeLocked({ kind: "openWebsite", page: "account" })
              }
              className="relative rounded-full outline-none transition-[box-shadow,transform] duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:scale-105"
            >
              <span className="bg-surface-raised text-muted-foreground relative flex size-13 shrink-0 items-center justify-center overflow-hidden rounded-full text-base font-semibold uppercase">
                {email.slice(0, 1)}
              </span>
            </button>
            <button
              type="button"
              aria-label={t("Rail.signOut")}
              title={t("Rail.signOut")}
              disabled={busy}
              onClick={() => void invokeLocked({ kind: "logout" })}
              className={`flex size-13 items-center justify-center rounded-md ${RAIL_BUTTON}`}
            >
              <LogOut className="size-6" />
            </button>
          </>
        )}
      </div>
    </aside>
  );
}
