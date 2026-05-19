# zo-backlog

MVP backlog app for Zo.

## Structure

- `package.json` - workspace scripts and dependencies
- `backend/src/` - runnable API server
- `backend/` - backend service and agent logic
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
- `GET /api/items` lists backlog items
- `POST /api/items` creates a backlog item
- `GET /api/items/:id` fetches one item
- `PATCH /api/items/:id` updates an item
- `DELETE /api/items/:id` removes an item
- `GET /api/summary` returns the dashboard counts
