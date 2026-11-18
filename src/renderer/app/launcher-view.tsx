import { useState } from "react";
import { LoginPage } from "launcher/renderer/features/account/components/login-page.tsx";
import { ConnectInstancePage } from "launcher/renderer/features/instance/components/connect-instance-page.tsx";
import { LocalServersNotice } from "launcher/renderer/features/local-server/components/local-servers-notice.tsx";
import {
  activeProfile,
  usable,
} from "launcher/renderer/features/instance/utils/instance-labels.ts";
import { FeedbackAlert } from "launcher/renderer/app/feedback-alert.tsx";
import { LauncherWorkspace } from "launcher/renderer/app/launcher-workspace.tsx";
import type {
  Feedback,
  useLauncherController,
} from "launcher/renderer/app/use-launcher-controller.ts";
import { useLauncherIntl } from "launcher/renderer/i18n/use-launcher-intl.ts";

/** Wording of the feedback strip: the main process's own words, or a notice worded here. */
function useFeedbackText(message: Feedback | null): string | null {
  const { t } = useLauncherIntl();
  if (message === null) return null;
  return typeof message === "string" ? message : t(message.key);
}

/**
 * Without a usable instance the launcher asks for one; with one, it signs in to it; signed in, it
 * shows the workspace. Adding or switching an instance reopens the first screen on request. This
 * computer's servers stay reachable from the first two, for what works without an account.
 */
export function LauncherView({
  state,
  loaded,
  message,
  busy,
  oauthPending,
  invokeLocked,
  cancelSignIn,
  ...workspace
}: ReturnType<typeof useLauncherController>) {
  const feedbackText = useFeedbackText(message);
  const [choosing, setChoosing] = useState(false);
  const [localOnly, setLocalOnly] = useState(false);
  if (localOnly && state.user) setLocalOnly(false);
  const active = activeProfile(state);
  const feedback = feedbackText && <FeedbackAlert text={feedbackText} />;
  const hasLocal = state.localServers.length > 0;
  const notice = hasLocal && (
    <LocalServersNotice
      servers={state.localServers}
      disabled={busy || oauthPending}
      onManage={() => {
        setChoosing(false);
        setLocalOnly(true);
      }}
    />
  );
  if (loaded && localOnly && hasLocal && !state.user)
    return (
      <LauncherWorkspace
        {...workspace}
        user={null}
        state={state}
        feedbackText={feedbackText}
        busy={busy}
        invokeLocked={invokeLocked}
        onAddInstance={() => {
          setLocalOnly(false);
          setChoosing(true);
        }}
        onLeaveLocal={() => {
          setLocalOnly(false);
        }}
      />
    );
  if (loaded && (choosing || !usable(active)))
    return (
      <ConnectInstancePage
        state={state}
        busy={busy}
        feedback={feedback}
        notice={notice}
        invokeLocked={invokeLocked}
        onBack={
          choosing && usable(active)
            ? () => {
                setChoosing(false);
              }
            : undefined
        }
        onConnected={() => {
          setChoosing(false);
        }}
      />
    );
  if (!state.user)
    return (
      <LoginPage
        instance={active}
        onSwitchInstance={() => {
          setChoosing(true);
        }}
        busy={busy}
        oauthPending={oauthPending}
        message={feedbackText}
        feedback={feedback}
        notice={notice}
        invokeLocked={invokeLocked}
        onCancel={cancelSignIn}
      />
    );
  return (
    <LauncherWorkspace
      {...workspace}
      user={state.user}
      state={state}
      feedbackText={feedbackText}
      busy={busy}
      invokeLocked={invokeLocked}
      onAddInstance={() => {
        setChoosing(true);
      }}
    />
  );
}
