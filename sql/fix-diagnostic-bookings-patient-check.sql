-- Fix diagnostic_bookings policies: the linked-appointment check compared
-- a.patient_id to itself, so any patient could be attached to an appointment.
begin;

drop policy if exists diagnostic_insert on public.diagnostic_bookings;
create policy diagnostic_insert on public.diagnostic_bookings
for insert to authenticated
with check (
  created_by = auth.uid()
  and (
    private.has_role('owner'::app_role)
    or private.has_role('manager'::app_role)
    or private.has_role('deputy_manager'::app_role)
    or private.has_role('secretary'::app_role)
    or (
      private.has_role('doctor'::app_role)
      and exists (
        select 1 from public.appointments a
        where a.id = diagnostic_bookings.appointment_id
          and a.doctor_id = auth.uid()
          and a.patient_id = diagnostic_bookings.patient_id
      )
    )
  )
  and (
    appointment_id is null
    or exists (
      select 1 from public.appointments a
      where a.id = diagnostic_bookings.appointment_id
        and a.patient_id = diagnostic_bookings.patient_id
    )
  )
);

drop policy if exists diagnostic_update on public.diagnostic_bookings;
create policy diagnostic_update on public.diagnostic_bookings
for update to authenticated
using (
  private.has_role('owner'::app_role)
  or private.has_role('manager'::app_role)
  or private.has_role('deputy_manager'::app_role)
  or private.has_role('secretary'::app_role)
)
with check (
  (
    private.has_role('owner'::app_role)
    or private.has_role('manager'::app_role)
    or private.has_role('deputy_manager'::app_role)
    or private.has_role('secretary'::app_role)
  )
  and (
    appointment_id is null
    or exists (
      select 1 from public.appointments a
      where a.id = diagnostic_bookings.appointment_id
        and a.patient_id = diagnostic_bookings.patient_id
    )
  )
);

commit;
