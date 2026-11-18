import type { ReactNode } from "react";
import type { InstanceProfileView } from "launcher/shared/ipc.ts";
import { ExternalLinkIcon, LoaderCircleIcon } from "lucide-react";
import wordmark from "launcher/renderer/assets/theatron-wordmark.webp";
import { Button } from "launcher/renderer/components/ui/button.tsx";
import { useLauncherIntl } from "launcher/renderer/i18n/use-launcher-intl.ts";
import type { InvokeLocked } from "launcher/renderer/types/launcher.ts";

/** What happens after the click, so the browser opening is expected rather than surprising. */
const STEPS = [
  { title: "Login.step1Title", body: "Login.step1Body" },
  { title: "Login.step2Title", body: "Login.step2Body" },
  { title: "Login.step3Title", body: "Login.step3Body" },
] as const;

/**
 * The only way in is the web sign-in page in the system browser: it carries the checks a desktop
 * form cannot, and hands the launcher a one-time code on its loopback.
 */
export function LoginPage({
  instance,
  onSwitchInstance,
  busy,
  oauthPending,
  feedback,
  message,
  invokeLocked,
  onCancel,
}: {
  /** Where the browser will sign in; null until the first state arrives. */
  instance: InstanceProfileView | null;
  onSwitchInstance: () => void;
  busy: boolean;
  oauthPending: boolean;
  feedback: ReactNode;
  message: string | null;
  invokeLocked: InvokeLocked;
  onCancel: () => void;
}) {
  const { t } = useLauncherIntl();
  return (
    <main className="min-h-screen grid lg:grid-cols-2">
      <section className="hidden lg:grid grid-rows-[auto_1fr] bg-surface px-14 py-12">
        <img src={wordmark} alt="Theatron" className="w-48" />
        <div className="space-y-6 max-w-md self-center">
          <span className="text-primary text-sm font-medium">
            THEATRON LAUNCHER
          </span>
          <h1 className="text-5xl font-semibold tracking-tight leading-tight">
            {t("Login.headline")}
          </h1>
          <p className="text-muted-foreground text-lg leading-relaxed">
            {t("Login.subline")}
          </p>
        </div>
      </section>
      <section className="flex flex-col justify-center px-10 py-12 lg:px-20">
        <div className="w-full max-w-md mx-auto">
          <img src={wordmark} alt="Theatron" className="w-40 mb-12 lg:hidden" />
          <span className="text-primary text-xs font-medium tracking-[0.2em]">
            {t("Login.eyebrow")}
          </span>
          <h2 className="mt-3 text-4xl font-semibold tracking-tight">
            {t("Login.welcomeBack")}
          </h2>
          <p className="mt-3 text-muted-foreground leading-relaxed">
            {t("Login.browserNotice")}
          </p>
          {instance && (
            <div className="mt-6 flex items-center justify-between gap-3 rounded-[20px] bg-surface px-4 py-3">
              <p
                className="min-w-0 truncate text-sm"
                title={instance.panelOrigin}
              >
                {t("Instance.destination", { origin: instance.panelOrigin })}
              </p>
              <Button
                type="button"
                variant="link"
                size="sm"
                className="px-0"
                disabled={busy || oauthPending}
                onClick={onSwitchInstance}
              >
                {t("Instance.switch")}
              </Button>
            </div>
          )}

          {feedback && <div className="mt-6">{feedback}</div>}

          {oauthPending ? (
            <div role="status" className="mt-8 rounded-[28px] bg-surface p-6">
              <div className="flex items-center gap-3">
                <LoaderCircleIcon
                  aria-hidden
                  className="size-5 shrink-0 animate-spin text-primary"
                />
                <p className="font-medium">{t("Login.waitingTitle")}</p>
              </div>
              <p className="mt-2 text-sm text-muted-foreground leading-relaxed">
                {t("Login.waitingBody")}
              </p>
              <Button
                type="button"
                variant="secondary"
                className="mt-5 w-full"
                onClick={onCancel}
              >
                {t("Login.cancel")}
              </Button>
            </div>
          ) : (
            <>
              <Button
                type="button"
                size="lg"
                className="mt-8 w-full gap-2 text-base"
                disabled={busy}
                onClick={() => void invokeLocked({ kind: "loginBrowser" })}
              >
                {busy ? (
                  <LoaderCircleIcon
                    aria-hidden
                    className="size-4 animate-spin"
                  />
                ) : (
                  <ExternalLinkIcon aria-hidden className="size-4" />
                )}
                {busy ? t("Login.connecting") : t("Login.signIn")}
              </Button>
              <ol className="mt-10 space-y-5 border-t border-border pt-8">
                {STEPS.map((step, index) => (
                  <li key={step.title} className="flex gap-4">
                    <span
                      aria-hidden
                      className="flex size-7 shrink-0 items-center justify-center rounded-full border border-border text-xs font-medium text-muted-foreground"
                    >
                      {index + 1}
                    </span>
                    <div>
                      <p className="text-sm font-medium">{t(step.title)}</p>
                      <p className="mt-0.5 text-sm text-muted-foreground leading-relaxed">
                        {t(step.body)}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            </>
          )}

          {message && (
            <Button
              type="button"
              variant="outline"
              className="mt-6 w-full"
              disabled={busy}
              onClick={() => void invokeLocked({ kind: "state" })}
            >
              {t("Login.retry")}
            </Button>
          )}
        </div>
      </section>
    </main>
  );
}
