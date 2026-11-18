import { app, Menu, type Tray } from "electron";
import { t } from "launcher/main/platform/language.ts";

/** The tray and the application menu, worded in the launcher's current language. */
export function buildMenus(actions: {
  tray: Tray | null;
  focus: () => void;
  openLogs: () => void;
}): void {
  const { tray, focus, openLogs } = actions;
  tray?.setContextMenu(
    Menu.buildFromTemplate([
      { label: t("Main.native.openTheatron"), click: focus },
      { label: t("Main.native.openLogs"), click: openLogs },
      { type: "separator" },
      {
        label: t("Main.native.quit"),
        click: () => {
          app.quit();
        },
      },
    ]),
  );
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: "Theatron",
        submenu: [
          { role: "about" },
          { label: t("Main.native.openLogs"), click: openLogs },
          { type: "separator" },
          { role: "quit", label: t("Main.native.quit") },
        ],
      },
      {
        label: t("Main.native.editMenu"),
        submenu: [
          { role: "undo", label: t("Main.native.undo") },
          { role: "redo", label: t("Main.native.redo") },
          { type: "separator" },
          { role: "cut", label: t("Main.native.cut") },
          { role: "copy", label: t("Main.native.copy") },
          { role: "paste", label: t("Main.native.paste") },
          { role: "selectAll", label: t("Main.native.selectAll") },
        ],
      },
    ]),
  );
}
