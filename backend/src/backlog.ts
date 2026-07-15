export type BacklogItem = {
  id: string;
  title: string;
  group: string | null;
  description: string | null;
  additionalRemarks: string | null;
  status: string;
  priority: number;
  createdAt: string;
  updatedAt: string;
};

export type BacklogSummary = {
  totalItems: number;
  openItems: number;
  blockedItems: number;
  doneItems: number;
};

export type BacklogInsights = {
  outstandingCount: number;
  workOnNow: BacklogItem[];
  deprioritise: BacklogItem[];
  delegateAway: BacklogItem[];
  guidance: string[];
};

export const STATUSES = ["todo", "doing", "blocked", "done"] as const;
export type Status = (typeof STATUSES)[number];

export function isStatus(value: unknown): value is Status {
  return typeof value === "string" && (STATUSES as readonly string[]).includes(value);
}

export function normalizePriority(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isInteger(value)) {
    return null;
  }

  if (value < 1 || value > 4) {
    return null;
  }

  return value;
}

export function normalizeText(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null;
  }

  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();
  return trimmed ? trimmed : null;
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

export function buildSummary(items: BacklogItem[]): BacklogSummary {
  return {
    totalItems: items.length,
    openItems: items.filter((item) => item.status !== "done").length,
    blockedItems: items.filter((item) => item.status === "blocked").length,
    doneItems: items.filter((item) => item.status === "done").length,
  };
}

export function buildInsights(items: BacklogItem[]): BacklogInsights {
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
