# Architecture

## MVP

- Turso stores backlog data
- Backend service handles API and agent actions
- Zo UI is the review surface
- GitHub stores code, schema, and decisions

## Initial API

- `GET /health`
- `GET /api/items`
- `POST /api/items`
- `GET /api/items/:id`
- `PATCH /api/items/:id`
