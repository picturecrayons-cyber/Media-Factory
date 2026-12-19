# Google Ads + Meta Ads integration

Env-gated and consent-first. Nothing loads until IDs are set AND the
visitor accepts the consent banner. No secrets in code.

## Set in Vercel (Production)
- `VITE_GOOGLE_ADS_ID` = AW-XXXXXXXXX
- `VITE_GA4_ID` = G-XXXXXXXXXX (optional)
- `VITE_META_PIXEL_ID` = numeric pixel/dataset id
- Conversion labels per event, e.g. `VITE_GOOGLE_ADS_LABEL_PURCHASE`,
  `VITE_GOOGLE_ADS_LABEL_GENERATE_LEAD`, `VITE_GOOGLE_ADS_LABEL_SIGN_UP`

## Events
- PageView on load + SPA route change (Google + Meta).
- `trackConversion("purchase", { value, currency: "INR", transaction_id })`
  from `src/lib/ads.ts` after a verified payment; also `generate_lead`,
  `sign_up`, `begin_checkout`, `view_item`, `contact` (mapped to Meta
  Lead / CompleteRegistration / InitiateCheckout / ViewContent / Contact).
- No-code wiring: add `data-ads-event="generate_lead"` to any button/link.

## Founder steps
1. Google Ads → Tools → Conversions: create actions, copy AW id + labels.
2. Meta Events Manager: create dataset/pixel, copy the id.
3. Add env vars above in Vercel, redeploy once, accept consent on the
   live site, verify with Google Tag Assistant + Meta Test Events.
