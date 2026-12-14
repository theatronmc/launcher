import { Plus } from "lucide-react";

export function NewServerCard({
  label,
  disabled,
  onClick,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      data-testid="create-server-card"
      className="animate-rise-in bg-surface text-muted-foreground hover:bg-surface-raised hover:text-foreground flex min-h-[196px] flex-col items-center justify-center gap-2 rounded-[28px] p-4 text-center transition-colors duration-[var(--motion-base)] ease-[var(--ease-out)] disabled:pointer-events-none disabled:opacity-50"
    >
      <Plus className="size-6" />
      <span className="text-sm font-medium">{label}</span>
    </button>
  );
}
