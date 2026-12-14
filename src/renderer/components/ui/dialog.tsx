import type { ReactNode } from "react";
import {
  Close,
  Content,
  Description,
  Overlay,
  Portal,
  Root,
  Title,
} from "@radix-ui/react-dialog";
import { XIcon } from "lucide-react";
import { cn } from "launcher/renderer/lib/cn.ts";

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  closeLabel,
  showCloseButton = true,
  className,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  /** The close button's accessible name. */
  closeLabel: string;
  showCloseButton?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Root open={open} onOpenChange={onOpenChange}>
      <Portal>
        <Overlay className="fixed inset-0 z-50 bg-black/50" />
        <Content
          data-slot="dialog-content"
          className={cn(
            "bg-surface fixed top-[50%] left-[50%] z-50 grid w-full max-w-[calc(100%-2rem)] translate-x-[-50%] translate-y-[-50%] gap-4 rounded-[28px] p-6 shadow-lg duration-200 sm:max-w-lg",
            className,
          )}
        >
          <div className="flex flex-col gap-2 text-center sm:text-left">
            <Title className="text-lg leading-none font-semibold">
              {title}
            </Title>
            <Description className="text-muted-foreground text-sm">
              {description}
            </Description>
          </div>
          {children}
          {showCloseButton && (
            <Close
              data-slot="dialog-close"
              className="ring-offset-background focus:ring-ring data-[state=open]:bg-accent data-[state=open]:text-muted-foreground absolute top-4 right-4 rounded-xs opacity-70 transition-opacity hover:opacity-100 focus:ring-2 focus:ring-offset-2 focus:outline-hidden disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"
            >
              <XIcon />
              <span className="sr-only">{closeLabel}</span>
            </Close>
          )}
        </Content>
      </Portal>
    </Root>
  );
}
