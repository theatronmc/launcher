import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { SoundContext } from "launcher/renderer/hooks/use-sound.ts";
import {
  SoundEngine,
  type SoundName,
} from "launcher/renderer/utils/sound-engine.ts";

const STORAGE_KEY = "theatron.sound";

/** Sound is on unless the user switched it off on an earlier run. */
function readStoredEnabled(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) !== "off";
  } catch {
    return true;
  }
}

export function SoundProvider({ children }: { children: ReactNode }) {
  const [engine] = useState(() => new SoundEngine());
  const [enabled, setEnabledState] = useState(readStoredEnabled);
  const [supported, setSupported] = useState(
    () => typeof window.AudioContext !== "undefined",
  );

  // A restored preference cannot unlock the engine on load; the first gesture does. The listeners
  // sit on `window` in the capture phase so a control that stops propagation cannot hide it.
  useEffect(() => {
    if (!enabled || engine.ready) return;
    const options = { capture: true } as const;
    const events = ["pointerdown", "keydown", "touchstart"] as const;
    const remove = () => {
      for (const event of events)
        window.removeEventListener(event, arm, options);
    };
    function arm() {
      remove();
      void engine.unlock().then((ok) => {
        if (!ok) setSupported(false);
      });
    }
    for (const event of events) window.addEventListener(event, arm, options);
    return remove;
  }, [enabled, engine]);

  useEffect(
    () => () => {
      void engine.dispose();
    },
    [engine],
  );

  const setEnabled = useCallback(
    (next: boolean) => {
      setEnabledState(next);
      try {
        window.localStorage.setItem(STORAGE_KEY, next ? "on" : "off");
      } catch {
        // An unwritable store only means the choice lasts for this run.
      }
      if (!next) {
        void engine.dispose();
        return;
      }
      void engine.unlock().then((ok) => {
        if (ok) engine.play("click");
        else setSupported(false);
      });
    },
    [engine],
  );

  const play = useCallback(
    (name: SoundName) => {
      if (enabled) engine.play(name);
    },
    [enabled, engine],
  );

  const value = useMemo(
    () => ({ enabled, setEnabled, play, supported }),
    [enabled, setEnabled, play, supported],
  );

  return <SoundContext value={value}>{children}</SoundContext>;
}
