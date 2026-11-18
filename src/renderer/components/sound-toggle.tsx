import { Volume2, VolumeX } from "lucide-react";
import { useLauncherIntl } from "launcher/renderer/i18n/use-launcher-intl.ts";
import { useSound } from "launcher/renderer/hooks/use-sound.ts";
import { cn } from "launcher/renderer/lib/cn.ts";

/** Hidden when WebAudio is missing: a toggle that cannot change anything only misleads. */
export function SoundToggle() {
  const { t } = useLauncherIntl();
  const { enabled, setEnabled, supported, play } = useSound();
  if (!supported) return null;

  return (
    <button
      type="button"
      data-sound-toggle
      aria-pressed={enabled}
      aria-label={enabled ? t("Rail.soundsOn") : t("Rail.soundsOff")}
      title={enabled ? t("Rail.soundsOnTitle") : t("Rail.soundsOffTitle")}
      onClick={() => {
        setEnabled(!enabled);
      }}
      onPointerEnter={() => {
        play("hover");
      }}
      className={cn(
        "flex size-13 shrink-0 items-center justify-center rounded-md",
        "transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)]",
        enabled
          ? "text-primary"
          : "text-muted-foreground hover:text-foreground",
      )}
    >
      {enabled ? (
        <Volume2 className="size-[26px]" aria-hidden />
      ) : (
        <VolumeX className="size-[26px]" aria-hidden />
      )}
    </button>
  );
}
