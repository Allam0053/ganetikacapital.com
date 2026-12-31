-- Add full_name column to approved_partners for proper LP/GP display names
alter table public.approved_partners
add column if not exists full_name text;
