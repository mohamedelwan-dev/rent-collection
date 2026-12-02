-- Row Level Security, Data API grants and private payment-slip storage.
-- The server connects as the database owner for privileged operations; every
-- Supabase Data API role is limited to the policies below.

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;

create or replace function private.is_org_member(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.memberships m
    where m.org_id = p_org
      and m.user_id = (select auth.uid())
  );
$$;

create or replace function private.is_org_staff(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.memberships m
    where m.org_id = p_org
      and m.user_id = (select auth.uid())
      and m.role in ('manager', 'staff')
  );
$$;

create or replace function private.is_org_manager(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.memberships m
    where m.org_id = p_org
      and m.user_id = (select auth.uid())
      and m.role = 'manager'
  );
$$;

create or replace function private.is_lease_tenant(p_lease uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.leases l
    join public.tenants t on t.id = l.tenant_id and t.org_id = l.org_id
    where l.id = p_lease
      and t.user_id = (select auth.uid())
  );
$$;

create or replace function private.can_read_lease(p_lease uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.leases l
    where l.id = p_lease
      and (
        private.is_org_staff(l.org_id)
        or private.is_lease_tenant(l.id)
      )
  );
$$;

create or replace function private.can_read_payment(p_payment uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.payments p
    where p.id = p_payment
      and (
        private.is_org_staff(p.org_id)
        or private.is_lease_tenant(p.lease_id)
      )
  );
$$;

revoke all on function private.is_org_member(uuid) from public, anon;
revoke all on function private.is_org_staff(uuid) from public, anon;
revoke all on function private.is_org_manager(uuid) from public, anon;
revoke all on function private.is_lease_tenant(uuid) from public, anon;
revoke all on function private.can_read_lease(uuid) from public, anon;
revoke all on function private.can_read_payment(uuid) from public, anon;
grant execute on function private.is_org_member(uuid) to authenticated, service_role;
grant execute on function private.is_org_staff(uuid) to authenticated, service_role;
grant execute on function private.is_org_manager(uuid) to authenticated, service_role;
grant execute on function private.is_lease_tenant(uuid) to authenticated, service_role;
grant execute on function private.can_read_lease(uuid) to authenticated, service_role;
grant execute on function private.can_read_payment(uuid) to authenticated, service_role;

alter table public.organizations enable row level security;
alter table public.memberships enable row level security;
alter table public.units enable row level security;
alter table public.tenants enable row level security;
alter table public.leases enable row level security;
alter table public.invoices enable row level security;
alter table public.payments enable row level security;
alter table public.payment_allocations enable row level security;
alter table public.gateway_bills enable row level security;
alter table public.audit_log enable row level security;

create policy organizations_select on public.organizations
  for select to authenticated
  using (private.is_org_member(id));

create policy organizations_update on public.organizations
  for update to authenticated
  using (private.is_org_manager(id))
  with check (private.is_org_manager(id));

create policy memberships_select on public.memberships
  for select to authenticated
  using (user_id = (select auth.uid()) or private.is_org_manager(org_id));

create policy memberships_insert on public.memberships
  for insert to authenticated
  with check (private.is_org_manager(org_id));

create policy memberships_update on public.memberships
  for update to authenticated
  using (private.is_org_manager(org_id))
  with check (private.is_org_manager(org_id));

create policy memberships_delete on public.memberships
  for delete to authenticated
  using (private.is_org_manager(org_id));

create policy units_select on public.units
  for select to authenticated
  using (private.is_org_member(org_id));

create policy units_insert on public.units
  for insert to authenticated
  with check (private.is_org_manager(org_id));

create policy units_update on public.units
  for update to authenticated
  using (private.is_org_manager(org_id))
  with check (private.is_org_manager(org_id));

create policy units_delete on public.units
  for delete to authenticated
  using (private.is_org_manager(org_id));

create policy tenants_select on public.tenants
  for select to authenticated
  using (private.is_org_staff(org_id) or user_id = (select auth.uid()));

create policy tenants_insert on public.tenants
  for insert to authenticated
  with check (private.is_org_staff(org_id));

create policy tenants_update on public.tenants
  for update to authenticated
  using (private.is_org_staff(org_id))
  with check (private.is_org_staff(org_id));

create policy tenants_delete on public.tenants
  for delete to authenticated
  using (private.is_org_manager(org_id));

create policy leases_select on public.leases
  for select to authenticated
  using (private.can_read_lease(id));

create policy leases_insert on public.leases
  for insert to authenticated
  with check (private.is_org_manager(org_id));

create policy leases_update on public.leases
  for update to authenticated
  using (private.is_org_manager(org_id))
  with check (private.is_org_manager(org_id));

create policy leases_delete on public.leases
  for delete to authenticated
  using (private.is_org_manager(org_id));

create policy invoices_select on public.invoices
  for select to authenticated
  using (private.can_read_lease(lease_id));

create policy payments_select on public.payments
  for select to authenticated
  using (private.is_org_staff(org_id) or private.is_lease_tenant(lease_id));

create policy payment_allocations_select on public.payment_allocations
  for select to authenticated
  using (private.can_read_payment(payment_id));

create policy gateway_bills_select on public.gateway_bills
  for select to authenticated
  using (private.is_org_staff(org_id));

create policy audit_log_select on public.audit_log
  for select to authenticated
  using (private.is_org_manager(org_id));

-- No Data API role may write financial records directly. All mutations are
-- performed by authenticated server routes using trusted database records.
revoke all on all tables in schema public from anon;
revoke all on all tables in schema public from authenticated;
revoke all on all sequences in schema public from anon;
revoke all on all sequences in schema public from authenticated;

grant select on public.organizations to authenticated;
grant select on public.memberships to authenticated;
grant select on public.units to authenticated;
grant select on public.tenants to authenticated;
grant select on public.leases to authenticated;
grant select on public.invoices to authenticated;
grant select on public.payments to authenticated;
grant select on public.payment_allocations to authenticated;
grant select on public.gateway_bills to authenticated;
grant select on public.audit_log to authenticated;

alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;

-- Audit history must be append-only for every role, including the server role.
revoke update, delete, truncate on public.audit_log from public, anon, authenticated, service_role;

-- Private, organization-scoped payment slip storage.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'payment-slips',
  'payment-slips',
  false,
  5242880,
  array['image/jpeg', 'image/png', 'application/pdf']
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create policy payment_slips_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'payment-slips'
    and (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
    and private.is_org_member(((storage.foldername(name))[1])::uuid)
  );

create policy payment_slips_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'payment-slips'
    and (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
    and private.is_org_member(((storage.foldername(name))[1])::uuid)
    and array_length(storage.foldername(name), 1) >= 3
  );

create policy payment_slips_update on storage.objects
  for update to authenticated
  using (
    bucket_id = 'payment-slips'
    and (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
    and private.is_org_staff(((storage.foldername(name))[1])::uuid)
  )
  with check (
    bucket_id = 'payment-slips'
    and (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
    and private.is_org_staff(((storage.foldername(name))[1])::uuid)
  );

create policy payment_slips_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'payment-slips'
    and (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
    and private.is_org_staff(((storage.foldername(name))[1])::uuid)
  );
