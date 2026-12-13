-- Ganetika Capital Partners: Multi-Party LP/GP Document Signing Platform
-- Idempotent PostgreSQL & Supabase Storage migration

-- 1. Tables
create table if not exists public.signing_envelopes (
    id uuid primary key default gen_random_uuid(),
    title text not null,
    message text,
    signing_mode text not null default 'sequential' check (signing_mode in ('sequential', 'parallel')),
    status text not null default 'draft' check (status in ('draft', 'in_progress', 'completed', 'voided', 'declined')),
    original_file_path text not null,
    current_file_path text not null,
    final_file_path text,
    original_sha256 text not null,
    final_sha256 text,
    page_count integer not null default 1 check (page_count >= 1),
    created_by text not null,
    created_at timestamptz not null default now(),
    sent_at timestamptz,
    completed_at timestamptz,
    voided_at timestamptz,
    void_reason text,
    lock_token uuid,
    lock_expires_at timestamptz
);

create table if not exists public.envelope_signers (
    id uuid primary key default gen_random_uuid(),
    envelope_id uuid not null references public.signing_envelopes(id) on delete cascade,
    email text not null,
    full_name text not null,
    role text not null default 'lp' check (role in ('gp', 'lp')),
    color_hex text not null default '#C4984F',
    sign_order integer not null default 1 check (sign_order >= 1),
    status text not null default 'draft' check (status in ('draft', 'waiting', 'pending', 'signed', 'declined')),
    notified_at timestamptz,
    viewed_at timestamptz,
    consent_accepted_at timestamptz,
    signed_at timestamptz,
    declined_at timestamptz,
    decline_reason text,
    signer_ip text,
    signer_user_agent text,
    signature_image_path text,
    initials_image_path text,
    created_at timestamptz not null default now(),
    unique (envelope_id, email)
);

create table if not exists public.envelope_fields (
    id uuid primary key default gen_random_uuid(),
    envelope_id uuid not null references public.signing_envelopes(id) on delete cascade,
    signer_id uuid not null references public.envelope_signers(id) on delete cascade,
    field_type text not null check (field_type in ('signature', 'initials', 'date', 'name', 'text')),
    label text,
    page_number integer not null check (page_number >= 1),
    x_pct double precision not null check (x_pct >= 0 and x_pct <= 100),
    y_pct double precision not null check (y_pct >= 0 and y_pct <= 100),
    w_pct double precision not null check (w_pct > 0 and w_pct <= 100),
    h_pct double precision not null check (h_pct > 0 and h_pct <= 100),
    required boolean not null default true,
    value text,
    filled_at timestamptz,
    created_at timestamptz not null default now()
);

create table if not exists public.envelope_audit_events (
    id bigserial primary key,
    envelope_id uuid not null references public.signing_envelopes(id) on delete cascade,
    actor_email text not null,
    event_type text not null,
    ip_address text,
    user_agent text,
    metadata jsonb not null default '{}'::jsonb,
    created_at timestamptz not null default now()
);

-- 2. Indexes
create index if not exists idx_signing_envelopes_status on public.signing_envelopes (status, created_at desc);
create index if not exists idx_envelope_signers_envelope on public.envelope_signers (envelope_id, sign_order);
create index if not exists idx_envelope_signers_email_lower on public.envelope_signers (lower(email));
create index if not exists idx_envelope_fields_envelope on public.envelope_fields (envelope_id);
create index if not exists idx_envelope_fields_signer on public.envelope_fields (signer_id);
create index if not exists idx_envelope_audit_envelope_created on public.envelope_audit_events (envelope_id, created_at asc);

-- 3. SECURITY DEFINER Helper Functions (preventing RLS recursion)
create or replace function public.is_portal_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
    select exists (
        select 1
        from public.approved_partners ap
        where lower(ap.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
          and ap.is_admin = true
    );
$$;

create or replace function public.is_envelope_participant(p_envelope_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
    select exists (
        select 1
        from public.envelope_signers es
        where es.envelope_id = p_envelope_id
          and lower(es.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
    );
$$;

create or replace function public.claim_envelope_lock(
    p_envelope_id uuid,
    p_token uuid,
    p_ttl_seconds integer default 45
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
    update public.signing_envelopes
    set
        lock_token = p_token,
        lock_expires_at = now() + make_interval(secs => greatest(p_ttl_seconds, 5))
    where id = p_envelope_id
      and (lock_token is null or lock_expires_at < now());

    return found;
end;
$$;

create or replace function public.release_envelope_lock(
    p_envelope_id uuid,
    p_token uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
    update public.signing_envelopes
    set
        lock_token = null,
        lock_expires_at = null
    where id = p_envelope_id
      and lock_token = p_token;
end;
$$;

-- Restrict lock RPCs to service_role only
revoke all on function public.claim_envelope_lock(uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.claim_envelope_lock(uuid, uuid, integer) to service_role;

revoke all on function public.release_envelope_lock(uuid, uuid) from public, anon, authenticated;
grant execute on function public.release_envelope_lock(uuid, uuid) to service_role;

-- 4. Immutable Audit Trail Trigger
create or replace function public.prevent_audit_mutation()
returns trigger
language plpgsql
as $$
begin
    raise exception 'envelope_audit_events is append-only and cannot be modified or deleted';
end;
$$;

drop trigger if exists trg_prevent_audit_mutation on public.envelope_audit_events;
create trigger trg_prevent_audit_mutation
before update or delete on public.envelope_audit_events
for each row execute function public.prevent_audit_mutation();

-- 5. Row Level Security
alter table public.signing_envelopes enable row level security;
alter table public.envelope_signers enable row level security;
alter table public.envelope_fields enable row level security;
alter table public.envelope_audit_events enable row level security;

drop policy if exists "Participants and admins can view envelopes" on public.signing_envelopes;
create policy "Participants and admins can view envelopes"
on public.signing_envelopes
for select
to authenticated
using (
    public.is_portal_admin()
    or public.is_envelope_participant(id)
);

drop policy if exists "Participants and admins can view envelope signers" on public.envelope_signers;
create policy "Participants and admins can view envelope signers"
on public.envelope_signers
for select
to authenticated
using (
    public.is_portal_admin()
    or public.is_envelope_participant(envelope_id)
);

drop policy if exists "Participants and admins can view envelope fields" on public.envelope_fields;
create policy "Participants and admins can view envelope fields"
on public.envelope_fields
for select
to authenticated
using (
    public.is_portal_admin()
    or public.is_envelope_participant(envelope_id)
);

drop policy if exists "Participants and admins can view envelope audit events" on public.envelope_audit_events;
create policy "Participants and admins can view envelope audit events"
on public.envelope_audit_events
for select
to authenticated
using (
    public.is_portal_admin()
    or public.is_envelope_participant(envelope_id)
);

-- Allow admins to list approved_partners in Agreement Builder
drop policy if exists "Admins can view all approved partners" on public.approved_partners;
create policy "Admins can view all approved partners"
on public.approved_partners
for select
to authenticated
using (
    public.is_portal_admin()
);

-- 6. Private Storage Bucket `lp-agreements`
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
    'lp-agreements',
    'lp-agreements',
    false,
    52428800,
    array['application/pdf', 'image/png']
)
on conflict (id) do update
set
    public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Admins can upload draft PDFs to lp-agreements" on storage.objects;
create policy "Admins can upload draft PDFs to lp-agreements"
on storage.objects
for insert
to authenticated
with check (
    bucket_id = 'lp-agreements'
    and name like 'drafts/%'
    and public.is_portal_admin()
);
