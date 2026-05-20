create table if not exists backlog_items (
  id text primary key,
  title text not null,
  description text,
  additional_remarks text,
  status text not null default 'todo',
  priority integer not null default 2,
  created_at text not null,
  updated_at text not null
);

create index if not exists idx_backlog_items_status_updated
  on backlog_items(status, updated_at desc);
