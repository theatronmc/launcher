import wordmark from "launcher/renderer/assets/theatron-wordmark.webp";
import { useLauncherIntl } from "launcher/renderer/i18n/use-launcher-intl.ts";

/** The wide-screen brand column beside the sign-in and connect forms. */
export function BrandHero({
  headline,
  subline,
}: {
  headline: string;
  subline: string;
}) {
  const { t } = useLauncherIntl();
  return (
    <section className="hidden lg:grid grid-rows-[auto_1fr] bg-surface px-14 py-12">
      <img src={wordmark} alt="Theatron" className="w-48" />
      <div className="space-y-6 max-w-md self-center">
        <span className="text-primary text-sm font-medium">
          {t("Launcher.brand")}
        </span>
        <h1 className="text-5xl font-semibold tracking-tight leading-tight">
          {headline}
        </h1>
        <p className="text-muted-foreground text-lg leading-relaxed">
          {subline}
        </p>
      </div>
    </section>
  );
}
