import { SignalHigh } from "lucide-react";
import mark from "launcher/renderer/assets/theatron-mark.png";
import { motdSegments } from "launcher/renderer/features/local-server/utils/motd.ts";

/** How the Minecraft multiplayer screen draws the entry: icon, name, then the MOTD in gray. */
export function ServerListPreview({
  name,
  motd,
  label,
}: {
  name: string;
  motd: string;
  label: string;
}) {
  return (
    <div
      aria-label={label}
      role="img"
      className="flex items-center gap-3 rounded-2xl bg-black/70 p-3"
    >
      <img
        src={mark}
        alt=""
        className="size-12 shrink-0 rounded-md [image-rendering:pixelated]"
      />
      <div className="min-w-0 flex-1 font-mono text-[13px] leading-snug">
        <p className="truncate text-white">{name}</p>
        <p className="truncate">
          {motdSegments(motd).map((segment, index) => (
            <span key={index} style={segment.style}>
              {segment.text}
            </span>
          ))}
        </p>
      </div>
      <SignalHigh
        aria-hidden="true"
        className="size-4 shrink-0 self-start text-[#55FF55]"
      />
    </div>
  );
}
