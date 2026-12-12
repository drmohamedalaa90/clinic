-- V106: secretary shift from doctors' hours + check-in only from the clinic internet.

-- 1) Caller's public IP, as seen by the API gateway.
create or replace function private.request_ip()
returns text
language sql
stable
set search_path to ''
as $$
  select nullif(trim(coalesce(
    (current_setting('request.headers', true)::json ->> 'cf-connecting-ip'),
    split_part(current_setting('request.headers', true)::json ->> 'x-forwarded-for', ',', 1),
    (current_setting('request.headers', true)::json ->> 'x-real-ip')
  )), '');
$$;

-- 2) Registered clinic networks.
create table if not exists public.clinic_networks (
  id uuid primary key default gen_random_uuid(),
  ip text not null unique,
  label text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.clinic_networks enable row level security;

drop policy if exists "Management views clinic networks" on public.clinic_networks;
create policy "Management views clinic networks" on public.clinic_networks
  for select to authenticated
  using (private.can_manage_attendance());

-- Status for the page: my current address, whether it is the clinic, how many are registered.
create or replace function public.frontend_clinic_network_status()
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  select jsonb_build_object(
    'ip', case when private.can_manage_attendance() then private.request_ip() end,
    'is_clinic', exists (select 1 from public.clinic_networks n where n.ip = private.request_ip()),
    'registered', (select count(*) from public.clinic_networks)
  );
$$;

revoke all on function public.frontend_clinic_network_status() from public, anon;
grant execute on function public.frontend_clinic_network_status() to authenticated;

-- Management registers the network they are on right now (while in the clinic).
create or replace function public.frontend_register_clinic_network(p_label text default null)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare v_ip text := private.request_ip();
begin
  if not private.can_manage_attendance() then raise exception 'Management access required'; end if;
  if v_ip is null then raise exception 'Could not detect this network address'; end if;
  insert into public.clinic_networks(ip, label, created_by)
  values (v_ip, nullif(trim(p_label), ''), auth.uid())
  on conflict (ip) do update set label = coalesce(excluded.label, public.clinic_networks.label);
  return jsonb_build_object('ip', v_ip);
end $$;

revoke all on function public.frontend_register_clinic_network(text) from public, anon;
grant execute on function public.frontend_register_clinic_network(text) to authenticated;

create or replace function public.frontend_clear_clinic_networks()
returns void
language plpgsql
security definer
set search_path to ''
as $$
begin
  if not private.can_manage_attendance() then raise exception 'Management access required'; end if;
  delete from public.clinic_networks where true;
end $$;

revoke all on function public.frontend_clear_clinic_networks() from public, anon;
grant execute on function public.frontend_clear_clinic_networks() to authenticated;

-- 3) Guard: a staff member recording their OWN check-in / check-out must be on the clinic network.
--    Management entries (manual / adjust) and system jobs (no user) are not affected.
--    Until at least one clinic network is registered, the rule is not enforced.
create or replace function private.enforce_clinic_network_attendance()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  if auth.uid() is null
     or auth.uid() <> new.staff_id
     or private.can_manage_attendance()
     or not exists (select 1 from public.clinic_networks) then
    return new;
  end if;

  if tg_op = 'UPDATE'
     and new.check_in_at is not distinct from old.check_in_at
     and new.check_out_at is not distinct from old.check_out_at then
    return new;
  end if;

  if not exists (select 1 from public.clinic_networks n where n.ip = private.request_ip()) then
    raise exception 'CLINIC_NETWORK_REQUIRED: Check-in and check-out are only allowed from the clinic internet.';
  end if;

  return new;
end $$;

drop trigger if exists attendance_clinic_network_guard on public.attendance_records;
create trigger attendance_clinic_network_guard
  before insert or update on public.attendance_records
  for each row execute function private.enforce_clinic_network_attendance();

-- 4) Secretary shift = 30 min before the earliest doctor start .. latest doctor end, per weekday.
create or replace function public.frontend_sync_secretary_schedule(
  p_staff_id uuid,
  p_lead_minutes integer default 30
) returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_today date := (now() at time zone 'Africa/Cairo')::date;
  v_late smallint;
  v_early smallint;
  v_count integer := 0;
  r record;
begin
  if not private.can_manage_attendance() then raise exception 'Management access required'; end if;
  if p_lead_minutes < 0 or p_lead_minutes > 240 then raise exception 'Invalid lead time'; end if;
  if not exists (select 1 from public.user_roles where user_id = p_staff_id and role = 'secretary') then
    raise exception 'Not a secretary account';
  end if;

  -- keep her current grace settings
  select late_grace_minutes, early_leave_grace_minutes into v_late, v_early
  from public.staff_work_schedules
  where staff_id = p_staff_id and is_active
  order by effective_from desc limit 1;

  -- close current rows, drop future rows
  update public.staff_work_schedules
     set effective_until = v_today - 1, updated_at = now()
   where staff_id = p_staff_id and is_active
     and effective_from < v_today
     and (effective_until is null or effective_until >= v_today);

  update public.staff_work_schedules
     set is_active = false, updated_at = now()
   where staff_id = p_staff_id and is_active and effective_from >= v_today;

  for r in
    select h.weekday,
           min(h.start_time) - make_interval(mins => p_lead_minutes) as s,
           max(h.end_time) as e
    from public.doctor_working_hours h
    where h.is_active
      and h.effective_from <= v_today
      and (h.effective_until is null or h.effective_until >= v_today)
    group by h.weekday
  loop
    insert into public.staff_work_schedules(
      staff_id, weekday, start_time, end_time,
      late_grace_minutes, early_leave_grace_minutes,
      effective_from, effective_until, notes, is_active, created_by)
    values (
      p_staff_id, r.weekday, r.s::time, r.e::time,
      coalesce(v_late, 15), coalesce(v_early, 0),
      v_today, null, 'From doctors'' hours (' || p_lead_minutes || ' min before)', true, auth.uid());
    v_count := v_count + 1;
  end loop;

  return v_count;
end $$;

revoke all on function public.frontend_sync_secretary_schedule(uuid,integer) from public, anon;
grant execute on function public.frontend_sync_secretary_schedule(uuid,integer) to authenticated;

-- V106b (applied separately): IPv6 callers are matched by their /64 network.
-- private.request_ip() returns host(ip) for IPv4 and network(set_masklen(ip,64)) for IPv6.
