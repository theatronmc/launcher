import { Check, Copy } from "lucide-react";
import { Button } from "launcher/renderer/components/ui/button.tsx";
import { useCopyToClipboard } from "launcher/renderer/hooks/use-copy-to-clipboard.ts";
import { useLauncherIntl } from "launcher/renderer/i18n/use-launcher-intl.ts";

/** One address to paste into Minecraft, with its copy button. */
export function AddressRow({
  edition,
  value,
}: {
  edition: "Java" | "Bedrock";
  value: string;
}) {
  const { t } = useLauncherIntl();
  const { copied, copy } = useCopyToClipboard();
  const label =
    edition === "Java"
      ? t("Sharing.publicAddress")
      : t("Sharing.publicAddressBedrock");

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-background/60 p-4">
      <div className="min-w-0">
        <p className="text-xs text-muted-foreground">{edition}</p>
        <span aria-label={label} className="break-all font-mono text-base">
          {value}
        </span>
      </div>
      <Button
        size="sm"
        variant="secondary"
        aria-label={t("Sharing.copyAria", { label: label.toLowerCase() })}
        onClick={() => void copy(value)}
      >
        {copied ? (
          <Check aria-hidden="true" className="size-4" />
        ) : (
          <Copy aria-hidden="true" className="size-4" />
        )}
        {copied ? t("Sharing.copied") : t("Sharing.copy")}
      </Button>
    </div>
  );
}
