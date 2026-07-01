# zo-backlog

Private Zo backlog service with:

- a review dashboard at `/`
- an admin UI at `/admin`
- Turso-backed registry for encrypted Notion account credentials and linked backlog definitions
- Notion as the source of truth for backlog items

## Current model

`zo-backlog` no longer keeps multi-account backlog wiring in process env vars.

Instead:

- Turso stores:
  - encrypted Notion account credentials
  - linked backlog definitions
  - default backlog flag
  - per-backlog Notion mapping labels
  - validation status for accounts/backlogs
- Notion stores:
  - the actual backlog items
- app env stores only:
  - Turso connection
  - one app encryption key
  - default mapping values used when you create new linked backlogs

## Routes

- `GET /` review dashboard
- `GET /admin` admin UI for accounts and linked backlogs
- `GET /health`
- `GET /api/backlogs`
- `GET /api/items`
- `POST /api/items`
- `GET /api/items/:id`
- `PATCH /api/items/:id`
- `DELETE /api/items/:id`
- `GET /api/summary`
- `GET /api/tool`
- `POST /api/tool`
- `GET /api/admin/state`
- `POST /api/admin/accounts`
- `PATCH /api/admin/accounts/:id`
- `DELETE /api/admin/accounts/:id`
- `POST /api/admin/accounts/:id/test`
- `POST /api/admin/backlogs`
- `PATCH /api/admin/backlogs/:id`
- `DELETE /api/admin/backlogs/:id`
- `POST /api/admin/backlogs/:id/default`
- `POST /api/admin/backlogs/:id/test`

## Environment

Use `file '.env.example'` as the template.

Required app env:

- `TURSO_DATABASE_URL`
- `TURSO_AUTH_TOKEN`
- `APP_ENCRYPTION_KEY`

Optional gateway env:

- `APP_BASE_PATH`

Recommended default mapping env:

- `NOTION_VERSION`
- `NOTION_PROPERTY_*`
- `NOTION_STATUS_*`
- `NOTION_PRIORITY_*`

These defaults are used when you create a new linked backlog from the admin UI. You can still override them per backlog inside the admin form.

If you later move `zo-backlog` behind a private reverse-proxy gateway, set `APP_BASE_PATH=/backlog` so the UI, navigation, and API routes stay prefix-aware.

## Migration path

The app supports a one-time bootstrap from the old env-only Notion setup.

If Turso is empty on first boot and the legacy `NOTION_*` / `BACKLOG_*` variables are present:

1. the app imports the old linked backlog config into Turso
2. encrypts the stored Notion token values before writing them
3. marks the imported backlog records as manageable from `/admin`

After that, the intended operating model is:

- manage accounts in `/admin`
- manage linked backlog definitions in `/admin`
- use `/` for daily review and backlog edits

## Run

```bash
bun install
bun run dev
```

## Verification

```bash
bun run check
```

## Notion expectations

Each linked Notion data source is expected to expose these logical fields:

- title
- description
- additional remarks
- status
- priority

The exact property names and option labels can be set per backlog. The app uses the Notion page id as the backlog item id, and Notion `created_time` / `last_edited_time` as timestamps.
