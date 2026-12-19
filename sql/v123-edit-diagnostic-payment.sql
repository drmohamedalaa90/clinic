-- V123: ECG/ECHO payments — edit amount/method after "Done", and whose InstaPay account received it.

alter table public.diagnostic_bookings add column if not exists instapay_account uuid references public.profiles(id);

drop trigger if exists trg_clear_diag_instapay_account on public.diagnostic_bookings;
create trigger trg_clear_diag_instapay_account before insert or update on public.diagnostic_bookings
  for each row execute function private.clear_instapay_account_when_not_instapay();

create table if not exists public.diagnostic_payment_edits (
  id uuid primary key default gen_random_uuid(),
  diagnostic_booking_id uuid not null references public.diagnostic_bookings(id),
  old_ecg_amount numeric, new_ecg_amount numeric,
  old_echo_amount numeric, new_echo_amount numeric,
  old_payment_method text, new_payment_method text,
  old_instapay_account uuid, new_instapay_account uuid,
  reason text, edited_by uuid, edited_at timestamptz not null default now()
);
alter table public.diagnostic_payment_edits enable row level security;
drop policy if exists diagnostic_payment_edits_read on public.diagnostic_payment_edits;
create policy diagnostic_payment_edits_read on public.diagnostic_payment_edits for select to authenticated using (private.is_reception());
grant select on public.diagnostic_payment_edits to authenticated;

create or replace function public.frontend_edit_diagnostic_payment(
  p_id uuid, p_ecg_amount numeric, p_echo_amount numeric, p_method text,
  p_instapay_account uuid default null, p_reason text default null
) returns jsonb language plpgsql security definer set search_path to '' as $$
declare b public.diagnostic_bookings%rowtype; n public.diagnostic_bookings%rowtype;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if not private.is_reception() then raise exception 'Reception access required'; end if;
  if p_method not in ('cash','instapay','card','bank_transfer') then raise exception 'Invalid payment method'; end if;
  if coalesce(p_ecg_amount,0) < 0 or coalesce(p_echo_amount,0) < 0 then raise exception 'المبلغ غير صحيح — Invalid amount'; end if;
  if p_method = 'instapay' and (p_instapay_account is null or not private.is_active_doctor(p_instapay_account)) then
    raise exception 'اختر حساب إنستاباي: د. أحمد أم د. محمد — Choose whose InstaPay account';
  end if;

  select * into b from public.diagnostic_bookings where id = p_id for update;
  if not found then raise exception 'Booking not found'; end if;
  if b.status <> 'completed' then raise exception 'يمكن تعديل الدفع بعد الضغط على «تم» فقط — Only completed ECG/ECHO can be edited'; end if;

  update public.diagnostic_bookings set
      ecg_amount  = case when ecg  then greatest(coalesce(p_ecg_amount,0),0)  else null end,
      echo_amount = case when echo then greatest(coalesce(p_echo_amount,0),0) else null end,
      payment_method = p_method,
      instapay_account = case when p_method = 'instapay' then p_instapay_account end
    where id = p_id returning * into n;

  insert into public.diagnostic_payment_edits (diagnostic_booking_id, old_ecg_amount, new_ecg_amount, old_echo_amount, new_echo_amount,
      old_payment_method, new_payment_method, old_instapay_account, new_instapay_account, reason, edited_by)
  values (p_id, b.ecg_amount, n.ecg_amount, b.echo_amount, n.echo_amount, b.payment_method, n.payment_method,
      b.instapay_account, n.instapay_account, coalesce(nullif(trim(p_reason),''), 'تصحيح بعد الإتمام / Corrected after done'), auth.uid());

  return jsonb_build_object('id', p_id, 'ecg_amount', n.ecg_amount, 'echo_amount', n.echo_amount,
    'payment_method', n.payment_method, 'instapay_account', n.instapay_account);
end;
$$;
revoke all on function public.frontend_edit_diagnostic_payment(uuid, numeric, numeric, text, uuid, text) from public, anon;
grant execute on function public.frontend_edit_diagnostic_payment(uuid, numeric, numeric, text, uuid, text) to authenticated;

-- Set the account right after "Done" with InstaPay.
create or replace function public.frontend_set_diagnostic_instapay_account(p_id uuid, p_account uuid)
returns jsonb language plpgsql security definer set search_path to '' as $$
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if not private.is_reception() then raise exception 'Reception access required'; end if;
  if p_account is null or not private.is_active_doctor(p_account) then raise exception 'Choose a doctor account'; end if;
  update public.diagnostic_bookings set instapay_account = p_account where id = p_id and payment_method = 'instapay';
  return jsonb_build_object('updated', found);
end;
$$;
revoke all on function public.frontend_set_diagnostic_instapay_account(uuid, uuid) from public, anon;
grant execute on function public.frontend_set_diagnostic_instapay_account(uuid, uuid) to authenticated;

-- InstaPay per doctor account now includes ECG/ECHO.
create or replace function public.frontend_instapay_by_account(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if not (private.is_reception() or private.has_role('doctor')) then raise exception 'Clinic access required'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('account', acct, 'amount', amt, 'cases', n) order by amt desc)
    from (
      select acct, sum(amount) amt, count(*) n from (
        select instapay_account acct, amount from public.booking_income
         where not is_voided and payment_method = 'instapay'
           and (received_at at time zone 'Africa/Cairo')::date between p_from and p_to
        union all
        select instapay_account, coalesce(ecg_amount,0) + coalesce(echo_amount,0) from public.diagnostic_bookings
         where status = 'completed' and payment_method = 'instapay'
           and (coalesce(paid_at, scheduled_start) at time zone 'Africa/Cairo')::date between p_from and p_to
      ) u group by acct
    ) x), '[]'::jsonb);
end;
$$;
