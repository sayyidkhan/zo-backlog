# zo-backlog

MVP backlog app for Zo.

## Structure

- `package.json` - workspace scripts and dependencies
- `backend/src/` - runnable API server and tool actions
- `backend/` - backend service logic
- `frontend/` - reserved for future UI expansion
- `migrations/` - database schema changes
- `docs/` - design notes and decisions

## Environment

Use `file '.env.example'` as the template and set:

- `TURSO_DATABASE_URL`
- `TURSO_AUTH_TOKEN`

## Run

```bash
bun install
bun run dev
```

## What it does

- `GET /` serves the review UI
- `GET /api/tool` describes the tool contract
- `POST /api/tool` runs review, list, get, create, update, delete, and summary actions
- `GET /api/items` lists backlog items
- `POST /api/items` creates a backlog item
- `GET /api/items/:id` fetches one item
- `PATCH /api/items/:id` updates an item
- `DELETE /api/items/:id` removes an item
- `GET /api/summary` returns the dashboard counts plus recommendation insights

## Schema

`backlog_items`

- `id` - primary key
- `title` - item title
- `description` - main notes
- `additional_remarks` - extra context or follow-up notes
- `status` - `todo`, `doing`, `blocked`, `done`
- `priority` - `1` to `4`
- `created_at` - ISO timestamp
- `updated_at` - ISO timestamp

## Decisioning

The review layer groups items into:

- `work on now` - the items to tackle first
- `deprioritise` - the items that can wait
- `delegate away` - the items that are better handed off or isolated
