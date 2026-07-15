import type { BacklogConfig } from "./env";
import {
  type BacklogItem,
  type Status,
  isStatus,
  normalizePriority,
  normalizeText,
} from "./backlog";

type PropertyKind = "title" | "rich_text" | "status" | "select" | "number";

type PropertyConfig = {
  key: string;
  name: string;
  type: PropertyKind;
};

type PropertyDefinition = {
  id?: string;
  name?: string;
  type?: string;
};

type RichTextValue = {
  plain_text?: string;
  text?: {
    content?: string;
  };
};

type PageProperty = {
  id?: string;
  name?: string;
  type?: string;
  title?: RichTextValue[];
  rich_text?: RichTextValue[];
  status?: { name?: string | null } | null;
  select?: { name?: string | null } | null;
  number?: number | null;
};

type NotionPage = {
  object?: string;
  id?: string;
  created_time?: string;
  last_edited_time?: string;
  in_trash?: boolean;
  archived?: boolean;
  parent?: {
    type?: string;
    data_source_id?: string;
  };
  properties?: Record<string, PageProperty>;
};

type QueryResponse = {
  results?: unknown[];
  has_more?: boolean;
  next_cursor?: string | null;
};

type DataSourceResponse = {
  properties?: Record<string, PropertyDefinition>;
};

type StoreError = { error: string; statusCode: 400 | 404 };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

class NotionApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "NotionApiError";
    this.status = status;
  }
}

export class NotionBacklogStore {
  private readonly baseUrl = "https://api.notion.com/v1";
  private readonly env: BacklogConfig;
  private initPromise: Promise<void> | null = null;
  private titleProperty: PropertyConfig | null = null;
  private groupProperty: PropertyConfig | null = null;
  private descriptionProperty: PropertyConfig | null = null;
  private additionalRemarksProperty: PropertyConfig | null = null;
  private statusProperty: PropertyConfig | null = null;
  private priorityProperty: PropertyConfig | null = null;
  private readonly notionStatusNames: Record<Status, string>;
  private readonly notionPriorityNames: Record<1 | 2 | 3 | 4, string>;
  private readonly appStatusByLabel = new Map<string, Status>();

  constructor(env: BacklogConfig) {
    this.env = env;
    this.notionStatusNames = env.notionStatusNames;
    this.notionPriorityNames = env.notionPriorityNames;

    for (const status of ["todo", "doing", "blocked", "done"] as const) {
      this.appStatusByLabel.set(status, status);
      this.appStatusByLabel.set(this.notionStatusNames[status].trim().toLowerCase(), status);
    }

    this.appStatusByLabel.set("to do", "todo");
    this.appStatusByLabel.set("not started", "todo");
    this.appStatusByLabel.set("in progress", "doing");
    this.appStatusByLabel.set("complete", "done");
    this.appStatusByLabel.set("completed", "done");
  }

  async init(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = this.loadSchema();
    }
    await this.initPromise;
  }

  async listItems(status?: Status): Promise<BacklogItem[]> {
    await this.init();

    const items: BacklogItem[] = [];
    let cursor: string | null = null;

    do {
      const body: Record<string, unknown> = {
        page_size: 100,
        sorts: [{ timestamp: "last_edited_time", direction: "descending" }],
      };

      if (status && this.statusProperty) {
        body.filter = this.buildStatusFilter(status);
      }

      if (cursor) {
        body.start_cursor = cursor;
      }

      const response = await this.request<QueryResponse>(
        `/data_sources/${this.env.notionDataSourceId}/query`,
        {
          method: "POST",
          body: JSON.stringify(body),
        }
      );

      for (const result of response.results ?? []) {
        const page = this.toPage(result);
        if (!page || page.in_trash || page.archived) {
          continue;
        }
        const item = this.pageToItem(page);
        if (!status || item.status === status) {
          items.push(item);
        }
      }

      cursor = response.has_more ? response.next_cursor ?? null : null;
    } while (cursor);

    return items;
  }

  async getItemById(id: string): Promise<BacklogItem | null> {
    await this.init();

    try {
      const page = await this.request<NotionPage>(`/pages/${id}`);
      if (page.in_trash || page.archived || !this.belongsToDataSource(page)) {
        return null;
      }
      return this.pageToItem(page);
    } catch (error) {
      if (error instanceof NotionApiError && error.status === 404) {
        return null;
      }
      throw error;
    }
  }

  async createItem(input: {
    title: string;
    group?: unknown;
    description?: unknown;
    additionalRemarks?: unknown;
    priority?: unknown;
    status?: unknown;
  }): Promise<{ item: BacklogItem } | StoreError> {
    await this.init();

    const title = input.title.trim();
    const group = normalizeText(input.group);
    const description = normalizeText(input.description);
    const additionalRemarks = normalizeText(input.additionalRemarks);

    let priority = 2;
    if (input.priority !== undefined) {
      const normalizedPriority = normalizePriority(input.priority);
      if (normalizedPriority == null) {
        return { error: "invalid priority", statusCode: 400 };
      }
      priority = normalizedPriority;
    }

    const status =
      input.status === undefined
        ? "todo"
        : typeof input.status === "string" && isStatus(input.status)
          ? input.status
          : null;

    if (status === null) {
      return { error: "invalid status", statusCode: 400 };
    }

    const properties: Record<string, unknown> = {
      [this.requireProperty(this.titleProperty).name]: { title: this.asRichText(title) },
    };

    if (group) {
      if (!this.groupProperty) {
        return { error: "Notion data source has no group column", statusCode: 400 };
      }
      properties[this.groupProperty.name] = this.toGroupWriteValue(group);
    }

    if (description) {
      if (!this.descriptionProperty) {
        return { error: "Notion data source has no description column", statusCode: 400 };
      }
      properties[this.descriptionProperty.name] = { rich_text: this.asRichText(description) };
    }

    if (additionalRemarks) {
      if (!this.additionalRemarksProperty) {
        return { error: "Notion data source has no additional remarks column", statusCode: 400 };
      }
      properties[this.additionalRemarksProperty.name] = {
        rich_text: this.asRichText(additionalRemarks),
      };
    }

    if (status !== "todo") {
      if (!this.statusProperty) {
        return { error: "Notion data source has no status column", statusCode: 400 };
      }
      properties[this.statusProperty.name] = this.toStatusWriteValue(status);
    } else if (this.statusProperty) {
      properties[this.statusProperty.name] = this.toStatusWriteValue(status);
    }

    if (priority !== 2) {
      if (!this.priorityProperty) {
        return { error: "Notion data source has no priority column", statusCode: 400 };
      }
      properties[this.priorityProperty.name] = this.toPriorityWriteValue(priority);
    } else if (this.priorityProperty) {
      properties[this.priorityProperty.name] = this.toPriorityWriteValue(priority);
    }

    const page = await this.request<NotionPage>("/pages", {
      method: "POST",
      body: JSON.stringify({
        parent: {
          type: "data_source_id",
          data_source_id: this.env.notionDataSourceId,
        },
        properties,
      }),
    });

    return { item: this.pageToItem(page) };
  }

  async updateItem(
    id: string,
    body: {
      title?: unknown;
      group?: unknown;
      description?: unknown;
      additionalRemarks?: unknown;
      status?: unknown;
      priority?: unknown;
    }
  ): Promise<{ ok: true } | StoreError> {
    await this.init();

    const properties: Record<string, unknown> = {};

    if (body.title !== undefined) {
      if (typeof body.title !== "string" || !body.title.trim()) {
        return { error: "invalid title", statusCode: 400 };
      }
      properties[this.requireProperty(this.titleProperty).name] = {
        title: this.asRichText(body.title.trim()),
      };
    }

    if (body.group === null) {
      if (!this.groupProperty) {
        return { error: "Notion data source has no group column", statusCode: 400 };
      }
      properties[this.groupProperty.name] =
        this.groupProperty.type === "select" ? { select: null } : { rich_text: [] };
    } else if (typeof body.group === "string") {
      if (!this.groupProperty) {
        return { error: "Notion data source has no group column", statusCode: 400 };
      }
      const group = normalizeText(body.group);
      properties[this.groupProperty.name] =
        group == null
          ? this.groupProperty.type === "select"
            ? { select: null }
            : { rich_text: [] }
          : this.toGroupWriteValue(group);
    }

    if (body.description === null) {
      if (!this.descriptionProperty) {
        return { error: "Notion data source has no description column", statusCode: 400 };
      }
      properties[this.descriptionProperty.name] = { rich_text: [] };
    } else if (typeof body.description === "string") {
      if (!this.descriptionProperty) {
        return { error: "Notion data source has no description column", statusCode: 400 };
      }
      properties[this.descriptionProperty.name] = {
        rich_text: this.asRichText(body.description.trim()),
      };
    }

    if (body.additionalRemarks === null) {
      if (!this.additionalRemarksProperty) {
        return { error: "Notion data source has no additional remarks column", statusCode: 400 };
      }
      properties[this.additionalRemarksProperty.name] = { rich_text: [] };
    } else if (typeof body.additionalRemarks === "string") {
      if (!this.additionalRemarksProperty) {
        return { error: "Notion data source has no additional remarks column", statusCode: 400 };
      }
      properties[this.additionalRemarksProperty.name] = {
        rich_text: this.asRichText(body.additionalRemarks.trim()),
      };
    }

    if (typeof body.status === "string") {
      const status = body.status.trim();
      if (!isStatus(status)) {
        return { error: "invalid status", statusCode: 400 };
      }
      if (!this.statusProperty) {
        return { error: "Notion data source has no status column", statusCode: 400 };
      }
      properties[this.statusProperty.name] = this.toStatusWriteValue(status);
    }

    if (body.priority !== undefined) {
      const priority = normalizePriority(body.priority);
      if (priority == null) {
        return { error: "invalid priority", statusCode: 400 };
      }
      if (!this.priorityProperty) {
        return { error: "Notion data source has no priority column", statusCode: 400 };
      }
      properties[this.priorityProperty.name] = this.toPriorityWriteValue(priority);
    }

    if (Object.keys(properties).length === 0) {
      return { error: "no valid fields to update", statusCode: 400 };
    }

    try {
      await this.request(`/pages/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ properties }),
      });
    } catch (error) {
      if (error instanceof NotionApiError && error.status === 404) {
        return { error: "not found", statusCode: 404 };
      }
      throw error;
    }

    return { ok: true };
  }

  async deleteItem(id: string): Promise<{ ok: true } | StoreError> {
    await this.init();

    try {
      await this.request(`/pages/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ in_trash: true }),
      });
    } catch (error) {
      if (error instanceof NotionApiError && error.status === 404) {
        return { error: "not found", statusCode: 404 };
      }
      throw error;
    }

    return { ok: true };
  }

  private async loadSchema(): Promise<void> {
    const response = await this.request<DataSourceResponse>(`/data_sources/${this.env.notionDataSourceId}`);
    const properties = response.properties;
    if (!properties || !isRecord(properties)) {
      throw new Error("Notion data source response is missing properties.");
    }

    this.titleProperty = this.findRequiredProperty(properties, this.env.notionProperties.title, ["title"]);
    this.groupProperty = this.findOptionalProperty(properties, this.env.notionProperties.group, [
      "select",
      "rich_text",
    ]);
    this.descriptionProperty = this.findOptionalProperty(properties, this.env.notionProperties.description, [
      "rich_text",
    ]);
    this.additionalRemarksProperty = this.findOptionalProperty(
      properties,
      this.env.notionProperties.additionalRemarks,
      ["rich_text"]
    );
    this.statusProperty = this.findOptionalProperty(properties, this.env.notionProperties.status, [
      "status",
      "select",
    ]);
    this.priorityProperty = this.findOptionalProperty(properties, this.env.notionProperties.priority, [
      "number",
      "select",
    ]);
  }

  private findOptionalProperty(
    properties: Record<string, PropertyDefinition>,
    expectedName: string,
    allowedTypes: PropertyKind[]
  ): PropertyConfig | null {
    const entry = Object.entries(properties).find(([key, value]) => {
      if (!isRecord(value)) {
        return false;
      }

      return key === expectedName || value.name === expectedName;
    });

    if (!entry) {
      return null;
    }

    const [key, value] = entry;
    const type = typeof value.type === "string" ? value.type : "";
    if (!allowedTypes.includes(type as PropertyKind)) {
      throw new Error(
        `Notion property "${expectedName}" must be one of: ${allowedTypes.join(", ")}. Found: ${type || "unknown"}`
      );
    }

    return {
      key,
      name: typeof value.name === "string" && value.name ? value.name : key,
      type: type as PropertyKind,
    };
  }

  private findRequiredProperty(
    properties: Record<string, PropertyDefinition>,
    expectedName: string,
    allowedTypes: PropertyKind[]
  ): PropertyConfig {
    const entry = Object.entries(properties).find(([key, value]) => {
      if (!isRecord(value)) {
        return false;
      }

      return key === expectedName || value.name === expectedName;
    });

    if (!entry) {
      throw new Error(`Missing Notion property: ${expectedName}`);
    }

    const [key, value] = entry;
    const type = typeof value.type === "string" ? value.type : "";
    if (!allowedTypes.includes(type as PropertyKind)) {
      throw new Error(
        `Notion property "${expectedName}" must be one of: ${allowedTypes.join(", ")}. Found: ${type || "unknown"}`
      );
    }

    return {
      key,
      name: typeof value.name === "string" && value.name ? value.name : key,
      type: type as PropertyKind,
    };
  }

  private buildStatusFilter(status: Status): Record<string, unknown> {
    const property = this.requireProperty(this.statusProperty);
    const notionStatusName = this.notionStatusNames[status];

    if (property.type === "status") {
      return {
        property: property.name,
        status: {
          equals: notionStatusName,
        },
      };
    }

    return {
      property: property.name,
      select: {
        equals: notionStatusName,
      },
    };
  }

  private toStatusWriteValue(status: Status): Record<string, unknown> {
    const property = this.requireProperty(this.statusProperty);
    const notionStatusName = this.notionStatusNames[status];

    if (property.type === "status") {
      return { status: { name: notionStatusName } };
    }

    return { select: { name: notionStatusName } };
  }

  private toGroupWriteValue(group: string): Record<string, unknown> {
    const property = this.requireProperty(this.groupProperty);

    if (property.type === "select") {
      return { select: { name: group } };
    }

    return { rich_text: this.asRichText(group) };
  }

  private toPriorityWriteValue(priority: number): Record<string, unknown> {
    const property = this.requireProperty(this.priorityProperty);

    if (property.type === "number") {
      return { number: priority };
    }

    return {
      select: {
        name: this.notionPriorityNames[priority as 1 | 2 | 3 | 4],
      },
    };
  }

  private pageToItem(page: NotionPage): BacklogItem {
    const id = typeof page.id === "string" ? page.id : "";
    const createdAt = typeof page.created_time === "string" ? page.created_time : "";
    const updatedAt = typeof page.last_edited_time === "string" ? page.last_edited_time : "";
    const properties = page.properties;

    if (!id || !createdAt || !updatedAt || !properties) {
      throw new Error("Notion page is missing required backlog fields.");
    }

    return {
      id,
      title: this.readTitle(properties, this.requireProperty(this.titleProperty)),
      group: this.groupProperty ? this.readGroup(properties, this.groupProperty) : null,
      description: this.descriptionProperty ? this.readRichText(properties, this.descriptionProperty) : null,
      additionalRemarks: this.additionalRemarksProperty
        ? this.readRichText(properties, this.additionalRemarksProperty)
        : null,
      status: this.statusProperty ? this.readStatus(properties, this.statusProperty) : "todo",
      priority: this.priorityProperty ? this.readPriority(properties, this.priorityProperty) : 2,
      createdAt,
      updatedAt,
    };
  }

  private belongsToDataSource(page: NotionPage): boolean {
    if (!page.parent || page.parent.type !== "data_source_id") {
      return true;
    }

    return page.parent.data_source_id === this.env.notionDataSourceId;
  }

  private readTitle(properties: Record<string, PageProperty>, property: PropertyConfig): string {
    const value = this.findPageProperty(properties, property);
    const text = this.joinRichText(value.title ?? []).trim();
    if (!text) {
      throw new Error(`Notion page is missing title in "${property.name}".`);
    }
    return text;
  }

  private readRichText(properties: Record<string, PageProperty>, property: PropertyConfig): string | null {
    const value = this.findPageProperty(properties, property);
    const text = this.joinRichText(value.rich_text ?? []).trim();
    return text || null;
  }

  private readGroup(properties: Record<string, PageProperty>, property: PropertyConfig): string | null {
    const value = this.findPageProperty(properties, property);
    if (property.type === "select") {
      return value.select?.name?.trim() || null;
    }
    const text = this.joinRichText(value.rich_text ?? []).trim();
    return text || null;
  }

  private readStatus(properties: Record<string, PageProperty>, property: PropertyConfig): Status {
    const value = this.findPageProperty(properties, property);
    const label =
      property.type === "status" ? value.status?.name?.trim() : property.type === "select" ? value.select?.name?.trim() : "";

    if (!label) {
      throw new Error(`Notion page is missing status in "${property.name}".`);
    }

    const mapped = this.appStatusByLabel.get(label.toLowerCase());
    if (!mapped) {
      throw new Error(`Unsupported Notion status value: ${label}`);
    }

    return mapped;
  }

  private readPriority(properties: Record<string, PageProperty>, property: PropertyConfig): number {
    const value = this.findPageProperty(properties, property);

    if (property.type === "number") {
      const priority = normalizePriority(value.number);
      if (priority == null) {
        throw new Error(`Notion priority must be an integer from 1 to 4 in "${property.name}".`);
      }
      return priority;
    }

    const label = value.select?.name?.trim() ?? "";
    const directMatch = Object.entries(this.notionPriorityNames).find(([, optionName]) => optionName === label)?.[0];
    if (directMatch) {
      return Number(directMatch);
    }

    const digitMatch = label.match(/[1-4]/);
    const priority = digitMatch ? Number(digitMatch[0]) : null;
    const normalized = normalizePriority(priority);
    if (normalized == null) {
      throw new Error(`Unsupported Notion priority value: ${label || "(empty)"}`);
    }
    return normalized;
  }

  private findPageProperty(properties: Record<string, PageProperty>, property: PropertyConfig): PageProperty {
    const direct = properties[property.name] ?? properties[property.key];
    if (direct) {
      return direct;
    }

    const fallback = Object.values(properties).find((value) => value.name === property.name || value.id === property.key);
    if (!fallback) {
      throw new Error(`Page is missing property "${property.name}".`);
    }

    return fallback;
  }

  private joinRichText(parts: RichTextValue[]): string {
    return parts
      .map((part) => part.plain_text ?? part.text?.content ?? "")
      .join("");
  }

  private asRichText(value: string | null): Array<{ type: "text"; text: { content: string } }> {
    if (!value) {
      return [];
    }

    return [{ type: "text", text: { content: value } }];
  }

  private requireProperty(property: PropertyConfig | null): PropertyConfig {
    if (!property) {
      throw new Error("Notion store is not initialized.");
    }
    return property;
  }

  private toPage(value: unknown): NotionPage | null {
    if (!isRecord(value)) {
      return null;
    }

    return value as unknown as NotionPage;
  }

  private async request<T = unknown>(path: string, init?: RequestInit): Promise<T> {
    const response = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${this.env.notionToken}`,
        "Content-Type": "application/json",
        "Notion-Version": this.env.notionVersion,
        ...(init?.headers ?? {}),
      },
    });

    const text = await response.text();
    let data: unknown = null;

    if (text) {
      try {
        data = JSON.parse(text) as unknown;
      } catch {
        data = text;
      }
    }

    if (!response.ok) {
      const message = isRecord(data) && typeof data.message === "string"
        ? data.message
        : `Notion request failed with status ${response.status}`;
      throw new NotionApiError(response.status, message);
    }

    return data as T;
  }
}
