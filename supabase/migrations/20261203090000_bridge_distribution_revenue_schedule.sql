-- Bridge Distribution Revenue Schedule
-- Testing/Preview first. No seed schedules are treated as contractual terms.
CREATE TABLE IF NOT EXISTS public.bridge_channel_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_key text NOT NULL,
  channel_name text NOT NULL,
  channel_type text NOT NULL CHECK (channel_type IN ('SVOD','AVOD','TVOD','BROADCAST','AGGREGATOR','FIXED_FEE','OTHER')),
  reporting_cadence text NOT NULL CHECK (reporting_cadence IN ('MONTHLY','QUARTERLY','FIXED_FEE','CONTRACT_DEFINED')),
  estimate_delay_days integer CHECK (estimate_delay_days IS NULL OR estimate_delay_days >= 0),
  payment_delay_days integer CHECK (payment_delay_days IS NULL OR payment_delay_days >= 0),
  payment_weekday smallint CHECK (payment_weekday IS NULL OR payment_weekday BETWEEN 0 AND 6),
  currency char(3),
  schedule_status text NOT NULL DEFAULT 'NOT_CONFIGURED'
    CHECK (schedule_status IN ('REFERENCE_ONLY','CONTRACT_CONFIRMED','NOT_CONFIGURED','INACTIVE')),
  source_reference text,
  effective_from date,
  effective_to date,
  created_by text REFERENCES public.bridge_profiles(user_id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT bridge_channel_schedule_effective_dates CHECK (effective_to IS NULL OR effective_from IS NULL OR effective_to >= effective_from)
);
CREATE UNIQUE INDEX IF NOT EXISTS bridge_channel_schedule_key_effective
  ON public.bridge_channel_schedules(channel_key, COALESCE(effective_from, DATE '0001-01-01'));

CREATE TABLE IF NOT EXISTS public.bridge_channel_statements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_schedule_id uuid REFERENCES public.bridge_channel_schedules(id) ON DELETE RESTRICT,
  channel_key text NOT NULL,
  statement_reference text NOT NULL,
  reporting_period_start date NOT NULL,
  reporting_period_end date NOT NULL,
  currency char(3) NOT NULL,
  source_filename text NOT NULL,
  source_object_key text NOT NULL,
  source_sha256 char(64) NOT NULL,
  import_status text NOT NULL DEFAULT 'IMPORTED'
    CHECK (import_status IN ('IMPORTED','MAPPING_REQUIRED','RECONCILIATION_REQUIRED','RECONCILED','DISPUTED')),
  imported_by text REFERENCES public.bridge_profiles(user_id) ON DELETE RESTRICT,
  imported_at timestamptz NOT NULL DEFAULT now(),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT bridge_channel_statement_period CHECK (reporting_period_end >= reporting_period_start),
  UNIQUE(channel_key, statement_reference, reporting_period_start, reporting_period_end),
  UNIQUE(source_sha256, channel_key)
);

CREATE TABLE IF NOT EXISTS public.bridge_channel_statement_rows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  statement_id uuid NOT NULL REFERENCES public.bridge_channel_statements(id) ON DELETE RESTRICT,
  source_row_key text NOT NULL,
  raw_row jsonb NOT NULL,
  bridge_title_id text REFERENCES public.bridge_titles(id) ON DELETE RESTRICT,
  language text,
  territory text,
  metric_type text NOT NULL CHECK (metric_type IN ('ESTIMATE','GROSS_EARNINGS','DEDUCTION','TAX_WITHHELD','REFUND','TRUE_UP','CHANNEL_PAYMENT')),
  amount_minor bigint NOT NULL,
  currency char(3) NOT NULL,
  reconciliation_status text NOT NULL DEFAULT 'UNMATCHED'
    CHECK (reconciliation_status IN ('UNMATCHED','MATCHED','REVIEW_REQUIRED','DISPUTED','VERIFIED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(statement_id, source_row_key)
);

CREATE TABLE IF NOT EXISTS public.bridge_channel_settlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_key text NOT NULL,
  statement_id uuid REFERENCES public.bridge_channel_statements(id) ON DELETE RESTRICT,
  settlement_reference text NOT NULL,
  settlement_period_start date,
  settlement_period_end date,
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  currency char(3) NOT NULL,
  received_at timestamptz,
  evidence_object_key text,
  verification_status text NOT NULL DEFAULT 'EVIDENCE_UNVERIFIED'
    CHECK (verification_status IN ('EVIDENCE_UNVERIFIED','RECONCILIATION_REQUIRED','VERIFIED','DISPUTED')),
  verified_by text REFERENCES public.bridge_profiles(user_id) ON DELETE RESTRICT,
  verified_at timestamptz,
  created_by text REFERENCES public.bridge_profiles(user_id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(channel_key, settlement_reference),
  CHECK ((verification_status = 'VERIFIED' AND verified_by IS NOT NULL AND verified_at IS NOT NULL) OR verification_status <> 'VERIFIED')
);

CREATE INDEX IF NOT EXISTS bridge_channel_statements_period_idx
  ON public.bridge_channel_statements(channel_key, reporting_period_end DESC);
CREATE INDEX IF NOT EXISTS bridge_channel_rows_title_idx
  ON public.bridge_channel_statement_rows(bridge_title_id, reconciliation_status);
CREATE INDEX IF NOT EXISTS bridge_channel_settlements_period_idx
  ON public.bridge_channel_settlements(channel_key, received_at DESC);

-- All access is through authenticated Bridge server functions using the service DB boundary.
-- No direct browser/API table access.
ALTER TABLE public.bridge_channel_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bridge_channel_statements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bridge_channel_statement_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bridge_channel_settlements ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.bridge_channel_schedules, public.bridge_channel_statements,
  public.bridge_channel_statement_rows, public.bridge_channel_settlements FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.bridge_channel_schedules TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.bridge_channel_statements TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.bridge_channel_statement_rows TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.bridge_channel_settlements TO service_role;
