begin;

-- Add Auth user IDs here only after the institution approves staff access.
create table public.nunbit_staff (
  user_id uuid primary key references auth.users(id) on delete cascade
);

create table public.nunbit_activity_records (
  id text primary key check (id ~ '^[a-zA-Z0-9-]{1,129}$'),
  revision integer not null default 1,
  payload jsonb check (
    payload is null or (
      jsonb_typeof(payload) = 'object'
      and payload ? 'id'
      and payload->>'id' is not distinct from id
    )
  )
);

create function public.nunbit_next_revision() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.revision := old.revision + 1;
  return new;
end;
$$;

create trigger nunbit_next_revision
before update on public.nunbit_activity_records
for each row execute function public.nunbit_next_revision();

revoke all on public.nunbit_staff, public.nunbit_activity_records from public, anon, authenticated;
revoke all on function public.nunbit_next_revision() from public, anon, authenticated;
grant select on public.nunbit_staff, public.nunbit_activity_records to authenticated;
grant insert (id, payload), update (payload) on public.nunbit_activity_records to authenticated;

alter table public.nunbit_staff enable row level security;
alter table public.nunbit_activity_records enable row level security;

create policy own_staff_membership on public.nunbit_staff
for select to authenticated using (user_id = (select auth.uid()));

create policy staff_read_records on public.nunbit_activity_records
for select to authenticated using (exists (select 1 from public.nunbit_staff));

create policy staff_insert_records on public.nunbit_activity_records
for insert to authenticated
with check (payload is not null and exists (select 1 from public.nunbit_staff));

-- A deleted ID keeps only its revision and ID so older backups cannot restore it.
create policy staff_update_live_records on public.nunbit_activity_records
for update to authenticated
using (payload is not null and exists (select 1 from public.nunbit_staff))
with check (exists (select 1 from public.nunbit_staff));

commit;
