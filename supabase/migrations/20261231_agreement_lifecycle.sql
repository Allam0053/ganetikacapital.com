-- Boutique-fund agreement lifecycle: add 'superseded' status and status reason/timestamp columns
alter table public.signing_envelopes
drop constraint if exists signing_envelopes_status_check;

alter table public.signing_envelopes
add constraint signing_envelopes_status_check
check (status in ('draft', 'in_progress', 'completed', 'superseded', 'voided', 'declined'));

alter table public.signing_envelopes
add column if not exists status_reason text;

alter table public.signing_envelopes
add column if not exists status_updated_at timestamptz;
