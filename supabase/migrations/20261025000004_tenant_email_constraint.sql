-- Keep a case-insensitive uniqueness guarantee while also exposing a plain
-- (org_id, email) unique constraint for client upserts and foreign tooling.
drop index if exists public.tenants_org_email_key;

alter table public.tenants
  add constraint tenants_org_email_key unique (org_id, email);

create unique index tenants_org_email_lower_key
  on public.tenants (org_id, lower(email));
