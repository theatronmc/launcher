import { LoginPage } from "launcher/renderer/features/account/components/login-page.tsx";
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

export function LauncherView({
  state,
  message,
  busy,
  oauthPending,
  invokeLocked,
  cancelSignIn,
  ...workspace
}: ReturnType<typeof useLauncherController>) {
  const feedbackText = useFeedbackText(message);
  if (!state.user)
    return (
      <LoginPage
        busy={busy}
        oauthPending={oauthPending}
        message={feedbackText}
        feedback={feedbackText && <FeedbackAlert text={feedbackText} />}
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
    />
  );
}
