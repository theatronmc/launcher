import { useState, type ReactNode } from "react";
import { ArrowLeft, LoaderCircleIcon } from "lucide-react";
import type { InstanceSummary, LauncherState } from "launcher/shared/ipc.ts";
import wordmark from "launcher/renderer/assets/theatron-wordmark.webp";
import { Button } from "launcher/renderer/components/ui/button.tsx";
import { Input } from "launcher/renderer/components/ui/input.tsx";
import { InstanceSummaryCard } from "launcher/renderer/features/instance/components/instance-summary-card.tsx";
import { SavedInstanceRow } from "launcher/renderer/features/instance/components/saved-instance-row.tsx";
import { useLauncherIntl } from "launcher/renderer/i18n/use-launcher-intl.ts";
import type { InvokeLocked } from "launcher/renderer/types/launcher.ts";

/**
 * Choosing the Theatron instance: an address is checked and its destination shown before
 * anything is saved or any sign-in starts. Saved instances can be picked or removed here too.
 */
export function ConnectInstancePage({
  state,
  busy,
  feedback,
  invokeLocked,
  onBack,
  onConnected,
}: {
  state: Pick<
    LauncherState,
    "profiles" | "activeProfileId" | "defaultInstance" | "profilesWarning"
  >;
  busy: boolean;
  feedback: ReactNode;
  invokeLocked: InvokeLocked;
  /** Back to the active instance, when there is one to go back to. */
  onBack?: () => void;
  onConnected: () => void;
}) {
  const { t } = useLauncherIntl();
  const [address, setAddress] = useState(state.defaultInstance ?? "");
  const [checked, setChecked] = useState<{
    address: string;
    summary: InstanceSummary;
  } | null>(null);
  const summary = checked?.address === address.trim() ? checked.summary : null;

  async function check() {
    const entered = address.trim();
    setChecked(null);
    const result = await invokeLocked({
      kind: "discoverInstance",
      address: entered,
    });
    if (result?.ok && result.instance)
      setChecked({ address: entered, summary: result.instance });
  }

  async function connect() {
    const result = await invokeLocked({
      kind: "addProfile",
      address: address.trim(),
    });
    if (result?.ok) onConnected();
  }

  return (
    <main className="min-h-screen grid lg:grid-cols-2">
      <section className="hidden lg:grid grid-rows-[auto_1fr] bg-surface px-14 py-12">
        <img src={wordmark} alt="Theatron" className="w-48" />
        <div className="space-y-6 max-w-md self-center">
          <span className="text-primary text-sm font-medium">
            THEATRON LAUNCHER
          </span>
          <h1 className="text-5xl font-semibold tracking-tight leading-tight">
            {t("Instance.connect.headline")}
          </h1>
          <p className="text-muted-foreground text-lg leading-relaxed">
            {t("Instance.connect.subline")}
          </p>
        </div>
      </section>
      <section className="flex flex-col justify-center px-10 py-12 lg:px-20">
        <div className="w-full max-w-md mx-auto">
          <img src={wordmark} alt="Theatron" className="w-40 mb-12 lg:hidden" />
          {onBack && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="mb-6 -ml-3"
              disabled={busy}
              onClick={onBack}
            >
              <ArrowLeft aria-hidden />
              {t("Instance.connect.back")}
            </Button>
          )}
          <span className="text-primary text-xs font-medium tracking-[0.2em]">
            {t("Instance.connect.eyebrow")}
          </span>
          <h2 className="mt-3 text-4xl font-semibold tracking-tight">
            {t("Instance.connect.title")}
          </h2>
          <p className="mt-3 text-muted-foreground leading-relaxed">
            {t("Instance.connect.body")}
          </p>

          {state.profilesWarning && (
            <p
              role="alert"
              className="mt-6 rounded-[28px] bg-surface-raised p-4 text-sm text-status-warning"
            >
              {state.profilesWarning}
            </p>
          )}
          {feedback && <div className="mt-6">{feedback}</div>}

          <form
            className="mt-8 space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (address.trim()) void check();
            }}
          >
            <label htmlFor="instance-address" className="text-sm font-medium">
              {t("Instance.connect.addressLabel")}
            </label>
            <Input
              id="instance-address"
              type="text"
              inputMode="url"
              autoComplete="url"
              spellCheck={false}
              placeholder={t("Instance.connect.addressPlaceholder")}
              value={address}
              disabled={busy}
              onChange={(event) => {
                setAddress(event.target.value);
              }}
            />
            {!summary && (
              <Button
                type="submit"
                size="lg"
                className="w-full gap-2 text-base"
                disabled={busy || !address.trim()}
              >
                {busy && (
                  <LoaderCircleIcon
                    aria-hidden
                    className="size-4 animate-spin"
                  />
                )}
                {busy
                  ? t("Instance.connect.checking")
                  : t("Instance.connect.check")}
              </Button>
            )}
          </form>

          {summary && (
            <div className="mt-6 space-y-4">
              <InstanceSummaryCard summary={summary} />
              <Button
                type="button"
                size="lg"
                className="w-full text-base"
                disabled={busy}
                onClick={() => void connect()}
              >
                {t("Instance.connect.continue")}
              </Button>
            </div>
          )}

          {state.profiles.length > 0 && (
            <section className="mt-10 border-t border-border pt-8">
              <h3 className="text-sm font-medium text-muted-foreground">
                {t("Instance.connect.saved")}
              </h3>
              <ul className="mt-4 space-y-3">
                {state.profiles.map((profile) => (
                  <SavedInstanceRow
                    key={profile.id}
                    profile={profile}
                    active={profile.id === state.activeProfileId}
                    busy={busy}
                    invokeLocked={invokeLocked}
                    onUsed={onConnected}
                  />
                ))}
              </ul>
            </section>
          )}
        </div>
      </section>
    </main>
  );
}
