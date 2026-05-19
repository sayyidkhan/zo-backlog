import { Hono } from "hono";
import type { InValue } from "@libsql/client";
import { getDb } from "./db";
import { loadEnv } from "./env";

type BacklogItem = {
  id: string;
  title: string;
  description: string | null;
  status: string;
  priority: number;
  createdAt: string;
  updatedAt: string;
};

const app = new Hono();

app.get("/health", (c) => c.json({ ok: true, service: "zo-backlog" }));

app.get("/api/items", async (c) => {
  const db = getDb();
  const result = await db.execute(
    `select id, title, description, status, priority, created_at, updated_at
     from backlog_items
     order by datetime(updated_at) desc, datetime(created_at) desc`
  );

  const items: BacklogItem[] = result.rows.map((row) => ({
    id: String(row.id),
    title: String(row.title),
    description: row.description == null ? null : String(row.description),
    status: String(row.status),
    priority: Number(row.priority),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  }));

  return c.json({ items });
});

app.post("/api/items", async (c) => {
  const body = (await c.req.json().catch(() => null)) as
    | { title?: unknown; description?: unknown; priority?: unknown }
    | null;

  const title = typeof body?.title === "string" ? body.title.trim() : "";
  if (!title) {
    return c.json({ error: "title is required" }, 400);
  }

  const description =
    typeof body?.description === "string" ? body.description.trim() : null;
  const priority =
    typeof body?.priority === "number" && Number.isInteger(body.priority)
      ? body.priority
      : 2;
  const now = new Date().toISOString();
  const id = crypto.randomUUID();

  const db = getDb();
  await db.execute({
    sql: `insert into backlog_items (
      id, title, description, status, priority, created_at, updated_at
    ) values (?, ?, ?, 'todo', ?, ?, ?)`,
    args: [id, title, description, priority, now, now],
  });

  return c.json(
    {
      item: {
        id,
        title,
        description,
        status: "todo",
        priority,
        createdAt: now,
        updatedAt: now,
      },
    },
    201
  );
});

app.get("/api/items/:id", async (c) => {
  const db = getDb();
  const id = c.req.param("id");
  const result = await db.execute({
    sql: `select id, title, description, status, priority, created_at, updated_at
          from backlog_items
          where id = ?`,
    args: [id],
  });

  if (!result.rows[0]) {
    return c.json({ error: "not found" }, 404);
  }

  const row = result.rows[0];
  return c.json({
    item: {
      id: String(row.id),
      title: String(row.title),
      description: row.description == null ? null : String(row.description),
      status: String(row.status),
      priority: Number(row.priority),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    },
  });
});

app.patch("/api/items/:id", async (c) => {
  const body = (await c.req.json().catch(() => null)) as
    | {
        title?: unknown;
        description?: unknown;
        status?: unknown;
        priority?: unknown;
      }
    | null;

  const updates: string[] = [];
  const args: InValue[] = [];

  if (typeof body?.title === "string") {
    updates.push("title = ?");
    args.push(body.title.trim());
  }

  if (typeof body?.description === "string") {
    updates.push("description = ?");
    args.push(body.description.trim());
  } else if (body?.description === null) {
    updates.push("description = null");
  }

  if (typeof body?.status === "string") {
    updates.push("status = ?");
    args.push(body.status.trim());
  }

  if (typeof body?.priority === "number" && Number.isInteger(body.priority)) {
    updates.push("priority = ?");
    args.push(body.priority);
  }

  if (updates.length === 0) {
    return c.json({ error: "no valid fields to update" }, 400);
  }

  updates.push("updated_at = ?");
  args.push(new Date().toISOString());
  args.push(c.req.param("id"));

  const db = getDb();
  const result = await db.execute({
    sql: `update backlog_items set ${updates.join(", ")} where id = ?`,
    args,
  });

  if (result.rowsAffected === 0) {
    return c.json({ error: "not found" }, 404);
  }

  return c.json({ ok: true });
});

app.notFound((c) => c.json({ error: "not found" }, 404));

const env = loadEnv();
Bun.serve({
  port: env.port,
  fetch: app.fetch,
});

console.log(`zo-backlog backend running on http://localhost:${env.port}`);
