import { Hono, type Context } from "hono";
import { buildInsights, buildSummary, isStatus } from "./backlog";
import { getDb } from "./db";
import { loadEnv } from "./env";
import { NotionBacklogStore } from "./notion-store";
import { RegistryError, RegistryStore } from "./registry";

const env = loadEnv();
const registry = new RegistryStore(getDb(env), env);
await registry.init();

const app = new Hono();
const storeCache = new Map<string, NotionBacklogStore>();

function appPath(path: string): string {
  if (!env.appBasePath) {
    return path;
  }
  return path === "/" ? env.appBasePath : `${env.appBasePath}${path}`;
}

function sharedStyles(activePage: "review" | "admin"): string {
  return `
    :root {
      color-scheme: dark;
      --bg: #09111f;
      --bg2: #10192d;
      --panel: rgba(18, 27, 47, 0.86);
      --panel-2: rgba(12, 18, 33, 0.94);
      --line: rgba(148, 163, 184, 0.2);
      --text: #e5edf7;
      --muted: #93a4b8;
      --accent: #14b8a6;
      --accent-2: #38bdf8;
      --danger: #fb7185;
      --ok: #4ade80;
      --warn: #fbbf24;
      --shadow: 0 18px 60px rgba(0, 0, 0, 0.42);
      --page-active: ${activePage === "review" ? "rgba(20, 184, 166, 0.2)" : "rgba(56, 189, 248, 0.2)"};
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      color: var(--text);
      background:
        radial-gradient(circle at top left, rgba(20, 184, 166, 0.16), transparent 28%),
        radial-gradient(circle at top right, rgba(56, 189, 248, 0.12), transparent 24%),
        linear-gradient(180deg, #07101b 0%, var(--bg) 55%, #07101b 100%);
    }
    a { color: inherit; text-decoration: none; }
    .wrap { max-width: 1240px; margin: 0 auto; padding: 26px 18px 42px; }
    .topbar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 16px;
      margin-bottom: 22px;
    }
    .brand {
      display: inline-flex;
      gap: 10px;
      align-items: center;
      font-weight: 700;
      letter-spacing: -0.03em;
    }
    .brand-dot {
      width: 12px;
      height: 12px;
      border-radius: 999px;
      background: linear-gradient(135deg, var(--accent), var(--accent-2));
      box-shadow: 0 0 24px rgba(45, 212, 191, 0.5);
    }
    .nav {
      display: inline-flex;
      gap: 8px;
      padding: 6px;
      border: 1px solid var(--line);
      border-radius: 999px;
      background: rgba(10, 15, 28, 0.7);
    }
    .nav a {
      padding: 10px 14px;
      border-radius: 999px;
      color: var(--muted);
      font-size: 0.95rem;
      font-weight: 600;
    }
    .nav a.active {
      color: var(--text);
      background: var(--page-active);
      border: 1px solid rgba(148, 163, 184, 0.16);
    }
    .hero {
      display: grid;
      grid-template-columns: 1.2fr 0.8fr;
      gap: 16px;
      align-items: end;
      margin-bottom: 24px;
    }
    .title {
      margin: 0;
      font-size: clamp(2.2rem, 5vw, 4.6rem);
      line-height: 0.93;
      letter-spacing: -0.06em;
    }
    .subtitle {
      margin: 12px 0 0;
      color: var(--muted);
      max-width: 70ch;
      font-size: 1rem;
    }
    .card {
      background: linear-gradient(180deg, var(--panel), var(--panel-2));
      border: 1px solid var(--line);
      border-radius: 18px;
      box-shadow: var(--shadow);
      backdrop-filter: blur(14px);
    }
    .panel { padding: 18px; }
    .panel h2, .panel h3 {
      margin: 0 0 8px;
      letter-spacing: -0.03em;
    }
    .muted { color: var(--muted); }
    .stack { display: grid; gap: 12px; }
    .grid { display: grid; gap: 20px; }
    .grid-review { grid-template-columns: 420px 1fr; align-items: start; }
    .grid-admin { grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: start; }
    .admin-shell {
      display: grid;
      gap: 18px;
    }
    .admin-column {
      display: grid;
      gap: 16px;
      align-content: start;
    }
    .admin-intro {
      display: grid;
      gap: 16px;
    }
    .section-copy {
      margin: 0;
      color: var(--muted);
      line-height: 1.5;
    }
    .section-label {
      color: var(--accent-2);
      font-size: 0.76rem;
      text-transform: uppercase;
      letter-spacing: 0.18em;
      font-weight: 700;
    }
    .section-title {
      margin: 4px 0 0;
      font-size: 1.5rem;
      letter-spacing: -0.04em;
    }
    .composer {
      display: grid;
      gap: 16px;
      padding: 20px;
    }
    .modal-shell {
      position: fixed;
      inset: 0;
      z-index: 60;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
    }
    .modal-shell.hidden {
      display: none;
    }
    .modal-backdrop {
      position: absolute;
      inset: 0;
      background: rgba(4, 8, 18, 0.7);
      backdrop-filter: blur(12px);
    }
    .modal-card {
      position: relative;
      width: min(880px, 100%);
      max-height: calc(100vh - 48px);
      overflow: auto;
      padding: 20px;
    }
    .modal-head {
      display: flex;
      justify-content: space-between;
      gap: 16px;
      align-items: start;
    }
    .composer-head {
      display: grid;
      gap: 8px;
    }
    .subtle-rule {
      height: 1px;
      background: linear-gradient(90deg, rgba(148, 163, 184, 0.2), rgba(148, 163, 184, 0));
    }
    .admin-tabs {
      display: inline-flex;
      gap: 10px;
      margin-bottom: 20px;
      padding: 8px;
      border-radius: 18px;
      border: 1px solid var(--line);
      background: rgba(10, 15, 28, 0.72);
    }
    .admin-tab {
      min-width: 160px;
      background: transparent;
      border: 1px solid transparent;
      color: var(--muted);
    }
    .admin-tab.active {
      color: var(--text);
      background: rgba(56, 189, 248, 0.16);
      border-color: rgba(56, 189, 248, 0.24);
    }
    .admin-panels {
      display: grid;
      gap: 20px;
    }
    .admin-panel.hidden {
      display: none;
    }
    .list-head {
      display: flex;
      justify-content: space-between;
      gap: 12px;
      align-items: end;
    }
    .list-head p {
      margin: 0;
    }
    .list-actions {
      display: flex;
      gap: 12px;
      align-items: center;
      flex-wrap: wrap;
      justify-content: flex-end;
    }
    .inline-toggle {
      display:flex;
      gap:12px;
      align-items:center;
      padding: 12px 14px;
      border: 1px solid var(--line);
      border-radius: 14px;
      background: rgba(15, 23, 42, 0.38);
    }
    .stat-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 12px;
      margin-bottom: 18px;
    }
    .stat {
      min-height: 94px;
      padding: 16px;
    }
    .stat .label {
      color: var(--muted);
      font-size: 0.78rem;
      text-transform: uppercase;
      letter-spacing: 0.16em;
    }
    .stat .value {
      margin-top: 10px;
      font-size: 2rem;
      font-weight: 700;
    }
    .insight-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 12px;
      margin-bottom: 18px;
    }
    .insight {
      padding: 16px;
      display: grid;
      gap: 8px;
    }
    .insight h2 {
      margin: 0;
      font-size: 1rem;
      letter-spacing: -0.02em;
    }
    .insight ul {
      margin: 0;
      padding-left: 18px;
      display: grid;
      gap: 8px;
    }
    .toolbar {
      display: flex;
      gap: 10px;
      flex-wrap: wrap;
      align-items: center;
    }
    .toolbar.space-between {
      justify-content: space-between;
      align-items: end;
    }
    label {
      display: grid;
      gap: 6px;
      font-size: 0.92rem;
    }
    input, textarea, select, button {
      font: inherit;
      border-radius: 12px;
      border: 1px solid var(--line);
      background: rgba(15, 23, 42, 0.74);
      color: var(--text);
      padding: 12px 14px;
    }
    input[type="checkbox"] {
      width: 18px;
      height: 18px;
      padding: 0;
    }
    textarea { min-height: 112px; resize: vertical; }
    button {
      cursor: pointer;
      font-weight: 600;
      background: linear-gradient(135deg, var(--accent), #0f766e);
      border: none;
    }
    button.secondary {
      background: rgba(15, 23, 42, 0.9);
      border: 1px solid var(--line);
    }
    button.warning {
      background: rgba(251, 191, 36, 0.16);
      color: #fde68a;
      border: 1px solid rgba(251, 191, 36, 0.3);
    }
    button.danger {
      background: rgba(244, 63, 94, 0.16);
      color: #fecdd3;
      border: 1px solid rgba(244, 63, 94, 0.32);
    }
    .notice {
      min-height: 22px;
      color: var(--muted);
      font-size: 0.92rem;
    }
    .items, .admin-list {
      display: grid;
      gap: 12px;
    }
    .item, .entity {
      padding: 16px;
      display: grid;
      gap: 12px;
    }
    .item-head, .entity-head {
      display: flex;
      justify-content: space-between;
      gap: 14px;
      align-items: start;
    }
    .item-title, .entity-title {
      margin: 0;
      font-size: 1.04rem;
      line-height: 1.25;
    }
    .item-meta, .entity-meta {
      display: flex;
      gap: 8px;
      flex-wrap: wrap;
      color: var(--muted);
      font-size: 0.82rem;
    }
    .entity {
      padding: 18px;
      border-radius: 20px;
      background:
        linear-gradient(180deg, rgba(20, 28, 48, 0.88), rgba(13, 19, 35, 0.96));
    }
    .entity-actions {
      display: flex;
      gap: 10px;
      flex-wrap: wrap;
      justify-content: flex-end;
    }
    .entity-body {
      display: grid;
      gap: 10px;
      color: var(--muted);
    }
    .entity-note {
      line-height: 1.45;
    }
    .codeish {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace;
      font-size: 0.84rem;
      word-break: break-all;
    }
    .pill {
      display: inline-flex;
      gap: 6px;
      align-items: center;
      border-radius: 999px;
      padding: 6px 10px;
      border: 1px solid var(--line);
      background: rgba(15, 23, 42, 0.7);
    }
    .pill[data-status="todo"] { color: #c4b5fd; }
    .pill[data-status="doing"] { color: #7dd3fc; }
    .pill[data-status="blocked"] { color: #fca5a5; }
    .pill[data-status="done"] { color: #86efac; }
    .pill.ok { color: #86efac; }
    .pill.error { color: #fca5a5; }
    .pill.neutral { color: var(--muted); }
    .pill.default { color: #99f6e4; }
    .empty {
      padding: 18px;
      border: 1px dashed var(--line);
      border-radius: 16px;
      color: var(--muted);
    }
    .field-grid {
      display: grid;
      gap: 12px;
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    details {
      border: 1px solid var(--line);
      border-radius: 16px;
      padding: 14px 16px;
      background: rgba(15, 23, 42, 0.4);
    }
    summary {
      cursor: pointer;
      font-weight: 600;
      color: var(--text);
    }
    .kicker {
      color: var(--muted);
      font-size: 0.76rem;
      text-transform: uppercase;
      letter-spacing: 0.16em;
    }
    @media (max-width: 1040px) {
      .hero, .grid-review, .grid-admin, .insight-grid {
        grid-template-columns: 1fr;
      }
      .stat-grid {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
    }
    @media (max-width: 700px) {
      .wrap {
        padding: 18px 12px 32px;
      }
      .topbar, .item-head, .entity-head, .list-head {
        flex-direction: column;
        align-items: stretch;
      }
      .stat-grid, .field-grid {
        grid-template-columns: 1fr;
      }
    }
  `;
}

function renderFrame(activePage: "review" | "admin", body: string, script: string): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>zo-backlog</title>
    <style>${sharedStyles(activePage)}</style>
  </head>
  <body>
    <main class="wrap">
      <div class="topbar">
        <div class="brand">
          <span class="brand-dot"></span>
          <span>zo-backlog</span>
        </div>
        <nav class="nav">
          <a href="${appPath("/")}" class="${activePage === "review" ? "active" : ""}">Review</a>
          <a href="${appPath("/admin")}" class="${activePage === "admin" ? "active" : ""}">Admin</a>
        </nav>
      </div>
      ${body}
    </main>
    <script>${script}</script>
  </body>
</html>`;
}

function renderReviewPage(): string {
  const body = `
    <section class="hero">
      <div>
        <h1 class="title">zo-backlog</h1>
        <p class="subtitle">
          Private backlog review for linked Notion data sources. Pick a configured backlog, triage the queue,
          and keep updates flowing without exposing the service publicly.
        </p>
      </div>
      <div class="card panel stack">
        <label>
          <span class="kicker">Backlog</span>
          <select id="backlogSelect"></select>
        </label>
        <div>
          <div class="kicker">Live status</div>
          <div id="liveStatus" style="font-size:1.25rem; margin-top:8px; font-weight:600;">Loading…</div>
        </div>
        <div class="muted">Active backlog <span id="activeBacklog">Loading…</span></div>
        <div class="muted">Last refreshed <span id="lastUpdated">just now</span></div>
      </div>
    </section>

    <section id="stats" class="stat-grid"></section>
    <section id="insights" class="insight-grid"></section>

    <section class="grid grid-review">
      <div class="card panel">
        <h2>Add item</h2>
        <p class="muted" style="margin-top:0;">Capture the next thing to review, refine, or finish.</p>
        <form id="createForm" class="stack">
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
        <div class="toolbar space-between" style="margin-bottom:8px;">
          <div>
            <h2 style="margin-bottom:4px;">Queue</h2>
            <p class="muted" style="margin:0;">Edit items inline. Sort order comes from the backend.</p>
          </div>
          <label style="min-width:180px;">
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
  `;

  const script = `
    const APP_BASE_PATH = ${JSON.stringify(env.appBasePath)};
    const statsEl = document.getElementById('stats');
    const insightsEl = document.getElementById('insights');
    const itemsEl = document.getElementById('items');
    const form = document.getElementById('createForm');
    const notice = document.getElementById('notice');
    const liveStatus = document.getElementById('liveStatus');
    const activeBacklog = document.getElementById('activeBacklog');
    const backlogSelect = document.getElementById('backlogSelect');
    const lastUpdated = document.getElementById('lastUpdated');
    const filter = document.getElementById('filter');

    const statusOrder = ['todo', 'doing', 'blocked', 'done'];
    const statusLabel = {
      todo: 'Todo',
      doing: 'Doing',
      blocked: 'Blocked',
      done: 'Done',
    };

    let currentBacklog = '';
    let currentBacklogLabel = '';
    window.__items = [];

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

    function appPath(path) {
      if (!APP_BASE_PATH) return path;
      return path === '/' ? APP_BASE_PATH : APP_BASE_PATH + path;
    }

    async function request(path, options) {
      const response = await fetch(appPath(path), {
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
        },
        ...options,
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || ('Request failed (' + response.status + ')'));
      }

      return data;
    }

    function backlogPath(path) {
      if (!currentBacklog) {
        return path;
      }
      const joiner = path.includes('?') ? '&' : '?';
      return path + joiner + 'backlog=' + encodeURIComponent(currentBacklog);
    }

    function syncActiveBacklog() {
      currentBacklog = backlogSelect.value;
      currentBacklogLabel = backlogSelect.selectedOptions[0]?.textContent || currentBacklog;
      activeBacklog.textContent = currentBacklogLabel || 'None configured';
    }

    function renderEmptyReview(message) {
      statsEl.innerHTML = '';
      insightsEl.innerHTML = '';
      itemsEl.innerHTML = '<div class="empty">' + escapeHtml(message) + '</div>';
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
          <div class="muted">\${escapeHtml(summary)}</div>
          <ul>
            \${(items.length ? items : [{ title: 'None right now', priority: '', status: '' }]).slice(0, 4).map((item) => \`
              <li>
                \${escapeHtml(item.title)}
                \${item.priority ? \`<span class="muted"> · P\${escapeHtml(item.priority)} · \${escapeHtml(statusLabel[item.status] || item.status)}</span>\` : ''}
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
          <div class="toolbar">
            <label style="flex:1 1 180px;">
              Status
              <select data-field="status">
                \${statusOrder.map((status) => \`
                  <option value="\${status}" \${status === item.status ? 'selected' : ''}>\${statusLabel[status]}</option>
                \`).join('')}
              </select>
            </label>
            <label style="flex:1 1 140px;">
              Priority
              <select data-field="priority">
                \${[1, 2, 3, 4].map((priority) => \`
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

    async function loadBacklogs() {
      const response = await request('/api/backlogs');
      backlogSelect.innerHTML = response.backlogs.map((backlog) => \`
        <option value="\${escapeHtml(backlog.key)}">\${escapeHtml(backlog.label)}</option>
      \`).join('');

      if (!response.backlogs.length) {
        backlogSelect.disabled = true;
        currentBacklog = '';
        currentBacklogLabel = '';
        activeBacklog.textContent = 'None configured';
        return false;
      }

      currentBacklog = response.defaultBacklogKey || response.backlogs[0].key;
      backlogSelect.value = currentBacklog;
      backlogSelect.disabled = response.backlogs.length <= 1;
      syncActiveBacklog();
      return true;
    }

    async function refresh() {
      if (!currentBacklog) {
        liveStatus.textContent = 'No backlog configured';
        renderEmptyReview('Open Admin to add and test a backlog first.');
        return;
      }

      liveStatus.textContent = currentBacklogLabel ? ('Syncing ' + currentBacklogLabel + '…') : 'Syncing…';
      const [itemsResponse, summaryResponse] = await Promise.all([
        request(backlogPath('/api/items')),
        request(backlogPath('/api/summary')),
      ]);

      window.__items = itemsResponse.items || [];
      renderStats(summaryResponse.summary);
      renderInsights(summaryResponse.insights);
      renderItems(window.__items);
      liveStatus.textContent = window.__items.length + ' item' + (window.__items.length === 1 ? '' : 's') + ' loaded';
      lastUpdated.textContent = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    }

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!currentBacklog) {
        setNotice('Add a backlog from Admin first.', true);
        return;
      }

      const formData = new FormData(form);
      try {
        setNotice('Creating item…');
        await request(backlogPath('/api/items'), {
          method: 'POST',
          body: JSON.stringify({
            title: formData.get('title'),
            description: formData.get('description'),
            additionalRemarks: formData.get('additionalRemarks'),
            priority: Number(formData.get('priority')),
          }),
        });
        form.reset();
        form.querySelector('select[name="priority"]').value = '2';
        await refresh();
        setNotice('Item created.');
      } catch (error) {
        setNotice(error.message, true);
      }
    });

    filter.addEventListener('change', () => {
      renderItems(window.__items || []);
    });

    backlogSelect.addEventListener('change', async () => {
      syncActiveBacklog();
      try {
        await refresh();
        setNotice('Loaded ' + currentBacklogLabel + '.');
      } catch (error) {
        setNotice(error.message, true);
      }
    });

    itemsEl.addEventListener('click', async (event) => {
      const button = event.target.closest('button');
      if (!button) return;

      const card = button.closest('[data-id]');
      const id = card?.dataset.id;
      if (!id) return;

      if (button.dataset.action === 'delete') {
        if (!confirm('Delete this backlog item?')) return;
        try {
          setNotice('Deleting item…');
          await request(backlogPath('/api/items/' + encodeURIComponent(id)), { method: 'DELETE' });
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
          await request(backlogPath('/api/items/' + encodeURIComponent(id)), {
            method: 'PATCH',
            body: JSON.stringify({
              description,
              additionalRemarks,
              status,
              priority,
            }),
          });
          await refresh();
          setNotice('Item updated.');
        } catch (error) {
          setNotice(error.message, true);
        }
      }
    });

    loadBacklogs()
      .then((hasBacklogs) => hasBacklogs ? refresh() : renderEmptyReview('Open Admin to add and test a backlog first.'))
      .catch((error) => {
        liveStatus.textContent = 'Offline';
        renderEmptyReview('Unable to load backlog data.');
        setNotice(error.message, true);
      });
  `;

  return renderFrame("review", body, script);
}

function renderAdminPage(): string {
  const body = `
    <section class="hero">
      <div class="admin-intro">
        <h1 class="title">Admin</h1>
        <p class="subtitle">
          Manage encrypted Notion account connections and linked backlog definitions. Credentials are stored
          in Turso after app-side encryption, while backlog items stay in Notion.
        </p>
        <div id="adminNotice" class="notice"></div>
      </div>
    </section>

    <section class="admin-tabs" aria-label="Admin sections">
      <button type="button" id="accountsTab" class="admin-tab active">Accounts</button>
      <button type="button" id="backlogsTab" class="admin-tab">Backlogs</button>
    </section>

    <section class="admin-panels">
      <div id="accountsPanel" class="admin-panel">
        <div class="admin-column">
          <div class="card panel stack">
            <div class="list-head">
              <div>
                <div class="section-label">Connected</div>
                <h2 style="margin:4px 0 0;">Notion accounts</h2>
              </div>
              <div class="list-actions">
                <p class="muted">Edit labels, retest connections, or rotate tokens from here.</p>
                <button type="button" id="addAccountButton">Add account</button>
              </div>
            </div>
            <div id="accountsList" class="admin-list"></div>
          </div>
        </div>
      </div>

      <div id="backlogsPanel" class="admin-panel hidden">
        <div class="admin-column">
          <div class="card composer">
            <div class="composer-head">
              <div class="section-label">Backlogs</div>
              <h2 class="section-title">Register a routed backlog</h2>
              <p class="section-copy">Define the backlog key, link it to an account, and keep the Notion field mapping close to the source so review mode stays predictable.</p>
            </div>
            <div class="subtle-rule"></div>
            <form id="backlogForm" class="stack">
            <input type="hidden" name="backlogId" />
            <div class="field-grid">
              <label>
                Backlog key
                <input name="key" placeholder="team_ops" required />
              </label>
              <label>
                Backlog label
                <input name="label" placeholder="Ops Team" required />
              </label>
            </div>
            <div class="field-grid">
              <label>
                Linked account
                <select name="notionAccountId" id="backlogAccountSelect"></select>
              </label>
              <label>
                Notion data source id
                <input name="notionDataSourceId" placeholder="Data source id" required />
              </label>
            </div>
            <label class="inline-toggle">
              <input type="checkbox" name="isDefault" />
              <span>Make this the default backlog</span>
            </label>
            <details>
              <summary>Advanced Notion mapping</summary>
              <div class="stack" style="margin-top:12px;">
                <div class="field-grid">
                  <label>
                    Title property
                    <input name="propertyTitle" placeholder="Name" />
                  </label>
                  <label>
                    Description property
                    <input name="propertyDescription" placeholder="Description" />
                  </label>
                </div>
                <div class="field-grid">
                  <label>
                    Additional remarks property
                    <input name="propertyAdditionalRemarks" placeholder="Additional Remarks" />
                  </label>
                  <label>
                    Status property
                    <input name="propertyStatus" placeholder="Status" />
                  </label>
                </div>
                <div class="field-grid">
                  <label>
                    Priority property
                    <input name="propertyPriority" placeholder="Priority" />
                  </label>
                  <div></div>
                </div>
                <div class="field-grid">
                  <label>
                    Todo status label
                    <input name="statusTodo" placeholder="Todo" />
                  </label>
                  <label>
                    Doing status label
                    <input name="statusDoing" placeholder="Doing" />
                  </label>
                </div>
                <div class="field-grid">
                  <label>
                    Blocked status label
                    <input name="statusBlocked" placeholder="Blocked" />
                  </label>
                  <label>
                    Done status label
                    <input name="statusDone" placeholder="Done" />
                  </label>
                </div>
                <div class="field-grid">
                  <label>
                    Priority 1 label
                    <input name="priority1" placeholder="1" />
                  </label>
                  <label>
                    Priority 2 label
                    <input name="priority2" placeholder="2" />
                  </label>
                </div>
                <div class="field-grid">
                  <label>
                    Priority 3 label
                    <input name="priority3" placeholder="3" />
                  </label>
                  <label>
                    Priority 4 label
                    <input name="priority4" placeholder="4" />
                  </label>
                </div>
              </div>
            </details>
            <div class="toolbar">
              <button type="submit">Save backlog</button>
              <button type="button" id="backlogCancel" class="secondary">Reset</button>
            </div>
            </form>
          </div>

          <div class="card panel stack">
            <div class="list-head">
              <div>
                <div class="section-label">Active</div>
                <h2 style="margin:4px 0 0;">Linked backlogs</h2>
              </div>
              <p class="muted">Default backlog, validation state, and source mapping live here.</p>
            </div>
            <div id="backlogsList" class="admin-list"></div>
          </div>
        </div>
      </div>
    </section>

    <div id="accountModal" class="modal-shell hidden" aria-hidden="true">
      <div class="modal-backdrop" data-close-account-modal="true"></div>
      <div class="card modal-card stack" role="dialog" aria-modal="true" aria-labelledby="accountModalTitle">
        <div class="modal-head">
          <div class="composer-head">
            <div class="section-label">Accounts</div>
            <h2 id="accountModalTitle" class="section-title">Connect a Notion workspace</h2>
            <p id="accountModalCopy" class="section-copy">Add one account per token and workspace pairing. Tokens are encrypted before storage and only decrypted when the backend needs to call Notion.</p>
          </div>
          <button type="button" id="accountModalClose" class="secondary" data-close-account-modal="true">Close</button>
        </div>
        <div class="subtle-rule"></div>
        <form id="accountForm" class="stack">
          <input type="hidden" name="accountId" />
          <div class="field-grid">
            <label>
              Account label
              <input name="label" placeholder="Personal Notion" required />
            </label>
            <label>
              Workspace name
              <input name="workspaceName" placeholder="Optional display name" />
            </label>
          </div>
          <div class="field-grid">
            <label>
              Notion token
              <input name="notionToken" type="password" placeholder="Paste internal integration token" />
            </label>
            <label>
              Notion version
              <input name="notionVersion" placeholder="2026-03-11" />
            </label>
          </div>
          <div class="toolbar">
            <button type="submit" id="accountSubmitButton">Save account</button>
            <button type="button" id="accountCancel" class="secondary">Cancel</button>
          </div>
        </form>
      </div>
    </div>
  `;

  const script = `
    const APP_BASE_PATH = ${JSON.stringify(env.appBasePath)};
    const adminNotice = document.getElementById('adminNotice');
    const accountsTab = document.getElementById('accountsTab');
    const backlogsTab = document.getElementById('backlogsTab');
    const accountsPanel = document.getElementById('accountsPanel');
    const backlogsPanel = document.getElementById('backlogsPanel');
    const addAccountButton = document.getElementById('addAccountButton');
    const accountModal = document.getElementById('accountModal');
    const accountModalTitle = document.getElementById('accountModalTitle');
    const accountModalCopy = document.getElementById('accountModalCopy');
    const accountModalClose = document.getElementById('accountModalClose');
    const accountSubmitButton = document.getElementById('accountSubmitButton');
    const accountForm = document.getElementById('accountForm');
    const backlogForm = document.getElementById('backlogForm');
    const accountsList = document.getElementById('accountsList');
    const backlogsList = document.getElementById('backlogsList');
    const accountCancel = document.getElementById('accountCancel');
    const backlogCancel = document.getElementById('backlogCancel');
    const backlogAccountSelect = document.getElementById('backlogAccountSelect');

    let adminState = {
      defaults: null,
      accounts: [],
      backlogs: [],
    };

    function escapeHtml(value) {
      return String(value)
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');
    }

    function validationPill(ok, message) {
      if (ok === true) {
        return '<span class="pill ok">Healthy</span>';
      }
      if (ok === false) {
        return '<span class="pill error">Needs attention</span>';
      }
      return '<span class="pill neutral">' + escapeHtml(message || 'Not tested yet') + '</span>';
    }

    function setNotice(message, isError = false) {
      adminNotice.textContent = message;
      adminNotice.style.color = isError ? '#fca5a5' : 'var(--muted)';
    }

    function setActiveTab(tab) {
      const showAccounts = tab === 'accounts';
      if (!showAccounts) {
        closeAccountModal(false);
      }
      accountsTab.classList.toggle('active', showAccounts);
      backlogsTab.classList.toggle('active', !showAccounts);
      accountsPanel.classList.toggle('hidden', !showAccounts);
      backlogsPanel.classList.toggle('hidden', showAccounts);
    }

    function appPath(path) {
      if (!APP_BASE_PATH) return path;
      return path === '/' ? APP_BASE_PATH : APP_BASE_PATH + path;
    }

    async function request(path, options) {
      const response = await fetch(appPath(path), {
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
        },
        ...options,
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || ('Request failed (' + response.status + ')'));
      }
      return data;
    }

    function populateAccountSelect() {
      if (!adminState.accounts.length) {
        backlogAccountSelect.innerHTML = '<option value="">Add an account first</option>';
        backlogAccountSelect.disabled = true;
        return;
      }

      backlogAccountSelect.disabled = false;
      backlogAccountSelect.innerHTML = adminState.accounts.map((account) => \`
        <option value="\${escapeHtml(account.id)}">\${escapeHtml(account.label)}</option>
      \`).join('');
    }

    function resetAccountForm() {
      accountForm.reset();
      accountForm.elements.accountId.value = '';
      if (adminState.defaults) {
        accountForm.elements.notionVersion.value = adminState.defaults.notionVersion;
      }
      accountModalTitle.textContent = 'Connect a Notion workspace';
      accountModalCopy.textContent = 'Add one account per token and workspace pairing. Tokens are encrypted before storage and only decrypted when the backend needs to call Notion.';
      accountSubmitButton.textContent = 'Save account';
    }

    function resetBacklogForm() {
      backlogForm.reset();
      backlogForm.elements.backlogId.value = '';
      if (adminState.defaults) {
        backlogForm.elements.propertyTitle.value = adminState.defaults.notionProperties.title;
        backlogForm.elements.propertyDescription.value = adminState.defaults.notionProperties.description;
        backlogForm.elements.propertyAdditionalRemarks.value = adminState.defaults.notionProperties.additionalRemarks;
        backlogForm.elements.propertyStatus.value = adminState.defaults.notionProperties.status;
        backlogForm.elements.propertyPriority.value = adminState.defaults.notionProperties.priority;
        backlogForm.elements.statusTodo.value = adminState.defaults.notionStatusNames.todo;
        backlogForm.elements.statusDoing.value = adminState.defaults.notionStatusNames.doing;
        backlogForm.elements.statusBlocked.value = adminState.defaults.notionStatusNames.blocked;
        backlogForm.elements.statusDone.value = adminState.defaults.notionStatusNames.done;
        backlogForm.elements.priority1.value = adminState.defaults.notionPriorityNames['1'];
        backlogForm.elements.priority2.value = adminState.defaults.notionPriorityNames['2'];
        backlogForm.elements.priority3.value = adminState.defaults.notionPriorityNames['3'];
        backlogForm.elements.priority4.value = adminState.defaults.notionPriorityNames['4'];
      }
      if (adminState.accounts.length) {
        backlogForm.elements.notionAccountId.value = adminState.accounts[0].id;
      }
    }

    function renderAccounts() {
      if (!adminState.accounts.length) {
        accountsList.innerHTML = '<div class="empty">No accounts yet. Use the Add account button to connect your first Notion workspace.</div>';
        return;
      }

      accountsList.innerHTML = adminState.accounts.map((account) => \`
        <article class="card entity" data-entity="account" data-id="\${escapeHtml(account.id)}">
          <div class="entity-head">
            <div>
              <h3 class="entity-title">\${escapeHtml(account.label)}</h3>
              <div class="entity-meta">
                \${validationPill(account.lastValidationOk, 'Not tested yet')}
                <span class="pill neutral">Version \${escapeHtml(account.notionVersion)}</span>
                <span class="pill neutral">\${escapeHtml(account.backlogCount)} linked backlog\${account.backlogCount === 1 ? '' : 's'}</span>
              </div>
            </div>
            <div class="entity-actions">
              <button type="button" class="secondary" data-action="edit-account">Edit</button>
              <button type="button" class="warning" data-action="test-account">Test</button>
              <button type="button" class="danger" data-action="delete-account">Delete</button>
            </div>
          </div>
          <div class="entity-body">
            <div class="entity-note">Workspace: <strong>\${escapeHtml(account.workspaceName || 'Not set')}</strong></div>
            <div class="entity-note">Last validation: \${escapeHtml(account.lastValidatedAt || 'Never')} \${account.lastValidationMessage ? '· ' + escapeHtml(account.lastValidationMessage) : ''}</div>
          </div>
        </article>
      \`).join('');
    }

    function renderBacklogs() {
      if (!adminState.backlogs.length) {
        backlogsList.innerHTML = '<div class="empty">No backlogs yet. Add one above after creating an account.</div>';
        return;
      }

      backlogsList.innerHTML = adminState.backlogs.map((backlog) => \`
        <article class="card entity" data-entity="backlog" data-id="\${escapeHtml(backlog.id)}">
          <div class="entity-head">
            <div>
              <h3 class="entity-title">\${escapeHtml(backlog.label)}</h3>
              <div class="entity-meta">
                <span class="pill neutral">Key \${escapeHtml(backlog.key)}</span>
                <span class="pill neutral">Account \${escapeHtml(backlog.notionAccountLabel)}</span>
                \${backlog.isDefault ? '<span class="pill default">Default</span>' : ''}
                \${validationPill(backlog.lastValidationOk, 'Not tested yet')}
              </div>
            </div>
            <div class="entity-actions">
              <button type="button" class="secondary" data-action="edit-backlog">Edit</button>
              <button type="button" class="warning" data-action="test-backlog">Test</button>
              \${backlog.isDefault ? '' : '<button type="button" class="secondary" data-action="default-backlog">Set default</button>'}
              <button type="button" class="danger" data-action="delete-backlog">Delete</button>
            </div>
          </div>
          <div class="entity-body">
            <div class="entity-note">Data source id</div>
            <div class="codeish">\${escapeHtml(backlog.notionDataSourceId)}</div>
            <div class="entity-note">Last validation: \${escapeHtml(backlog.lastValidatedAt || 'Never')} \${backlog.lastValidationMessage ? '· ' + escapeHtml(backlog.lastValidationMessage) : ''}</div>
          </div>
        </article>
      \`).join('');
    }

    async function loadState(resetForms = false) {
      adminState = await request('/api/admin/state');
      populateAccountSelect();
      renderAccounts();
      renderBacklogs();
      if (resetForms) {
        resetAccountForm();
        resetBacklogForm();
      }
    }

    function openAccountModal() {
      accountModal.classList.remove('hidden');
      accountModal.setAttribute('aria-hidden', 'false');
      document.body.style.overflow = 'hidden';
    }

    function closeAccountModal(shouldReset = true) {
      if (shouldReset) {
        resetAccountForm();
      }
      accountModal.classList.add('hidden');
      accountModal.setAttribute('aria-hidden', 'true');
      document.body.style.overflow = '';
    }

    function fillAccountForm(account) {
      setActiveTab('accounts');
      resetAccountForm();
      accountForm.elements.accountId.value = account.id;
      accountForm.elements.label.value = account.label;
      accountForm.elements.workspaceName.value = account.workspaceName || '';
      accountForm.elements.notionVersion.value = account.notionVersion || '';
      accountForm.elements.notionToken.value = '';
      accountModalTitle.textContent = 'Edit Notion account';
      accountModalCopy.textContent = 'Update labels, workspace naming, or rotate the stored token only when you need to change it.';
      accountSubmitButton.textContent = 'Save changes';
      openAccountModal();
    }

    function fillBacklogForm(backlog) {
      setActiveTab('backlogs');
      backlogForm.elements.backlogId.value = backlog.id;
      backlogForm.elements.key.value = backlog.key;
      backlogForm.elements.label.value = backlog.label;
      backlogForm.elements.notionAccountId.value = backlog.notionAccountId;
      backlogForm.elements.notionDataSourceId.value = backlog.notionDataSourceId;
      backlogForm.elements.isDefault.checked = Boolean(backlog.isDefault);
      backlogForm.elements.propertyTitle.value = backlog.notionProperties.title;
      backlogForm.elements.propertyDescription.value = backlog.notionProperties.description;
      backlogForm.elements.propertyAdditionalRemarks.value = backlog.notionProperties.additionalRemarks;
      backlogForm.elements.propertyStatus.value = backlog.notionProperties.status;
      backlogForm.elements.propertyPriority.value = backlog.notionProperties.priority;
      backlogForm.elements.statusTodo.value = backlog.notionStatusNames.todo;
      backlogForm.elements.statusDoing.value = backlog.notionStatusNames.doing;
      backlogForm.elements.statusBlocked.value = backlog.notionStatusNames.blocked;
      backlogForm.elements.statusDone.value = backlog.notionStatusNames.done;
      backlogForm.elements.priority1.value = backlog.notionPriorityNames['1'];
      backlogForm.elements.priority2.value = backlog.notionPriorityNames['2'];
      backlogForm.elements.priority3.value = backlog.notionPriorityNames['3'];
      backlogForm.elements.priority4.value = backlog.notionPriorityNames['4'];
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    accountsTab.addEventListener('click', () => {
      setActiveTab('accounts');
    });

    backlogsTab.addEventListener('click', () => {
      setActiveTab('backlogs');
    });

    addAccountButton.addEventListener('click', () => {
      setActiveTab('accounts');
      resetAccountForm();
      openAccountModal();
    });

    accountModalClose.addEventListener('click', () => {
      closeAccountModal(true);
    });

    accountModal.addEventListener('click', (event) => {
      const target = event.target;
      if (target instanceof HTMLElement && target.dataset.closeAccountModal === 'true') {
        closeAccountModal(true);
      }
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !accountModal.classList.contains('hidden')) {
        closeAccountModal(true);
      }
    });

    accountForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const formData = new FormData(accountForm);
      const accountId = formData.get('accountId');
      const payload = {
        label: formData.get('label'),
        workspaceName: formData.get('workspaceName'),
        notionVersion: formData.get('notionVersion'),
      };

      const notionToken = String(formData.get('notionToken') || '').trim();
      if (notionToken) {
        payload.notionToken = notionToken;
      }

      if (!accountId && !notionToken) {
        setNotice('Notion token is required for a new account.', true);
        return;
      }

      try {
        setNotice(accountId ? 'Updating account…' : 'Creating account…');
        await request(accountId ? ('/api/admin/accounts/' + encodeURIComponent(accountId)) : '/api/admin/accounts', {
          method: accountId ? 'PATCH' : 'POST',
          body: JSON.stringify(payload),
        });
        await loadState(true);
        closeAccountModal(true);
        setNotice(accountId ? 'Account updated.' : 'Account created.');
      } catch (error) {
        setNotice(error.message, true);
      }
    });

    backlogForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!adminState.accounts.length) {
        setNotice('Add an account first.', true);
        return;
      }

      const formData = new FormData(backlogForm);
      const backlogId = formData.get('backlogId');
      const payload = {
        key: formData.get('key'),
        label: formData.get('label'),
        notionAccountId: formData.get('notionAccountId'),
        notionDataSourceId: formData.get('notionDataSourceId'),
        isDefault: formData.get('isDefault') === 'on',
        propertyTitle: formData.get('propertyTitle'),
        propertyDescription: formData.get('propertyDescription'),
        propertyAdditionalRemarks: formData.get('propertyAdditionalRemarks'),
        propertyStatus: formData.get('propertyStatus'),
        propertyPriority: formData.get('propertyPriority'),
        statusTodo: formData.get('statusTodo'),
        statusDoing: formData.get('statusDoing'),
        statusBlocked: formData.get('statusBlocked'),
        statusDone: formData.get('statusDone'),
        priority1: formData.get('priority1'),
        priority2: formData.get('priority2'),
        priority3: formData.get('priority3'),
        priority4: formData.get('priority4'),
      };

      try {
        setNotice(backlogId ? 'Updating backlog…' : 'Creating backlog…');
        await request(backlogId ? ('/api/admin/backlogs/' + encodeURIComponent(backlogId)) : '/api/admin/backlogs', {
          method: backlogId ? 'PATCH' : 'POST',
          body: JSON.stringify(payload),
        });
        await loadState(true);
        setNotice(backlogId ? 'Backlog updated.' : 'Backlog created.');
      } catch (error) {
        setNotice(error.message, true);
      }
    });

    accountCancel.addEventListener('click', () => {
      closeAccountModal(true);
    });

    backlogCancel.addEventListener('click', () => {
      resetBacklogForm();
      setNotice('Backlog form reset.');
    });

    accountsList.addEventListener('click', async (event) => {
      const button = event.target.closest('button');
      if (!button) return;
      const card = button.closest('[data-entity="account"]');
      const id = card?.dataset.id;
      if (!id) return;

      const account = adminState.accounts.find((entry) => entry.id === id);
      if (!account) return;

      if (button.dataset.action === 'edit-account') {
        fillAccountForm(account);
        return;
      }

      if (button.dataset.action === 'test-account') {
        try {
          setNotice('Testing account…');
          const result = await request('/api/admin/accounts/' + encodeURIComponent(id) + '/test', {
            method: 'POST',
          });
          await loadState(false);
          setNotice(result.message, !result.ok);
        } catch (error) {
          setNotice(error.message, true);
        }
        return;
      }

      if (button.dataset.action === 'delete-account') {
        if (!confirm('Delete this account? Linked backlogs must be removed first.')) return;
        try {
          setNotice('Deleting account…');
          await request('/api/admin/accounts/' + encodeURIComponent(id), { method: 'DELETE' });
          await loadState(true);
          setNotice('Account deleted.');
        } catch (error) {
          setNotice(error.message, true);
        }
      }
    });

    backlogsList.addEventListener('click', async (event) => {
      const button = event.target.closest('button');
      if (!button) return;
      const card = button.closest('[data-entity="backlog"]');
      const id = card?.dataset.id;
      if (!id) return;

      const backlog = adminState.backlogs.find((entry) => entry.id === id);
      if (!backlog) return;

      if (button.dataset.action === 'edit-backlog') {
        fillBacklogForm(backlog);
        return;
      }

      if (button.dataset.action === 'test-backlog') {
        try {
          setNotice('Testing backlog…');
          const result = await request('/api/admin/backlogs/' + encodeURIComponent(id) + '/test', {
            method: 'POST',
          });
          await loadState(false);
          setNotice(result.message, !result.ok);
        } catch (error) {
          setNotice(error.message, true);
        }
        return;
      }

      if (button.dataset.action === 'default-backlog') {
        try {
          setNotice('Setting default backlog…');
          await request('/api/admin/backlogs/' + encodeURIComponent(id) + '/default', { method: 'POST' });
          await loadState(false);
          setNotice('Default backlog updated.');
        } catch (error) {
          setNotice(error.message, true);
        }
        return;
      }

      if (button.dataset.action === 'delete-backlog') {
        if (!confirm('Delete this linked backlog?')) return;
        try {
          setNotice('Deleting backlog…');
          await request('/api/admin/backlogs/' + encodeURIComponent(id), { method: 'DELETE' });
          await loadState(true);
          setNotice('Backlog deleted.');
        } catch (error) {
          setNotice(error.message, true);
        }
      }
    });

    setActiveTab('accounts');

    loadState(true).catch((error) => {
      setNotice(error.message, true);
    });
  `;

  return renderFrame("admin", body, script);
}

async function resolveBacklogSelection(requestedKey?: unknown) {
  const key = typeof requestedKey === "string" && requestedKey.trim() ? requestedKey.trim() : undefined;
  const selection = await registry.getRuntimeBacklogSelection(key ?? null);
  if (selection) {
    let store = storeCache.get(selection.cacheKey);
    if (!store) {
      store = new NotionBacklogStore(selection.config);
      storeCache.set(selection.cacheKey, store);
    }

    return {
      backlog: selection.backlog,
      store,
    };
  }

  const backlogs = await registry.listReviewBacklogs();
  return {
    error: backlogs.length === 0 ? "no backlogs configured" : "unknown backlog",
    status: backlogs.length === 0 ? 503 : 400,
  };
}

function jsonError(c: Context, error: unknown) {
  if (error instanceof RegistryError) {
    return c.json({ error: error.message }, error.status as 400 | 404 | 409);
  }

  console.error(error);
  return c.json({ error: "internal error" }, 500);
}

app.get(appPath("/health"), async (c) => {
  const overview = await registry.getBacklogOverview();
  return c.json({
    ok: true,
    service: "zo-backlog",
    backlogCount: overview.backlogs.length,
    defaultBacklogKey: overview.defaultBacklogKey,
  });
});

app.get(appPath("/api/backlogs"), async (c) => c.json(await registry.getBacklogOverview()));

app.get(appPath("/api/items"), async (c) => {
  const selection = await resolveBacklogSelection(c.req.query("backlog"));
  if ("error" in selection) {
    return c.json({ error: selection.error }, selection.status as 400 | 503);
  }

  const status = c.req.query("status");
  if (status && !isStatus(status)) {
    return c.json({ error: "invalid status filter" }, 400);
  }

  const items = await selection.store.listItems(isStatus(status) ? status : undefined);
  return c.json({ backlog: selection.backlog, items });
});

app.get(appPath("/api/summary"), async (c) => {
  const selection = await resolveBacklogSelection(c.req.query("backlog"));
  if ("error" in selection) {
    return c.json({ error: selection.error }, selection.status as 400 | 503);
  }

  const items = await selection.store.listItems();
  return c.json({
    backlog: selection.backlog,
    summary: buildSummary(items),
    insights: buildInsights(items),
  });
});

app.post(appPath("/api/items"), async (c) => {
  const body = (await c.req.json().catch(() => null)) as
    | {
        backlog?: unknown;
        title?: unknown;
        description?: unknown;
        additionalRemarks?: unknown;
        priority?: unknown;
        status?: unknown;
      }
    | null;

  const selection = await resolveBacklogSelection(body?.backlog ?? c.req.query("backlog"));
  if ("error" in selection) {
    return c.json({ error: selection.error }, selection.status as 400 | 503);
  }

  const title = typeof body?.title === "string" ? body.title.trim() : "";
  if (!title) {
    return c.json({ error: "title is required" }, 400);
  }

  const result = await selection.store.createItem({
    title,
    description: body?.description,
    additionalRemarks: body?.additionalRemarks,
    priority: body?.priority,
    status: body?.status,
  });

  if ("error" in result) {
    return c.json({ error: result.error }, result.statusCode);
  }

  return c.json({ backlog: selection.backlog, ...result }, 201);
});

app.get(appPath("/api/items/:id"), async (c) => {
  const selection = await resolveBacklogSelection(c.req.query("backlog"));
  if ("error" in selection) {
    return c.json({ error: selection.error }, selection.status as 400 | 503);
  }

  const item = await selection.store.getItemById(c.req.param("id")!);
  if (!item) {
    return c.json({ error: "not found" }, 404);
  }

  return c.json({ backlog: selection.backlog, item });
});

app.patch(appPath("/api/items/:id"), async (c) => {
  const body = (await c.req.json().catch(() => null)) as
    | {
        backlog?: unknown;
        title?: unknown;
        description?: unknown;
        additionalRemarks?: unknown;
        status?: unknown;
        priority?: unknown;
      }
    | null;

  const selection = await resolveBacklogSelection(body?.backlog ?? c.req.query("backlog"));
  if ("error" in selection) {
    return c.json({ error: selection.error }, selection.status as 400 | 503);
  }

  const result = await selection.store.updateItem(c.req.param("id")!, body ?? {});
  if ("error" in result) {
    return c.json({ error: result.error }, result.statusCode);
  }

  return c.json({ backlog: selection.backlog, ...result });
});

app.delete(appPath("/api/items/:id"), async (c) => {
  const selection = await resolveBacklogSelection(c.req.query("backlog"));
  if ("error" in selection) {
    return c.json({ error: selection.error }, selection.status as 400 | 503);
  }

  const result = await selection.store.deleteItem(c.req.param("id")!);
  if ("error" in result) {
    return c.json({ error: result.error }, result.statusCode);
  }

  return c.json({ backlog: selection.backlog, ...result });
});

app.get(appPath("/api/tool"), async (c) => {
  const overview = await registry.getBacklogOverview();
  return c.json({
    name: "zo-backlog",
    description: "Private backlog service for review plus admin-managed Notion account and backlog registry.",
    actions: ["review", "summary", "list", "get", "create", "update", "delete"],
    backlogSelection: {
      defaultBacklogKey: overview.defaultBacklogKey,
      backlogs: overview.backlogs,
      queryParam: "backlog",
      bodyField: "backlog",
    },
  });
});

app.post(appPath("/api/tool"), async (c) => {
  const body = (await c.req.json().catch(() => null)) as
    | {
        action?: unknown;
        backlog?: unknown;
        id?: unknown;
        title?: unknown;
        description?: unknown;
        additionalRemarks?: unknown;
        priority?: unknown;
        status?: unknown;
      }
    | null;

  const action = typeof body?.action === "string" ? body.action.trim() : "";
  const selection = await resolveBacklogSelection(body?.backlog ?? c.req.query("backlog"));
  if ("error" in selection) {
    return c.json({ error: selection.error }, selection.status as 400 | 503);
  }

  if (action === "review") {
    const items = await selection.store.listItems();
    return c.json({
      action,
      backlog: selection.backlog,
      items,
      summary: buildSummary(items),
      insights: buildInsights(items),
    });
  }

  if (action === "summary") {
    const items = await selection.store.listItems();
    return c.json({
      action,
      backlog: selection.backlog,
      summary: buildSummary(items),
    });
  }

  if (action === "list") {
    const requestedStatus = typeof body?.status === "string" ? body.status.trim() : "";
    const status = isStatus(requestedStatus) ? requestedStatus : undefined;
    if (body?.status !== undefined && status === undefined) {
      return c.json({ error: "invalid status filter" }, 400);
    }
    return c.json({
      action,
      backlog: selection.backlog,
      items: await selection.store.listItems(status),
    });
  }

  if (action === "get") {
    const id = typeof body?.id === "string" ? body.id.trim() : "";
    if (!id) {
      return c.json({ error: "id is required" }, 400);
    }
    const item = await selection.store.getItemById(id);
    if (!item) {
      return c.json({ error: "not found" }, 404);
    }
    return c.json({ action, backlog: selection.backlog, item });
  }

  if (action === "create") {
    const title = typeof body?.title === "string" ? body.title.trim() : "";
    if (!title) {
      return c.json({ error: "title is required" }, 400);
    }
    const result = await selection.store.createItem({
      title,
      description: body?.description,
      additionalRemarks: body?.additionalRemarks,
      priority: body?.priority,
      status: body?.status,
    });
    if ("error" in result) {
      return c.json({ error: result.error }, result.statusCode);
    }
    return c.json({ action, backlog: selection.backlog, ...result }, 201);
  }

  if (action === "update") {
    const id = typeof body?.id === "string" ? body.id.trim() : "";
    if (!id) {
      return c.json({ error: "id is required" }, 400);
    }
    const result = await selection.store.updateItem(id, body ?? {});
    if ("error" in result) {
      return c.json({ error: result.error }, result.statusCode);
    }
    const item = await selection.store.getItemById(id);
    return c.json({ action, backlog: selection.backlog, ...result, item });
  }

  if (action === "delete") {
    const id = typeof body?.id === "string" ? body.id.trim() : "";
    if (!id) {
      return c.json({ error: "id is required" }, 400);
    }
    const result = await selection.store.deleteItem(id);
    if ("error" in result) {
      return c.json({ error: result.error }, result.statusCode);
    }
    return c.json({ action, backlog: selection.backlog, ...result });
  }

  return c.json(
    { error: "unknown action", supportedActions: ["review", "summary", "list", "get", "create", "update", "delete"] },
    400
  );
});

app.get(appPath("/api/admin/state"), async (c) => c.json(await registry.getAdminState()));

app.post(appPath("/api/admin/accounts"), async (c) => {
  try {
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    return c.json(await registry.createAccount(body ?? {}), 201);
  } catch (error) {
    return jsonError(c, error);
  }
});

app.patch(appPath("/api/admin/accounts/:id"), async (c) => {
  try {
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    return c.json(await registry.updateAccount(c.req.param("id")!, body ?? {}));
  } catch (error) {
    return jsonError(c, error);
  }
});

app.delete(appPath("/api/admin/accounts/:id"), async (c) => {
  try {
    await registry.deleteAccount(c.req.param("id")!);
    return c.json({ ok: true });
  } catch (error) {
    return jsonError(c, error);
  }
});

app.post(appPath("/api/admin/accounts/:id/test"), async (c) => {
  try {
    return c.json(await registry.testAccount(c.req.param("id")!));
  } catch (error) {
    return jsonError(c, error);
  }
});

app.post(appPath("/api/admin/backlogs"), async (c) => {
  try {
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    return c.json(await registry.createBacklog(body ?? {}), 201);
  } catch (error) {
    return jsonError(c, error);
  }
});

app.patch(appPath("/api/admin/backlogs/:id"), async (c) => {
  try {
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    return c.json(await registry.updateBacklog(c.req.param("id")!, body ?? {}));
  } catch (error) {
    return jsonError(c, error);
  }
});

app.delete(appPath("/api/admin/backlogs/:id"), async (c) => {
  try {
    await registry.deleteBacklog(c.req.param("id")!);
    return c.json({ ok: true });
  } catch (error) {
    return jsonError(c, error);
  }
});

app.post(appPath("/api/admin/backlogs/:id/default"), async (c) => {
  try {
    return c.json(await registry.setDefaultBacklog(c.req.param("id")!));
  } catch (error) {
    return jsonError(c, error);
  }
});

app.post(appPath("/api/admin/backlogs/:id/test"), async (c) => {
  try {
    return c.json(await registry.testBacklog(c.req.param("id")!));
  } catch (error) {
    return jsonError(c, error);
  }
});

app.get(appPath("/"), (c) => c.html(renderReviewPage()));
app.get(appPath("/admin"), (c) => c.html(renderAdminPage()));

app.notFound((c) => c.json({ error: "not found" }, 404));

Bun.serve({
  port: env.port,
  fetch: app.fetch,
});
