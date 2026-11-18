import { Check, Copy, type LucideIcon } from "lucide-react";
import { Button } from "launcher/renderer/components/ui/button.tsx";
import { useCopyToClipboard } from "launcher/renderer/hooks/use-copy-to-clipboard.ts";
import { useLauncherIntl } from "launcher/renderer/i18n/use-launcher-intl.ts";
import { cn } from "launcher/renderer/lib/cn.ts";

/** Each address's colour: a tinted tile, its icon in a chip of the same hue. */
const TONES = {
  java: { tile: "bg-primary/[0.07]", chip: "bg-primary/15 text-primary" },
  bedrock: { tile: "bg-primary/[0.07]", chip: "bg-primary/15 text-primary" },
  port: { tile: "bg-surface-raised", chip: "bg-surface text-muted-foreground" },
} as const;

export function AddressTile({
  icon: Icon,
  tone,
  label,
  copyLabel,
  value,
}: {
  icon: LucideIcon;
  tone: keyof typeof TONES;
  label: string;
  copyLabel: string;
  value: string | null;
}) {
  const { t } = useLauncherIntl();
  const { copied, copy } = useCopyToClipboard();

  return (
    <div
      className={cn(
        "relative flex min-w-0 items-center gap-3 rounded-2xl p-4 pr-12",
        TONES[tone].tile,
      )}
    >
      <span
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-full",
          TONES[tone].chip,
        )}
      >
        <Icon aria-hidden className="size-4" />
      </span>
      <div className="min-w-0">
        <p className="text-foreground/60 text-[11px] tracking-[0.14em] uppercase">
          {label}
        </p>
        <p
          className="mt-0.5 truncate font-mono text-base font-semibold"
          title={value ?? undefined}
        >
          {value ?? "—"}
        </p>
      </div>
      {value ? (
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={copyLabel}
          title={copied ? t("Address.copied") : t("Address.copy")}
          className="text-muted-foreground hover:text-foreground absolute top-2 right-2"
          onClick={() => void copy(value)}
        >
          {copied ? (
            <Check aria-hidden className="text-primary" />
          ) : (
            <Copy aria-hidden />
          )}
        </Button>
      ) : null}
    </div>
  );
}
