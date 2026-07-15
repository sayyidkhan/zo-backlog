import { createClient, type Client } from "@libsql/client";
import type { AppEnv } from "./env";

let dbSingleton: Client | null = null;

export function getDb(env: AppEnv): Client {
  if (!dbSingleton) {
    dbSingleton = createClient({
      url: env.tursoDatabaseUrl,
      authToken: env.tursoAuthToken,
    });
  }

  return dbSingleton;
}

export async function ensureSchema(db: Client): Promise<void> {
  const statements = [
    "pragma foreign_keys = on",
    `create table if not exists notion_accounts (
      id text primary key,
      label text not null,
      workspace_name text,
      token_ciphertext text not null,
      notion_version text not null,
      last_validated_at text,
      last_validation_ok integer,
      last_validation_message text,
      created_at text not null,
      updated_at text not null
    )`,
    `create table if not exists notion_backlogs (
      id text primary key,
      key text not null unique,
      label text not null,
      notion_account_id text not null,
      notion_data_source_id text not null,
      is_default integer not null default 0 check (is_default in (0, 1)),
      property_title text not null,
      property_group text not null,
      property_description text not null,
      property_additional_remarks text not null,
      property_status text not null,
      property_priority text not null,
      status_todo text not null,
      status_doing text not null,
      status_blocked text not null,
      status_done text not null,
      priority_1 text not null,
      priority_2 text not null,
      priority_3 text not null,
      priority_4 text not null,
      last_validated_at text,
      last_validation_ok integer,
      last_validation_message text,
      created_at text not null,
      updated_at text not null,
      foreign key (notion_account_id) references notion_accounts(id) on delete restrict
    )`,
    "create index if not exists idx_notion_backlogs_account_id on notion_backlogs(notion_account_id)",
    "create unique index if not exists idx_notion_backlogs_single_default on notion_backlogs(is_default) where is_default = 1",
  ];

  for (const statement of statements) {
    await db.execute(statement);
  }

  await db.execute(
    `alter table notion_backlogs add column property_group text not null default 'Group'`
  ).catch(() => {});
}
