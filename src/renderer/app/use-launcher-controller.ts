import { useCallback, useEffect, useRef, useState } from "react";
import { resolveInterfaceLanguage } from "launcher/shared/core/interface-language.ts";
import type {
  LauncherCommand,
  LauncherResult,
  LauncherState,
} from "launcher/shared/ipc.ts";
import type { MessageKey } from "launcher/shared/i18n/translator.ts";
import { useSound } from "launcher/renderer/hooks/use-sound.ts";
import { NoticeError } from "launcher/renderer/i18n/notice-error.ts";

/** What the feedback strip says: the main process's own words, or a notice the screen words itself. */
export type Feedback = string | { key: MessageKey };

export type LauncherNavigation =
  | { page: "fleet" }
  | { page: "server"; runtimeId: string; section: "home" | "filesystem" };

const CLOUD_REFRESH_MS = 15_000;
const LOCAL_REFRESH_MS = 2000;

/**
 * Before the first state arrives (and after sign-out) the launcher speaks the system's language;
 * main resolves the same way and sends it with every state.
 */
const initialState = (): LauncherState => ({
  language: resolveInterfaceLanguage({
    system: window.launcher.systemLanguages,
  }),
  user: null,
  tenants: [],
  servers: [],
  selectedTenantId: null,
  totalServers: 0,
  localServers: [],
  localElsewhere: 0,
  localNotice: null,
  localOptions: null,
  localConsole: null,
  connection: "connected",
  profiles: [],
  activeProfileId: null,
  defaultInstance: null,
  profilesWarning: null,
});

const SWITCHES_INSTANCE = new Set<LauncherCommand["kind"]>([
  "addProfile",
  "selectProfile",
  "removeProfile",
]);

export function useLauncherController() {
  const { play } = useSound();
  const playRef = useRef(play);
  useEffect(() => {
    playRef.current = play;
  });

  const [state, setState] = useState(initialState);
  const stateRef = useRef(state);
  const [busy, setBusy] = useState(true);
  /** The first state from main has arrived: until then nothing is known about instances. */
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(true);
  const [oauthPending, setOauthPending] = useState(false);
  const [message, setMessage] = useState<Feedback | null>(null);
  const [navigation, setNavigation] = useState<LauncherNavigation>({
    page: "fleet",
  });
  const navigationRef = useRef(navigation);
  const mounted = useRef(true);
  const foreground = useRef(false);
  // Any account change or user action invalidates already-running snapshots.
  const generation = useRef(0);
  const cloudPending = useRef(false);
  const localPending = useRef(false);

  const navigate = useCallback(
    (
      next:
        | LauncherNavigation
        | ((current: LauncherNavigation) => LauncherNavigation),
    ) => {
      const resolved =
        typeof next === "function" ? next(navigationRef.current) : next;
      navigationRef.current = resolved;
      setNavigation(resolved);
    },
    [],
  );

  /** A server page closes once its server is no longer listed, signed in or not. */
  const commit = useCallback(
    (next: LauncherState) => {
      stateRef.current = next;
      setState(next);
      const route = navigationRef.current;
      if (
        route.page === "server" &&
        !next.localServers.some((local) => local.id === route.runtimeId)
      )
        navigate({ page: "fleet" });
    },
    [navigate],
  );

  const sameSession = useCallback((before: LauncherState) => {
    const current = stateRef.current;
    return (
      before.user?.id === current.user?.id &&
      before.selectedTenantId === current.selectedTenantId &&
      before.tenants.length === current.tenants.length &&
      before.tenants.every((tenant) =>
        current.tenants.some(
          (row) => row.id === tenant.id && row.role === tenant.role,
        ),
      )
    );
  }, []);

  /** Fetches a snapshot. Callers check the in-flight and foreground guards first. */
  const fetchSnapshot = useCallback(
    async (local: boolean): Promise<LauncherResult | undefined> => {
      const pending = local ? localPending : cloudPending;
      pending.current = true;
      const version = generation.current;
      const before = stateRef.current;
      const route = navigationRef.current;
      try {
        const result = await window.launcher.invoke(
          local
            ? route.page === "server" && route.section === "home"
              ? { kind: "consoleState", runtimeId: route.runtimeId }
              : { kind: "localState" }
            : { kind: "state" },
        );
        if (
          !mounted.current ||
          version !== generation.current ||
          !sameSession(before)
        )
          return;
        // A local snapshot only refreshes the local views; a cloud one carries current membership
        // authority, so it replaces everything rather than keeping views from an older snapshot.
        if (local && result.state.user && before.user) {
          commit({
            ...stateRef.current,
            localServers: result.state.localServers,
            localConsole: result.state.localConsole,
          });
        } else {
          commit(result.state);
        }
        if (!local) setMessage(result.ok ? null : result.message);
        return result;
      } catch {
        if (mounted.current && version === generation.current && !local)
          setMessage({ key: "Launcher.unavailable" });
      } finally {
        pending.current = false;
        if (mounted.current && !local) setRefreshing(false);
      }
    },
    [commit, sameSession],
  );

  const refresh = useCallback(
    (local = false): Promise<LauncherResult | undefined> => {
      const pending = local ? localPending : cloudPending;
      if (pending.current || foreground.current)
        return Promise.resolve(undefined);
      if (!local) setRefreshing(true);
      return fetchSnapshot(local);
    },
    [fetchSnapshot],
  );

  const invokeLocked = useCallback(
    async (command: LauncherCommand): Promise<LauncherResult | undefined> => {
      if (command.kind === "state") return refresh();
      if (command.kind === "localState" || command.kind === "consoleState")
        return refresh(true);
      if (foreground.current) return;
      foreground.current = true;
      const version = ++generation.current;
      setBusy(true);
      setOauthPending(command.kind === "loginBrowser");
      if (
        command.kind === "logout" ||
        command.kind === "loginBrowser" ||
        SWITCHES_INSTANCE.has(command.kind)
      ) {
        navigate({ page: "fleet" });
        if (command.kind === "logout") commit(initialState());
      }
      try {
        const result = await window.launcher.invoke(command);
        if (!mounted.current || version !== generation.current) return;
        commit(result.state);
        setMessage(result.ok ? null : result.message);
        if (!result.ok && command.kind !== "localOptions")
          playRef.current("error");
        if (result.ok && command.kind === "loginBrowser")
          playRef.current("success");
        return result;
      } catch {
        if (mounted.current) setMessage({ key: "Launcher.unavailable" });
      } finally {
        foreground.current = false;
        if (mounted.current) {
          setBusy(false);
          setOauthPending(false);
        }
      }
    },
    [commit, navigate, refresh],
  );

  /** Filesystem and settings requests: outside the foreground busy lock, bound to this session. */
  const invokeUnlocked = useCallback(
    async (command: LauncherCommand): Promise<LauncherResult> => {
      const version = generation.current;
      const before = stateRef.current;
      const result = await window.launcher.invoke(command);
      if (
        !mounted.current ||
        version !== generation.current ||
        !sameSession(before)
      )
        throw new NoticeError("Launcher.sessionChanged");
      if (!result.ok) playRef.current("error");
      if (!result.state.user) commit(result.state);
      return result;
    },
    [commit, sameSession],
  );

  const openLocal = useCallback(
    (runtimeId: string) => {
      navigate({ page: "server", runtimeId, section: "home" });
      void refresh(true);
    },
    [navigate, refresh],
  );

  const cancelSignIn = useCallback(() => {
    void window.launcher.invoke({ kind: "cancelOAuth" }).catch(() => {
      setMessage({ key: "Launcher.cancelSignInFailed" });
    });
  }, []);

  useEffect(() => {
    mounted.current = true;
    void fetchSnapshot(false).finally(() => {
      if (!mounted.current) return;
      setLoaded(true);
      if (!foreground.current) setBusy(false);
    });
    const cloudTimer = setInterval(() => {
      if (stateRef.current.user && document.visibilityState === "visible")
        void refresh();
    }, CLOUD_REFRESH_MS);
    const localTimer = setInterval(() => {
      const current = stateRef.current;
      if (current.user || current.localServers.length > 0) void refresh(true);
    }, LOCAL_REFRESH_MS);
    return () => {
      mounted.current = false;
      clearInterval(cloudTimer);
      clearInterval(localTimer);
    };
  }, [fetchSnapshot, refresh]);

  const previousRuntimeStates = useRef(new Map<string, boolean>());
  useEffect(() => {
    const previous = previousRuntimeStates.current;
    const next = new Map<string, boolean>();
    if (state.user)
      for (const local of state.localServers) {
        const online = local.running && local.paperReady;
        next.set(local.id, online);
        if (previous.has(local.id) && previous.get(local.id) !== online)
          play(online ? "online" : "offline");
      }
    previousRuntimeStates.current = next;
  }, [state.user, state.localServers, play]);

  return {
    state,
    loaded,
    busy,
    refreshing,
    oauthPending,
    message,
    setMessage,
    navigation,
    navigate,
    invokeLocked,
    invokeUnlocked,
    openLocal,
    cancelSignIn,
  };
}
