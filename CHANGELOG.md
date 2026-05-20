# Changelog

## 2026-05-20

- Refactored the backend into a tool-first API for Zo
- Added `GET /api/tool` and `POST /api/tool` for review and CRUD actions
- Kept the live review UI at `/` for triage and editing
- Tightened status and priority validation on writes
- Updated repo docs to reflect the MVP shape
- Added `additional_remarks` to the backlog schema, API, and review UI
- Added recommendation insights for what to work on now, deprioritise, and delegate away
- Added schema bootstrap on startup so a fresh Turso database is initialised automatically
