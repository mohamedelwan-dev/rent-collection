-- Rent Collection assessment - core schema, invariants and integrity triggers.
-- Monetary values are stored as integer sen. Calendar values use DATE.

create extension if not exists pgcrypto;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) > 0),
  slug text not null check (slug ~ '^[a-z0-9][a-z0-9-]*$'),
  created_at timestamptz not null default now(),
  constraint organizations_slug_key unique (slug)
);

create table public.memberships (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('manager', 'staff', 'tenant')),
  created_at timestamptz not null default now(),
  constraint memberships_org_user_key unique (org_id, user_id)
);
create index memberships_user_id_idx on public.memberships (user_id);

create table public.units (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  label text not null check (length(btrim(label)) > 0),
  address text,
  monthly_rent_sen integer not null check (monthly_rent_sen > 0),
  created_at timestamptz not null default now(),
  constraint units_org_label_key unique (org_id, label),
  constraint units_org_id_id_key unique (org_id, id)
);
create index units_org_id_idx on public.units (org_id);

create table public.tenants (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid references auth.users (id) on delete set null,
  full_name text not null check (length(btrim(full_name)) > 0),
  email text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone text,
  created_at timestamptz not null default now(),
  constraint tenants_org_id_id_key unique (org_id, id)
);
create index tenants_org_id_idx on public.tenants (org_id);
create index tenants_user_id_idx on public.tenants (user_id);
create unique index tenants_org_email_key on public.tenants (org_id, lower(email));

create table public.leases (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  unit_id uuid not null,
  tenant_id uuid not null,
  start_date date not null,
  end_date date not null,
  monthly_rent_sen integer not null check (monthly_rent_sen > 0),
  deposit_sen integer not null default 0 check (deposit_sen >= 0),
  status text not null default 'active' check (status in ('active', 'ended', 'terminated')),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint leases_dates_check check (end_date >= start_date),
  constraint leases_org_unit_fk foreign key (org_id, unit_id)
    references public.units (org_id, id) on delete restrict,
  constraint leases_org_tenant_fk foreign key (org_id, tenant_id)
    references public.tenants (org_id, id) on delete restrict,
  constraint leases_org_id_id_key unique (org_id, id)
);
create index leases_org_id_idx on public.leases (org_id);
create index leases_unit_id_idx on public.leases (unit_id);
create index leases_tenant_id_idx on public.leases (tenant_id);
create unique index leases_one_active_per_unit_idx
  on public.leases (unit_id) where status = 'active';

create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  lease_id uuid not null,
  kind text not null check (kind in ('deposit', 'rent')),
  period_index integer not null check (period_index >= 0),
  period_start date not null,
  period_end date not null,
  due_date date not null,
  amount_sen integer not null check (amount_sen >= 0),
  paid_sen integer not null default 0 check (paid_sen >= 0),
  voided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint invoices_period_check check (period_end >= period_start),
  constraint invoices_paid_lte_amount_check check (paid_sen <= amount_sen),
  constraint invoices_deposit_index_check
    check ((kind = 'deposit' and period_index = 0) or (kind = 'rent' and period_index > 0)),
  constraint invoices_lease_period_key unique (lease_id, kind, period_index),
  constraint invoices_org_lease_fk foreign key (org_id, lease_id)
    references public.leases (org_id, id) on delete cascade,
  constraint invoices_org_id_id_key unique (org_id, id)
);
create index invoices_lease_due_idx on public.invoices (lease_id, due_date);
create index invoices_org_due_open_idx
  on public.invoices (org_id, due_date)
  where voided_at is null;

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  lease_id uuid not null,
  amount_sen integer not null check (amount_sen > 0),
  method text not null check (method in ('cash', 'bank_transfer', 'gateway')),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'void')),
  slip_path text,
  reference text,
  idempotency_key text,
  created_by uuid references auth.users (id) on delete set null,
  approved_by uuid references auth.users (id) on delete set null,
  approved_at timestamptz,
  rejected_by uuid references auth.users (id) on delete set null,
  rejected_at timestamptz,
  rejection_reason text,
  voided_by uuid references auth.users (id) on delete set null,
  voided_at timestamptz,
  void_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payments_org_lease_fk foreign key (org_id, lease_id)
    references public.leases (org_id, id) on delete restrict,
  constraint payments_org_id_id_key unique (org_id, id)
);
create index payments_org_status_approved_idx
  on public.payments (org_id, status, approved_at desc);
create index payments_lease_created_idx on public.payments (lease_id, created_at desc);
create unique index payments_org_idempotency_key
  on public.payments (org_id, idempotency_key)
  where idempotency_key is not null;

create table public.payment_allocations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  payment_id uuid not null,
  invoice_id uuid not null,
  amount_sen integer not null check (amount_sen > 0),
  created_at timestamptz not null default now(),
  constraint payment_allocations_payment_invoice_key unique (payment_id, invoice_id),
  constraint payment_allocations_org_payment_fk foreign key (org_id, payment_id)
    references public.payments (org_id, id) on delete cascade,
  constraint payment_allocations_org_invoice_fk foreign key (org_id, invoice_id)
    references public.invoices (org_id, id) on delete restrict
);
create index payment_allocations_payment_idx on public.payment_allocations (payment_id);
create index payment_allocations_invoice_idx on public.payment_allocations (invoice_id);

create table public.gateway_bills (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  invoice_id uuid not null,
  payment_id uuid references public.payments (id) on delete set null,
  bill_ref text not null check (length(bill_ref) >= 24),
  amount_sen integer not null check (amount_sen > 0),
  provider text not null default 'simulated',
  status text not null default 'pending'
    check (status in ('pending', 'paid', 'failed', 'cancelled', 'expired')),
  provider_event_id text,
  expires_at timestamptz,
  paid_at timestamptz,
  failure_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint gateway_bills_bill_ref_key unique (bill_ref),
  constraint gateway_bills_provider_event_key unique (provider_event_id),
  constraint gateway_bills_org_invoice_fk foreign key (org_id, invoice_id)
    references public.invoices (org_id, id) on delete cascade
);
create index gateway_bills_invoice_idx on public.gateway_bills (invoice_id);
create unique index gateway_bills_one_pending_per_invoice
  on public.gateway_bills (invoice_id) where status = 'pending';

create table public.audit_log (
  id bigint generated always as identity primary key,
  org_id uuid references public.organizations (id) on delete set null,
  actor_user_id uuid references auth.users (id) on delete set null,
  actor_type text not null default 'user' check (actor_type in ('user', 'system', 'gateway')),
  action text not null,
  entity_type text not null,
  entity_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index audit_log_org_created_idx on public.audit_log (org_id, created_at desc);
create index audit_log_entity_idx on public.audit_log (entity_type, entity_id);

create trigger leases_set_updated_at before update on public.leases
  for each row execute function public.set_updated_at();
create trigger invoices_set_updated_at before update on public.invoices
  for each row execute function public.set_updated_at();
create trigger payments_set_updated_at before update on public.payments
  for each row execute function public.set_updated_at();
create trigger gateway_bills_set_updated_at before update on public.gateway_bills
  for each row execute function public.set_updated_at();

-- Allocations are the source of truth. This trigger keeps invoice paid_sen in
-- sync while rejecting over-allocation under concurrent transactions.
create or replace function public.allocation_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment public.payments%rowtype;
  v_invoice public.invoices%rowtype;
  v_payment_allocated bigint;
begin
  if tg_op = 'INSERT' then
    select * into v_payment
      from public.payments where id = new.payment_id for update;
    if not found then
      raise exception 'payment_not_found' using errcode = '23503';
    end if;
    if v_payment.org_id <> new.org_id then
      raise exception 'allocation_org_mismatch' using errcode = '23514';
    end if;
    if v_payment.status <> 'approved' then
      raise exception 'payment_not_approved' using errcode = '23514';
    end if;

    select * into v_invoice
      from public.invoices where id = new.invoice_id for update;
    if not found then
      raise exception 'invoice_not_found' using errcode = '23503';
    end if;
    if v_invoice.org_id <> new.org_id or v_invoice.lease_id <> v_payment.lease_id then
      raise exception 'allocation_scope_mismatch' using errcode = '23514';
    end if;
    if v_invoice.voided_at is not null then
      raise exception 'invoice_void' using errcode = '23514';
    end if;
    if new.amount_sen <= 0 then
      raise exception 'allocation_amount_invalid' using errcode = '23514';
    end if;
    if v_invoice.paid_sen + new.amount_sen > v_invoice.amount_sen then
      raise exception 'invoice_over_allocated' using errcode = '23514';
    end if;

    select coalesce(sum(amount_sen), 0) into v_payment_allocated
      from public.payment_allocations where payment_id = new.payment_id;
    if v_payment_allocated + new.amount_sen > v_payment.amount_sen then
      raise exception 'payment_over_allocated' using errcode = '23514';
    end if;

    update public.invoices
      set paid_sen = paid_sen + new.amount_sen, updated_at = now()
      where id = new.invoice_id;
    return new;
  end if;

  if tg_op = 'DELETE' then
    update public.invoices
      set paid_sen = greatest(paid_sen - old.amount_sen, 0), updated_at = now()
      where id = old.invoice_id;
    return old;
  end if;

  raise exception 'allocation_guard_unexpected_op';
end;
$$;

create trigger payment_allocations_guard
  before insert or delete on public.payment_allocations
  for each row execute function public.allocation_guard();

create or replace function public.payment_transition_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.org_id <> old.org_id or new.lease_id <> old.lease_id
     or new.amount_sen <> old.amount_sen or new.method <> old.method then
    raise exception 'payment_immutable_fields' using errcode = '23514';
  end if;

  if old.status in ('rejected', 'void') and new.status <> old.status then
    raise exception 'payment_terminal_state' using errcode = '23514';
  end if;

  if old.status <> new.status then
    if not (
      (old.status = 'pending' and new.status in ('approved', 'rejected', 'void'))
      or (old.status = 'approved' and new.status = 'void')
    ) then
      raise exception 'payment_invalid_transition' using errcode = '23514';
    end if;
  end if;

  if new.status = 'approved' and old.status <> 'approved' then
    if new.approved_at is null or new.approved_by is null then
      raise exception 'payment_approval_metadata_required' using errcode = '23514';
    end if;
    if new.rejected_at is not null or new.voided_at is not null then
      raise exception 'payment_conflicting_metadata' using errcode = '23514';
    end if;
  end if;

  if new.status = 'rejected' and (new.rejected_at is null or new.rejected_by is null) then
    raise exception 'payment_rejection_metadata_required' using errcode = '23514';
  end if;

  if new.status = 'void' and (new.voided_at is null or new.voided_by is null) then
    raise exception 'payment_void_metadata_required' using errcode = '23514';
  end if;

  return new;
end;
$$;

create trigger payments_transition_guard
  before update on public.payments
  for each row execute function public.payment_transition_guard();

create or replace function public.gateway_bill_transition_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.bill_ref <> old.bill_ref or new.org_id <> old.org_id
     or new.invoice_id <> old.invoice_id or new.amount_sen <> old.amount_sen then
    raise exception 'gateway_bill_immutable_fields' using errcode = '23514';
  end if;

  if old.status in ('paid', 'cancelled', 'expired') and new.status <> old.status then
    raise exception 'gateway_bill_terminal_state' using errcode = '23514';
  end if;

  if old.status <> new.status and not (
    (old.status = 'pending' and new.status in ('paid', 'failed', 'cancelled', 'expired'))
    or (old.status = 'failed' and new.status = 'cancelled')
  ) then
    raise exception 'gateway_bill_invalid_transition' using errcode = '23514';
  end if;

  if new.status = 'paid' and (new.paid_at is null or new.payment_id is null) then
    raise exception 'gateway_bill_paid_metadata_required' using errcode = '23514';
  end if;

  return new;
end;
$$;

create trigger gateway_bills_transition_guard
  before update on public.gateway_bills
  for each row execute function public.gateway_bill_transition_guard();

create or replace function public.audit_log_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'audit_log_is_append_only' using errcode = '55000';
end;
$$;

create trigger audit_log_no_update
  before update on public.audit_log
  for each row execute function public.audit_log_append_only();
create trigger audit_log_no_delete
  before delete on public.audit_log
  for each row execute function public.audit_log_append_only();
