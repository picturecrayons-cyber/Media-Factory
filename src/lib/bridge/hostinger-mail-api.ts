export type HostingerMailApiConfig = {
  apiToken?: string;
  mailboxResourceId?: string;
  displayName?: string;
};

export type HostingerMailMessage = {
  to: string;
  subject: string;
  text: string;
  html?: string;
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character] || character);
}

/**
 * Send through Hostinger's HTTPS Mail API. Workers cannot use SMTP sockets;
 * credentials are supplied from the request-scoped Cloudflare bindings.
 */
export async function sendWithHostingerMailApi(
  opts: HostingerMailMessage,
  config: HostingerMailApiConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true }> {
  const apiToken = config.apiToken?.trim();
  const mailboxResourceId = config.mailboxResourceId?.trim();
  if (!apiToken || !mailboxResourceId) {
    throw new Error("Hostinger Mail API is not configured for Cloudflare Workers.");
  }

  const endpoint = `https://api.mail.hostinger.com/api/v1/mailboxes/${encodeURIComponent(mailboxResourceId)}/send`;
  const payload = {
    to: [opts.to],
    displayName: config.displayName?.trim() || "Crayons Bridge",
    subject: opts.subject,
    text: opts.text,
    html: opts.html || `<p>${escapeHtml(opts.text)}</p>`,
  };

  let response: Response;
  try {
    response = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiToken}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new Error("Hostinger Mail API request failed or timed out.");
  }

  if (!response.ok) {
    throw new Error(`Hostinger Mail API rejected the message (HTTP ${response.status}).`);
  }

  return { ok: true };
}
