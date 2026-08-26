import { Hono, type Context } from "hono";
import { buildInsights, buildSummary, isStatus } from "./backlog";
import { getDb } from "./db";
import { loadEnv } from "./env";
import { NotionBacklogStore } from "./notion-store";
import { RegistryError, RegistryStore } from "./registry";
import { handleBacklogMcpRequest } from "./mcp";

const env = loadEnv();
const registry = new RegistryStore(getDb(env), env);
await registry.init();

const app = new Hono();
const storeCache = new Map<string, NotionBacklogStore>();
const zoLogoFile = Bun.file(new URL("../assets/zo-logo.png", import.meta.url));

function appPath(path: string): string {
  if (!env.appBasePath) {
    return path;
  }
  return path === "/" ? env.appBasePath : `${env.appBasePath}${path}`;
}

function htmlEscape(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

type FramePage = "intro" | "admin" | "agent-guide";

function sharedStyles(activePage: FramePage): string {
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
      --page-active: ${activePage === "intro" ? "rgba(20, 184, 166, 0.2)" : activePage === "agent-guide" ? "rgba(251, 191, 36, 0.18)" : "rgba(56, 189, 248, 0.2)"};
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
    .wrap-wide { max-width: 1560px; }
    .topbar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 16px;
      margin-bottom: 22px;
    }
    .brand {
      display: inline-flex;
      gap: 12px;
      align-items: center;
      font-weight: 700;
      letter-spacing: -0.03em;
    }
    .brand-mark-shell {
      width: 34px;
      height: 34px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      border-radius: 12px;
      border: 1px solid rgba(148, 163, 184, 0.18);
      background:
        radial-gradient(circle at top, rgba(56, 189, 248, 0.18), transparent 58%),
        rgba(10, 15, 28, 0.88);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.04);
    }
    .brand-mark {
      width: 22px;
      height: 22px;
      object-fit: contain;
      filter: invert(1) brightness(1.08);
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
    .action-link {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      padding: 12px 14px;
      border-radius: 12px;
      border: 1px solid transparent;
      font-weight: 600;
      background: linear-gradient(135deg, var(--accent), #0f766e);
    }
    .action-link.secondary {
      background: rgba(15, 23, 42, 0.9);
      border-color: var(--line);
    }
    .hero {
      display: grid;
      grid-template-columns: 1.2fr 0.8fr;
      gap: 16px;
      align-items: end;
      margin-bottom: 24px;
    }
    .hero.compact {
      grid-template-columns: 1fr;
      align-items: start;
      gap: 14px;
    }
    .hero.hero-intro {
      grid-template-columns: minmax(0, 1.05fr) minmax(300px, 0.95fr);
      align-items: stretch;
      gap: 24px;
      margin-bottom: 24px;
    }
    .title {
      margin: 0;
      font-size: clamp(2.2rem, 5vw, 4.6rem);
      line-height: 0.93;
      letter-spacing: -0.06em;
    }
    .title.compact {
      font-size: clamp(1.9rem, 4vw, 3rem);
      line-height: 1;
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
    .section-label-row {
      display: flex;
      gap: 10px;
      align-items: center;
      flex-wrap: wrap;
    }
    .micro-pill {
      display: inline-flex;
      align-items: center;
      padding: 6px 10px;
      border-radius: 999px;
      border: 1px solid rgba(148, 163, 184, 0.18);
      background: rgba(10, 15, 28, 0.66);
      color: #cbd5e1;
      font-size: 0.78rem;
      font-weight: 600;
    }
    .section-title {
      margin: 4px 0 0;
      font-size: 1.5rem;
      letter-spacing: -0.04em;
    }
    .intro-copy {
      padding: clamp(26px, 4vw, 42px);
      display: grid;
      gap: 22px;
      min-height: 100%;
      align-content: center;
    }
    .hero-lead {
      display: grid;
      gap: 16px;
    }
    .hero-actions {
      display: flex;
      gap: 12px;
      flex-wrap: wrap;
    }
    .hero-facts {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 14px;
    }
    .fact {
      padding: 14px;
      border-radius: 16px;
      border: 1px solid rgba(148, 163, 184, 0.14);
      background: rgba(8, 14, 27, 0.42);
      display: grid;
      gap: 8px;
    }
    .fact strong {
      font-size: 0.98rem;
      letter-spacing: -0.02em;
    }
    .fact span {
      color: var(--muted);
      line-height: 1.45;
      font-size: 0.92rem;
    }
    .hero-visual {
      padding: clamp(22px, 3vw, 34px);
      display: grid;
      gap: 20px;
      position: relative;
      overflow: hidden;
      align-content: center;
    }
    .hero-visual::before {
      content: "";
      position: absolute;
      inset: auto -12% 42% auto;
      width: 220px;
      height: 220px;
      border-radius: 999px;
      background: radial-gradient(circle, rgba(20, 184, 166, 0.18), transparent 70%);
      pointer-events: none;
    }
    .logo-stage {
      position: relative;
      min-height: 360px;
      border-radius: 24px;
      border: 1px solid rgba(148, 163, 184, 0.14);
      background:
        radial-gradient(circle at 30% 30%, rgba(56, 189, 248, 0.16), transparent 28%),
        radial-gradient(circle at 70% 70%, rgba(20, 184, 166, 0.16), transparent 32%),
        linear-gradient(180deg, rgba(7, 13, 24, 0.96), rgba(9, 16, 29, 0.82));
      display: grid;
      place-items: center;
      overflow: hidden;
    }
    .logo-stage::before,
    .logo-stage::after {
      content: "";
      position: absolute;
      border-radius: 999px;
      border: 1px solid rgba(148, 163, 184, 0.14);
    }
    .logo-stage::before {
      width: 72%;
      height: 72%;
    }
    .logo-stage::after {
      width: 90%;
      height: 90%;
      border-style: dashed;
      opacity: 0.36;
    }
    .logo-stage img {
      width: min(58%, 240px);
      height: auto;
      object-fit: contain;
      filter: invert(1) brightness(1.1);
      position: relative;
      z-index: 1;
    }
    .flow-strip {
      display: flex;
      gap: 10px;
      align-items: center;
      flex-wrap: wrap;
    }
    .flow-node {
      display: inline-flex;
      align-items: center;
      padding: 10px 12px;
      border-radius: 999px;
      border: 1px solid rgba(148, 163, 184, 0.16);
      background: rgba(10, 15, 28, 0.76);
      font-weight: 600;
    }
    .flow-node.active {
      background: linear-gradient(135deg, rgba(20, 184, 166, 0.22), rgba(56, 189, 248, 0.2));
      border-color: rgba(56, 189, 248, 0.26);
    }
    .flow-arrow {
      color: var(--muted);
      font-size: 1.1rem;
    }
    .intro-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 18px;
      margin-bottom: 0;
    }
    .guide-layout {
      display: grid;
      gap: 18px;
      align-items: start;
    }
    .guide-stack {
      display: grid;
      gap: 18px;
    }
    .guide-quick-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 18px;
    }
    .guide-panels {
      display: grid;
      gap: 18px;
    }
    .guide-panel.hidden {
      display: none;
    }
    .guide-card {
      padding: 22px;
      display: grid;
      gap: 14px;
    }
    .guide-card h2,
    .guide-card h3 {
      margin: 0;
      letter-spacing: -0.035em;
    }
    .guide-card p {
      margin: 0;
      color: var(--muted);
      line-height: 1.58;
    }
    .guide-steps {
      display: grid;
      gap: 10px;
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .guide-step {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr);
      gap: 12px;
      align-items: start;
      padding: 14px;
      border-radius: 16px;
      border: 1px solid rgba(148, 163, 184, 0.12);
      background: rgba(7, 13, 24, 0.38);
    }
    .guide-step-index {
      display: inline-grid;
      place-items: center;
      width: 28px;
      height: 28px;
      border-radius: 999px;
      background: rgba(20, 184, 166, 0.16);
      color: #99f6e4;
      font-weight: 800;
      font-size: 0.8rem;
    }
    .guide-step strong {
      display: block;
      margin-bottom: 4px;
      letter-spacing: -0.02em;
    }
    .guide-step span {
      color: var(--muted);
      line-height: 1.48;
      font-size: 0.92rem;
    }
    .guide-actions-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 10px;
    }
    .guide-action {
      padding: 14px;
      border-radius: 16px;
      border: 1px solid rgba(148, 163, 184, 0.12);
      background: rgba(10, 15, 28, 0.48);
      display: grid;
      gap: 6px;
    }
    .guide-action code {
      color: #99f6e4;
      font-size: 0.88rem;
    }
    .guide-action span {
      color: var(--muted);
      line-height: 1.45;
      font-size: 0.9rem;
    }
    .guide-code {
      margin: 0;
      padding: 16px;
      border-radius: 16px;
      border: 1px solid rgba(148, 163, 184, 0.14);
      background: rgba(3, 7, 18, 0.72);
      color: #dbeafe;
      overflow-x: auto;
      font-size: 0.86rem;
      line-height: 1.6;
    }
    .guide-reference {
      display: grid;
      gap: 14px;
    }
    .guide-reference-row {
      display: grid;
      gap: 8px;
      padding: 14px;
      border-radius: 18px;
      border: 1px solid rgba(148, 163, 184, 0.12);
      background: rgba(10, 15, 28, 0.42);
    }
    .guide-reference-row h3 {
      margin: 0;
      color: #f8fafc;
      font-size: 0.96rem;
      letter-spacing: -0.02em;
    }
    .guide-reference-row p {
      margin: 0;
      color: var(--muted);
      font-size: 0.9rem;
      line-height: 1.5;
    }
    .guide-side {
      position: sticky;
      top: 18px;
      display: grid;
      gap: 14px;
    }
    .guide-side-card {
      padding: 18px;
      display: grid;
      gap: 12px;
    }
    .guide-side-card ul {
      margin: 0;
      padding-left: 18px;
      color: var(--muted);
      line-height: 1.65;
    }
    .guide-tabs {
      margin-bottom: 0;
    }
    .guide-tab {
      min-width: 180px;
    }
    .guide-prompt-head {
      display: flex;
      gap: 12px;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
    }
    .guide-prompt-copy {
      margin: 0;
      max-width: 70ch;
    }
    .guide-code.prompt {
      white-space: pre-wrap;
      word-break: break-word;
      font-size: 0.9rem;
      line-height: 1.68;
    }
    .feature-card {
      padding: 24px;
      display: grid;
      gap: 12px;
      min-height: 100%;
    }
    .feature-copy {
      margin: 0;
      color: var(--muted);
      line-height: 1.55;
    }
    .split-card {
      padding: 22px;
      display: grid;
      gap: 16px;
      min-height: 100%;
    }
    .split-list {
      display: grid;
      gap: 12px;
    }
    .split-row {
      display: grid;
      gap: 4px;
      padding: 14px 0;
      border-top: 1px solid rgba(148, 163, 184, 0.14);
    }
    .split-row:first-child {
      border-top: none;
      padding-top: 0;
    }
    .split-row strong {
      letter-spacing: -0.02em;
    }
    .split-row span {
      color: var(--muted);
      line-height: 1.5;
    }
    .signal-bar {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 14px;
      margin: 0 0 18px;
    }
    .signal-pill {
      padding: 16px 18px;
      border-radius: 18px;
      border: 1px solid rgba(148, 163, 184, 0.14);
      background:
        linear-gradient(180deg, rgba(16, 24, 43, 0.9), rgba(8, 14, 27, 0.84));
      box-shadow: var(--shadow);
      display: grid;
      gap: 8px;
    }
    .signal-pill strong {
      font-size: 0.98rem;
      letter-spacing: -0.02em;
    }
    .signal-pill span {
      color: var(--muted);
      line-height: 1.45;
      font-size: 0.92rem;
    }
    .story-layout {
      display: grid;
      grid-template-columns: minmax(0, 1.05fr) minmax(320px, 0.95fr);
      gap: 18px;
      margin-bottom: 18px;
    }
    .story-card {
      padding: 24px;
      display: grid;
      gap: 18px;
      min-height: 100%;
    }
    .story-card.emphasis {
      position: relative;
      overflow: hidden;
      background:
        radial-gradient(circle at top right, rgba(56, 189, 248, 0.12), transparent 26%),
        linear-gradient(180deg, rgba(16, 24, 43, 0.94), rgba(10, 15, 28, 0.96));
    }
    .story-card.emphasis::after {
      content: "";
      position: absolute;
      inset: auto -80px -80px auto;
      width: 220px;
      height: 220px;
      border-radius: 999px;
      background: radial-gradient(circle, rgba(20, 184, 166, 0.18), transparent 70%);
      pointer-events: none;
    }
    .story-kicker {
      display: flex;
      gap: 10px;
      align-items: center;
      flex-wrap: wrap;
    }
    .story-title {
      margin: 0;
      font-size: clamp(1.8rem, 3vw, 2.8rem);
      line-height: 0.96;
      letter-spacing: -0.05em;
      max-width: 12ch;
    }
    .story-text {
      margin: 0;
      color: var(--muted);
      line-height: 1.65;
      max-width: 62ch;
    }
    .story-note {
      display: grid;
      gap: 12px;
      padding: 16px 18px;
      border-radius: 18px;
      border: 1px solid rgba(148, 163, 184, 0.14);
      background: rgba(7, 13, 24, 0.48);
      position: relative;
      z-index: 1;
    }
    .story-note strong {
      font-size: 0.98rem;
      letter-spacing: -0.02em;
    }
    .story-note span {
      color: var(--muted);
      line-height: 1.5;
    }
    .workflow-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 16px;
      margin-bottom: 18px;
    }
    .workflow-card {
      padding: 22px;
      display: grid;
      gap: 14px;
      min-height: 100%;
      position: relative;
      overflow: hidden;
    }
    .workflow-card::before {
      content: "";
      position: absolute;
      inset: 0 0 auto 0;
      height: 3px;
      background: linear-gradient(90deg, rgba(20, 184, 166, 0.95), rgba(56, 189, 248, 0.95));
      opacity: 0.9;
    }
    .workflow-index {
      font-size: 0.82rem;
      font-weight: 700;
      letter-spacing: 0.18em;
      text-transform: uppercase;
      color: var(--accent-2);
    }
    .workflow-title {
      margin: 0;
      font-size: 1.2rem;
      letter-spacing: -0.03em;
    }
    .workflow-text {
      margin: 0;
      color: var(--muted);
      line-height: 1.55;
    }
    .console-card {
      position: relative;
      min-height: 100%;
      padding: 24px;
      display: grid;
      gap: 18px;
      overflow: hidden;
      background:
        radial-gradient(circle at top left, rgba(56, 189, 248, 0.18), transparent 24%),
        linear-gradient(180deg, rgba(12, 18, 33, 0.96), rgba(8, 13, 24, 0.96));
    }
    .console-card::after {
      content: "";
      position: absolute;
      inset: 28px 28px auto auto;
      width: 120px;
      height: 120px;
      border-radius: 28px;
      border: 1px solid rgba(148, 163, 184, 0.12);
      background: rgba(255, 255, 255, 0.02);
      transform: rotate(12deg);
    }
    .console-head {
      display: flex;
      justify-content: space-between;
      gap: 12px;
      align-items: start;
      position: relative;
      z-index: 1;
    }
    .console-headline {
      display: grid;
      gap: 6px;
    }
    .console-title {
      margin: 0;
      font-size: 1.35rem;
      letter-spacing: -0.04em;
    }
    .console-copy {
      margin: 0;
      color: var(--muted);
      line-height: 1.5;
      max-width: 34ch;
    }
    .console-logo-shell {
      width: 74px;
      height: 74px;
      border-radius: 22px;
      border: 1px solid rgba(148, 163, 184, 0.16);
      background:
        radial-gradient(circle at top, rgba(56, 189, 248, 0.16), transparent 56%),
        rgba(8, 14, 27, 0.92);
      display: grid;
      place-items: center;
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.04);
      position: relative;
      z-index: 1;
    }
    .console-logo-shell img {
      width: 42px;
      height: 42px;
      object-fit: contain;
      filter: invert(1) brightness(1.08);
    }
    .console-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px;
      position: relative;
      z-index: 1;
    }
    .console-node {
      padding: 16px;
      border-radius: 18px;
      border: 1px solid rgba(148, 163, 184, 0.14);
      background: rgba(7, 13, 24, 0.62);
      display: grid;
      gap: 8px;
    }
    .console-node strong {
      font-size: 0.98rem;
      letter-spacing: -0.02em;
    }
    .console-node span {
      color: var(--muted);
      line-height: 1.45;
      font-size: 0.91rem;
    }
    .console-rail {
      display: grid;
      gap: 10px;
      position: relative;
      z-index: 1;
    }
    .console-rail-item {
      display: grid;
      grid-template-columns: auto 1fr;
      gap: 12px;
      align-items: center;
      padding: 14px 16px;
      border-radius: 18px;
      border: 1px solid rgba(148, 163, 184, 0.12);
      background: rgba(255, 255, 255, 0.03);
    }
    .console-dot {
      width: 11px;
      height: 11px;
      border-radius: 999px;
      background: linear-gradient(135deg, var(--accent), var(--accent-2));
      box-shadow: 0 0 18px rgba(20, 184, 166, 0.38);
    }
    .console-rail-item strong {
      display: block;
      font-size: 0.94rem;
      letter-spacing: -0.02em;
    }
    .console-rail-item span {
      display: block;
      color: var(--muted);
      margin-top: 4px;
      line-height: 1.45;
      font-size: 0.9rem;
    }
    .closing-banner {
      margin-top: 18px;
      padding: 28px;
      display: flex;
      justify-content: space-between;
      gap: 20px;
      align-items: end;
      background:
        radial-gradient(circle at right top, rgba(20, 184, 166, 0.18), transparent 28%),
        linear-gradient(180deg, rgba(18, 27, 47, 0.94), rgba(10, 15, 28, 0.98));
    }
    .closing-copy {
      display: grid;
      gap: 10px;
      max-width: 58ch;
    }
    .closing-copy h2 {
      margin: 0;
      font-size: clamp(1.7rem, 3vw, 2.5rem);
      line-height: 0.98;
      letter-spacing: -0.05em;
    }
    .closing-copy p {
      margin: 0;
      color: var(--muted);
      line-height: 1.6;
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
      width: min(840px, 100%);
      max-height: calc(100vh - 48px);
      overflow: auto;
      padding: 0;
      border-radius: 28px;
      background:
        radial-gradient(circle at right top, rgba(20, 184, 166, 0.12), transparent 28%),
        linear-gradient(180deg, rgba(18, 26, 44, 0.98), rgba(10, 15, 28, 0.98));
      box-shadow: 0 28px 90px rgba(0, 0, 0, 0.48);
    }
    .modal-head {
      display: flex;
      justify-content: space-between;
      gap: 20px;
      align-items: flex-start;
      padding: 18px 30px 12px;
    }
    .composer-head {
      display: grid;
      gap: 8px;
      max-width: 58ch;
    }
    .modal-card .section-title {
      font-size: clamp(1.35rem, 2.4vw, 1.82rem);
      letter-spacing: -0.045em;
    }
    .modal-card .section-copy {
      max-width: 56ch;
      line-height: 1.55;
    }
    .modal-close {
      min-width: auto;
      border-radius: 18px;
      padding: 12px 16px;
    }
    .subtle-rule {
      height: 1px;
      background: linear-gradient(90deg, rgba(148, 163, 184, 0.2), rgba(148, 163, 184, 0));
    }
    .modal-form {
      padding: 16px 30px 0;
      gap: 12px;
    }
    .modal-form .field-grid {
      gap: 14px;
    }
    .modal-form label {
      color: var(--muted);
      font-size: 0.86rem;
      font-weight: 650;
    }
    .modal-form input,
    .modal-form select,
    .modal-form textarea {
      margin-top: 2px;
      color: var(--text);
      background: rgba(10, 15, 28, 0.58);
      padding: 10px 12px;
    }
    .modal-form .inline-toggle {
      margin-top: 2px;
      color: var(--text);
      background: rgba(10, 15, 28, 0.42);
      padding: 10px 12px;
    }
    .modal-form details {
      margin-top: 4px;
    }
    .mapping-details {
      overflow: hidden;
      padding: 0;
      border-color: rgba(148, 163, 184, 0.14);
      background: rgba(10, 15, 28, 0.26);
    }
    .mapping-details summary {
      display: flex;
      justify-content: space-between;
      gap: 14px;
      align-items: center;
      padding: 13px 16px;
      list-style: none;
    }
    .mapping-details summary::-webkit-details-marker {
      display: none;
    }
    .mapping-details[open] summary {
      border-bottom: 1px solid rgba(148, 163, 184, 0.1);
      background: rgba(15, 23, 42, 0.34);
    }
    .mapping-summary-title {
      display: flex;
      gap: 9px;
      align-items: center;
      color: var(--text);
      font-weight: 720;
    }
    .mapping-optional {
      border-radius: 999px;
      padding: 3px 8px;
      border: 1px solid rgba(148, 163, 184, 0.16);
      color: var(--muted);
      font-size: 0.72rem;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.08em;
    }
    .mapping-hint {
      color: var(--muted);
      font-size: 0.8rem;
      font-weight: 600;
    }
    .mapping-details .details-copy {
      margin: 12px 16px 0;
    }
    .mapping-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 10px;
      padding: 12px 16px 16px;
    }
    .mapping-field {
      display: grid;
      gap: 8px;
      padding: 10px;
      border: 1px solid rgba(148, 163, 184, 0.1);
      border-radius: 14px;
      background: rgba(5, 10, 22, 0.34);
    }
    .mapping-field span {
      color: var(--muted);
      font-size: 0.74rem;
      font-weight: 750;
      text-transform: uppercase;
      letter-spacing: 0.08em;
    }
    .mapping-field input {
      margin-top: 0;
      padding: 9px 10px;
      border-radius: 12px;
      font-size: 0.92rem;
    }
    .modal-actions {
      margin: 10px -30px 0;
      padding: 12px 30px 18px;
      background: rgba(10, 15, 28, 0.96);
      border-top: 1px solid rgba(148, 163, 184, 0.08);
    }
    .modal-actions button {
      padding: 12px 16px;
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
    .list-toolbar {
      display: flex;
      gap: 12px;
      align-items: center;
      flex-wrap: wrap;
      justify-content: flex-end;
    }
    .search-input {
      min-width: 240px;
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
    .secret-field {
      display: grid;
      gap: 6px;
    }
    .secret-input-row {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      gap: 8px;
      align-items: stretch;
    }
    .secret-input-row input {
      min-width: 0;
    }
    button.secret-toggle {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 7px;
      min-width: 92px;
      background: rgba(15, 23, 42, 0.9);
      border: 1px solid var(--line);
      color: var(--muted);
    }
    .secret-toggle svg {
      width: 18px;
      height: 18px;
      flex: none;
    }
    .help-text {
      color: var(--muted);
      font-size: 0.8rem;
      line-height: 1.35;
    }
    .detected-field {
      padding: 12px 14px;
      border-radius: 12px;
      border: 1px solid rgba(148, 163, 184, 0.16);
      background: rgba(15, 23, 42, 0.42);
      color: var(--muted);
      min-height: 47px;
      display: flex;
      align-items: center;
    }
    textarea { min-height: 112px; resize: vertical; }
    button {
      cursor: pointer;
      font-weight: 600;
      background: linear-gradient(135deg, var(--accent), #0f766e);
      border: none;
      transition: opacity 140ms ease, transform 140ms ease, border-color 140ms ease;
    }
    button:disabled {
      cursor: wait;
      opacity: 0.62;
      transform: none;
    }
    button.saving {
      border: 1px solid rgba(20, 184, 166, 0.32);
      box-shadow: 0 0 0 4px rgba(20, 184, 166, 0.08);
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
    .status-toast {
      position: fixed;
      right: 22px;
      bottom: 22px;
      z-index: 80;
      width: min(360px, calc(100vw - 32px));
      padding: 14px 16px;
      border-radius: 16px;
      border: 1px solid rgba(148, 163, 184, 0.18);
      background: rgba(8, 13, 24, 0.94);
      color: var(--text);
      box-shadow: 0 18px 48px rgba(0, 0, 0, 0.42);
      backdrop-filter: blur(16px);
      opacity: 0;
      transform: translateY(12px);
      pointer-events: none;
      transition: opacity 160ms ease, transform 160ms ease;
    }
    .status-toast.show {
      opacity: 1;
      transform: translateY(0);
    }
    .status-toast.info {
      border-color: rgba(56, 189, 248, 0.32);
    }
    .status-toast.success {
      border-color: rgba(74, 222, 128, 0.32);
    }
    .status-toast.error {
      border-color: rgba(251, 113, 133, 0.38);
      color: #fecdd3;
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
      gap: 18px;
      align-items: center;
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
      padding: 22px;
      border-radius: 22px;
      background:
        radial-gradient(circle at top right, rgba(56, 189, 248, 0.08), transparent 26%),
        linear-gradient(180deg, rgba(17, 24, 42, 0.82), rgba(10, 15, 28, 0.94));
    }
    .entity-side {
      display: flex;
      flex-direction: column;
      gap: 10px;
      align-items: flex-end;
    }
    .entity-status {
      display: flex;
      justify-content: flex-end;
    }
    .entity-actions {
      display: flex;
      gap: 8px;
      flex-wrap: wrap;
      justify-content: flex-end;
    }
    .entity-actions button {
      padding: 10px 12px;
      font-size: 0.9rem;
    }
    .entity-details {
      display: grid;
      gap: 16px;
      padding-top: 16px;
      border-top: 1px solid rgba(148, 163, 184, 0.1);
    }
    .entity-details[hidden] {
      display: none;
    }
    .entity-account-row {
      display: flex;
      justify-content: space-between;
      gap: 16px;
      align-items: center;
    }
    .entity-body {
      display: grid;
      gap: 10px;
      color: var(--muted);
    }
    .nested-backlogs {
      display: grid;
      gap: 12px;
      margin-top: 4px;
      padding-top: 18px;
      border-top: 1px solid rgba(148, 163, 184, 0.1);
    }
    .nested-head {
      display: flex;
      justify-content: space-between;
      gap: 12px;
      align-items: center;
    }
    .nested-title-row {
      display: flex;
      gap: 10px;
      align-items: center;
      flex-wrap: wrap;
    }
    .nested-title {
      margin: 0;
      color: var(--text);
      font-size: 0.94rem;
      font-weight: 700;
      letter-spacing: -0.01em;
    }
    .entity-head .collapse-toggle {
      padding: 9px 12px;
      border-radius: 999px;
      white-space: nowrap;
    }
    .collapse-toggle {
      color: #cbd5e1;
    }
    .collapse-toggle::before {
      content: "▾";
      display: inline-block;
      margin-right: 6px;
      transform: rotate(0deg);
      transition: transform 140ms ease;
    }
    .collapse-toggle[aria-expanded="false"]::before {
      transform: rotate(-90deg);
    }
    .nested-backlog-list {
      display: grid;
      gap: 6px;
    }
    .nested-backlog {
      display: flex;
      justify-content: space-between;
      gap: 12px;
      align-items: center;
      padding: 13px 0;
      border-top: 1px solid rgba(148, 163, 184, 0.09);
      background: transparent;
    }
    .nested-backlog:first-child {
      border-top: 0;
      padding-top: 2px;
    }
    .nested-backlog-main {
      display: grid;
      gap: 7px;
      min-width: 0;
    }
    .nested-backlog-title {
      margin: 0;
      font-size: 0.96rem;
      line-height: 1.25;
    }
    .nested-backlog-actions {
      display: flex;
      gap: 8px;
      flex-wrap: wrap;
      justify-content: flex-end;
    }
    .nested-backlog-actions button,
    .nested-head button {
      padding: 8px 10px;
      font-size: 0.84rem;
    }
    .nested-head button {
      border-radius: 999px;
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
      padding: 5px 9px;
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
    .pill.active { color: #99f6e4; }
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
    .full-row {
      grid-column: 1 / -1;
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
    .details-copy {
      margin: 8px 0 0;
      color: var(--muted);
      font-size: 0.84rem;
      line-height: 1.45;
    }
    .kicker {
      color: var(--muted);
      font-size: 0.76rem;
      text-transform: uppercase;
      letter-spacing: 0.16em;
    }
    @media (max-width: 1040px) {
      .hero, .grid-review, .grid-admin, .intro-grid, .guide-layout, .hero.hero-intro, .story-layout, .workflow-grid, .signal-bar {
        grid-template-columns: 1fr;
      }
      .hero-facts {
        grid-template-columns: 1fr;
      }
      .console-grid, .guide-actions-grid, .guide-quick-grid {
        grid-template-columns: 1fr;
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
      .nested-backlog, .nested-head {
        flex-direction: column;
        align-items: stretch;
      }
      .hero-actions, .flow-strip, .closing-banner {
        flex-direction: column;
        align-items: stretch;
      }
      .flow-arrow {
        display: none;
      }
      .field-grid,
      .mapping-grid {
        grid-template-columns: 1fr;
      }
      .search-input {
        min-width: 0;
        width: 100%;
      }
      .intro-copy, .hero-visual, .feature-card, .guide-card, .guide-side-card, .split-card, .story-card, .workflow-card, .closing-banner, .signal-pill, .console-card {
        padding: 18px;
      }
      .logo-stage {
        min-height: 240px;
      }
      .console-head {
        flex-direction: column;
      }
      .status-toast {
        right: 12px;
        bottom: 12px;
      }
      .secret-input-row {
        grid-template-columns: 1fr;
      }
    }
  `;
}

function renderFrame(activePage: FramePage, body: string, script: string): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>zo-backlog</title>
    <style>${sharedStyles(activePage)}</style>
  </head>
  <body>
    <main class="wrap ${activePage === "agent-guide" ? "wrap-wide" : ""}">
      <div class="topbar">
        <div class="brand">
          <span class="brand-mark-shell">
            <img src="${appPath("/assets/zo-logo.png")}" alt="Zo logo" class="brand-mark" />
          </span>
          <span>zo-backlog</span>
        </div>
        <nav class="nav">
          <a href="${appPath("/")}" class="${activePage === "intro" ? "active" : ""}">Intro</a>
          <a href="${appPath("/admin")}" class="${activePage === "admin" ? "active" : ""}">Admin</a>
          <a href="${appPath("/agent-guide")}" class="${activePage === "agent-guide" ? "active" : ""}">Agent Guide</a>
        </nav>
      </div>
      ${body}
    </main>
    <script>${script}</script>
  </body>
</html>`;
}

function renderIntroPage(): string {
  const body = `
    <section class="hero hero-intro">
      <div class="card intro-copy">
        <div class="hero-lead">
          <div class="section-label-row">
            <div class="section-label">Private Notion backlog router</div>
            <div class="micro-pill">Built for Zo agents</div>
          </div>
          <h1 class="title">One calm layer between Zo and your Notion backlogs.</h1>
          <p class="subtitle">Zo agents send backlog work to zo-backlog first. The service then applies the right routing, credentials, and field mapping before reading from or writing to Notion.</p>
        </div>
        <div class="hero-actions">
          <a class="action-link" href="${appPath("/admin")}">Open admin</a>
          <a class="action-link secondary" href="${appPath("/agent-guide")}">Read agent guide</a>
          <a class="action-link secondary" href="${appPath("/health")}">Health check</a>
        </div>
      </div>

      <div class="card hero-visual" aria-label="zo-backlog flow">
        <div class="logo-stage">
          <img src="${appPath("/assets/zo-logo.png")}" alt="Zo logo" />
        </div>
        <div class="flow-strip" aria-label="Agent work routing flow">
          <div class="flow-node">Zo agents</div>
          <div class="flow-arrow">→</div>
          <div class="flow-node active">zo-backlog</div>
          <div class="flow-arrow">→</div>
          <div class="flow-node">Notion</div>
        </div>
      </div>
    </section>

    <section class="intro-grid" aria-label="What zo-backlog does">
      <article class="card feature-card">
        <div class="section-label">Connect</div>
        <h2 class="section-title">Store Notion access once.</h2>
        <p class="feature-copy">Keep account credentials and backlog definitions inside the service instead of spreading them across prompts and scripts.</p>
      </article>
      <article class="card feature-card">
        <div class="section-label">Route</div>
        <h2 class="section-title">Translate agent requests into Notion updates.</h2>
        <p class="feature-copy">Agents use one stable service, while zo-backlog chooses the right backlog, mapping, and Notion operation behind the scenes.</p>
      </article>
      <article class="card feature-card">
        <div class="section-label">Operate</div>
        <h2 class="section-title">Keep the real work in Notion.</h2>
        <p class="feature-copy">Items, statuses, priorities, and daily edits stay in Notion. This page is just the control layer around it.</p>
      </article>
    </section>
  `;

  return renderFrame("intro", body, "");
}

function renderAgentGuidePage(): string {
  const toolUrl = appPath("/api/tool");
  const mcpUrl = appPath("/mcp");
  const agentPrompt = `Use zo-backlog as the only backlog interface for this workspace.

Do not ask for Notion credentials. Do not call Notion directly. Do not invent Notion database IDs, property names, or backlog keys.

MCP access:
- zo-backlog supports stateless Streamable HTTP MCP at ${mcpUrl}
- Authenticate every MCP request with Authorization: Bearer <BACKLOG_MCP_TOKEN>
- Connect on demand for a task; do not register or maintain a persistent Orin/OpenClaw MCP connection
- MCP tools are an interface to zo-backlog, not direct access to Notion

For MCP clients, use the MCP tools for review, summary, list/get, create, update, delete, and backlog discovery.

Before backlog work:
- Discover the current backlog contract with GET ${toolUrl}
- Read the active backlog key and available backlog keys from the response

When handling backlog requests:
- Use POST ${toolUrl}
- Use the active backlog when the user does not name one
- Include "backlog" only when the user explicitly names a backlog or the task clearly belongs to a different configured backlog
- Use "set_active_backlog" only when the user explicitly wants the default routing changed for future unspecified backlog work

Supported actions:
- review
- summary
- list
- get
- create
- update
- delete
- set_active_backlog

Operational rules:
- Prefer "review" or "summary" first when you need context
- "create" requires "title"
- Optional item field: "group"
- "get", "update", and "delete" require the backlog item id
- Valid statuses are: todo, doing, blocked, done
- Treat zo-backlog item ids as canonical Notion page ids
- Only delete items when the user clearly asks for deletion

If zo-backlog returns an unknown backlog or no configured backlogs, surface that clearly and ask for the next decision instead of guessing.`;
  const body = `
    <section class="hero compact">
      <div class="admin-intro">
        <div class="section-label-row">
          <div class="section-label">Agent contract</div>
          <div class="micro-pill">Read this before using zo-backlog</div>
        </div>
        <h1 class="title compact">Agent Guide</h1>
        <p class="subtitle">This page is the operating guide for agents that need to read, create, or update backlog items through zo-backlog instead of talking to Notion directly.</p>
      </div>
    </section>

    <section class="guide-layout" aria-label="Agent guide">
      <div class="guide-stack">
        <div class="admin-tabs guide-tabs" role="tablist" aria-label="Agent guide tabs">
          <button type="button" class="admin-tab guide-tab active" data-guide-tab="contract" aria-selected="true">Tool Contract</button>
          <button type="button" class="admin-tab guide-tab" data-guide-tab="prompt" aria-selected="false">Agent Prompt</button>
        </div>

        <div class="guide-quick-grid">
          <div class="card guide-side-card">
            <div class="section-label">Quick reference</div>
            <ul>
              <li>Use <span class="codeish">GET ${htmlEscape(toolUrl)}</span> for discovery.</li>
              <li>Use <span class="codeish">POST ${htmlEscape(toolUrl)}</span> for agent actions.</li>
              <li>Use <span class="codeish">backlog</span> only when you need a specific backlog.</li>
              <li>Use <span class="codeish">set_active_backlog</span> only when the user wants the active route changed.</li>
              <li>Required create field: <span class="codeish">title</span>.</li>
              <li>Statuses: <span class="codeish">todo</span>, <span class="codeish">doing</span>, <span class="codeish">blocked</span>, <span class="codeish">done</span>.</li>
            </ul>
          </div>

          <div class="card guide-side-card">
            <div class="section-label">Rule for agents</div>
            <p>Do not ask for Notion credentials. Do not invent database IDs. Work through the configured zo-backlog API surface, and change the active backlog only when the user asks.</p>
          </div>
        </div>

        <div class="guide-panels">
          <div class="guide-panel" data-guide-panel="contract">
            <article class="card guide-card">
              <h2>Stateless MCP support</h2>
              <p>Compatible MCP clients can use zo-backlog without a persistent client registration. Each request is independently authenticated and routed through the same backlog service layer used by the JSON API.</p>
              <div class="guide-reference-row">
                <h3>Endpoint</h3>
                <pre class="guide-code">${htmlEscape(mcpUrl)}</pre>
              </div>
              <div class="guide-reference-row">
                <h3>Authentication</h3>
                <pre class="guide-code">Authorization: Bearer &lt;BACKLOG_MCP_TOKEN&gt;</pre>
              </div>
              <p>Available MCP tools: <span class="codeish">review_backlog</span>, <span class="codeish">get_backlog_summary</span>, <span class="codeish">list_backlog_items</span>, <span class="codeish">get_backlog_item</span>, <span class="codeish">create_backlog_item</span>, <span class="codeish">update_backlog_item</span>, <span class="codeish">delete_backlog_item</span>, and <span class="codeish">list_backlogs</span>.</p>
              <p>Write tools should be used only for explicit user-requested changes. Deletion requires <span class="codeish">confirmed: true</span>.</p>
            </article>

            <article class="card guide-card">
              <h2>What agents should understand</h2>
              <ol class="guide-steps">
                <li class="guide-step">
                  <span class="guide-step-index">1</span>
                  <span><strong>zo-backlog is the interface.</strong> Agents should call zo-backlog APIs or tools. They should not store Notion tokens or write directly to Notion.</span>
                </li>
                <li class="guide-step">
                  <span class="guide-step-index">2</span>
                  <span><strong>Backlogs are routed by key.</strong> Use the active backlog when no backlog is specified. Pass a backlog key when the task clearly belongs somewhere else.</span>
                </li>
                <li class="guide-step">
                  <span class="guide-step-index">3</span>
                  <span><strong>Notion remains the source of truth.</strong> zo-backlog handles credentials, routing, mapping, and safe item operations on top of Notion.</span>
                </li>
              </ol>
            </article>

            <article class="card guide-card">
              <h2>Available tool actions</h2>
              <div class="guide-actions-grid">
                <div class="guide-action"><code>review</code><span>List items plus summary and insights.</span></div>
                <div class="guide-action"><code>summary</code><span>Return backlog counts and high-level state.</span></div>
                <div class="guide-action"><code>list</code><span>List items. Items may include an optional group label.</span></div>
                <div class="guide-action"><code>get</code><span>Fetch one item by id.</span></div>
                <div class="guide-action"><code>create</code><span>Create a new backlog item. Requires title. Optional group.</span></div>
                <div class="guide-action"><code>update</code><span>Patch an existing item by id.</span></div>
                <div class="guide-action"><code>delete</code><span>Delete an item by id.</span></div>
                <div class="guide-action"><code>set_active_backlog</code><span>Switch the active backlog by key.</span></div>
              </div>
            </article>

            <article class="card guide-card">
              <h2>Recommended agent flow</h2>
              <ol class="guide-steps">
                <li class="guide-step">
                  <span class="guide-step-index">A</span>
                  <span><strong>Discover backlogs.</strong> Read <span class="codeish">GET ${htmlEscape(toolUrl)}</span> to see the active backlog key and available backlog keys.</span>
                </li>
                <li class="guide-step">
                  <span class="guide-step-index">B</span>
                  <span><strong>Choose the target.</strong> If the user names a backlog, use that backlog key. Otherwise use the active backlog.</span>
                </li>
                <li class="guide-step">
                  <span class="guide-step-index">C</span>
                  <span><strong>Switch active backlog when asked.</strong> Use <span class="codeish">set_active_backlog</span> only when the user explicitly asks to make a backlog active or clearly wants future work routed there.</span>
                </li>
                <li class="guide-step">
                  <span class="guide-step-index">D</span>
                  <span><strong>Call the tool endpoint.</strong> Use <span class="codeish">POST ${htmlEscape(toolUrl)}</span> with an action and payload.</span>
                </li>
              </ol>
            </article>

            <article class="card guide-card">
              <h2>Action reference</h2>
              <div class="guide-reference">
                <div class="guide-reference-row">
                  <h3><span class="codeish">review</span></h3>
                  <p>Use when an agent needs the backlog items, summary, and prioritisation insights in one response.</p>
                  <pre class="guide-code">POST ${htmlEscape(toolUrl)}
{ "action": "review" }</pre>
                </div>
                <div class="guide-reference-row">
                  <h3><span class="codeish">summary</span></h3>
                  <p>Use when an agent only needs counts and high-level state, without the full item list.</p>
                  <pre class="guide-code">POST ${htmlEscape(toolUrl)}
{ "action": "summary" }</pre>
                </div>
                <div class="guide-reference-row">
                  <h3><span class="codeish">list</span></h3>
                  <p>Use when an agent needs items. Each item may include an optional <span class="codeish">group</span> label. Status filter remains optional: <span class="codeish">todo</span>, <span class="codeish">doing</span>, <span class="codeish">blocked</span>, or <span class="codeish">done</span>.</p>
                  <pre class="guide-code">POST ${htmlEscape(toolUrl)}
{ "action": "list", "status": "todo" }</pre>
                </div>
                <div class="guide-reference-row">
                  <h3><span class="codeish">get</span></h3>
                  <p>Use when an agent already has an item id and needs that single backlog item.</p>
                  <pre class="guide-code">POST ${htmlEscape(toolUrl)}
{ "action": "get", "id": "notion-page-id" }</pre>
                </div>
                <div class="guide-reference-row">
                  <h3><span class="codeish">create</span></h3>
                  <p>Use when an agent needs to add a new item. Required field: <span class="codeish">title</span>. Optional field: <span class="codeish">group</span>.</p>
                  <pre class="guide-code">POST ${htmlEscape(toolUrl)}
{
  "action": "create",
  "backlog": "prompt-alchemist-labs-backlog",
  "title": "Draft agent guide copy",
  "group": "Kingdom of PAL",
  "description": "Write the first version for agents using zo-backlog.",
  "priority": 2,
  "status": "todo"
}</pre>
                </div>
                <div class="guide-reference-row">
                  <h3><span class="codeish">update</span></h3>
                  <p>Use when an agent needs to patch an item. Required field: <span class="codeish">id</span>. Send only fields that should change, including <span class="codeish">group</span> when grouping matters.</p>
                  <pre class="guide-code">POST ${htmlEscape(toolUrl)}
{
  "action": "update",
  "id": "notion-page-id",
  "group": "Kingdom of PAL",
  "status": "doing",
  "additionalRemarks": "Picked up by Orin."
}</pre>
                </div>
                <div class="guide-reference-row">
                  <h3><span class="codeish">delete</span></h3>
                  <p>Use only when the user explicitly wants an item removed. Required field: <span class="codeish">id</span>.</p>
                  <pre class="guide-code">POST ${htmlEscape(toolUrl)}
{ "action": "delete", "id": "notion-page-id" }</pre>
                </div>
                <div class="guide-reference-row">
                  <h3><span class="codeish">set_active_backlog</span></h3>
                  <p>Use when the user wants future unspecified backlog work routed to a different backlog. Required field: <span class="codeish">backlog</span>.</p>
                  <pre class="guide-code">POST ${htmlEscape(toolUrl)}
{
  "action": "set_active_backlog",
  "backlog": "prompt-alchemist-labs-backlog"
}</pre>
                </div>
              </div>
            </article>
          </div>

          <div class="guide-panel hidden" data-guide-panel="prompt">
            <article class="card guide-card">
              <div class="guide-prompt-head">
                <div>
                  <h2>System prompt for Zo agents</h2>
                  <p class="guide-prompt-copy">Copy this into a Zo system prompt when that agent should use zo-backlog as its backlog control layer.</p>
                </div>
                <button type="button" class="secondary" data-copy-agent-prompt>Copy prompt</button>
              </div>
              <pre id="agentPromptBlock" class="guide-code prompt">${htmlEscape(agentPrompt)}</pre>
            </article>
          </div>
        </div>
      </div>
    </section>
  `;

  const script = `
    const guideTabs = Array.from(document.querySelectorAll('[data-guide-tab]'));
    const guidePanels = Array.from(document.querySelectorAll('[data-guide-panel]'));
    const copyButton = document.querySelector('[data-copy-agent-prompt]');
    const promptBlock = document.getElementById('agentPromptBlock');

    function setGuideTab(name) {
      guideTabs.forEach((button) => {
        const active = button.dataset.guideTab === name;
        button.classList.toggle('active', active);
        button.setAttribute('aria-selected', active ? 'true' : 'false');
      });

      guidePanels.forEach((panel) => {
        panel.classList.toggle('hidden', panel.dataset.guidePanel !== name);
      });
    }

    guideTabs.forEach((button) => {
      button.addEventListener('click', () => {
        setGuideTab(button.dataset.guideTab || 'contract');
      });
    });

    async function copyPrompt(text) {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return;
      }

      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', 'true');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      textarea.remove();
    }

    if (copyButton && promptBlock) {
      copyButton.addEventListener('click', async () => {
        const originalLabel = copyButton.textContent;
        try {
          await copyPrompt(promptBlock.textContent || '');
          copyButton.textContent = 'Copied';
          setTimeout(() => {
            copyButton.textContent = originalLabel;
          }, 1400);
        } catch (error) {
          copyButton.textContent = 'Copy failed';
          setTimeout(() => {
            copyButton.textContent = originalLabel;
          }, 1800);
        }
      });
    }
  `;

  return renderFrame("agent-guide", body, script);
}

function renderAdminPage(): string {
  const body = `
    <section class="hero">
      <div class="admin-intro">
        <h1 class="title compact">Admin</h1>
        <p class="subtitle">Manage Notion accounts and the backlogs linked under each account.</p>
        <div id="adminNotice" class="notice" role="status" aria-live="polite"></div>
      </div>
    </section>
    <div id="statusToast" class="status-toast" role="status" aria-live="polite" aria-atomic="true"></div>

    <section class="admin-panels">
      <div id="accountsPanel" class="admin-panel">
        <div class="admin-column">
          <div class="card panel stack">
            <div class="list-head">
              <div>
                <div class="section-label">Connected</div>
                <h2 style="margin:4px 0 0;">Notion accounts</h2>
                <p class="section-copy">Each account shows its Notion workspace, integration, and linked backlogs in one place.</p>
              </div>
              <div class="list-toolbar">
                <input id="accountSearchInput" class="search-input" placeholder="Filter accounts or backlogs" />
                <button type="button" id="addAccountButton">Add account</button>
              </div>
            </div>
            <div id="accountsList" class="admin-list"></div>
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
            <p id="accountModalCopy" class="section-copy">Paste a Notion API key. zo-backlog will detect the workspace name from Notion automatically.</p>
          </div>
          <button type="button" id="accountModalClose" class="secondary modal-close" data-close-account-modal="true">Close</button>
        </div>
        <div class="subtle-rule"></div>
        <form id="accountForm" class="stack modal-form">
          <input type="hidden" name="accountId" />
          <div class="field-grid">
            <label class="full-row">
              Account label
              <input name="label" placeholder="Personal Notion" required />
            </label>
            <label class="secret-field full-row">
              Notion API key
              <div class="secret-input-row">
                <input name="notionToken" type="password" placeholder="Paste Notion API key" autocomplete="off" />
                <button type="button" id="accountTokenToggle" class="secret-toggle" aria-label="Show Notion API key" data-visible="false">
                  <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"></path>
                    <circle cx="12" cy="12" r="3"></circle>
                  </svg>
                  <span>Show</span>
                </button>
              </div>
              <span class="help-text">Click Show to reveal the saved key. Paste a new key only when creating or rotating access.</span>
            </label>
          </div>
          <div class="toolbar modal-actions">
            <button type="submit" id="accountSubmitButton">Save account</button>
            <button type="button" id="accountCancel" class="secondary">Cancel</button>
          </div>
        </form>
      </div>
    </div>

    <div id="backlogModal" class="modal-shell hidden" aria-hidden="true">
      <div class="modal-backdrop" data-close-backlog-modal="true"></div>
      <div class="card modal-card stack" role="dialog" aria-modal="true" aria-labelledby="backlogModalTitle">
        <div class="modal-head">
          <div class="composer-head">
            <div class="section-label">Backlogs</div>
            <h2 id="backlogModalTitle" class="section-title">Register a routed backlog</h2>
            <p id="backlogModalCopy" class="section-copy">Paste the Notion data source ID, not the page URL ID. zo-backlog will pull the backlog name from Notion.</p>
          </div>
          <button type="button" id="backlogModalClose" class="secondary modal-close" data-close-backlog-modal="true">Close</button>
        </div>
        <div class="subtle-rule"></div>
        <form id="backlogForm" class="stack modal-form">
          <input type="hidden" name="backlogId" />
          <input type="hidden" name="notionAccountId" id="backlogAccountInput" />
          <div class="field-grid">
            <label class="full-row">
              Notion data source ID
              <input name="notionDataSourceId" placeholder="Paste the Notion data source ID" required />
              <span class="help-text">The backlog name is detected from Notion automatically.</span>
            </label>
          </div>
          <details class="mapping-details">
            <summary>
              <span class="mapping-summary-title">Custom columns <span class="mapping-optional">Optional</span></span>
              <span class="mapping-hint">Defaults work for most setups</span>
            </summary>
            <p class="details-copy">Optional. Only change these if your Notion database columns use different names.</p>
            <div class="mapping-grid">
              <label class="mapping-field">
                <span>Task name</span>
                <input name="propertyTitle" placeholder="Name" />
              </label>
              <label class="mapping-field">
                <span>Group</span>
                <input name="propertyGroup" placeholder="Group" />
              </label>
              <label class="mapping-field">
                <span>Description</span>
                <input name="propertyDescription" placeholder="Description" />
              </label>
              <label class="mapping-field">
                <span>Remarks</span>
                <input name="propertyAdditionalRemarks" placeholder="Additional Remarks" />
              </label>
              <label class="mapping-field">
                <span>Status</span>
                <input name="propertyStatus" placeholder="Status" />
              </label>
              <label class="mapping-field">
                <span>Priority</span>
                <input name="propertyPriority" placeholder="Priority" />
              </label>
            </div>
          </details>
          <div class="toolbar modal-actions">
            <button type="submit" id="backlogSubmitButton">Save backlog</button>
            <button type="button" id="backlogCancel" class="secondary">Cancel</button>
          </div>
        </form>
      </div>
    </div>
  `;

  const script = `
    const APP_BASE_PATH = ${JSON.stringify(env.appBasePath)};
    const adminNotice = document.getElementById('adminNotice');
    const statusToast = document.getElementById('statusToast');
    const addAccountButton = document.getElementById('addAccountButton');
    const accountModal = document.getElementById('accountModal');
    const accountModalTitle = document.getElementById('accountModalTitle');
    const accountModalCopy = document.getElementById('accountModalCopy');
    const accountModalClose = document.getElementById('accountModalClose');
    const accountSubmitButton = document.getElementById('accountSubmitButton');
    const accountTokenToggle = document.getElementById('accountTokenToggle');
    const backlogModal = document.getElementById('backlogModal');
    const backlogModalTitle = document.getElementById('backlogModalTitle');
    const backlogModalCopy = document.getElementById('backlogModalCopy');
    const backlogModalClose = document.getElementById('backlogModalClose');
    const backlogSubmitButton = document.getElementById('backlogSubmitButton');
    const accountForm = document.getElementById('accountForm');
    const backlogForm = document.getElementById('backlogForm');
    const accountsList = document.getElementById('accountsList');
    const accountSearchInput = document.getElementById('accountSearchInput');
    const accountCancel = document.getElementById('accountCancel');
    const backlogCancel = document.getElementById('backlogCancel');
    const accountTokenInput = accountForm.elements.notionToken;

    let adminState = {
      defaults: null,
      accounts: [],
      backlogs: [],
    };
    const collapsedAccountIds = new Set();
    let noticeTimer = null;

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

    function setNotice(message, isError = false, variant = null) {
      const tone = variant || (isError ? 'error' : 'success');
      adminNotice.textContent = message;
      adminNotice.style.color = isError ? '#fca5a5' : tone === 'success' ? '#86efac' : 'var(--muted)';
      statusToast.textContent = message;
      statusToast.className = 'status-toast show ' + tone;

      if (noticeTimer) {
        window.clearTimeout(noticeTimer);
      }
      if (tone !== 'info') {
        noticeTimer = window.setTimeout(() => {
          statusToast.classList.remove('show');
        }, 4500);
      }
    }

    function setSubmitState(button, isSaving, savingLabel) {
      if (!button.dataset.readyLabel) {
        button.dataset.readyLabel = button.textContent;
      }
      button.disabled = isSaving;
      button.classList.toggle('saving', isSaving);
      button.textContent = isSaving ? savingLabel : button.dataset.readyLabel;
    }

    function setReadySubmitLabel(button, label) {
      button.dataset.readyLabel = label;
      button.disabled = false;
      button.classList.remove('saving');
      button.textContent = label;
    }

    function setTokenVisibility(isVisible) {
      accountTokenInput.type = isVisible ? 'text' : 'password';
      accountTokenToggle.dataset.visible = isVisible ? 'true' : 'false';
      accountTokenToggle.setAttribute('aria-label', isVisible ? 'Hide Notion API key' : 'Show Notion API key');
      const label = accountTokenToggle.querySelector('span');
      if (label) {
        label.textContent = isVisible ? 'Hide' : 'Show';
      }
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

    function resetAccountForm() {
      accountForm.reset();
      accountForm.elements.accountId.value = '';
      setTokenVisibility(false);
      accountModalTitle.textContent = 'Connect a Notion workspace';
      accountModalCopy.textContent = 'Paste a Notion API key. zo-backlog will detect the workspace name from Notion automatically.';
      setReadySubmitLabel(accountSubmitButton, 'Save account');
    }

    function resetBacklogForm() {
      backlogForm.reset();
      backlogForm.elements.backlogId.value = '';
      if (adminState.defaults) {
        backlogForm.elements.propertyTitle.value = adminState.defaults.notionProperties.title;
        backlogForm.elements.propertyGroup.value = adminState.defaults.notionProperties.group;
        backlogForm.elements.propertyDescription.value = adminState.defaults.notionProperties.description;
        backlogForm.elements.propertyAdditionalRemarks.value = adminState.defaults.notionProperties.additionalRemarks;
        backlogForm.elements.propertyStatus.value = adminState.defaults.notionProperties.status;
        backlogForm.elements.propertyPriority.value = adminState.defaults.notionProperties.priority;
      }
      if (adminState.accounts.length) {
        backlogForm.elements.notionAccountId.value = adminState.accounts[0].id;
      }
      backlogModalTitle.textContent = 'Register a routed backlog';
      backlogModalCopy.textContent = 'Paste the Notion data source ID, not the page URL ID. zo-backlog will pull the backlog name from Notion.';
      setReadySubmitLabel(backlogSubmitButton, 'Save backlog');
    }

    function renderAccounts() {
      const query = accountSearchInput.value.trim().toLowerCase();
      const accounts = adminState.accounts.filter((account) => {
        const linkedBacklogs = adminState.backlogs.filter((backlog) => backlog.notionAccountId === account.id);
        if (!query) return true;
        const haystack = [
          account.label,
          account.workspaceName,
          account.integrationName,
          account.identityError,
          account.notionVersion,
          account.lastValidationMessage,
          ...linkedBacklogs.flatMap((backlog) => [
            backlog.label,
            backlog.key,
            backlog.notionDataSourceId,
            backlog.lastValidationMessage,
          ]),
        ].filter(Boolean).join(' ').toLowerCase();
        return haystack.includes(query);
      });

      if (!accounts.length) {
        accountsList.innerHTML = query
          ? '<div class="empty">No accounts match this filter.</div>'
          : '<div class="empty">No accounts yet. Use the Add account button to connect your first Notion workspace.</div>';
        return;
      }

      accountsList.innerHTML = accounts.map((account) => {
        const linkedBacklogs = adminState.backlogs.filter((backlog) => backlog.notionAccountId === account.id);
        const isCollapsed = !query && collapsedAccountIds.has(account.id);
        const accountPanelId = 'account-details-' + account.id;
        const workspaceLabel = account.identityError
          ? 'Workspace: Unable to fetch'
          : 'Workspace: ' + (account.workspaceName || 'Not detected');
        const nestedBacklogs = linkedBacklogs.length
          ? linkedBacklogs.map((backlog) => \`
              <article class="nested-backlog" data-entity="backlog" data-id="\${escapeHtml(backlog.id)}">
                <div class="nested-backlog-main">
                  <h4 class="nested-backlog-title">\${escapeHtml(backlog.label)}</h4>
                  <div class="entity-meta">
                    \${backlog.isActive ? '<span class="pill active">Active</span>' : ''}
                    \${validationPill(backlog.lastValidationOk, 'Not tested yet')}
                  </div>
                </div>
                <div class="nested-backlog-actions">
                  <button type="button" class="secondary" data-action="edit-backlog">Edit</button>
                  <button type="button" class="warning" data-action="test-backlog">Test</button>
                  \${backlog.isActive ? '' : '<button type="button" class="secondary" data-action="active-backlog">Make active</button>'}
                  <button type="button" class="danger" data-action="delete-backlog">Delete</button>
                </div>
              </article>
            \`).join('')
          : '<div class="empty">No backlogs linked to this account yet.</div>';

        return \`
        <article class="card entity" data-entity="account" data-id="\${escapeHtml(account.id)}">
          <div class="entity-head">
            <div>
              <h3 class="entity-title">\${escapeHtml(account.label)}</h3>
              <div class="entity-meta">
                <span class="pill neutral">\${escapeHtml(linkedBacklogs.length)} linked</span>
                \${validationPill(account.lastValidationOk, 'Not tested yet')}
              </div>
            </div>
            <button
              type="button"
              class="secondary collapse-toggle"
              data-action="toggle-account"
              aria-expanded="\${isCollapsed ? 'false' : 'true'}"
              aria-controls="\${escapeHtml(accountPanelId)}"
            >\${isCollapsed ? 'Open account' : 'Collapse account'}</button>
          </div>
          <div id="\${escapeHtml(accountPanelId)}" class="entity-details" \${isCollapsed ? 'hidden' : ''}>
            <div class="entity-account-row">
              <div class="entity-meta">
                <span class="pill neutral">\${escapeHtml(workspaceLabel)}</span>
                \${account.integrationName ? '<span class="pill neutral">Integration: ' + escapeHtml(account.integrationName) + '</span>' : ''}
                \${account.identityError ? '<span class="pill error">Identity fetch failed</span>' : ''}
              </div>
              <div class="entity-actions">
                <button type="button" class="secondary" data-action="edit-account">Edit</button>
                <button type="button" class="warning" data-action="test-account">Test</button>
                <button type="button" class="danger" data-action="delete-account">Delete</button>
              </div>
            </div>
            <div class="nested-backlogs">
              <div class="nested-head">
                <div class="nested-title-row">
                  <p class="nested-title">Backlogs</p>
                  <span class="pill neutral">\${escapeHtml(linkedBacklogs.length)} linked</span>
                </div>
                <button type="button" class="secondary" data-action="add-backlog" data-account-id="\${escapeHtml(account.id)}">Add backlog</button>
              </div>
              <div class="nested-backlog-list">
                \${nestedBacklogs}
              </div>
            </div>
          </div>
        </article>
      \`;
      }).join('');
    }

    async function loadState(resetForms = false) {
      adminState = await request('/api/admin/state');
      renderAccounts();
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

    function openBacklogModal() {
      backlogModal.classList.remove('hidden');
      backlogModal.setAttribute('aria-hidden', 'false');
      document.body.style.overflow = 'hidden';
    }

    function closeBacklogModal(shouldReset = true) {
      if (shouldReset) {
        resetBacklogForm();
      }
      backlogModal.classList.add('hidden');
      backlogModal.setAttribute('aria-hidden', 'true');
      document.body.style.overflow = '';
    }

    function fillAccountForm(account) {
      resetAccountForm();
      accountForm.elements.accountId.value = account.id;
      accountForm.elements.label.value = account.label;
      accountForm.elements.notionToken.value = '';
      accountModalTitle.textContent = 'Edit Notion account';
      accountModalCopy.textContent = 'Saved keys stay hidden. Paste a new key only if you want to rotate it.';
      setReadySubmitLabel(accountSubmitButton, 'Save changes');
      openAccountModal();
    }

    function fillBacklogForm(backlog) {
      resetBacklogForm();
      backlogForm.elements.backlogId.value = backlog.id;
      backlogForm.elements.notionAccountId.value = backlog.notionAccountId;
      backlogForm.elements.notionDataSourceId.value = backlog.notionDataSourceId;
      backlogForm.elements.propertyTitle.value = backlog.notionProperties.title;
      backlogForm.elements.propertyGroup.value = backlog.notionProperties.group;
      backlogForm.elements.propertyDescription.value = backlog.notionProperties.description;
      backlogForm.elements.propertyAdditionalRemarks.value = backlog.notionProperties.additionalRemarks;
      backlogForm.elements.propertyStatus.value = backlog.notionProperties.status;
      backlogForm.elements.propertyPriority.value = backlog.notionProperties.priority;
      backlogModalTitle.textContent = 'Edit backlog routing';
      backlogModalCopy.textContent = 'Update the Notion data source or advanced mapping. Name stays synced from Notion.';
      setReadySubmitLabel(backlogSubmitButton, 'Save changes');
      openBacklogModal();
    }

    accountSearchInput.addEventListener('input', () => {
      renderAccounts();
    });

    addAccountButton.addEventListener('click', () => {
      resetAccountForm();
      openAccountModal();
    });

    accountTokenToggle.addEventListener('click', async () => {
      const shouldShow = accountTokenInput.type === 'password';
      const accountId = String(accountForm.elements.accountId.value || '');

      if (shouldShow && accountId && !accountTokenInput.value) {
        const originalText = accountTokenToggle.textContent;
        accountTokenToggle.disabled = true;
        accountTokenToggle.querySelector('span').textContent = 'Loading';
        try {
          const result = await request('/api/admin/accounts/' + encodeURIComponent(accountId) + '/token');
          accountTokenInput.value = result.notionToken || '';
        } catch (error) {
          setNotice(error.message, true, 'error');
          return;
        } finally {
          accountTokenToggle.disabled = false;
          accountTokenToggle.querySelector('span').textContent = originalText?.trim() || 'Show';
        }
      }

      setTokenVisibility(shouldShow);
      accountTokenInput.focus();
    });

    accountModalClose.addEventListener('click', () => {
      closeAccountModal(true);
    });

    backlogModalClose.addEventListener('click', () => {
      closeBacklogModal(true);
    });

    accountModal.addEventListener('click', (event) => {
      const target = event.target;
      if (target instanceof HTMLElement && target.dataset.closeAccountModal === 'true') {
        closeAccountModal(true);
      }
    });

    backlogModal.addEventListener('click', (event) => {
      const target = event.target;
      if (target instanceof HTMLElement && target.dataset.closeBacklogModal === 'true') {
        closeBacklogModal(true);
      }
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !accountModal.classList.contains('hidden')) {
        closeAccountModal(true);
        return;
      }
      if (event.key === 'Escape' && !backlogModal.classList.contains('hidden')) {
        closeBacklogModal(true);
      }
    });

    accountForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const formData = new FormData(accountForm);
      const accountId = formData.get('accountId');
      const payload = {
        label: formData.get('label'),
      };

      const notionToken = String(formData.get('notionToken') || '').trim();
      if (notionToken) {
        payload.notionToken = notionToken;
      }

      if (!accountId && !notionToken) {
        setNotice('Notion token is required for a new account.', true, 'error');
        return;
      }

      try {
        setSubmitState(accountSubmitButton, true, accountId ? 'Saving changes…' : 'Creating account…');
        setNotice(accountId ? 'Saving account changes…' : 'Creating account…', false, 'info');
        await request(accountId ? ('/api/admin/accounts/' + encodeURIComponent(accountId)) : '/api/admin/accounts', {
          method: accountId ? 'PATCH' : 'POST',
          body: JSON.stringify(payload),
        });
        await loadState(true);
        closeAccountModal(true);
        setNotice(accountId ? 'Account updated.' : 'Account created.', false, 'success');
      } catch (error) {
        setNotice(error.message, true, 'error');
      } finally {
        setSubmitState(accountSubmitButton, false, '');
      }
    });

    backlogForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!adminState.accounts.length) {
        setNotice('Add an account first.', true, 'error');
        return;
      }

      const formData = new FormData(backlogForm);
      const backlogId = formData.get('backlogId');
      const payload = {
        notionAccountId: formData.get('notionAccountId'),
        notionDataSourceId: formData.get('notionDataSourceId'),
        propertyTitle: formData.get('propertyTitle'),
        propertyGroup: formData.get('propertyGroup'),
        propertyDescription: formData.get('propertyDescription'),
        propertyAdditionalRemarks: formData.get('propertyAdditionalRemarks'),
        propertyStatus: formData.get('propertyStatus'),
        propertyPriority: formData.get('propertyPriority'),
      };

      try {
        setSubmitState(backlogSubmitButton, true, backlogId ? 'Saving changes…' : 'Creating backlog…');
        setNotice(backlogId ? 'Saving backlog changes…' : 'Creating backlog…', false, 'info');
        await request(backlogId ? ('/api/admin/backlogs/' + encodeURIComponent(backlogId)) : '/api/admin/backlogs', {
          method: backlogId ? 'PATCH' : 'POST',
          body: JSON.stringify(payload),
        });
        await loadState(true);
        closeBacklogModal(true);
        setNotice(backlogId ? 'Backlog updated.' : 'Backlog created.', false, 'success');
      } catch (error) {
        setNotice(error.message, true, 'error');
      } finally {
        setSubmitState(backlogSubmitButton, false, '');
      }
    });

    accountCancel.addEventListener('click', () => {
      closeAccountModal(true);
    });

    backlogCancel.addEventListener('click', () => {
      closeBacklogModal(true);
    });

    accountsList.addEventListener('click', async (event) => {
      const button = event.target.closest('button');
      if (!button) return;

      if (button.dataset.action === 'toggle-account') {
        const card = button.closest('[data-entity="account"]');
        const accountId = card?.dataset.id;
        if (!accountId) return;
        if (collapsedAccountIds.has(accountId)) {
          collapsedAccountIds.delete(accountId);
        } else {
          collapsedAccountIds.add(accountId);
        }
        renderAccounts();
        return;
      }

      if (button.dataset.action === 'add-backlog') {
        const accountId = button.dataset.accountId;
        resetBacklogForm();
        if (accountId) {
          backlogForm.elements.notionAccountId.value = accountId;
        }
        openBacklogModal();
        return;
      }

      const backlogCard = button.closest('[data-entity="backlog"]');
      if (backlogCard) {
        const id = backlogCard.dataset.id;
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

        if (button.dataset.action === 'active-backlog') {
          try {
            setNotice('Setting active backlog…');
            await request('/api/admin/backlogs/' + encodeURIComponent(id) + '/active', { method: 'POST' });
            await loadState(false);
            setNotice('Active backlog updated.');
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
        return;
      }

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
    activeBacklogKey: overview.activeBacklogKey,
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
        group?: unknown;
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
    group: body?.group,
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
      group?: unknown;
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
    actions: ["review", "summary", "list", "get", "create", "update", "delete", "set_active_backlog"],
    mcp: {
      endpoint: appPath("/mcp"),
      transport: "Streamable HTTP",
      authentication: "Bearer token"
    },
    backlogSelection: {
      activeBacklogKey: overview.activeBacklogKey,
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
        group?: unknown;
        description?: unknown;
        additionalRemarks?: unknown;
        priority?: unknown;
        status?: unknown;
      }
    | null;

  const action = typeof body?.action === "string" ? body.action.trim() : "";

  if (action === "set_active_backlog") {
    const backlogKey = typeof body?.backlog === "string" ? body.backlog.trim() : "";
    if (!backlogKey) {
      return c.json({ error: "backlog is required" }, 400);
    }

    try {
      const activeBacklog = await registry.setActiveBacklogByKey(backlogKey);
      const overview = await registry.getBacklogOverview();
      return c.json({
        action,
        activeBacklog,
        backlogSelection: {
          activeBacklogKey: overview.activeBacklogKey,
          backlogs: overview.backlogs,
        },
      });
    } catch (error) {
      return jsonError(c, error);
    }
  }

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
      group: body?.group,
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
    { error: "unknown action", supportedActions: ["review", "summary", "list", "get", "create", "update", "delete", "set_active_backlog"] },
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

app.get(appPath("/api/admin/accounts/:id/token"), async (c) => {
  try {
    return c.json(await registry.revealAccountToken(c.req.param("id")!));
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

app.post(appPath("/api/admin/backlogs/:id/active"), async (c) => {
  try {
    return c.json(await registry.setActiveBacklog(c.req.param("id")!));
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

app.all(appPath("/mcp"), async (c) => {
  if (!env.mcpToken || c.req.header("authorization") !== `Bearer ${env.mcpToken}`) {
    return c.json({ error: "unauthorized" }, 401);
  }

  return handleBacklogMcpRequest({
    request: c.req.raw,
    resolveSelection: (backlog) => resolveBacklogSelection(backlog),
    registry,
  });
});

app.get(appPath("/assets/zo-logo.png"), () =>
  new Response(zoLogoFile, {
    headers: {
      "content-type": zoLogoFile.type || "image/png",
      "cache-control": "public, max-age=86400",
    },
  })
);

app.get(appPath("/"), (c) => c.html(renderIntroPage()));
app.get(appPath("/admin"), (c) => c.html(renderAdminPage()));
app.get(appPath("/agent-guide"), (c) => c.html(renderAgentGuidePage()));

app.notFound((c) => c.json({ error: "not found" }, 404));

Bun.serve({
  port: env.port,
  fetch: app.fetch,
});
