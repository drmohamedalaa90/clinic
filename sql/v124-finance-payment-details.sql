-- V124: the payments behind each Finance total (patient, date, amount, method, InstaPay account).
-- Same filters as frontend_finance_overview, so the list adds up to the totals.
create or replace function public.frontend_finance_payments(p_from date, p_to date)
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $$
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if not (private.is_reception() or private.has_role('doctor')) then raise exception 'Clinic access required'; end if;

  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.ts desc)
    from (
      select 'visit'::text kind, bi.appointment_id ref_id, bi.doctor_id,
             p.arabic_name, p.english_name,
             bi.received_at as ts, bi.amount, 0::numeric ecg_amount, 0::numeric echo_amount,
             bi.payment_method method, bi.instapay_account
        from public.booking_income bi
        left join public.patients p on p.id = bi.patient_id
       where not bi.is_voided
         and (bi.received_at at time zone 'Africa/Cairo')::date between p_from and p_to
      union all
      select 'diag', d.id, null,
             p.arabic_name, p.english_name,
             coalesce(d.paid_at, d.scheduled_start),
             coalesce(d.ecg_amount,0) + coalesce(d.echo_amount,0),
             coalesce(d.ecg_amount,0), coalesce(d.echo_amount,0),
             d.payment_method, d.instapay_account
        from public.diagnostic_bookings d
        left join public.patients p on p.id = d.patient_id
       where d.status = 'completed'
         and (coalesce(d.paid_at, d.scheduled_start) at time zone 'Africa/Cairo')::date between p_from and p_to
    ) x
  ), '[]'::jsonb);
end $$;

revoke all on function public.frontend_finance_payments(date, date) from public, anon;
grant execute on function public.frontend_finance_payments(date, date) to authenticated;
