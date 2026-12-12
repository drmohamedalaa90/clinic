-- V104: ECG/ECHO fees + simple finance overview for the whole team.

-- 1) Payment fields on ECG / ECHO bookings.
alter table public.diagnostic_bookings
  add column if not exists ecg_amount numeric,
  add column if not exists echo_amount numeric,
  add column if not exists payment_method text,
  add column if not exists paid_at timestamptz,
  add column if not exists paid_by uuid references public.profiles(id) on delete set null;

alter table public.diagnostic_bookings
  drop constraint if exists diagnostic_bookings_amounts_check,
  add constraint diagnostic_bookings_amounts_check
    check (coalesce(ecg_amount,0) >= 0 and coalesce(echo_amount,0) >= 0),
  drop constraint if exists diagnostic_bookings_payment_method_check,
  add constraint diagnostic_bookings_payment_method_check
    check (payment_method is null or payment_method in ('cash','instapay','card','bank_transfer'));

-- 2) Mark an ECG / ECHO as done and record what was paid.
create or replace function public.frontend_complete_diagnostic(
  p_id uuid,
  p_ecg_amount numeric,
  p_echo_amount numeric,
  p_method text
) returns void
language plpgsql
security definer
set search_path to ''
as $$
declare b public.diagnostic_bookings;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if not (private.has_role('owner') or private.has_role('manager')
          or private.has_role('deputy_manager') or private.has_role('secretary')) then
    raise exception 'Reception access required';
  end if;
  if p_method not in ('cash','instapay','card','bank_transfer') then
    raise exception 'Invalid payment method';
  end if;

  select * into b from public.diagnostic_bookings where id = p_id for update;
  if not found then raise exception 'Booking not found'; end if;
  if b.status <> 'booked' then raise exception 'Booking is already %', b.status; end if;

  update public.diagnostic_bookings set
    status = 'completed',
    ecg_amount = case when b.ecg then greatest(coalesce(p_ecg_amount,0),0) else null end,
    echo_amount = case when b.echo then greatest(coalesce(p_echo_amount,0),0) else null end,
    payment_method = p_method,
    paid_at = now(),
    paid_by = auth.uid()
  where id = p_id;
end $$;

revoke all on function public.frontend_complete_diagnostic(uuid,numeric,numeric,text) from public, anon;
grant execute on function public.frontend_complete_diagnostic(uuid,numeric,numeric,text) to authenticated;

-- 3) Default ECG / ECHO prices (kept in the existing price list).
create or replace function public.frontend_get_diagnostic_prices()
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  select jsonb_build_object(
    'ecg',  (select default_price from public.clinic_services where category='ecg'  and doctor_id is null and is_active order by updated_at desc limit 1),
    'echo', (select default_price from public.clinic_services where category='echo' and doctor_id is null and is_active order by updated_at desc limit 1)
  );
$$;

revoke all on function public.frontend_get_diagnostic_prices() from public, anon;
grant execute on function public.frontend_get_diagnostic_prices() to authenticated;

create or replace function public.frontend_set_diagnostic_prices(p_ecg numeric, p_echo numeric)
returns void
language plpgsql
security definer
set search_path to ''
as $$
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if not (private.has_role('owner') or private.has_role('manager') or private.has_role('deputy_manager')) then
    raise exception 'Management access required';
  end if;
  if coalesce(p_ecg,0) < 0 or coalesce(p_echo,0) < 0 then raise exception 'Prices cannot be negative'; end if;

  update public.clinic_services set default_price = p_ecg, updated_at = now()
    where category='ecg' and doctor_id is null;
  if not found then
    insert into public.clinic_services(name_en,name_ar,category,default_price)
    values ('ECG','رسم قلب','ecg',p_ecg);
  end if;

  update public.clinic_services set default_price = p_echo, updated_at = now()
    where category='echo' and doctor_id is null;
  if not found then
    insert into public.clinic_services(name_en,name_ar,category,default_price)
    values ('ECHO','إيكو','echo',p_echo);
  end if;
end $$;

revoke all on function public.frontend_set_diagnostic_prices(numeric,numeric) from public, anon;
grant execute on function public.frontend_set_diagnostic_prices(numeric,numeric) to authenticated;

-- 4) One simple overview for every clinic role (totals only, no patient details).
create or replace function public.frontend_finance_overview(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare r jsonb;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if not (private.has_role('owner') or private.has_role('manager') or private.has_role('deputy_manager')
          or private.has_role('secretary') or private.has_role('doctor')) then
    raise exception 'Clinic access required';
  end if;

  with bi as (
    select doctor_id, amount, payment_method
    from public.booking_income
    where is_voided = false
      and (received_at at time zone 'Africa/Cairo')::date between p_from and p_to
  ), dg as (
    select ecg, echo, coalesce(ecg_amount,0) ecg_amount, coalesce(echo_amount,0) echo_amount, payment_method
    from public.diagnostic_bookings
    where status = 'completed'
      and (coalesce(paid_at, scheduled_start) at time zone 'Africa/Cairo')::date between p_from and p_to
  ), ex as (
    select amount from public.clinic_expenses
    where is_voided = false
      and (expense_at at time zone 'Africa/Cairo')::date between p_from and p_to
  )
  select jsonb_build_object(
    'doctors', coalesce((
      select jsonb_agg(jsonb_build_object('doctor_id',doctor_id,'cases',cases,'amount',amount) order by amount desc)
      from (select doctor_id, count(*) cases, sum(amount) amount from bi group by doctor_id) d
    ), '[]'::jsonb),
    'ecg',  jsonb_build_object('cases',(select count(*) from dg where ecg),  'amount',(select coalesce(sum(ecg_amount),0)  from dg)),
    'echo', jsonb_build_object('cases',(select count(*) from dg where echo), 'amount',(select coalesce(sum(echo_amount),0) from dg)),
    'cash',     (select coalesce(sum(amount),0) from bi where payment_method='cash')
              + (select coalesce(sum(ecg_amount+echo_amount),0) from dg where payment_method='cash'),
    'instapay', (select coalesce(sum(amount),0) from bi where payment_method='instapay')
              + (select coalesce(sum(ecg_amount+echo_amount),0) from dg where payment_method='instapay'),
    'income',   (select coalesce(sum(amount),0) from bi)
              + (select coalesce(sum(ecg_amount+echo_amount),0) from dg),
    'expenses', (select coalesce(sum(amount),0) from ex)
  ) into r;

  return r;
end $$;

revoke all on function public.frontend_finance_overview(date,date) from public, anon;
grant execute on function public.frontend_finance_overview(date,date) to authenticated;
