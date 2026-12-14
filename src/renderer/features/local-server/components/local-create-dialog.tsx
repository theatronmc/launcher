import { useState } from "react";
import type { LocalOptions } from "launcher/shared/local-servers.ts";
import { Button } from "launcher/renderer/components/ui/button.tsx";
import { Checkbox } from "launcher/renderer/components/ui/checkbox.tsx";
import { Dialog } from "launcher/renderer/components/ui/dialog.tsx";
import { Input } from "launcher/renderer/components/ui/input.tsx";
import { Select } from "launcher/renderer/components/ui/select.tsx";
import {
  MIN_RAM_MB,
  RAM_STEP_MB,
  RamField,
} from "launcher/renderer/features/local-server/components/ram-field.tsx";
import { useLauncherIntl } from "launcher/renderer/i18n/use-launcher-intl.ts";
import type { InvokeLocked } from "launcher/renderer/types/launcher.ts";

export function LocalCreateDialog({
  options,
  existing,
  commandBusy,
  close,
  invokeLocked,
}: {
  options: LocalOptions;
  existing: { id: string; name: string }[];
  commandBusy: boolean;
  close: () => void;
  invokeLocked: InvokeLocked;
}) {
  const { t, rich } = useLauncherIntl();
  // One id per dialog, so a retried submit cannot create a second server.
  const [requestId] = useState(() => crypto.randomUUID());
  const [choice, choose] = useState("new");
  const server = existing.find((row) => row.id === choice);
  const [name, setName] = useState("");
  const [ramMb, setRamMb] = useState(options.recommendedRamMb);
  const [targetId, setTargetId] = useState(
    options.targets.find((target) => target.recommended)?.id ??
      options.targets.at(0)?.id ??
      "",
  );
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const blocked = busy || commandBusy;
  const validRam =
    Number.isInteger(ramMb) &&
    ramMb >= MIN_RAM_MB &&
    ramMb <= options.maxRamMb &&
    ramMb % RAM_STEP_MB === 0;

  async function submit() {
    if (
      !accepted ||
      !validRam ||
      !options.targets.some((target) => target.id === targetId) ||
      blocked
    )
      return;
    if (choice !== "new" && !server) return;
    if (!server && name.trim().length < 2) {
      setError(t("CreateDialog.nameTooShort"));
      return;
    }
    setBusy(true);
    setError(null);
    const result = await invokeLocked({
      kind: "createLocal",
      input: {
        requestId,
        name: server?.name ?? name.trim(),
        ...(server ? { serverId: server.id } : {}),
        ramMb,
        targetId,
        eulaAccepted: true,
      },
    });
    setBusy(false);
    if (result?.ok) close();
    else setError(result ? result.message : t("CreateDialog.waitAndRetry"));
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
      className="sm:max-w-xl"
      showCloseButton={!busy}
      closeLabel={t("Shared.close")}
      title={t("CreateDialog.title")}
      description={t("CreateDialog.description")}
    >
      <form
        className="space-y-5"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {error && (
          <p role="alert" className="text-sm text-status-warning">
            {error}
          </p>
        )}
        {(existing.length > 0 || choice !== "new") && (
          <div className="space-y-2">
            <label htmlFor="local-existing">
              {t("CreateDialog.destination")}
            </label>
            <Select
              id="local-existing"
              className="w-full"
              value={choice}
              onValueChange={choose}
              disabled={blocked}
              placeholder={t("CreateDialog.destination")}
              options={[
                { value: "new", label: t("CreateDialog.newServer") },
                ...existing.map((row) => ({ value: row.id, label: row.name })),
              ]}
            />
          </div>
        )}
        {choice === "new" && (
          <div className="space-y-2">
            <label htmlFor="local-name" className="text-sm font-medium">
              {t("CreateDialog.nameLabel")}
            </label>
            <Input
              id="local-name"
              placeholder={t("CreateDialog.namePlaceholder")}
              value={name}
              onChange={(event) => {
                setName(event.target.value);
              }}
              minLength={2}
              maxLength={120}
              required
              disabled={blocked}
            />
          </div>
        )}
        <div className="space-y-2">
          <label htmlFor="local-target" className="text-sm font-medium">
            {t("CreateDialog.versionLabel")}
          </label>
          <Select
            id="local-target"
            className="w-full"
            value={targetId}
            onValueChange={setTargetId}
            disabled={blocked || !options.targets.length}
            placeholder={t("CreateDialog.noVersionPlaceholder")}
            options={options.targets.map((target) => ({
              value: target.id,
              label: target.recommended
                ? `${target.minecraftVersion} · ${t("CreateDialog.recommended")}`
                : target.minecraftVersion,
            }))}
          />
          {!options.targets.length && (
            <p className="text-xs text-muted-foreground">
              {t("CreateDialog.noVersionHint")}
            </p>
          )}
        </div>
        <RamField
          options={options}
          ramMb={ramMb}
          onChange={setRamMb}
          disabled={blocked}
        />
        <div className="flex items-center gap-2 text-sm">
          <Checkbox
            id="local-eula"
            aria-label={t("CreateDialog.eulaAria")}
            checked={accepted}
            onChange={(event) => {
              setAccepted(event.target.checked);
            }}
            disabled={blocked}
            required
            className="accent-primary"
          />
          <label htmlFor="local-eula">
            {rich("CreateDialog.eula", {
              eula: (chunks) => (
                <button
                  type="button"
                  className="text-primary hover:underline disabled:opacity-50"
                  disabled={blocked}
                  onClick={() =>
                    void invokeLocked({ kind: "openWebsite", page: "eula" })
                  }
                >
                  {chunks}
                </button>
              ),
            })}
          </label>
        </div>
        <div className="flex flex-col-reverse items-center gap-2 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variant="ghost"
            disabled={blocked}
            onClick={close}
          >
            {t("CreateDialog.cancel")}
          </Button>
          <Button
            type="submit"
            disabled={
              blocked ||
              !accepted ||
              !targetId ||
              !validRam ||
              (choice !== "new" && !server)
            }
          >
            {busy ? t("CreateDialog.preparing") : t("CreateDialog.create")}
          </Button>
        </div>
        <div className="pt-1 text-center">
          <Button
            type="button"
            variant="link"
            size="sm"
            disabled={blocked}
            onClick={() =>
              void invokeLocked({ kind: "openWebsite", page: "servers" })
            }
          >
            {t("CreateDialog.linkExisting")}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
