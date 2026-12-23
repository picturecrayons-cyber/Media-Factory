-- Commercial policy correction: rights decisions remain independent governance,
-- never customer-purchasable services. Only clerical document administration may
-- be quoted; it cannot confer clearance, approval, or a publication decision.
update public.bridge_service_catalog
set classification='INTERNAL',
    customer_visible=false,
    pricing_method='CUSTOM_QUOTE',
    updated_at=now()
where code in (
  'RIGHTS_VERIFY','RIGHTS_COT','RIGHTS_TERRITORY','RIGHTS_WINDOW',
  'RIGHTS_EXCLUSIVITY','RIGHTS_REREVIEW'
);

update public.bridge_service_catalog
set name='Rights Document Administration',
    description='Secure intake, indexing and administrative handling of rights documents only. No legal opinion, rights clearance, chain-of-title approval or publication decision.',
    why='Provide clerical document administration without selling or influencing independent Legal review.',
    classification='BILLABLE',
    pricing_method='CUSTOM_QUOTE',
    unit_label='case',
    customer_visible=true,
    updated_at=now()
where code='RIGHTS_DOCS';

-- Do not activate guessed rates or tax percentages. Existing quote creation
-- already fails closed when a service rate or tax rate is absent.
