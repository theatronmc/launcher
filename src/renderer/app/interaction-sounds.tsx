import { useEffect } from "react";
import { useSound } from "launcher/renderer/hooks/use-sound.ts";

const CONTROLS =
  "button, a[href], [role=tab], [role=option], [role=treeitem], [role=checkbox]";

/** Covers native controls and Radix portals without adding sound wrappers to every primitive. */
export function InteractionSounds() {
  const { play } = useSound();
  useEffect(() => {
    const control = (target: EventTarget | null) => {
      if (!(target instanceof Element)) return null;
      const element = target.closest(CONTROLS);
      return element &&
        !element.matches(":disabled, [aria-disabled=true], [data-sound-toggle]")
        ? element
        : null;
    };
    const hover = (event: PointerEvent) => {
      const element = control(event.target);
      if (
        element &&
        !(
          event.relatedTarget instanceof Node &&
          element.contains(event.relatedTarget)
        )
      )
        play("hover");
    };
    const click = (event: MouseEvent) => {
      if (control(event.target)) play("click");
    };
    document.addEventListener("pointerover", hover);
    document.addEventListener("click", click, true);
    return () => {
      document.removeEventListener("pointerover", hover);
      document.removeEventListener("click", click, true);
    };
  }, [play]);
  return null;
}
