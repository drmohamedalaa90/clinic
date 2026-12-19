-- V122: after a patient is checked in, reception can
--   * correct the amount paid and the payment method (old values kept in booking_income_edits),
--   * say which doctor's InstaPay account received an InstaPay payment,
--   * move the booking to another date/time (kept in the appointments audit log).

alter table public.booking_income
  add column if not exists instapay_account uuid references public.profiles(id);
alter table public.booking_income_edits
  add column if not exists old_instapay_account uuid,
  add column if not exists new_instapay_account uuid;

-- The InstaPay account only makes sense for InstaPay payments.
create or replace function private.clear_instapay_account_when_not_instapay()
returns trigger language plpgsql set search_path to '' as $$
begin
  if new.payment_method is distinct from 'instapay' then new.instapay_account := null; end if;
  return new;
end;
$$;
drop trigger if exists trg_clear_instapay_account on public.booking_income;
create trigger trg_clear_instapay_account before insert or update on public.booking_income
  for each row execute function private.clear_instapay_account_when_not_instapay();

create or replace function private.is_reception()
returns boolean language sql stable security definer set search_path to '' as $$
  select private.has_role('owner') or private.has_role('manager') or private.has_role('deputy_manager') or private.has_role('secretary');
$$;

create or replace function private.is_active_doctor(p uuid)
returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.user_roles r join public.profiles pr on pr.id = r.user_id
                 where r.user_id = p and r.role = 'doctor' and pr.is_active);
$$;

-- Edit the paid amount / method / InstaPay account of a checked-in booking.
create or replace function public.frontend_edit_paid_fee(
  p_appointment_id uuid,
  p_amount numeric,
  p_payment_method text,
  p_instapay_account uuid default null,
  p_reason text default null
) returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_appt public.appointments%rowtype;
  v_inc public.booking_income%rowtype;
  v_old public.booking_income%rowtype;
  v_reason text := coalesce(nullif(trim(p_reason), ''), 'تصحيح بعد تأكيد الوصول / Corrected after check-in');
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if not private.is_reception() then raise exception 'Reception access required'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'المبلغ يجب أن يكون أكبر من صفر — Amount must be more than 0'; end if;
  if p_payment_method not in ('cash','card','instapay','bank_transfer','other') then raise exception 'Invalid payment method'; end if;
  if p_payment_method = 'instapay' and (p_instapay_account is null or not private.is_active_doctor(p_instapay_account)) then
    raise exception 'اختر حساب إنستاباي: د. أحمد أم د. محمد — Choose whose InstaPay account';
  end if;

  select * into v_appt from public.appointments where id = p_appointment_id for update;
  if not found then raise exception 'Appointment not found'; end if;
  if v_appt.checked_in_at is null then raise exception 'لم يتم تأكيد وصول هذا المريض بعد — This patient has not been checked in'; end if;

  -- one payment row per booking (unique); a voided row is reused when money is entered again
  select * into v_inc from public.booking_income where appointment_id = p_appointment_id
    order by is_voided, received_at desc limit 1 for update;

  if found then
    v_old := v_inc;
    if v_old.is_voided then v_old.amount := null; end if;
      update public.booking_income set
          amount = p_amount,
          payment_method = p_payment_method,
          instapay_account = case when p_payment_method = 'instapay' then p_instapay_account end,
          note = case when nullif(trim(coalesce(note,'')),'') is null then v_reason else note end,
          is_voided = false, void_reason = null, voided_at = null, voided_by = null,
          updated_at = now()
        where id = v_inc.id returning * into v_inc;
  else
    insert into public.booking_income (appointment_id, patient_id, doctor_id, amount, payment_method, instapay_account, note, received_at, received_by)
    values (v_appt.id, v_appt.patient_id, v_appt.doctor_id, p_amount, p_payment_method,
            case when p_payment_method = 'instapay' then p_instapay_account end, v_reason, v_appt.checked_in_at, auth.uid())
    returning * into v_inc;
  end if;

  insert into public.booking_income_edits (appointment_id, booking_income_id, old_amount, new_amount, old_payment_method, new_payment_method,
      old_note, new_note, reason, edited_by, old_instapay_account, new_instapay_account)
  values (v_appt.id, v_inc.id, v_old.amount, v_inc.amount, v_old.payment_method, v_inc.payment_method,
      v_old.note, v_inc.note, v_reason, auth.uid(), v_old.instapay_account, v_inc.instapay_account);

  return jsonb_build_object('appointment_id', v_appt.id, 'income_id', v_inc.id,
    'amount', v_inc.amount,
    'payment_method', v_inc.payment_method, 'instapay_account', v_inc.instapay_account);
end;
$$;
revoke all on function public.frontend_edit_paid_fee(uuid, numeric, text, uuid, text) from public, anon;
grant execute on function public.frontend_edit_paid_fee(uuid, numeric, text, uuid, text) to authenticated;

-- Attach the InstaPay account right after a check-in / extra case / back-dated entry was saved.
-- Without an appointment id it uses this user's latest InstaPay payment from the last 3 minutes.
create or replace function public.frontend_set_income_instapay_account(p_appointment_id uuid, p_account uuid)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_id uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if not private.is_reception() then raise exception 'Reception access required'; end if;
  if p_account is null or not private.is_active_doctor(p_account) then raise exception 'Choose a doctor account'; end if;

  select id into v_id from public.booking_income
   where not is_voided and payment_method = 'instapay'
     and (case when p_appointment_id is not null then appointment_id = p_appointment_id
               else received_by = auth.uid() and created_at > now() - interval '3 minutes' and instapay_account is null end)
   order by created_at desc limit 1;

  if v_id is null then return jsonb_build_object('updated', false); end if;
  update public.booking_income set instapay_account = p_account, updated_at = now() where id = v_id;
  return jsonb_build_object('updated', true, 'income_id', v_id);
end;
$$;
revoke all on function public.frontend_set_income_instapay_account(uuid, uuid) from public, anon;
grant execute on function public.frontend_set_income_instapay_account(uuid, uuid) to authenticated;

-- Move a checked-in booking to another date/time (corrects the date; the visit, payment and status stay with it).
create or replace function public.frontend_change_checked_in_date(p_appointment_id uuid, p_day date, p_time time, p_reason text default null)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_appt public.appointments%rowtype;
  v_start timestamptz;
  v_note text;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if not private.is_reception() then raise exception 'Reception access required'; end if;
  if p_day is null or p_time is null then raise exception 'Choose the date and time'; end if;

  select * into v_appt from public.appointments where id = p_appointment_id for update;
  if not found then raise exception 'Appointment not found'; end if;
  if v_appt.status in ('cancelled','rescheduled') then raise exception 'This booking was cancelled or rescheduled'; end if;

  v_start := (p_day + p_time) at time zone 'Africa/Cairo';
  if v_start = v_appt.scheduled_start then raise exception 'التاريخ والوقت لم يتغيرا — Date and time unchanged'; end if;

  v_note := format('نقل الموعد من %s إلى %s%s',
    to_char(v_appt.scheduled_start at time zone 'Africa/Cairo', 'YYYY-MM-DD HH24:MI'),
    to_char(v_start at time zone 'Africa/Cairo', 'YYYY-MM-DD HH24:MI'),
    coalesce(' — ' || nullif(trim(p_reason), ''), ''));

  -- A checked-in booking is no longer a free slot: skip the live slot/capacity checks.
  perform set_config('clinic.moving_checked_in', 'on', true);
  update public.appointments set
      scheduled_start = v_start,
      scheduled_end = v_start + (v_appt.scheduled_end - v_appt.scheduled_start),
      notes = concat_ws(E'\n', nullif(notes, ''), v_note),
      updated_by = auth.uid()
    where id = v_appt.id returning * into v_appt;
  perform set_config('clinic.moving_checked_in', 'off', true);

  return jsonb_build_object('appointment_id', v_appt.id, 'scheduled_start', v_appt.scheduled_start);
end;
$$;
revoke all on function public.frontend_change_checked_in_date(uuid, date, time, text) from public, anon;
grant execute on function public.frontend_change_checked_in_date(uuid, date, time, text) to authenticated;

-- Slot guards: let the move above through (only that function sets the flag).
do $do$
declare def text; new_def text;
begin
  select pg_get_functiondef('private.enforce_valid_appointment_slot()'::regprocedure) into def;
  if position('moving_checked_in' in def) = 0 then
    new_def := regexp_replace(def, '(begin\s)',
      E'\\1\n  -- V122: date correction of a checked-in booking (frontend_change_checked_in_date).\n  if current_setting(''clinic.moving_checked_in'', true) = ''on'' and tg_op = ''UPDATE'' then\n    if new.scheduled_end <= new.scheduled_start then raise exception ''Invalid time''; end if;\n    return new;\n  end if;\n', 'i');
    if new_def = def then raise exception 'begin not found'; end if;
    execute new_def;
  end if;

  select pg_get_functiondef('public.clinic_block_past_appointment_slots()'::regprocedure) into def;
  if position('moving_checked_in' in def) = 0 then
    new_def := regexp_replace(def, '(begin\s)',
      E'\\1\n  -- V122: date correction of a checked-in booking.\n  if current_setting(''clinic.moving_checked_in'', true) = ''on'' and tg_op = ''UPDATE'' then return new; end if;\n', 'i');
    if new_def = def then raise exception 'begin not found (past)'; end if;
    execute new_def;
  end if;
end;
$do$;

-- InstaPay totals per doctor account (Finance summary).
create or replace function public.frontend_instapay_by_account(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if not (private.is_reception() or private.has_role('doctor')) then raise exception 'Clinic access required'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('account', instapay_account, 'amount', amt, 'cases', n) order by amt desc)
    from (select instapay_account, sum(amount) amt, count(*) n from public.booking_income
          where not is_voided and payment_method = 'instapay'
            and (received_at at time zone 'Africa/Cairo')::date between p_from and p_to
          group by instapay_account) x), '[]'::jsonb);
end;
$$;
revoke all on function public.frontend_instapay_by_account(date, date) from public, anon;
grant execute on function public.frontend_instapay_by_account(date, date) to authenticated;
