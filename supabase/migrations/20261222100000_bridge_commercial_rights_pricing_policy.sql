-- Commercial policy correction: independent rights/legal decisions are not products.
-- Preserve all historical quotes, orders, invoices and ledger entries.
-- Document administration (RIGHTS_DOCS) remains a separately scoped operational service.

begin;

update public.bridge_service_catalog
set classification = 'INTERNAL',
    customer_visible = false,
    updated_at = now()
where code in (
  'RIGHTS_VERIFY',
  'RIGHTS_COT',
  'RIGHTS_TERRITORY',
  'RIGHTS_WINDOW',
  'RIGHTS_EXCLUSIVITY',
  'RIGHTS_REREVIEW'
);

-- Ensure no pre-existing rate can charge for an independent legal decision.
-- Historical rate rows are retained; only their active flag is disabled.
update public.bridge_service_rates
set active = false,
    effective_to = coalesce(effective_to, now())
where service_code in (
  'RIGHTS_VERIFY',
  'RIGHTS_COT',
  'RIGHTS_TERRITORY',
  'RIGHTS_WINDOW',
  'RIGHTS_EXCLUSIVITY',
  'RIGHTS_REREVIEW'
);

-- Never infer a GST/tax rate or customer price from market examples.
-- Existing quote/order/payment flows remain unavailable for a service until
-- Finance configures an evidenced, versioned rate and applicable tax treatment.
commit;
