import { createContext, useContext } from "react";
import type { SoundName } from "launcher/renderer/utils/sound-engine.ts";

export interface SoundContextValue {
  enabled: boolean;
  /** Persists the choice. Turning sound on renders the clips inside the click that asked for it. */
  setEnabled: (next: boolean) => void;
  /** Always safe to call: it does nothing while sound is off, unsupported or still rendering. */
  play: (name: SoundName) => void;
  /** False when the platform has no WebAudio; the toggle hides itself. */
  supported: boolean;
}

export const SoundContext = createContext<SoundContextValue | null>(null);

const SILENT: SoundContextValue = {
  enabled: false,
  setEnabled: () => undefined,
  play: () => undefined,
  supported: false,
};

/** Outside a provider the result is silent rather than an error: a missing sound is not a failure. */
export function useSound(): SoundContextValue {
  return useContext(SoundContext) ?? SILENT;
}
