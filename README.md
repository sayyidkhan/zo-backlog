# zo-backlog

MVP backlog app for Zo.

## Structure

- `package.json` - workspace scripts and dependencies
- `backend/src/` - runnable API server
- `backend/` - backend service and agent logic
- `frontend/` - Zo UI review surface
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
