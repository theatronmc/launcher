import { useState } from "react";

/**
 * A switch that shows the value just asked for until the saved value catches up. `waiting` is true
 * meanwhile; `setPending(null)` drops the request, e.g. when it failed.
 */
export function useOptimisticSwitch(saved: boolean) {
  const [pending, setPending] = useState<boolean | null>(null);
  if (pending !== null && pending === saved) setPending(null);
  return { checked: pending ?? saved, waiting: pending !== null, setPending };
}
