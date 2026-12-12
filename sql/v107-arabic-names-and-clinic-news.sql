-- V107: Arabic display names for users + clinic news (dashboard carousel).

-- 1) Arabic display name
alter table public.profiles add column if not exists display_name_ar text;

update public.profiles set display_name_ar = 'د أحمد علاء'
 where display_name_ar is null and lower(username) = 'ahmed.alaa';
update public.profiles set display_name_ar = 'د محمد علاء'
 where display_name_ar is null and lower(username) in ('mohamed.alaa','mohamed.alaa.owner');

-- Every signed-in active staff member can read the Arabic names (names only).
create or replace function public.frontend_user_arabic_names()
returns table(id uuid, display_name_ar text)
language sql
stable
security definer
set search_path to ''
as $$
  select p.id, p.display_name_ar
  from public.profiles p
  where p.display_name_ar is not null
    and exists (select 1 from public.profiles me where me.id = auth.uid() and me.is_active);
$$;
revoke all on function public.frontend_user_arabic_names() from public, anon;
grant execute on function public.frontend_user_arabic_names() to authenticated;

create or replace function public.frontend_owner_set_arabic_name(p_user_id uuid, p_name text)
returns void
language plpgsql
security definer
set search_path to ''
as $$
begin
  if not private.has_role('owner') then raise exception 'Owner access required'; end if;
  update public.profiles
     set display_name_ar = nullif(left(trim(coalesce(p_name,'')), 150), ''), updated_at = now()
   where id = p_user_id;
  if not found then raise exception 'User not found'; end if;
end $$;
revoke all on function public.frontend_owner_set_arabic_name(uuid,text) from public, anon;
grant execute on function public.frontend_owner_set_arabic_name(uuid,text) to authenticated;

-- 2) Clinic news
create table if not exists public.clinic_news (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) between 1 and 200),
  body text check (body is null or length(body) <= 5000),
  image_path text,
  is_published boolean not null default true,
  sort_order integer not null default 0,
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.clinic_news enable row level security;

drop policy if exists "Staff read published news" on public.clinic_news;
create policy "Staff read published news" on public.clinic_news
  for select to authenticated
  using (
    (is_published and exists (select 1 from public.profiles me where me.id = auth.uid() and me.is_active))
    or private.has_role('owner') or private.has_role('manager') or private.has_role('deputy_manager')
  );

drop policy if exists "Management writes news" on public.clinic_news;
create policy "Management writes news" on public.clinic_news
  for all to authenticated
  using (private.has_role('owner') or private.has_role('manager') or private.has_role('deputy_manager'))
  with check (private.has_role('owner') or private.has_role('manager') or private.has_role('deputy_manager'));

grant select, insert, update, delete on public.clinic_news to authenticated;

-- 3) News images: private bucket, staff read, management write.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('clinic-news', 'clinic-news', false, 5242880, array['image/jpeg','image/png','image/webp','image/gif'])
on conflict (id) do nothing;

drop policy if exists "Staff read news images" on storage.objects;
create policy "Staff read news images" on storage.objects
  for select to authenticated
  using (bucket_id = 'clinic-news'
         and exists (select 1 from public.profiles me where me.id = auth.uid() and me.is_active));

drop policy if exists "Management upload news images" on storage.objects;
create policy "Management upload news images" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'clinic-news'
              and (private.has_role('owner') or private.has_role('manager') or private.has_role('deputy_manager')));

drop policy if exists "Management delete news images" on storage.objects;
create policy "Management delete news images" on storage.objects
  for delete to authenticated
  using (bucket_id = 'clinic-news'
         and (private.has_role('owner') or private.has_role('manager') or private.has_role('deputy_manager')));

-- V108 fix: storage.objects evaluates every INSERT/SELECT policy, so the callers
-- must be able to execute the helper checks used by the other buckets' policies.
grant execute on function private.can_manage_finance() to authenticated;
grant execute on function private.can_read_clinical_file(text) to authenticated;
