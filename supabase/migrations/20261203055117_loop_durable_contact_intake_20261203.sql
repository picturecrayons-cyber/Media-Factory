create table if not exists public.loop_enquiries (
id uuid primary key default gen_random_uuid(),
name text not null check (char_length(name) between 2 and 120),
email text not null check (char_length(email) between 3 and 254),
enquiry_type text not null check (enquiry_type in ('General Enquiry','Technical Support','Billing / Payment Support','Partnership','Film Submission','Rights / Licensing','Copyright & Takedown','Grievance','Privacy / Data Request','Refund Request','Security Report','Other')),
subject text not null check (char_length(subject) between 3 and 180),
message text not null check (char_length(message) between 10 and 5000),
status text not null default 'received' check (status in ('received','in_review','resolved','closed')),
created_at timestamptz not null default now(),
updated_at timestamptz not null default now()
);
create index if not exists loop_enquiries_created_at_idx on public.loop_enquiries(created_at desc);
create index if not exists loop_enquiries_status_created_at_idx on public.loop_enquiries(status,created_at desc);
alter table public.loop_enquiries enable row level security;
revoke all on public.loop_enquiries from public,anon,authenticated;
grant insert on public.loop_enquiries to service_role;