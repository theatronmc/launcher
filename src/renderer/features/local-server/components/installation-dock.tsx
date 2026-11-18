import { useEffect, useRef, useState, type RefObject } from "react";
import type { LocalServerView } from "launcher/shared/local-servers.ts";
import { DockRow } from "launcher/renderer/features/local-server/components/dock-row.tsx";
import {
  dockRowSignature,
  undismissedRows,
} from "launcher/renderer/features/local-server/utils/dock-dismissal.ts";
import { useLauncherIntl } from "launcher/renderer/i18n/use-launcher-intl.ts";
import type { InvokeLocked } from "launcher/renderer/types/launcher.ts";

/** Space kept between the dock and the window edge, added to the content inset it reports. */
const DOCK_MARGIN = 24;

/**
 * A floating strip of local server activity, aligned to the content column. Each row is a
 * notification its X hides until the server has news (`dockRowSignature`).
 */
export function InstallationDock({
  servers,
  onConsole,
  onLogs,
  contentRef,
  commandBusy,
  invokeLocked,
  onHeightChange,
}: {
  servers: LocalServerView[];
  onConsole: (runtimeId: string) => void;
  onLogs: (runtimeId: string) => void;
  /** The content column the dock lines up with. */
  contentRef: RefObject<HTMLDivElement | null>;
  commandBusy: boolean;
  invokeLocked: InvokeLocked;
  /** Reports the height the content must leave free at its bottom. */
  onHeightChange: (height: number) => void;
}) {
  const { t } = useLauncherIntl();
  const section = useRef<HTMLElement>(null);
  const [dismissed, setDismissed] = useState<Record<string, string>>({});
  const shown = undismissedRows(servers, dismissed);
  const visible = shown.length > 0;
  const [bounds, setBounds] = useState({ left: 116, width: 0 });

  useEffect(() => {
    const content = contentRef.current;
    if (!content || !visible) return;
    const measure = () => {
      const { left, width } = content.getBoundingClientRect();
      setBounds({ left, width });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(content);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [contentRef, visible]);

  useEffect(() => {
    if (!section.current) {
      onHeightChange(0);
      return;
    }
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries)
        onHeightChange(
          entry.target.getBoundingClientRect().height + DOCK_MARGIN,
        );
    });
    observer.observe(section.current);
    return () => {
      observer.disconnect();
    };
  }, [visible, onHeightChange]);

  if (!visible) return null;
  return (
    <div
      data-installation-position
      className="pointer-events-none fixed bottom-4 z-30"
      style={bounds}
    >
      <section
        ref={section}
        aria-label={t("Dock.region")}
        className="glass pointer-events-auto max-h-[40vh] overflow-y-auto rounded-[28px] shadow-lg space-y-1"
      >
        {shown.map((local) => (
          <DockRow
            key={local.id}
            local={local}
            commandBusy={commandBusy}
            invokeLocked={invokeLocked}
            onConsole={() => {
              onConsole(local.id);
            }}
            onLogs={() => {
              onLogs(local.id);
            }}
            onDismiss={() => {
              setDismissed((current) => ({
                ...current,
                [local.id]: dockRowSignature(local),
              }));
            }}
          />
        ))}
      </section>
    </div>
  );
}
