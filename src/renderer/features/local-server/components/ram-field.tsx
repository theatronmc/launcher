import type { LocalOptions } from "launcher/shared/local-servers.ts";
import { Input } from "launcher/renderer/components/ui/input.tsx";
import { RangeSlider } from "launcher/renderer/components/ui/range-slider.tsx";
import { useLauncherIntl } from "launcher/renderer/i18n/use-launcher-intl.ts";

export const MIN_RAM_MB = 1024;
export const RAM_STEP_MB = 256;

/** The RAM slider and its number input, with what is recommended, allowed and already assigned. */
export function RamField({
  options,
  ramMb,
  onChange,
  disabled,
}: {
  options: LocalOptions;
  ramMb: number;
  onChange: (ramMb: number) => void;
  disabled: boolean;
}) {
  const { t, locale } = useLauncherIntl();
  const gb = (mb: number) =>
    new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(
      mb / 1024,
    );
  return (
    <div className="space-y-3 rounded-[28px] bg-surface-raised/50 p-4">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor="local-ram" className="text-sm font-medium">
          {t("CreateDialog.ramLabel")}
        </label>
        <span className="text-xs text-muted-foreground">
          {t("CreateDialog.ramRecommended", {
            gb: gb(options.recommendedRamMb),
          })}
        </span>
      </div>
      <div className="flex items-center gap-4">
        <RangeSlider
          aria-label={t("CreateDialog.ramSlider")}
          min={MIN_RAM_MB}
          max={Math.max(MIN_RAM_MB, options.maxRamMb)}
          step={RAM_STEP_MB}
          value={Math.max(MIN_RAM_MB, ramMb)}
          onChange={(event) => {
            onChange(Number(event.target.value));
          }}
          disabled={disabled || options.maxRamMb < MIN_RAM_MB}
        />
        <div className="relative w-28 shrink-0">
          <Input
            id="local-ram"
            aria-describedby="local-ram-limit"
            type="number"
            min={1}
            max={options.maxRamMb / 1024}
            step={0.25}
            value={ramMb / 1024}
            onChange={(event) => {
              onChange(Number(event.target.value) * 1024);
            }}
            required
            disabled={disabled}
            className="pr-10 tabular-nums"
          />
          <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
            {t("CreateDialog.gbUnit")}
          </span>
        </div>
      </div>
      <p id="local-ram-limit" className="text-xs text-muted-foreground">
        {t("CreateDialog.ramLimit", { max: gb(options.maxRamMb) })}
        {options.allocatedRamMb > 0 && (
          <>
            {" "}
            {t("CreateDialog.ramAllocated", { gb: gb(options.allocatedRamMb) })}
          </>
        )}
      </p>
      {options.maxRamMb < MIN_RAM_MB && (
        <p role="alert" className="text-xs text-status-warning">
          {t("CreateDialog.ramFree")}
        </p>
      )}
    </div>
  );
}
