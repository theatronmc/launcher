import { useState } from "react";
import { Globe, Plus } from "lucide-react";
import type { LauncherState } from "launcher/shared/ipc.ts";
import { Button } from "launcher/renderer/components/ui/button.tsx";
import { Dialog } from "launcher/renderer/components/ui/dialog.tsx";
import { SavedInstanceRow } from "launcher/renderer/features/instance/components/saved-instance-row.tsx";
import { activeProfile } from "launcher/renderer/features/instance/utils/instance-labels.ts";
import { useLauncherIntl } from "launcher/renderer/i18n/use-launcher-intl.ts";
import type { InvokeLocked } from "launcher/renderer/types/launcher.ts";

/** The rail's current instance, and the list to switch, add or remove one. */
export function InstanceSwitcher({
  state,
  busy,
  invokeLocked,
  onAdd,
}: {
  state: Pick<LauncherState, "profiles" | "activeProfileId">;
  busy: boolean;
  invokeLocked: InvokeLocked;
  onAdd: () => void;
}) {
  const { t } = useLauncherIntl();
  const [open, setOpen] = useState(false);
  const current = activeProfile(state);
  if (!current) return null;
  return (
    <>
      <button
        type="button"
        aria-label={t("Instance.switcher.open", { label: current.label })}
        title={current.panelOrigin}
        disabled={busy}
        onClick={() => {
          setOpen(true);
        }}
        className="flex w-full flex-col items-center gap-1 rounded-lg px-1 py-2 text-muted-foreground transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] hover:text-foreground"
      >
        <Globe aria-hidden className="size-6" />
        <span className="w-full truncate text-center text-[11px] leading-tight font-medium">
          {current.label}
        </span>
      </button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={t("Instance.switcher.title")}
        description={t("Instance.switcher.description")}
        closeLabel={t("Instance.switcher.close")}
      >
        <ul className="space-y-3">
          {state.profiles.map((profile) => (
            <SavedInstanceRow
              key={profile.id}
              profile={profile}
              active={profile.id === state.activeProfileId}
              busy={busy}
              invokeLocked={invokeLocked}
              onUsed={() => {
                setOpen(false);
              }}
            />
          ))}
        </ul>
        <Button
          type="button"
          variant="secondary"
          disabled={busy}
          onClick={() => {
            setOpen(false);
            onAdd();
          }}
        >
          <Plus aria-hidden />
          {t("Instance.switcher.add")}
        </Button>
      </Dialog>
    </>
  );
}
