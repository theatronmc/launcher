import type { ReactNode } from "react";

/** The scrolling content column: padded, capped for wide screens, with room under the dock. */
export function WorkspaceColumn({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto w-full max-w-[1600px] px-4 py-8 sm:px-8 sm:py-10 lg:px-12">
        {children}
      </div>
      <div aria-hidden className="h-24 shrink-0 lg:hidden" />
    </div>
  );
}
