# Tool Contract

`zo-backlog` is built to be called as a tool-first backend.

## Base actions

- `GET /api/tool` returns the supported actions.
- `POST /api/tool` accepts an `action` field and returns structured JSON.

## Supported actions

- `review` - returns the backlog list and summary in one response.
- `review` - returns the backlog list, summary, and recommendation insights in one response.
- `summary` - returns counts only.
- `list` - returns backlog items, optionally filtered by status.
- `get` - returns one item by id.
- `create` - creates a backlog item.
- `update` - updates a backlog item.
- `delete` - deletes a backlog item.

## Example

```json
{
  "action": "create",
  "title": "Refactor onboarding flow",
  "description": "Reduce steps and remove friction",
  "additionalRemarks": "Keep the implementation local-first",
  "priority": 2,
  "status": "todo"
}
```

## Typical usage

- Use `review` to inspect the current backlog state.
- Use the recommendation insights to decide what to work on now, what to deprioritise, and what to delegate away.
- Use `create` and `update` for backlog management.
- Use the existing review UI at `/` for manual triage.
