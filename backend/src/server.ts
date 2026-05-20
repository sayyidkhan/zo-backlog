import { Hono } from "hono";
import type { InValue } from "@libsql/client";
import { getDb } from "./db";
import { loadEnv } from "./env";

type BacklogItem = {
  id: string;
  title: string;
  description: string | null;
  additionalRemarks: string | null;
  status: string;
  priority: number;
  createdAt: string;
  updatedAt: string;
};

type BacklogSummary = {
  totalItems: number;
  openItems: number;
  blockedItems: number;
  doneItems: number;
};

type BacklogInsights = {
  outstandingCount: number;
  workOnNow: BacklogItem[];
  deprioritise: BacklogItem[];
  delegateAway: BacklogItem[];
  guidance: string[];
};

const STATUSES = ["todo", "doing", "blocked", "done"] as const;
type Status = (typeof STATUSES)[number];

const app = new Hono();

app.get("/health", (c) => c.json({ ok: true, service: "zo-backlog" }));

function rowToItem(row: Record<string, unknown>): BacklogItem {
  return {
    id: String(row.id),
    title: String(row.title),
    description: row.description == null ? null : String(row.description),
    additionalRemarks: row.additional_remarks == null ? null : String(row.additional_remarks),
    status: String(row.status),
    priority: Number(row.priority),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function isStatus(value: unknown): value is Status {
  return typeof value === "string" && (STATUSES as readonly string[]).includes(value);
}

function normalizePriority(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isInteger(value)) {
    return null;
  }

  if (value < 1 || value > 4) {
    return null;
  }

  return value;
}

function normalizeText(value: unknown): string | null {
  if (value === null) {
    return null;
  }

  if (typeof value !== "string") {
    return null;
  }

  return value.trim();
}

function parseTimestamp(value: string): number {
  const time = Date.parse(value);
  return Number.isNaN(time) ? 0 : time;
}

function ageDays(value: string): number {
  return Math.max(0, (Date.now() - parseTimestamp(value)) / 86_400_000);
}

function containsDelegationCue(item: BacklogItem): boolean {
  const text = `${item.title} ${item.description ?? ""} ${item.additionalRemarks ?? ""}`.toLowerCase();
  return [
    "delegate",
    "hand off",
    "handoff",
    "assign",
    "admin",
    "ops",
    "follow up",
    "follow-up",
    "chase",
    "waiting on",
    "external dependency",
    "research",
  ].some((term) => text.includes(term));
}

function itemScore(item: BacklogItem): number {
  const priorityScore = (5 - item.priority) * 25;
  const statusScore =
    item.status === "doing" ? 60 : item.status === "todo" ? 45 : item.status === "blocked" ? 10 : 0;
  const recencyPenalty = Math.min(20, Math.floor(ageDays(item.updatedAt) * 2));
  return priorityScore + statusScore - recencyPenalty;
}

function buildInsights(items: BacklogItem[]): BacklogInsights {
  const outstanding = items.filter((item) => item.status !== "done");
  const ordered = [...outstanding].sort((left, right) => {
    const scoreDelta = itemScore(right) - itemScore(left);
    if (scoreDelta !== 0) {
      return scoreDelta;
    }

    return parseTimestamp(right.updatedAt) - parseTimestamp(left.updatedAt);
  });

  const workOnNow = ordered.filter((item) => item.status !== "blocked" && item.priority <= 2).slice(0, 3);
  const deprioritise = ordered.filter((item) => {
    if (item.priority === 4) {
      return true;
    }

    if (item.status === "blocked" && ageDays(item.updatedAt) >= 7) {
      return true;
    }

    return item.status === "todo" && item.priority >= 3 && ageDays(item.updatedAt) >= 3;
  });

  const delegateAway = ordered.filter((item) => {
    if (containsDelegationCue(item)) {
      return true;
    }

    return item.status !== "doing" && item.priority >= 3 && ageDays(item.updatedAt) >= 2;
  });

  const guidance = outstanding.length === 0
    ? ["No outstanding items right now."]
    : [
        `You have ${outstanding.length} outstanding item${outstanding.length === 1 ? "" : "s"}.`,
        workOnNow.length > 0
          ? `Start with the top ${workOnNow.length} item${workOnNow.length === 1 ? "" : "s"} above.`
          : "Nothing is clearly high-priority enough to work on immediately.",
        deprioritise.length > 0
          ? `${deprioritise.length} item${deprioritise.length === 1 ? "" : "s"} can wait for now.`
          : "Nothing is clearly safe to push back yet.",
        delegateAway.length > 0
          ? `${delegateAway.length} item${delegateAway.length === 1 ? "" : "s"} look delegateable.`
          : "Nothing looks obviously delegateable yet.",
      ];

  return {
    outstandingCount: outstanding.length,
    workOnNow,
    deprioritise,
    delegateAway,
    guidance,
  };
}

async function listItems(db: ReturnType<typeof getDb>, status?: Status) {
  const result = await db.execute({
    sql: status
      ? `select id, title, description, additional_remarks, status, priority, created_at, updated_at
         from backlog_items
         where status = ?
         order by datetime(updated_at) desc, datetime(created_at) desc`
      : `select id, title, description, additional_remarks, status, priority, created_at, updated_at
         from backlog_items
         order by datetime(updated_at) desc, datetime(created_at) desc`,
    args: status ? [status] : [],
  });

  return result.rows.map((row) => rowToItem(row));
}

async function getItemById(db: ReturnType<typeof getDb>, id: string) {
  const result = await db.execute({
    sql: `select id, title, description, additional_remarks, status, priority, created_at, updated_at
          from backlog_items
          where id = ?`,
    args: [id],
  });

  const row = result.rows[0];
  return row ? rowToItem(row) : null;
}

async function getSummary(db: ReturnType<typeof getDb>): Promise<BacklogSummary> {
  const result = await db.execute(
    `select
      count(*) as total_items,
      sum(case when status != 'done' then 1 else 0 end) as open_items,
      sum(case when status = 'blocked' then 1 else 0 end) as blocked_items,
      sum(case when status = 'done' then 1 else 0 end) as done_items
     from backlog_items`
  );

  const row = result.rows[0] ?? {};
  return {
    totalItems: Number(row.total_items ?? 0),
    openItems: Number(row.open_items ?? 0),
    blockedItems: Number(row.blocked_items ?? 0),
    doneItems: Number(row.done_items ?? 0),
  };
}

async function getInsights(db: ReturnType<typeof getDb>): Promise<BacklogInsights> {
  const items = await listItems(db);
  return buildInsights(items);
}

async function ensureSchema(db: ReturnType<typeof getDb>) {
  await db.execute(`
    create table if not exists backlog_items (
      id text primary key,
      title text not null,
      description text,
      additional_remarks text,
      status text not null default 'todo',
      priority integer not null default 2,
      created_at text not null,
      updated_at text not null
    )
  `);

  await db.execute(`
    create index if not exists idx_backlog_items_status_updated
      on backlog_items(status, updated_at desc)
  `);

  try {
    await db.execute("alter table backlog_items add column additional_remarks text");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!/duplicate column name|duplicate column/i.test(message)) {
      throw error;
    }
  }
}

async function createItem(
  db: ReturnType<typeof getDb>,
  input: {
    title: string;
    description?: unknown;
    additionalRemarks?: unknown;
    priority?: unknown;
    status?: unknown;
  }
) {
  const description = normalizeText(input.description);
  const additionalRemarks = normalizeText(input.additionalRemarks);
  const priority = normalizePriority(input.priority) ?? 2;
  const status =
    input.status === undefined
      ? "todo"
      : typeof input.status === "string" && isStatus(input.status)
        ? input.status
        : null;

  if (status === null) {
    return { error: "invalid status", statusCode: 400 as const };
  }

  const now = new Date().toISOString();
  const id = crypto.randomUUID();

  await db.execute({
    sql: `insert into backlog_items (
      id, title, description, additional_remarks, status, priority, created_at, updated_at
    ) values (?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [id, input.title, description, additionalRemarks, status, priority, now, now],
  });

  return {
    item: {
      id,
      title: input.title,
      description,
      additionalRemarks,
      status,
      priority,
      createdAt: now,
      updatedAt: now,
    } satisfies BacklogItem,
  };
}

async function updateItem(
  db: ReturnType<typeof getDb>,
  id: string,
  body: {
    title?: unknown;
    description?: unknown;
    additionalRemarks?: unknown;
    status?: unknown;
    priority?: unknown;
  }
) {
  const updates: string[] = [];
  const args: InValue[] = [];

  if (typeof body.title === "string") {
    updates.push("title = ?");
    args.push(body.title.trim());
  }

  if (body.description === null) {
    updates.push("description = null");
  } else if (typeof body.description === "string") {
    updates.push("description = ?");
    args.push(body.description.trim());
  }

  if (body.additionalRemarks === null) {
    updates.push("additional_remarks = null");
  } else if (typeof body.additionalRemarks === "string") {
    updates.push("additional_remarks = ?");
    args.push(body.additionalRemarks.trim());
  }

  if (typeof body.status === "string") {
    const status = body.status.trim();
    if (!isStatus(status)) {
      return { error: "invalid status", statusCode: 400 as const };
    }
    updates.push("status = ?");
    args.push(status);
  }

  if (body.priority !== undefined) {
    const priority = normalizePriority(body.priority);
    if (priority == null) {
      return { error: "invalid priority", statusCode: 400 as const };
    }
    updates.push("priority = ?");
    args.push(priority);
  }

  if (updates.length === 0) {
    return { error: "no valid fields to update", statusCode: 400 as const };
  }

  updates.push("updated_at = ?");
  args.push(new Date().toISOString());
  args.push(id);

  const result = await db.execute({
    sql: `update backlog_items set ${updates.join(", ")} where id = ?`,
    args,
  });

  if (result.rowsAffected === 0) {
    return { error: "not found", statusCode: 404 as const };
  }

  return { ok: true };
}

async function deleteItem(db: ReturnType<typeof getDb>, id: string) {
  const result = await db.execute({
    sql: "delete from backlog_items where id = ?",
    args: [id],
  });

  if (result.rowsAffected === 0) {
    return { error: "not found", statusCode: 404 as const };
  }

  return { ok: true };
}

function renderPage(): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>zo-backlog</title>
    <style>
      :root {
        color-scheme: dark;
        --bg: #0b1020;
        --bg2: #11182f;
        --panel: rgba(17, 24, 47, 0.82);
        --panel-2: rgba(12, 17, 32, 0.92);
        --line: rgba(148, 163, 184, 0.22);
        --text: #e2e8f0;
        --muted: #94a3b8;
        --accent: #7c3aed;
        --accent-2: #22c55e;
        --danger: #ef4444;
        --shadow: 0 20px 80px rgba(0, 0, 0, 0.45);
      }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        min-height: 100vh;
        font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        color: var(--text);
        background:
          radial-gradient(circle at top left, rgba(124, 58, 237, 0.25), transparent 30%),
          radial-gradient(circle at top right, rgba(34, 197, 94, 0.12), transparent 24%),
          linear-gradient(180deg, #080b16 0%, var(--bg) 55%, #080b16 100%);
      }
      .wrap { max-width: 1200px; margin: 0 auto; padding: 32px 20px 48px; }
      .hero {
        display: grid;
        gap: 16px;
        grid-template-columns: 1.3fr 0.7fr;
        align-items: end;
        margin-bottom: 24px;
      }
      .title {
        font-size: clamp(2.2rem, 5vw, 4.6rem);
        line-height: 0.95;
        letter-spacing: -0.06em;
        margin: 0;
      }
      .subtitle {
        margin: 12px 0 0;
        color: var(--muted);
        font-size: 1rem;
        max-width: 62ch;
      }
      .stat-grid {
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: 12px;
      }
      .card {
        background: linear-gradient(180deg, var(--panel), var(--panel-2));
        border: 1px solid var(--line);
        border-radius: 18px;
        box-shadow: var(--shadow);
        backdrop-filter: blur(14px);
      }
      .stat {
        padding: 16px;
        min-height: 96px;
      }
      .stat .label { color: var(--muted); font-size: 0.78rem; text-transform: uppercase; letter-spacing: 0.16em; }
      .stat .value { font-size: 2rem; margin-top: 10px; font-weight: 700; }
      .insight-grid {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 12px;
        margin-top: 20px;
      }
      .insight {
        padding: 16px;
        display: grid;
        gap: 10px;
      }
      .insight h2 {
        margin: 0;
        font-size: 1rem;
        letter-spacing: -0.02em;
      }
      .insight .summary {
        color: var(--muted);
        font-size: 0.9rem;
      }
      .insight ul {
        margin: 0;
        padding-left: 18px;
        display: grid;
        gap: 8px;
      }
      .insight li {
        color: var(--text);
      }
      .insight li span {
        color: var(--muted);
      }
      .grid {
        display: grid;
        grid-template-columns: 420px 1fr;
        gap: 20px;
        align-items: start;
      }
      .panel { padding: 20px; }
      .panel h2 {
        margin: 0 0 10px;
        font-size: 1.1rem;
        letter-spacing: -0.03em;
      }
      .muted { color: var(--muted); }
      form, .stack { display: grid; gap: 12px; }
      label { display: grid; gap: 6px; font-size: 0.92rem; }
      input, textarea, select, button {
        font: inherit;
        border-radius: 12px;
        border: 1px solid var(--line);
        background: rgba(15, 23, 42, 0.75);
        color: var(--text);
        padding: 12px 14px;
      }
      textarea { min-height: 112px; resize: vertical; }
      button {
        cursor: pointer;
        font-weight: 600;
        background: linear-gradient(135deg, var(--accent), #4f46e5);
        border: none;
      }
      button.secondary {
        background: rgba(15, 23, 42, 0.9);
        border: 1px solid var(--line);
      }
      button.danger {
        background: rgba(239, 68, 68, 0.15);
        border: 1px solid rgba(239, 68, 68, 0.35);
        color: #fecaca;
      }
      .toolbar {
        display: flex;
        gap: 10px;
        flex-wrap: wrap;
      }
      .items {
        display: grid;
        gap: 14px;
      }
      .item {
        padding: 16px;
        display: grid;
        gap: 12px;
      }
      .item-head {
        display: flex;
        justify-content: space-between;
        gap: 16px;
        align-items: start;
      }
      .item-title {
        margin: 0;
        font-size: 1.05rem;
        line-height: 1.25;
      }
      .item-meta {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        color: var(--muted);
        font-size: 0.82rem;
      }
      .pill {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        border-radius: 999px;
        border: 1px solid var(--line);
        padding: 6px 10px;
        background: rgba(15, 23, 42, 0.65);
      }
      .pill[data-status="todo"] { color: #c4b5fd; }
      .pill[data-status="doing"] { color: #93c5fd; }
      .pill[data-status="blocked"] { color: #fca5a5; }
      .pill[data-status="done"] { color: #86efac; }
      .item-actions {
        display: flex;
        flex-wrap: wrap;
        gap: 10px;
      }
      .item-actions select {
        min-width: 120px;
      }
      .empty {
        padding: 18px;
        border: 1px dashed var(--line);
        border-radius: 16px;
        color: var(--muted);
      }
      .notice {
        min-height: 22px;
        color: var(--muted);
        font-size: 0.92rem;
      }
      @media (max-width: 980px) {
        .hero, .grid { grid-template-columns: 1fr; }
        .stat-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
        .insight-grid { grid-template-columns: 1fr; }
      }
      @media (max-width: 640px) {
        .wrap { padding: 18px 14px 32px; }
        .stat-grid { grid-template-columns: 1fr; }
        .item-head { flex-direction: column; }
      }
    </style>
  </head>
  <body>
    <main class="wrap">
      <section class="hero">
        <div>
          <h1 class="title">zo-backlog</h1>
          <p class="subtitle">A small backlog system for you: Turso stores the data, the backend handles the work, and this page is the review surface for triage, updates, and closing loops.</p>
        </div>
        <div class="card panel">
          <div class="muted" style="font-size:0.8rem; text-transform:uppercase; letter-spacing:0.16em;">Live status</div>
          <div id="liveStatus" style="font-size:1.25rem; margin-top:8px; font-weight:600;">Loading…</div>
          <div class="muted" style="margin-top:8px;">Last refreshed <span id="lastUpdated">just now</span></div>
        </div>
      </section>

      <section class="stat-grid" id="stats"></section>
      <section class="insight-grid" id="insights"></section>

      <section class="grid" style="margin-top:20px;">
        <div class="card panel">
          <h2>Add item</h2>
          <p class="muted" style="margin-top:0;">Capture the next thing to review, refine, or finish.</p>
          <form id="createForm">
            <label>
              Title
              <input name="title" placeholder="What needs attention?" required />
            </label>
            <label>
              Description
              <textarea name="description" placeholder="Notes, context, links, next steps…"></textarea>
            </label>
            <label>
              Additional remarks
              <textarea name="additionalRemarks" placeholder="Anything extra to carry with the item?"></textarea>
            </label>
            <div class="toolbar">
              <label style="flex:1 1 140px;">
                Priority
                <select name="priority">
                  <option value="1">1 - Highest</option>
                  <option value="2" selected>2 - Medium</option>
                  <option value="3">3 - Low</option>
                  <option value="4">4 - Parking lot</option>
                </select>
              </label>
              <div style="display:grid; align-content:end;">
                <button type="submit">Add backlog item</button>
              </div>
            </div>
          </form>
          <div id="notice" class="notice"></div>
        </div>

        <div class="card panel">
          <div class="toolbar" style="justify-content:space-between; align-items:end; margin-bottom: 8px;">
            <div>
              <h2 style="margin-bottom: 4px;">Queue</h2>
              <p class="muted" style="margin:0;">Edit items inline. Sort by update time from the backend.</p>
            </div>
            <label style="min-width: 180px;">
              Filter
              <select id="filter">
                <option value="">All</option>
                <option value="todo">Todo</option>
                <option value="doing">Doing</option>
                <option value="blocked">Blocked</option>
                <option value="done">Done</option>
              </select>
            </label>
          </div>
          <div id="items" class="items"></div>
        </div>
      </section>
    </main>

    <script>
      const statsEl = document.getElementById('stats');
      const insightsEl = document.getElementById('insights');
      const itemsEl = document.getElementById('items');
      const form = document.getElementById('createForm');
      const notice = document.getElementById('notice');
      const liveStatus = document.getElementById('liveStatus');
      const lastUpdated = document.getElementById('lastUpdated');
      const filter = document.getElementById('filter');

      const statusOrder = ['todo', 'doing', 'blocked', 'done'];
      const statusLabel = {
        todo: 'Todo',
        doing: 'Doing',
        blocked: 'Blocked',
        done: 'Done',
      };

      function escapeHtml(value) {
        return String(value)
          .replaceAll('&', '&amp;')
          .replaceAll('<', '&lt;')
          .replaceAll('>', '&gt;')
          .replaceAll('"', '&quot;')
          .replaceAll("'", '&#39;');
      }

      function formatDate(value) {
        return new Intl.DateTimeFormat('en-GB', {
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(new Date(value));
      }

      function setNotice(message, isError = false) {
        notice.textContent = message;
        notice.style.color = isError ? '#fca5a5' : 'var(--muted)';
      }

      async function request(path, options) {
        const response = await fetch(path, {
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json',
          },
          ...options,
        });
        if (!response.ok) {
          const data = await response.json().catch(() => ({}));
          throw new Error(data.error || \`Request failed (\${response.status})\`);
        }
        return response.json();
      }

      function renderStats(summary) {
        const cards = [
          ['Total', summary.totalItems],
          ['Open', summary.openItems],
          ['Blocked', summary.blockedItems],
          ['Done', summary.doneItems],
        ];
        statsEl.innerHTML = cards.map(([label, value]) => \`
          <div class="card stat">
            <div class="label">\${escapeHtml(label)}</div>
            <div class="value">\${escapeHtml(value)}</div>
          </div>
        \`).join('');
      }

      function renderInsights(insights) {
        const sections = [
          ['Work on now', 'What should get your attention first.', insights.workOnNow],
          ['Deprioritise', 'Safe to push back for now.', insights.deprioritise],
          ['Delegate away', 'Good candidates to hand off or isolate.', insights.delegateAway],
        ];

        insightsEl.innerHTML = sections.map(([title, summary, items]) => \`
          <article class="card insight">
            <h2>\${escapeHtml(title)}</h2>
            <div class="summary">\${escapeHtml(summary)}</div>
            <ul>
              \${(items.length ? items : [{ title: 'None right now', priority: '', status: '' }]).slice(0, 4).map((item) => \`
                <li>
                  \${escapeHtml(item.title)}
                  \${item.priority ? \`<span> · P\${escapeHtml(item.priority)} · \${escapeHtml(statusLabel[item.status] || item.status)}</span>\` : ''}
                </li>
              \`).join('')}
            </ul>
          </article>
        \`).join('');
      }

      function renderItems(items) {
        const selected = filter.value;
        const visible = selected ? items.filter((item) => item.status === selected) : items;

        if (!visible.length) {
          itemsEl.innerHTML = '<div class="empty">No items in this view.</div>';
          return;
        }

        itemsEl.innerHTML = visible.map((item) => \`
          <article class="card item" data-id="\${escapeHtml(item.id)}">
            <div class="item-head">
              <div>
                <h3 class="item-title">\${escapeHtml(item.title)}</h3>
                <div class="item-meta">
                  <span class="pill" data-status="\${escapeHtml(item.status)}">\${escapeHtml(statusLabel[item.status] || item.status)}</span>
                  <span class="pill">Priority \${escapeHtml(item.priority)}</span>
                  <span>Updated \${escapeHtml(formatDate(item.updatedAt))}</span>
                </div>
              </div>
              <button class="danger" data-action="delete">Delete</button>
            </div>
            <label>
              Description
              <textarea data-field="description">\${escapeHtml(item.description || '')}</textarea>
            </label>
            <label>
              Additional remarks
              <textarea data-field="additionalRemarks">\${escapeHtml(item.additionalRemarks || '')}</textarea>
            </label>
            <div class="item-actions">
              <label style="flex: 1 1 180px;">
                Status
                <select data-field="status">
                  \${statusOrder.map((status) => \`
                    <option value="\${status}" \${status === item.status ? 'selected' : ''}>\${statusLabel[status]}</option>
                  \`).join('')}
                </select>
              </label>
              <label style="flex: 1 1 140px;">
                Priority
                <select data-field="priority">
                  \${[1,2,3,4].map((priority) => \`
                    <option value="\${priority}" \${priority === item.priority ? 'selected' : ''}>\${priority}</option>
                  \`).join('')}
                </select>
              </label>
              <div style="display:grid; align-content:end;">
                <button data-action="save">Save changes</button>
              </div>
            </div>
          </article>
        \`).join('');
      }

      async function refresh() {
        liveStatus.textContent = 'Syncing…';
        const [itemsResponse, summaryResponse] = await Promise.all([
          request('/api/items'),
          request('/api/summary'),
        ]);

        window.__items = itemsResponse.items;
        renderStats(summaryResponse.summary);
        renderInsights(summaryResponse.insights);
        renderItems(itemsResponse.items);
        liveStatus.textContent = 'Live';
        lastUpdated.textContent = new Intl.DateTimeFormat('en-GB', {
          timeStyle: 'short',
        }).format(new Date());
      }

      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const formData = new FormData(form);
        try {
          setNotice('Creating item…');
          await request('/api/items', {
            method: 'POST',
            body: JSON.stringify({
              title: formData.get('title'),
              description: formData.get('description'),
              additionalRemarks: formData.get('additionalRemarks'),
              priority: Number(formData.get('priority')),
            }),
          });
          form.reset();
          form.priority.value = '2';
          await refresh();
          setNotice('Item added.');
        } catch (error) {
          setNotice(error.message, true);
        }
      });

      filter.addEventListener('change', () => {
        renderItems(window.__items || []);
      });

      itemsEl.addEventListener('click', async (event) => {
        const button = event.target.closest('button');
        if (!button) return;
        const card = event.target.closest('[data-id]');
        if (!card) return;
        const id = card.getAttribute('data-id');

        if (button.dataset.action === 'delete') {
          if (!confirm('Delete this backlog item?')) return;
          try {
            setNotice('Deleting item…');
            await request(\`/api/items/\${encodeURIComponent(id)}\`, { method: 'DELETE' });
            await refresh();
            setNotice('Item deleted.');
          } catch (error) {
            setNotice(error.message, true);
          }
          return;
        }

        if (button.dataset.action === 'save') {
          const description = card.querySelector('[data-field="description"]').value;
          const additionalRemarks = card.querySelector('[data-field="additionalRemarks"]').value;
          const status = card.querySelector('[data-field="status"]').value;
          const priority = Number(card.querySelector('[data-field="priority"]').value);
          try {
            setNotice('Saving item…');
            await request(\`/api/items/\${encodeURIComponent(id)}\`, {
              method: 'PATCH',
              body: JSON.stringify({
                description,
                additionalRemarks,
                status,
                priority,
              }),
            });
            await refresh();
            setNotice('Item saved.');
          } catch (error) {
            setNotice(error.message, true);
          }
        }
      });

      refresh().catch((error) => {
        liveStatus.textContent = 'Offline';
        setNotice(error.message, true);
      });
    </script>
  </body>
</html>`;
}

app.get("/api/items", async (c) => {
  const status = c.req.query("status");
  if (status && !isStatus(status)) {
    return c.json({ error: "invalid status filter" }, 400);
  }

  const db = getDb();
  const items = await listItems(db, isStatus(status) ? status : undefined);

  return c.json({ items });
});

app.get("/api/summary", async (c) => {
  const db = getDb();
  const [summary, insights] = await Promise.all([getSummary(db), getInsights(db)]);
  return c.json({ summary, insights });
});

app.post("/api/items", async (c) => {
  const body = (await c.req.json().catch(() => null)) as
    | {
        title?: unknown;
        description?: unknown;
        additionalRemarks?: unknown;
        priority?: unknown;
        status?: unknown;
      }
    | null;

  const title = typeof body?.title === "string" ? body.title.trim() : "";
  if (!title) {
    return c.json({ error: "title is required" }, 400);
  }

  const db = getDb();
  const result = await createItem(db, {
    title,
    description: body?.description,
    additionalRemarks: body?.additionalRemarks,
    priority: body?.priority,
    status: body?.status,
  });

  if ("error" in result) {
    return c.json({ error: result.error }, result.statusCode);
  }

  return c.json(result, 201);
});

app.get("/api/items/:id", async (c) => {
  const db = getDb();
  const item = await getItemById(db, c.req.param("id"));
  if (!item) {
    return c.json({ error: "not found" }, 404);
  }

  return c.json({ item });
});

app.patch("/api/items/:id", async (c) => {
  const body = (await c.req.json().catch(() => null)) as
    | {
        title?: unknown;
        description?: unknown;
        additionalRemarks?: unknown;
        status?: unknown;
        priority?: unknown;
      }
    | null;

  const db = getDb();
  const result = await updateItem(db, c.req.param("id"), body ?? {});
  if ("error" in result) {
    return c.json({ error: result.error }, result.statusCode);
  }

  return c.json(result);
});

app.delete("/api/items/:id", async (c) => {
  const db = getDb();
  const result = await deleteItem(db, c.req.param("id"));
  if ("error" in result) {
    return c.json({ error: result.error }, result.statusCode);
  }

  return c.json(result);
});

app.get("/api/tool", (c) =>
  c.json({
    name: "zo-backlog",
    description: "Tool-first backlog backend for Zo",
    actions: ["review", "summary", "list", "get", "create", "update", "delete"],
  })
);

app.post("/api/tool", async (c) => {
  const body = (await c.req.json().catch(() => null)) as
    | {
        action?: unknown;
        id?: unknown;
        title?: unknown;
        description?: unknown;
        additionalRemarks?: unknown;
        status?: unknown;
        priority?: unknown;
      }
    | null;

  const action = typeof body?.action === "string" ? body.action.trim() : "";
  const db = getDb();

  if (action === "review") {
    const [items, summary, insights] = await Promise.all([listItems(db), getSummary(db), getInsights(db)]);
    return c.json({ action, items, summary, insights });
  }

  if (action === "summary") {
    return c.json({ action, summary: await getSummary(db) });
  }

  if (action === "list") {
    const status = typeof body?.status === "string" && isStatus(body.status) ? body.status : undefined;
    if (body?.status !== undefined && status === undefined) {
      return c.json({ error: "invalid status filter" }, 400);
    }
    return c.json({ action, items: await listItems(db, status) });
  }

  if (action === "get") {
    const id = typeof body?.id === "string" ? body.id.trim() : "";
    if (!id) {
      return c.json({ error: "id is required" }, 400);
    }
    const item = await getItemById(db, id);
    if (!item) {
      return c.json({ error: "not found" }, 404);
    }
    return c.json({ action, item });
  }

  if (action === "create") {
    const title = typeof body?.title === "string" ? body.title.trim() : "";
    if (!title) {
      return c.json({ error: "title is required" }, 400);
    }
    const result = await createItem(db, {
      title,
      description: body?.description,
      additionalRemarks: body?.additionalRemarks,
      status: body?.status,
      priority: body?.priority,
    });

    if ("error" in result) {
      return c.json({ error: result.error }, result.statusCode);
    }

    return c.json({ action, ...result }, 201);
  }

  if (action === "update") {
    const id = typeof body?.id === "string" ? body.id.trim() : "";
    if (!id) {
      return c.json({ error: "id is required" }, 400);
    }
    const result = await updateItem(db, id, body ?? {});
    if ("error" in result) {
      return c.json({ error: result.error }, result.statusCode);
    }
    const item = await getItemById(db, id);
    return c.json({ action, ...result, item });
  }

  if (action === "delete") {
    const id = typeof body?.id === "string" ? body.id.trim() : "";
    if (!id) {
      return c.json({ error: "id is required" }, 400);
    }
    const result = await deleteItem(db, id);
    if ("error" in result) {
      return c.json({ error: result.error }, result.statusCode);
    }
    return c.json({ action, ...result });
  }

  return c.json(
    {
      error: "invalid action",
      allowedActions: ["review", "summary", "list", "get", "create", "update", "delete"],
    },
    400
  );
});

app.get("/", (c) => c.html(renderPage()));

app.notFound((c) => c.json({ error: "not found" }, 404));

const env = loadEnv();
await ensureSchema(getDb());
Bun.serve({
  port: env.port,
  fetch: app.fetch,
});

console.log(`zo-backlog backend running on http://localhost:${env.port}`);
