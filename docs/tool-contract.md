# Tool Contract

`zo-backlog` is still a tool-first backend, but backlog selection is now driven by the Turso registry instead of static env vars.

## Base actions

- `GET /api/tool` returns the supported actions plus current backlog-selection metadata
- `POST /api/tool` accepts an `action` field and returns structured JSON

## Supported actions

- `review` - returns the backlog list, summary, and recommendation insights in one response
- `summary` - returns counts only
- `list` - returns backlog items, optionally filtered by status
- `get` - returns one item by id
- `create` - creates a backlog item
- `update` - updates a backlog item
- `delete` - deletes a backlog item

## Backlog selection

Pass backlog choice in either place:

- query param: `?backlog=<key>`
- request body field: `"backlog": "<key>"`

If omitted, the backend uses the current default linked backlog from Turso.

## Example

```json
{
  "action": "create",
  "backlog": "team_ops",
  "title": "Refactor onboarding flow",
  "description": "Reduce steps and remove friction",
  "additionalRemarks": "Keep the implementation local-first",
  "priority": 2,
  "status": "todo"
}
```

## Typical usage

- Use `review` to inspect the current backlog state for one linked backlog
- Use `summary` when you only need counts
- Use `create` and `update` for backlog management
- Use `/admin` to manage accounts and linked backlog records
- Use `/` for manual review and inline edits
