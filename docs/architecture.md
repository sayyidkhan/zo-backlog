# Architecture

## MVP

- Turso stores backlog data
- Backend service handles API and agent actions
- Zo UI is the review surface, served from `/`
- GitHub stores code, schema, and decisions

## Initial API

- `GET /`
- `GET /health`
- `GET /api/items`
- `GET /api/summary`
- `POST /api/items`
- `GET /api/items/:id`
- `PATCH /api/items/:id`
- `DELETE /api/items/:id`
