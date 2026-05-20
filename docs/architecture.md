# Architecture

## MVP

- Turso stores backlog data
- Backend service handles the tool-first API
- Zo UI is the review surface, served from `/`
- The backend also computes simple decisioning: work on now, deprioritise, and delegate away
- GitHub stores code, schema, and decisions

## Initial API

- `GET /`
- `GET /health`
- `GET /api/tool`
- `POST /api/tool`
- `GET /api/items`
- `GET /api/summary`
- `POST /api/items`
- `GET /api/items/:id`
- `PATCH /api/items/:id`
- `DELETE /api/items/:id`
