import { useEffect, useState } from "react";
import {
  ChevronDown,
  MessageSquareText,
  ShieldCheck,
  ShieldOff,
  SlidersHorizontal,
  TriangleAlert,
} from "lucide-react";
import {
  MOTD_MAX_LENGTH,
  type LocalServerSettings,
  type LocalServerView,
} from "launcher/shared/local-servers.ts";
import { Button } from "launcher/renderer/components/ui/button.tsx";
import { Input } from "launcher/renderer/components/ui/input.tsx";
import { Switch } from "launcher/renderer/components/ui/switch.tsx";
import { ServerListPreview } from "launcher/renderer/features/local-server/components/server-list-preview.tsx";
import { SettingTile } from "launcher/renderer/features/local-server/components/setting-tile.tsx";
import { errorText } from "launcher/renderer/i18n/notice-error.ts";
import { useLauncherIntl } from "launcher/renderer/i18n/use-launcher-intl.ts";
import type { InvokeUnlocked } from "launcher/renderer/types/launcher.ts";

/**
 * The `server.properties` keys the web panel never publishes, edited in the file itself: the panel
 * reads it on open and writes it on save, so a hand edit in Filesystem is the same value.
 */
export function LocalSettingsPanel({
  local,
  invokeUnlocked,
}: {
  local: LocalServerView;
  invokeUnlocked: InvokeUnlocked;
}) {
  const { t } = useLauncherIntl();
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState<LocalServerSettings | null>(null);
  const [draft, setDraft] = useState<LocalServerSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const locked = local.running || local.busy;

  // Paper rewrites the file on shutdown, so it is read again once the server has stopped.
  useEffect(() => {
    if (!open) return;
    let current = true;
    void invokeUnlocked({ kind: "localSettings", runtimeId: local.id })
      .then((result) => {
        if (!current) return;
        if (!result.ok || !result.settings)
          throw new Error(
            result.ok ? t("Settings.unavailable") : result.message,
          );
        setSaved(result.settings);
        setDraft(result.settings);
        setError(null);
      })
      .catch((failure: unknown) => {
        if (current) setError(errorText(failure, t, "Settings.unavailable"));
      });
    return () => {
      current = false;
    };
  }, [open, local.id, local.running, invokeUnlocked, t]);

  const dirty =
    !!saved &&
    !!draft &&
    (saved.onlineMode !== draft.onlineMode || saved.motd !== draft.motd);

  async function save() {
    if (!draft) return;
    setSaving(true);
    try {
      const result = await invokeUnlocked({
        kind: "updateLocalSettings",
        runtimeId: local.id,
        settings: draft,
      });
      if (!result.ok || !result.settings)
        throw new Error(result.ok ? t("Settings.saveFailed") : result.message);
      setSaved(result.settings);
      setDraft(result.settings);
      setError(null);
    } catch (failure) {
      setError(errorText(failure, t, "Settings.saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <details
      className="glass group rounded-[28px] sm:col-span-2"
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
      }}
    >
      <summary className="flex cursor-pointer list-none items-center justify-between gap-4 p-5 [&::-webkit-details-marker]:hidden">
        <span className="flex items-center gap-3">
          <SlidersHorizontal
            aria-hidden="true"
            className="size-4 text-primary"
          />
          <span className="text-sm font-medium uppercase tracking-wide text-muted-foreground">
            {t("Settings.title")}
          </span>
        </span>
        <ChevronDown
          aria-hidden="true"
          className="size-4 text-muted-foreground transition-transform duration-[var(--motion-fast)] group-open:rotate-180"
        />
      </summary>
      <div className="space-y-4 px-5 pb-5">
        {!draft ? (
          <p className="text-sm text-muted-foreground">
            {error ?? t("Settings.loading")}
          </p>
        ) : (
          <>
            <div className="grid gap-4 lg:grid-cols-2">
              <SettingTile
                icon={draft.onlineMode ? ShieldCheck : ShieldOff}
                warning={!draft.onlineMode}
                title={t("Settings.onlineMode")}
                subtitle={
                  draft.onlineMode
                    ? t("Settings.onlineModeOn")
                    : t("Settings.onlineModeOff")
                }
                control={
                  <Switch
                    size="lg"
                    aria-label={t("Settings.onlineMode")}
                    checked={draft.onlineMode}
                    disabled={locked || saving}
                    onCheckedChange={(onlineMode) => {
                      setDraft({ ...draft, onlineMode });
                    }}
                  />
                }
              >
                {draft.onlineMode ? (
                  <p className="text-sm text-muted-foreground">
                    {t("Settings.onlineModeOnBody")}
                  </p>
                ) : (
                  <p
                    role="note"
                    className="flex gap-3 rounded-2xl bg-status-warning/10 p-4 text-sm text-status-warning"
                  >
                    <TriangleAlert
                      aria-hidden="true"
                      className="mt-0.5 size-4 shrink-0"
                    />
                    <span>{t("Settings.onlineModeOffWarning")}</span>
                  </p>
                )}
              </SettingTile>
              <SettingTile
                icon={MessageSquareText}
                title={t("Settings.motd")}
                subtitle={t("Settings.motdSubtitle")}
                control={
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {draft.motd.length}/{MOTD_MAX_LENGTH}
                  </span>
                }
              >
                <Input
                  aria-label={t("Settings.motd")}
                  value={draft.motd}
                  maxLength={MOTD_MAX_LENGTH}
                  disabled={locked || saving}
                  onChange={(event) => {
                    setDraft({ ...draft, motd: event.currentTarget.value });
                  }}
                />
                <ServerListPreview
                  name={local.name}
                  motd={draft.motd}
                  label={t("Settings.preview")}
                />
              </SettingTile>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-muted-foreground">
                {locked
                  ? t("Settings.stopToEdit")
                  : dirty
                    ? t("Settings.unsaved")
                    : t("Settings.appliesNextStart")}
              </p>
              <Button
                disabled={!dirty || locked || saving}
                onClick={() => void save()}
              >
                {saving ? t("Settings.saving") : t("Settings.save")}
              </Button>
            </div>
            {error && (
              <p role="alert" className="text-sm text-status-warning">
                {error}
              </p>
            )}
          </>
        )}
      </div>
    </details>
  );
}
