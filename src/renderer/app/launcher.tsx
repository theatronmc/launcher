import { LanguageProvider } from "launcher/renderer/app/language-provider.tsx";
import { LauncherView } from "launcher/renderer/app/launcher-view.tsx";
import { useLauncherController } from "launcher/renderer/app/use-launcher-controller.ts";

export function Launcher() {
  const controller = useLauncherController();
  return (
    <LanguageProvider language={controller.state.language}>
      <LauncherView {...controller} />
    </LanguageProvider>
  );
}
