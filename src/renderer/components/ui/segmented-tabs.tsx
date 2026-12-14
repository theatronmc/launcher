import type { ReactNode } from "react";
import { List, Root, Trigger } from "@radix-ui/react-tabs";

export interface SegmentedTab {
  value: string;
  label: ReactNode;
  disabled?: boolean;
}

/** A recessed track with the active segment filled in the accent. */
export function SegmentedTabs({
  value,
  onValueChange,
  tabs,
}: {
  value: string;
  onValueChange: (value: string) => void;
  tabs: readonly SegmentedTab[];
}) {
  return (
    <Root value={value} onValueChange={onValueChange}>
      <List
        data-slot="tabs-list"
        className="bg-surface-raised text-muted-foreground inline-flex h-10 w-fit items-center justify-center rounded-full p-1"
      >
        {tabs.map((tab) => (
          <Trigger
            key={tab.value}
            value={tab.value}
            disabled={tab.disabled}
            data-slot="tabs-trigger"
            className="relative inline-flex h-[calc(100%-1px)] flex-1 items-center justify-center gap-1.5 rounded-full px-4 py-1 text-sm font-medium whitespace-nowrap transition-colors duration-[var(--motion-fast)] ease-[var(--ease-out)] text-muted-foreground hover:text-foreground data-[state=active]:bg-primary data-[state=active]:text-primary-foreground disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"
          >
            {tab.label}
          </Trigger>
        ))}
      </List>
    </Root>
  );
}
