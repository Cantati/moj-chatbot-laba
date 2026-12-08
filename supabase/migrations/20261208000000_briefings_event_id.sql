alter table public.briefings
  add column if not exists event_id text;

create unique index if not exists briefings_event_id_key
  on public.briefings (event_id);
