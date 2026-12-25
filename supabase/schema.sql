-- Twinge accounts, reports and repair findings. Run once in a new Supabase project.
create table public.profiles (
  id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  shop text not null check (char_length(btrim(shop)) between 1 and 80),
  city text check (char_length(city) <= 60),
  created_at timestamptz not null default now()
);
create table public.reports (
  id uuid primary key default gen_random_uuid(),
  code text not null unique default substr(replace(gen_random_uuid()::text, '-', ''), 1, 12),
  owner uuid not null default auth.uid() references auth.users(id) on delete cascade,
  device text not null check (char_length(btrim(device)) between 1 and 100),
  source text not null check (source in ('browser', 'program')),
  config jsonb not null check (jsonb_typeof(config) = 'array' and octet_length(config::text) <= 16000),
  checks jsonb not null check (jsonb_typeof(checks) = 'array' and octet_length(checks::text) <= 32000),
  passed int not null default 0, faults int not null default 0, notes int not null default 0,
  created_at timestamptz not null default now()
);
create index reports_owner_created on public.reports (owner, created_at desc);
create table public.findings (
  report_id uuid primary key references public.reports(id) on delete cascade,
  owner uuid not null default auth.uid() references auth.users(id) on delete cascade,
  verdict text not null check (verdict in ('right', 'wrong', 'missed')),
  actual text check (char_length(actual) <= 300),
  cost int check (cost between 0 and 1000000),
  updated_at timestamptz not null default now()
);
create index findings_owner on public.findings (owner);

-- The counts come from the checks themselves, so a caller cannot send a total that disagrees with them.
create function public.reports_before_insert() returns trigger language plpgsql set search_path = '' as $$
begin
  if jsonb_array_length(new.checks) not between 1 and 60 then raise exception 'A report needs 1 to 60 checks'; end if;
  if exists (select 1 from jsonb_array_elements(new.checks) c where jsonb_typeof(c) <> 'object' or coalesce(c->>'status', '') not in ('ok', 'note', 'bad', 'unknown') or coalesce(c->>'name', '') = '')
    then raise exception 'A check is not valid'; end if;
  if (select count(*) from public.reports r where r.owner = new.owner and r.created_at > now() - interval '1 day') >= 200
    then raise exception 'Daily limit of 200 reports reached'; end if;
  select count(*) filter (where c->>'status' = 'ok'), count(*) filter (where c->>'status' = 'bad'), count(*) filter (where c->>'status' = 'note')
    into new.passed, new.faults, new.notes from jsonb_array_elements(new.checks) c;
  return new;
end $$;
create trigger reports_before_insert before insert on public.reports for each row execute function public.reports_before_insert();
create function public.findings_touch() returns trigger language plpgsql set search_path = '' as $$ begin new.updated_at = now(); return new; end $$;
create trigger findings_touch before update on public.findings for each row execute function public.findings_touch();

alter table public.profiles enable row level security;
alter table public.reports enable row level security;
alter table public.findings enable row level security;
create policy "own profile" on public.profiles for select to authenticated using (id = (select auth.uid()));
create policy "create own profile" on public.profiles for insert to authenticated with check (id = (select auth.uid()));
create policy "change own profile" on public.profiles for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));
create policy "own reports" on public.reports for select to authenticated using (owner = (select auth.uid()));
create policy "create own reports" on public.reports for insert to authenticated with check (owner = (select auth.uid()));
create policy "delete own reports" on public.reports for delete to authenticated using (owner = (select auth.uid()));
create policy "own findings" on public.findings for select to authenticated using (owner = (select auth.uid()));
create policy "add finding to own report" on public.findings for insert to authenticated with check (owner = (select auth.uid()) and exists (select 1 from public.reports r where r.id = report_id and r.owner = (select auth.uid())));
create policy "change own finding" on public.findings for update to authenticated using (owner = (select auth.uid())) with check (owner = (select auth.uid()) and exists (select 1 from public.reports r where r.id = report_id and r.owner = (select auth.uid())));

-- Column grants: code, owner, counts and dates can never be set by a caller, and a saved report can never be edited.
revoke all on public.profiles, public.reports, public.findings from anon, authenticated;
grant select, insert (shop, city), update (shop, city) on public.profiles to authenticated;
grant select, delete, insert (device, source, config, checks) on public.reports to authenticated;
grant select, insert (report_id, verdict, actual, cost), update (report_id, verdict, actual, cost) on public.findings to authenticated;

-- Anyone with the code can read one report. Nobody can list reports.
create function public.get_report(p_code text) returns json language sql stable security definer set search_path = '' as $$
  select json_build_object('code', r.code, 'device', r.device, 'source', r.source, 'config', r.config, 'checks', r.checks, 'passed', r.passed, 'faults', r.faults, 'notes', r.notes,
    'created_at', r.created_at, 'shop', p.shop, 'city', p.city)
  from public.reports r left join public.profiles p on p.id = r.owner where r.code = p_code
$$;
create function public.delete_account() returns void language sql security definer set search_path = '' as $$ delete from auth.users where id = auth.uid() $$;
revoke execute on function public.get_report(text), public.delete_account(), public.reports_before_insert(), public.findings_touch() from public, anon, authenticated;
grant execute on function public.get_report(text) to anon, authenticated;
grant execute on function public.delete_account() to authenticated;
