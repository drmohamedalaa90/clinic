-- V119: one file per (phone number + name), safe merge of duplicate files,
--       and back-dated doctor visits for 9-10 Dec 2026 only (system was off).
--
-- Rules agreed with the owner (2026-12-12):
--   * Same number AND same name  -> never a second file (existing file is reused or the insert is refused).
--   * Same number, different name -> allowed (family members sharing a phone).
--   * Merge: management picks the file to keep and the files to merge into it; every linked record
--     is moved, empty fields are filled, the merged file is kept (inactive) with a full snapshot.

-- ---------------------------------------------------------------- helpers
create or replace function private.norm_phone(p text)
returns text language sql immutable set search_path to '' as $$
  select case
    when d = '' then null
    when d like '0020%' then '0' || substr(d, 5)
    when d like '20%' and length(d) = 12 then '0' || substr(d, 3)
    when d like '1%' and length(d) = 10 then '0' || d
    else d end
  from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') as d) x;
$$;

create or replace function private.norm_name(p text)
returns text language sql immutable set search_path to '' as $$
  select nullif(
    translate(
      regexp_replace(lower(coalesce(p, '')), '[\s\.\-_ـ]+', '', 'g'),
      'أإآٱةى', 'اااايه'),
    '');
$$;

create or replace function private.patient_phone(p public.patients)
returns text language sql stable set search_path to '' as $$
  select private.norm_phone(coalesce(nullif(p.mobile, ''), nullif(p.mobile_number, '')));
$$;

-- Active patient with the same number and the same (Arabic or English) name, oldest first.
create or replace function private.find_patient_match(p_arabic text, p_english text, p_mobile text, p_exclude uuid default null)
returns uuid language sql stable security definer set search_path to '' as $$
  select p.id
  from public.patients p
  where p.is_active
    and (p_exclude is null or p.id <> p_exclude)
    and private.norm_phone(p_mobile) is not null
    and private.patient_phone(p) = private.norm_phone(p_mobile)
    and (
         (private.norm_name(p_arabic) is not null and private.norm_name(p.arabic_name) = private.norm_name(p_arabic))
      or (private.norm_name(p_english) is not null and private.norm_name(p.english_name) = private.norm_name(p_english))
    )
  order by p.created_at
  limit 1;
$$;

-- ---------------------------------------------------------------- guard
create or replace function private.block_duplicate_patient_file()
returns trigger language plpgsql security definer set search_path to '' as $$
declare v_id uuid; v_mrn text;
begin
  if not new.is_active then return new; end if;
  if tg_op = 'UPDATE'
     and private.norm_phone(coalesce(nullif(new.mobile,''), nullif(new.mobile_number,'')))
         is not distinct from private.norm_phone(coalesce(nullif(old.mobile,''), nullif(old.mobile_number,'')))
     and private.norm_name(new.arabic_name) is not distinct from private.norm_name(old.arabic_name)
     and private.norm_name(new.english_name) is not distinct from private.norm_name(old.english_name)
     and old.is_active
  then
    return new; -- name/number unchanged: never block ordinary edits of existing files
  end if;
  v_id := private.find_patient_match(new.arabic_name, new.english_name,
            coalesce(nullif(new.mobile,''), nullif(new.mobile_number,'')), new.id);
  if v_id is not null then
    select medical_record_number into v_mrn from public.patients where id = v_id;
    raise exception 'يوجد ملف لنفس المريض بنفس الرقم (%). افتح الملف الموجود بدلاً من إنشاء ملف جديد. — This patient already has a file with this number (%).', v_mrn, v_mrn
      using errcode = 'unique_violation';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_block_duplicate_patient_file on public.patients;
create trigger trg_block_duplicate_patient_file
  before insert or update on public.patients
  for each row execute function private.block_duplicate_patient_file();

-- ------------------------------------------- reuse the existing file in every booking path
do $do$
declare
  r record; def text; new_def text;
begin
  for r in select * from (values
      ('frontend_create_patient_and_book',           'p_arabic_name', 'p_english_name', 'p_mobile'),
      ('frontend_create_patient_and_book_extra_case', 'p_arabic_name', 'p_english_name', 'p_mobile'),
      ('submit_public_booking',                      'p_arabic_name', 'null',           'p_whatsapp')
    ) v(fn, a, e, m)
  loop
    select pg_get_functiondef(p.oid) into def
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = r.fn;
    if def is null then raise exception 'function % not found', r.fn; end if;
    if position('find_patient_match' in def) > 0 then continue; end if;
    new_def := regexp_replace(def,
      '(insert\s+into\s+public\.patients[\s\S]*?into\s+v_patient\s*;)',
      format(E'select * into v_patient from public.patients where id = private.find_patient_match(%s, %s, %s);\n  if v_patient.id is null then\n  \\1\n  end if;', r.a, r.e, r.m),
      'i');
    if new_def = def then raise exception 'patient insert not found in %', r.fn; end if;
    execute new_def;
  end loop;

  select pg_get_functiondef(p.oid) into def
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'frontend_book_with_diagnostics';
  if position('find_patient_match' in def) = 0 then
    new_def := regexp_replace(def,
      '(insert\s+into\s+public\.patients[\s\S]*?returning\s+id\s+into\s+patient\s*;)',
      E'patient := private.find_patient_match(p_payload->>''p_arabic_name'', p_payload->>''p_english_name'', p_payload->>''p_mobile'');\nif patient is null then\n\\1\nend if;',
      'i');
    if new_def = def then raise exception 'patient insert not found in frontend_book_with_diagnostics'; end if;
    execute new_def;
  end if;
end;
$do$;

-- ---------------------------------------------------------------- merge
alter table public.patients
  add column if not exists merged_into uuid references public.patients(id),
  add column if not exists merged_at timestamptz,
  add column if not exists merged_by uuid;

create table if not exists public.patient_merge_log (
  id uuid primary key default gen_random_uuid(),
  kept_patient_id uuid not null references public.patients(id),
  merged_patient_id uuid not null references public.patients(id),
  merged_snapshot jsonb not null,
  moved_counts jsonb not null,
  merged_by uuid,
  merged_at timestamptz not null default now()
);
alter table public.patient_merge_log enable row level security;
drop policy if exists patient_merge_log_management_read on public.patient_merge_log;
create policy patient_merge_log_management_read on public.patient_merge_log
  for select to authenticated using (private.can_manage_attendance());
grant select on public.patient_merge_log to authenticated;

-- Triggers that must let a merge move records between files of the same person.
create or replace function private.protect_finalized_visit()
returns trigger language plpgsql set search_path to '' as $$
begin
  -- V119: a patient merge only re-points the visit to the kept file; nothing else may change.
  if current_setting('clinic.merging_patients', true) = 'on'
     and new.patient_id is distinct from old.patient_id
     and (to_jsonb(new) - 'patient_id' - 'updated_at') = (to_jsonb(old) - 'patient_id' - 'updated_at')
  then
    return new;
  end if;

  if old.finalized_at is not null then
    raise exception 'Finalized clinical records cannot be edited. Add an amendment instead.';
  end if;

  -- Identity of visit must never change.
  if new.id is distinct from old.id
     or new.appointment_id is distinct from old.appointment_id
     or new.patient_id is distinct from old.patient_id
     or new.doctor_id is distinct from old.doctor_id
  then
    raise exception 'Clinical visit identity cannot be changed';
  end if;

  return new;
end;
$$;

create or replace function public.clinic_block_past_appointment_slots()
returns trigger language plpgsql security definer set search_path to '' as $$
declare
  v_day date;
  v_clinic_end timestamptz;
  v_grace_end timestamptz;
begin
  -- V119: patient merge (same time and doctor) and the approved back-dated entries skip this guard.
  if current_setting('clinic.merging_patients', true) = 'on' and tg_op = 'UPDATE'
     and new.scheduled_start is not distinct from old.scheduled_start
     and new.doctor_id is not distinct from old.doctor_id then
    return new;
  end if;
  if current_setting('clinic.backdated_entry', true) = 'on' and new.booking_source = 'backdated' then
    return new;
  end if;

  if new.status not in ('booked','confirmed') then
    return new;
  end if;

  v_day := (new.scheduled_start at time zone 'Africa/Cairo')::date;

  select max(hs.slot_end) into v_clinic_end
  from private.hourly_slots_for_date(new.doctor_id, v_day) hs;

  if v_clinic_end is null then
    raise exception 'No valid clinic schedule exists for this appointment.';
  end if;

  v_grace_end := v_clinic_end + interval '2 hours';

  if now() > v_grace_end then
    raise exception 'The clinic booking window has closed.';
  end if;

  return new;
end;
$$;

create or replace function public.frontend_merge_patients(p_keep uuid, p_merge uuid[])
returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_keep public.patients%rowtype;
  v_m public.patients%rowtype;
  v_id uuid;
  v_counts jsonb;
  v_total jsonb := '{}'::jsonb;
  n int;
  v_tables text[] := array['appointments','clinical_visits','clinical_documents','referrals','invoices',
    'booking_income','public_booking_patient_tokens','diagnostic_bookings','booking_precheckin_edits',
    'owner_patient_change_log'];
  t text;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if not (private.has_role('owner') or private.has_role('manager') or private.has_role('deputy_manager')) then
    raise exception 'Management access required to merge patient files';
  end if;
  if p_keep is null or p_merge is null or cardinality(p_merge) = 0 then
    raise exception 'Choose the file to keep and at least one file to merge';
  end if;
  if p_keep = any(p_merge) then raise exception 'The kept file cannot also be merged'; end if;

  select * into v_keep from public.patients where id = p_keep for update;
  if not found or not v_keep.is_active then raise exception 'The file to keep was not found or is not active'; end if;

  perform set_config('clinic.merging_patients', 'on', true);

  foreach v_id in array p_merge loop
    select * into v_m from public.patients where id = v_id for update;
    if not found or not v_m.is_active then raise exception 'A file to merge was not found or was already merged'; end if;
    if private.patient_phone(v_m) is distinct from private.patient_phone(v_keep) then
      raise exception 'Only files with the same phone number can be merged (%).', v_m.medical_record_number;
    end if;

    v_counts := '{}'::jsonb;
    foreach t in array v_tables loop
      if to_regclass('public.' || t) is not null then
        execute format('update public.%I set patient_id = $1 where patient_id = $2', t) using p_keep, v_id;
        get diagnostics n = row_count;
        if n > 0 then v_counts := v_counts || jsonb_build_object(t, n); end if;
      end if;
    end loop;

    -- previous visits: one row per (patient, date)
    delete from public.previous_patient_visits m
    where m.patient_id = v_id
      and exists (select 1 from public.previous_patient_visits k where k.patient_id = p_keep and k.visit_date = m.visit_date);
    update public.previous_patient_visits set patient_id = p_keep where patient_id = v_id;
    get diagnostics n = row_count;
    if n > 0 then v_counts := v_counts || jsonb_build_object('previous_patient_visits', n); end if;

    -- fill what the kept file is missing; never overwrite what it already has
    update public.patients k set
      arabic_name              = coalesce(nullif(k.arabic_name,''), v_m.arabic_name),
      english_name             = coalesce(nullif(k.english_name,''), v_m.english_name),
      date_of_birth            = coalesce(k.date_of_birth, v_m.date_of_birth),
      birth_year               = coalesce(k.birth_year, v_m.birth_year),
      gender                   = coalesce(nullif(k.gender,''), v_m.gender),
      alternative_number       = coalesce(nullif(k.alternative_number,''), v_m.alternative_number),
      address                  = coalesce(nullif(k.address,''), v_m.address),
      residency_area           = coalesce(nullif(k.residency_area,''), v_m.residency_area),
      emergency_contact_name   = coalesce(nullif(k.emergency_contact_name,''), v_m.emergency_contact_name),
      emergency_contact_number = coalesce(nullif(k.emergency_contact_number,''), v_m.emergency_contact_number),
      diagnosis_summary = case
        when nullif(trim(v_m.diagnosis_summary),'') is null then k.diagnosis_summary
        when nullif(trim(k.diagnosis_summary),'') is null then v_m.diagnosis_summary
        when position(trim(v_m.diagnosis_summary) in k.diagnosis_summary) > 0 then k.diagnosis_summary
        else k.diagnosis_summary || E'\n' || v_m.diagnosis_summary end,
      most_important_notes = case
        when nullif(trim(v_m.most_important_notes),'') is null then k.most_important_notes
        when nullif(trim(k.most_important_notes),'') is null then v_m.most_important_notes
        when position(trim(v_m.most_important_notes) in k.most_important_notes) > 0 then k.most_important_notes
        else k.most_important_notes || E'\n' || v_m.most_important_notes end,
      created_at = least(k.created_at, v_m.created_at),
      updated_by = auth.uid()
    where k.id = p_keep;

    insert into public.patient_merge_log (kept_patient_id, merged_patient_id, merged_snapshot, moved_counts, merged_by)
    values (p_keep, v_id, to_jsonb(v_m), v_counts, auth.uid());

    update public.patients
      set is_active = false, merged_into = p_keep, merged_at = now(), merged_by = auth.uid(), updated_by = auth.uid()
      where id = v_id;

    v_total := v_total || jsonb_build_object(v_m.medical_record_number, v_counts);
  end loop;

  return jsonb_build_object('kept', v_keep.medical_record_number, 'merged', v_total);
end;
$$;
revoke all on function public.frontend_merge_patients(uuid, uuid[]) from public, anon;
grant execute on function public.frontend_merge_patients(uuid, uuid[]) to authenticated;

-- Groups of active files that share one phone number (management screen).
create or replace function public.frontend_patient_duplicate_groups()
returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  if not (private.has_role('owner') or private.has_role('manager') or private.has_role('deputy_manager')) then
    raise exception 'Management access required';
  end if;
  return coalesce((
    select jsonb_agg(g order by g->>'phone')
    from (
      select jsonb_build_object(
        'phone', ph,
        'files', jsonb_agg(jsonb_build_object(
          'id', p.id, 'mrn', p.medical_record_number, 'arabic_name', p.arabic_name,
          'english_name', p.english_name, 'birth_year', p.birth_year, 'created_at', p.created_at,
          'name_key', coalesce(private.norm_name(p.arabic_name), private.norm_name(p.english_name)),
          'appointments', (select count(*) from public.appointments a where a.patient_id = p.id),
          'visits', (select count(*) from public.clinical_visits v where v.patient_id = p.id),
          'previous_visits', (select count(*) from public.previous_patient_visits x where x.patient_id = p.id)
        ) order by p.created_at)) g
      from (select p.*, private.patient_phone(p) ph from public.patients p where p.is_active) p
      where ph is not null
      group by ph
      having count(*) > 1
    ) s
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.frontend_patient_duplicate_groups() from public, anon;
grant execute on function public.frontend_patient_duplicate_groups() to authenticated;

-- ---------------------------------------------------------------- back-dated visits (9-10 Dec 2026 only)
do $do$
declare def text; new_def text;
begin
  select pg_get_functiondef('private.enforce_valid_appointment_slot()'::regprocedure) into def;
  if position('backdated' in def) = 0 then
    new_def := regexp_replace(def, '(begin\s)',
      E'\\1\n  -- V119: approved back-dated entries (9-10 Dec 2026) are not live bookings.\n  if current_setting(''clinic.backdated_entry'', true) = ''on'' and new.booking_source = ''backdated'' then\n    if new.scheduled_end <= new.scheduled_start then raise exception ''Invalid time''; end if;\n    return new;\n  end if;\n', 'i');
    if new_def = def then raise exception 'begin not found'; end if;
    execute new_def;
  end if;

  select pg_get_functiondef('public.send_new_booking_webhook()'::regprocedure) into def;
  if position('backdated' in def) = 0 then
    new_def := regexp_replace(def, '(begin\s)',
      E'\\1\n  -- V119: no "new booking" push for back-dated entries.\n  if coalesce(new.booking_source, '''') = ''backdated'' then return new; end if;\n', 'i');
    if new_def = def then raise exception 'begin not found (webhook)'; end if;
    execute new_def;
  end if;
end;
$do$;

create or replace function public.frontend_add_backdated_visit(
  p_patient_id uuid,
  p_doctor uuid,
  p_day date,
  p_time time,
  p_type text default 'new',
  p_fee numeric default 0,
  p_payment_method text default 'cash',
  p_note text default null,
  p_arabic_name text default null,
  p_mobile text default null,
  p_birth_year integer default null
) returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_patient uuid := p_patient_id;
  v_start timestamptz;
  v_appt public.appointments%rowtype;
  v_note text := coalesce(nullif(trim(p_note), ''), 'حالة بأثر رجعي — النظام كان متوقفاً / Back-dated: system was off');
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if not (private.has_role('owner') or private.has_role('manager') or private.has_role('deputy_manager') or private.has_role('secretary')) then
    raise exception 'Reception access required';
  end if;
  if p_day not in (date '2026-12-09', date '2026-12-10') then
    raise exception 'الإضافة بأثر رجعي مسموحة فقط ليومي 9 و10 ديسمبر 2026 — Back-dated cases are only allowed for 9 and 10 December 2026';
  end if;
  if p_time is null then raise exception 'Time is required'; end if;
  if coalesce(p_type, 'new') not in ('new', 'follow_up') then raise exception 'Invalid visit type'; end if;
  if p_fee is null or p_fee < 0 then raise exception 'Fee cannot be negative'; end if;
  if p_payment_method not in ('cash','card','instapay','bank_transfer','other') then raise exception 'Invalid payment method'; end if;

  if v_patient is null then
    if nullif(trim(p_arabic_name), '') is null then raise exception 'Patient name is required'; end if;
    v_patient := private.find_patient_match(p_arabic_name, null, p_mobile);
    if v_patient is null then
      insert into public.patients (arabic_name, mobile, birth_year, is_active, created_by, updated_by)
      values (trim(p_arabic_name), nullif(trim(p_mobile), ''), p_birth_year, true, auth.uid(), auth.uid())
      returning id into v_patient;
    end if;
  elsif not exists (select 1 from public.patients where id = v_patient and is_active) then
    raise exception 'Active patient required';
  end if;

  v_start := (p_day + p_time) at time zone 'Africa/Cairo';

  perform set_config('clinic.backdated_entry', 'on', true);

  insert into public.appointments (
    patient_id, doctor_id, appointment_type, scheduled_start, scheduled_end, status, booking_source, notes,
    confirmed_at, checked_in_at, sent_to_doctor_at, consultation_started_at, consultation_ended_at,
    information_confirmed_at, information_confirmed_by, created_by, updated_by
  ) values (
    v_patient, p_doctor, coalesce(p_type, 'new')::public.appointment_type, v_start, v_start + interval '1 hour',
    'completed', 'backdated', v_note,
    v_start, v_start, v_start, v_start, v_start + interval '20 minutes',
    now(), auth.uid(), auth.uid(), auth.uid()
  ) returning * into v_appt;

  if p_fee > 0 then
    insert into public.booking_income (appointment_id, patient_id, doctor_id, amount, payment_method, note, received_at, received_by)
    values (v_appt.id, v_patient, p_doctor, p_fee, p_payment_method, v_note, v_start, auth.uid());
  end if;

  perform set_config('clinic.backdated_entry', 'off', true);

  return jsonb_build_object('appointment_id', v_appt.id, 'appointment_number', v_appt.appointment_number,
    'patient_id', v_patient,
    'patient_mrn', (select medical_record_number from public.patients where id = v_patient));
end;
$$;
revoke all on function public.frontend_add_backdated_visit(uuid, uuid, date, time, text, numeric, text, text, text, text, integer) from public, anon;
grant execute on function public.frontend_add_backdated_visit(uuid, uuid, date, time, text, numeric, text, text, text, text, integer) to authenticated;

-- V119b: allow the 'backdated' booking source.
alter table public.appointments drop constraint appointments_booking_source_check;
alter table public.appointments add constraint appointments_booking_source_check
  check (booking_source = any (array['staff'::text, 'public'::text, 'extra_case'::text, 'backdated'::text]));

-- V120: fix name matching (ة→ه, ى→ي were swapped), ignore tashkeel and doubled letters.
create or replace function private.norm_name(p text)
returns text language sql immutable set search_path to '' as $$
  select nullif(
    regexp_replace(
      translate(
        regexp_replace(lower(coalesce(p, '')), '[\s\.\-_ـً-ْٰ]+', '', 'g'),
        'أإآٱةى', 'ااااهي'),
      '(.)\1+', '\1', 'g'),
    '');
$$;
