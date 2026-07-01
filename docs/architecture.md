# Architecture

## Current architecture

- `zo-backlog` runs as a private Zo HTTP service
- `/` is the review dashboard
- `/admin` is the registry management UI
- Turso stores connection metadata only
- Notion stores the actual backlog items

## Data boundaries

### Turso

Turso is the registry layer, not the backlog item store.

It stores:

- encrypted Notion account credentials
- linked backlog definitions
- backlog key/label/default selection
- per-backlog property and option mappings
- validation health for accounts and linked backlogs

It does **not** store backlog items.

### Notion

Notion remains the item system of record.

Each linked backlog points at one Notion data source. Item CRUD goes directly against Notion through the backend store layer.

## Security model

- raw Notion tokens are not kept in Turso plaintext
- the backend encrypts each token with `APP_ENCRYPTION_KEY` before writing it to Turso
- tokens are decrypted only when a request needs to call Notion
- the service should be deployed as **private HTTP**, not public

## Runtime flow

1. The app boots with:
   - Turso credentials
   - one app encryption key
   - default Notion mapping env values
2. The backend loads the registry from Turso at runtime
3. The review UI asks for available backlogs via `/api/backlogs`
4. Selecting a backlog resolves:
   - the linked Notion account
   - the data source id
   - the backlog-specific Notion mapping labels
5. The Notion store performs CRUD directly against that data source

## Admin flow

### Accounts

`/admin` can:

- create account connections
- rotate stored tokens
- test account connectivity
- delete unused accounts

### Linked backlogs

`/admin` can:

- create linked backlog records
- map a backlog key/label to a Notion account + data source id
- override per-backlog Notion property/status/priority labels
- choose the default backlog
- test backlog schema compatibility

## Migration support

The app supports a one-time bootstrap from the older env-only layout:

- if Turso has no linked backlogs yet
- and legacy `NOTION_*` / `BACKLOG_*` env vars are present

then the app imports that config into Turso on startup and encrypts the stored Notion credential values.
