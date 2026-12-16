# Crayons Bridge authentication email templates

These assets are for the isolated Preview/Testing project. Production Auth settings must not be changed as part of Preview validation.

## Confirm signup template

Use the HTML in [supabase-auth-email-template.html](./supabase-auth-email-template.html) in Supabase Dashboard → Authentication → Email Templates → Confirm signup.

The CTA must use `{{ .ConfirmationURL }}`. Do not hardcode `localhost:3000`, and do not replace the tokenized URL with a bare `{{ .SiteURL }}`.

## URL Configuration

For the Testing project, configure Authentication → URL Configuration:

- Site URL: the intended canonical Bridge application origin (not localhost).
- Add the exact currently deployed Preview callback URL to Redirect URLs:
  `https://<current-bridge-preview-host>.vercel.app/auth/callback`
- For an explicitly approved Preview branch with changing deployment URLs, add a narrowly scoped Vercel wildcard pattern consistent with the verified deployment hostname. Avoid broad `**` wildcards.
- Keep local development URLs only where local development is actually used.

The app code passes `emailRedirectTo` through `bridgeCallbackUrl()`. That resolver accepts the approved production origin and Bridge Preview hosts, and rejects localhost or unrelated hostnames.

## Post-confirmation experience

The callback verifies the Supabase OTP/PKCE exchange, establishes a session, synchronizes the existing Bridge identity if one exists, then routes incomplete profiles to onboarding. Completing onboarding creates the Bridge profile and triggers the existing welcome email. Do not create a profile directly from an email-verification callback: the account type, owner link, and organization membership are established in the authenticated onboarding transaction.

The app displays an in-app “Account Verified” state before the route changes. The separate welcome email is sent only after onboarding successfully creates the workspace.

## Recommended application-wide transactional email sequence

1. Account confirmation — required before authenticated onboarding.
2. Welcome / onboarding complete — after Bridge profile and any required organization membership are committed.
3. Security notifications — sign-in alerts, password/security changes, MFA enrollment and recovery events.
4. Operational notifications — title submission received, QC state changes, delivery status, comments/review requests.
5. Commercial notifications — licensing request, deal-room activity, invoice/payment receipts, settlement notices.
6. Rights and publication notifications — only when an authorized Bridge workflow actually records the decision. Emails must report a decision, never create or imply approval.
7. Account administration — role, membership, and account-setting changes.

Each message should be triggered by its authoritative successful server-side event, use escaped user-provided values, have a plain-text fallback, avoid including secrets or private media links, and be auditable. Do not send rights, QC, delivery, or payment-success messages before the corresponding authoritative transaction is committed.

## Preview acceptance checklist

- [ ] Confirmation email renders with the Crayons Bridge logo in Gmail/mobile.
- [ ] The confirmation link host is the intended Preview host, never localhost.
- [ ] The link works once and returns to `/auth/callback`.
- [ ] Reusing a consumed link shows an expired/already-used message and does not create duplicate accounts.
- [ ] Authenticated user reaches onboarding when no Bridge profile exists.
- [ ] Completing Creator onboarding creates exactly one Bridge profile.
- [ ] Welcome email is sent once after onboarding commits.
- [ ] Authenticated Creator opens Creator Desk.
- [ ] Testing database connectivity works; no `28P01` error.
- [ ] No Production variables, Auth settings, schemas, roles, title rights, or publication records are changed.
