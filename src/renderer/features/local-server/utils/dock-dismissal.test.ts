import { describe, expect, test } from "bun:test";
import type { LocalServerView } from "launcher/shared/local-servers.ts";
import {
  dockRowSignature,
  undismissedRows,
} from "launcher/renderer/features/local-server/utils/dock-dismissal.ts";

type Row = Pick<
  LocalServerView,
  "id" | "busy" | "phase" | "running" | "message"
>;
const stopped: Row = {
  id: "a",
  busy: false,
  phase: "stopped",
  running: false,
  message: null,
};

describe("hiding a dock row", () => {
  test("hides it while it says the same thing", () => {
    expect(
      undismissedRows([stopped], { a: dockRowSignature(stopped) }),
    ).toEqual([]);
    expect(
      undismissedRows([stopped], { b: dockRowSignature(stopped) }),
    ).toEqual([stopped]);
  });

  test("brings it back when it has news", () => {
    const dismissed = { a: dockRowSignature(stopped) };
    const failed: Row = {
      ...stopped,
      phase: "failed",
      message: "Preparazione interrotta. Riprova per riprenderla.",
    };
    expect(undismissedRows([failed], dismissed)).toEqual([failed]);
    expect(
      undismissedRows([{ ...stopped, message: "Porta occupata." }], dismissed),
    ).toHaveLength(1);
  });

  test("keeps a server hidden through its busy steps, and shows how they ended", () => {
    const downloading: Row = { ...stopped, busy: true, phase: "downloading" };
    const dismissed = { a: dockRowSignature(downloading) };
    expect(
      undismissedRows(
        [
          { ...downloading, phase: "preparing" },
          { ...downloading, phase: "starting" },
        ],
        dismissed,
      ),
    ).toEqual([]);
    const ready: Row = { ...stopped, phase: "ready", running: true };
    expect(undismissedRows([ready], dismissed)).toEqual([ready]);
  });
});
