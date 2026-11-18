import { CircleHelp } from "lucide-react";

export function FeedbackAlert({ text }: { text: string }) {
  return (
    <div
      role="alert"
      className="rounded-[28px] bg-surface-raised p-4 text-sm text-foreground flex items-start gap-3"
    >
      <CircleHelp className="size-5 shrink-0 text-status-warning" />
      <span>{text}</span>
    </div>
  );
}
