import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { buildInsights, buildSummary, isStatus } from "./backlog";
import type { NotionBacklogStore } from "./notion-store";
import type { RegistryStore } from "./registry";

type Selection = { backlog: Record<string, unknown>; store: NotionBacklogStore };
type SelectionResult = Selection | { error: string; status: number };

type Options = {
  request: Request;
  resolveSelection: (backlog?: unknown) => Promise<SelectionResult>;
  registry: RegistryStore;
};

export async function handleBacklogMcpRequest(options: Options): Promise<Response> {
  const server = new McpServer({ name: "zo-backlog", version: "1.0.0" });
  const backlogSchema = z.string().trim().min(1).optional();

  server.registerTool("review_backlog", {
    description: "Review backlog items, counts, prioritisation insights, and the selected backlog.",
    inputSchema: { backlog: backlogSchema },
    annotations: { readOnlyHint: true }
  }, async ({ backlog }) => toolResult(async () => {
    const selection = await getSelection(options, backlog);
    const items = await selection.store.listItems();
    return { backlog: selection.backlog, items, summary: buildSummary(items), insights: buildInsights(items) };
  }));

  server.registerTool("get_backlog_summary", {
    description: "Return backlog counts and prioritisation insights without the full item list.",
    inputSchema: { backlog: backlogSchema },
    annotations: { readOnlyHint: true }
  }, async ({ backlog }) => toolResult(async () => {
    const selection = await getSelection(options, backlog);
    const items = await selection.store.listItems();
    return { backlog: selection.backlog, summary: buildSummary(items), insights: buildInsights(items) };
  }));

  server.registerTool("list_backlog_items", {
    description: "List backlog items, optionally filtered by status.",
    inputSchema: { backlog: backlogSchema, status: z.enum(["todo", "doing", "blocked", "done"]).optional() },
    annotations: { readOnlyHint: true }
  }, async ({ backlog, status }) => toolResult(async () => {
    const selection = await getSelection(options, backlog);
    return { backlog: selection.backlog, items: await selection.store.listItems(status) };
  }));

  server.registerTool("get_backlog_item", {
    description: "Get one backlog item by its canonical Notion page id.",
    inputSchema: { backlog: backlogSchema, id: z.string().trim().min(1) },
    annotations: { readOnlyHint: true }
  }, async ({ backlog, id }) => toolResult(async () => {
    const selection = await getSelection(options, backlog);
    const item = await selection.store.getItemById(id);
    if (!item) throw new Error("Backlog item not found.");
    return { backlog: selection.backlog, item };
  }));

  server.registerTool("create_backlog_item", {
    description: "Create a backlog item. Use only when the user has requested a backlog change.",
    inputSchema: {
      backlog: backlogSchema,
      title: z.string().trim().min(1),
      group: z.string().trim().optional(),
      description: z.string().optional(),
      additional_remarks: z.string().optional(),
      priority: z.number().int().min(1).max(4).default(2),
      status: z.enum(["todo", "doing", "blocked", "done"]).default("todo")
    },
    annotations: { idempotentHint: false, readOnlyHint: false }
  }, async ({ backlog, title, group, description, additional_remarks, priority, status }) => toolResult(async () => {
    const selection = await getSelection(options, backlog);
    const result = await selection.store.createItem({ title, group, description, additionalRemarks: additional_remarks, priority, status });
    if ("error" in result) throw new Error(result.error);
    return { backlog: selection.backlog, ...result };
  }));

  server.registerTool("update_backlog_item", {
    description: "Update a backlog item. Use only when the user has requested a backlog change.",
    inputSchema: {
      backlog: backlogSchema,
      id: z.string().trim().min(1),
      title: z.string().trim().min(1).optional(),
      group: z.string().optional(),
      description: z.string().optional(),
      additional_remarks: z.string().optional(),
      priority: z.number().int().min(1).max(4).optional(),
      status: z.enum(["todo", "doing", "blocked", "done"]).optional()
    },
    annotations: { idempotentHint: true, readOnlyHint: false }
  }, async ({ backlog, id, title, group, description, additional_remarks, priority, status }) => toolResult(async () => {
    const selection = await getSelection(options, backlog);
    const result = await selection.store.updateItem(id, { title, group, description, additionalRemarks: additional_remarks, priority, status });
    if ("error" in result) throw new Error(result.error);
    return { backlog: selection.backlog, ...result, item: await selection.store.getItemById(id) };
  }));

  server.registerTool("delete_backlog_item", {
    description: "Delete a backlog item. This is destructive; use only after explicit user confirmation.",
    inputSchema: { backlog: backlogSchema, id: z.string().trim().min(1), confirmed: z.literal(true) },
    annotations: { destructiveHint: true, idempotentHint: false, readOnlyHint: false }
  }, async ({ backlog, id }) => toolResult(async () => {
    const selection = await getSelection(options, backlog);
    const result = await selection.store.deleteItem(id);
    if ("error" in result) throw new Error(result.error);
    return { backlog: selection.backlog, ...result };
  }));

  server.registerTool("list_backlogs", {
    description: "List configured backlogs and identify the active default backlog.",
    annotations: { readOnlyHint: true }
  }, async () => toolResult(async () => options.registry.getBacklogOverview()));

  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true, sessionIdGenerator: undefined });
  await server.connect(transport);
  try { return await transport.handleRequest(options.request); } finally { await server.close(); }
}

async function getSelection(options: Options, backlog?: unknown): Promise<Selection> {
  const selection = await options.resolveSelection(backlog);
  if ("error" in selection) throw new Error(selection.error);
  return selection;
}

async function toolResult(operation: () => Promise<unknown>) {
  try { return { content: [{ type: "text" as const, text: JSON.stringify(await operation(), null, 2) }] }; }
  catch (error) { return { content: [{ type: "text" as const, text: error instanceof Error ? error.message : "The backlog operation failed." }], isError: true }; }
}
