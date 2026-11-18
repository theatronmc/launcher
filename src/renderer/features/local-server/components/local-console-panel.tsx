import { useEffect, useRef, useState } from "react";
import type { LocalServerView } from "launcher/shared/local-servers.ts";
import { Button } from "launcher/renderer/components/ui/button.tsx";
import { Input } from "launcher/renderer/components/ui/input.tsx";
import { useLauncherIntl } from "launcher/renderer/i18n/use-launcher-intl.ts";
import type { InvokeLocked } from "launcher/renderer/types/launcher.ts";

/** Pixels from the bottom within which the log keeps following new lines. */
const FOLLOW_THRESHOLD = 40;

export function LocalConsolePanel({
  local,
  lines,
  busy,
  invokeLocked,
}: {
  local: LocalServerView;
  lines: string[];
  busy: boolean;
  invokeLocked: InvokeLocked;
}) {
  const { t } = useLauncherIntl();
  const [input, setInput] = useState("");
  const output = useRef<HTMLPreElement>(null);
  const follow = useRef(true);
  useEffect(() => {
    if (follow.current && output.current)
      output.current.scrollTop = output.current.scrollHeight;
  }, [lines]);
  return (
    <section
      aria-label={t("Console.region")}
      className="glass rounded-[28px] p-5 space-y-4"
    >
      <h2 className="text-lg font-semibold">{t("Console.title")}</h2>
      <pre
        ref={output}
        role="log"
        aria-label={t("Console.log")}
        aria-live="off"
        onScroll={() => {
          const element = output.current;
          if (element)
            follow.current =
              element.scrollHeight - element.scrollTop - element.clientHeight <
              FOLLOW_THRESHOLD;
        }}
        className="h-[45vh] min-h-40 overflow-auto whitespace-pre-wrap break-words rounded-[28px] bg-background p-5 font-mono text-xs leading-relaxed text-foreground"
      >
        {lines.length ? lines.join("\n") : t("Console.empty")}
      </pre>
      <form
        className="flex gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (!input.trim() || busy) return;
          void invokeLocked({
            kind: "sendCommand",
            runtimeId: local.id,
            input,
          }).then((result) => {
            if (result?.ok) setInput("");
          });
        }}
      >
        <Input
          aria-label={t("Console.commandAria")}
          placeholder={t("Console.commandPlaceholder")}
          maxLength={1024}
          autoComplete="off"
          spellCheck={false}
          value={input}
          disabled={!local.running || local.busy || busy}
          onChange={(event) => {
            setInput(event.target.value);
          }}
        />
        <Button
          type="submit"
          disabled={!local.running || local.busy || busy || !input.trim()}
        >
          {t("Console.send")}
        </Button>
      </form>
    </section>
  );
}
