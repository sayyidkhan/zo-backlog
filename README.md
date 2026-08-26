# zo-backlog

Private Zo backlog service with:

- an intro landing page at `/`
- an admin UI at `/admin`
- an agent guide at `/agent-guide`
- Turso-backed registry for encrypted Notion account credentials and linked backlog definitions
- Notion as the source of truth for backlog items

## Current model

`zo-backlog` no longer keeps multi-account backlog wiring in process env vars.

Instead:

- Turso stores:
  - encrypted Notion account credentials
  - linked backlog definitions
  - active backlog selection
  - per-backlog Notion mapping labels
  - validation status for accounts/backlogs
- Notion stores:
  - the actual backlog items
- `zo-backlog` talks to Notion:
  - directly via the Notion HTTP API
  - not via MCP
- app env stores only:
  - Turso connection
  - one app encryption key
  - default mapping values used when you create new linked backlogs

## Integration model

`zo-backlog` uses the Notion API as its backend integration layer.

That means:

- `zo-backlog` -> Notion: API calls using the stored Notion integration token
- Zo / agents -> `zo-backlog`: `zo-backlog` API routes such as `/api/admin/*`, `/api/backlogs`, and `/api/tool`
- MCP: optional later as an agent-facing wrapper, but not part of the current Notion integration path

The intended architecture is:

- Notion API is the real data-plane integration
- `zo-backlog` is the service layer that owns credential storage, mapping, validation, and routing
- Zo prompts or future agent tools sit on top of `zo-backlog`, not directly on top of Notion MCP
- Agents should read `/agent-guide` before using the service contract directly
- Agents may switch the active backlog through `/api/tool` with `set_active_backlog`, but only when the user asks or clearly wants future unspecified backlog work routed there

## Routes

- `GET /` intro landing page
- `GET /admin` admin UI for accounts and linked backlogs
- `GET /agent-guide` agent-facing guide for the zo-backlog contract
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
- `POST /api/admin/backlogs/:id/active`
- `POST /api/admin/backlogs/:id/test`

## MCP access

The service exposes a protected, stateless Streamable HTTP MCP endpoint at `/mcp`. MCP clients use the same backlog service layer; they do not receive Notion credentials and do not talk to Notion directly.

Configure `BACKLOG_MCP_TOKEN` in the managed `zo-backlog` service environment. The MCP endpoint accepts `Authorization: Bearer <token>` and is intended to remain behind the private gateway.

Available MCP tools include `review_backlog`, `get_backlog_summary`, `list_backlog_items`, `get_backlog_item`, `create_backlog_item`, `update_backlog_item`, `delete_backlog_item`, and `list_backlogs`. Write tools still require explicit user intent; deletion additionally requires a confirmation argument.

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
- use `/` as the intro/control-surface landing page
- keep day-to-day backlog item work in Notion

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

Each linked Notion data source must expose a title field:

- title

These fields are optional. When present, `zo-backlog` uses them for richer backlog routing and review:

- group
- description
- additional remarks
- status
- priority

The exact property names and option labels can be set per backlog. If optional columns are missing, items default to `todo` status, priority `2`, and no description, remarks, or group. The app uses the Notion page id as the backlog item id, and Notion `created_time` / `last_edited_time` as timestamps.
