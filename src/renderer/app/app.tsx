import { InteractionSounds } from "launcher/renderer/app/interaction-sounds.tsx";
import { Launcher } from "launcher/renderer/app/launcher.tsx";
import { SoundProvider } from "launcher/renderer/app/sound-provider.tsx";

export function App() {
  return (
    <SoundProvider>
      <InteractionSounds />
      <Launcher />
    </SoundProvider>
  );
}
