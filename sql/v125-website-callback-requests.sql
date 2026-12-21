-- "Leave your name and number" requests from the public website
-- (used when a patient picks a doctor who is not taking online bookings).
-- Patients can only insert through submit_public_callback(); active clinic staff
-- can read them and mark them handled from the staff app home page.

create table if not exists public.callback_requests (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone text not null,
  doctor_username text,
  created_at timestamptz not null default now(),
  handled_at timestamptz,
  handled_by uuid references public.profiles(id) on delete set null
);
create index if not exists callback_requests_open on public.callback_requests(created_at desc) where handled_at is null;

alter table public.callback_requests enable row level security;

drop policy if exists callback_requests_staff_read on public.callback_requests;
create policy callback_requests_staff_read on public.callback_requests
  for select to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_active));

drop policy if exists callback_requests_staff_update on public.callback_requests;
create policy callback_requests_staff_update on public.callback_requests
  for update to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_active))
  with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_active));

grant select, update on public.callback_requests to authenticated;

create or replace function public.submit_public_callback(p_name text, p_phone text, p_doctor text default null)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_phone text;
  v_recent integer;
begin
  if length(trim(coalesce(p_name, ''))) < 2 then raise exception 'Name is required'; end if;
  v_phone := private.assert_valid_egypt_mobile(p_phone);

  select count(*) into v_recent from public.callback_requests
   where phone = v_phone and created_at > now() - interval '1 day';
  if v_recent >= 3 then raise exception 'This booking was already submitted'; end if;

  insert into public.callback_requests(name, phone, doctor_username)
  values (left(trim(p_name), 120), v_phone, nullif(left(trim(coalesce(p_doctor, '')), 60), ''));

  return jsonb_build_object('success', true);
end;
$$;

revoke all on function public.submit_public_callback(text, text, text) from public;
grant execute on function public.submit_public_callback(text, text, text) to anon, authenticated;
