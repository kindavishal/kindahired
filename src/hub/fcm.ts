import { readFileSync } from "node:fs";
import { JWT } from "google-auth-library";

/**
 * Push pings to the Android app, through Firebase Cloud Messaging (HTTP v1). The hub holds the one
 * service account key, as it holds the one bot token; engines ask the router to push (jhPush) and
 * never see the key. A ping is data-only and carries an alert id, never job details.
 *
 * Set FCM_SERVICE_ACCOUNT in hub.env to the path of the Firebase project's service account JSON.
 */

export type PushSender = (tokens: string[], data: Record<string, string>) => Promise<{ sent: number; invalid: string[] }>;

export function fcmSenderFromEnv(env: NodeJS.ProcessEnv = process.env): PushSender | null {
  const file = env.FCM_SERVICE_ACCOUNT;
  if (!file) return null;
  const sa = JSON.parse(readFileSync(file, "utf8")) as { client_email: string; private_key: string; project_id: string };
  const client = new JWT({ email: sa.client_email, key: sa.private_key, scopes: ["https://www.googleapis.com/auth/firebase.messaging"] });
  const endpoint = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(sa.project_id)}/messages:send`;
  return async (tokens, data) => {
    const { token: access } = await client.getAccessToken();
    let sent = 0;
    const invalid: string[] = [];
    await Promise.all(tokens.map(async (token) => {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { authorization: `Bearer ${access}`, "content-type": "application/json" },
        // High priority so a ping wakes the phone; the app decides whether it makes a sound.
        body: JSON.stringify({ message: { token, data, android: { priority: "high" } } }),
        signal: AbortSignal.timeout(10_000),
      });
      if (res.ok) { sent++; return; }
      const body = (await res.json().catch(() => ({}))) as { error?: { status?: string; details?: { errorCode?: string }[] } };
      const code = body.error?.details?.find((d) => d.errorCode)?.errorCode ?? body.error?.status;
      // The app was uninstalled or the token was replaced: the engine forgets it.
      if (res.status === 404 || code === "UNREGISTERED" || code === "INVALID_ARGUMENT") invalid.push(token);
    }));
    return { sent, invalid };
  };
}
