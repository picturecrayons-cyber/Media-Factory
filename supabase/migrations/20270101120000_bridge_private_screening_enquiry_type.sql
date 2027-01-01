-- Private Screening Enquiry (Bridge B2B, not Loop): allow a dedicated
-- enquiry_type. NOT applied by the 2027-01-01 bundle deploy; live intake
-- uses enquiry_type='OTHER' + '[PRIVATE SCREENING ENQUIRY]' message prefix
-- + source='bridge_private_screening' until this is applied and the
-- intake is switched over. Quote on enquiry; no price stored here.
alter table public.bridge_business_enquiries
  drop constraint if exists bridge_business_enquiries_enquiry_type_check;
alter table public.bridge_business_enquiries
  add constraint bridge_business_enquiries_enquiry_type_check
  check (enquiry_type in (
    'FILM_SUBMISSION','BUYER_ACCESS','FILM_LICENSING',
    'MEDIA_SERVICES','MEDIA_STORAGE','DISTRIBUTION_PARTNERSHIP',
    'PRIVATE_SCREENING','OTHER'
  ));
