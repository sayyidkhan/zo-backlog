import type { Client } from "@libsql/client";
import { decryptSecret, encryptSecret } from "./crypto";
import { ensureSchema } from "./db";
import {
  normalizeBacklogKey,
  type AppEnv,
  type BacklogConfig,
  type NotionDefaults,
  type NotionPriorityNames,
  type NotionPropertyNames,
  type NotionStatusNames,
} from "./env";
import { NotionBacklogStore } from "./notion-store";

type RowRecord = Record<string, unknown>;

export class RegistryError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "RegistryError";
    this.status = status;
  }
}

export type AdminAccount = {
  id: string;
  label: string;
  workspaceName: string | null;
  integrationName: string | null;
  identityError: string | null;
  notionVersion: string;
  backlogCount: number;
  lastValidatedAt: string | null;
  lastValidationOk: boolean | null;
  lastValidationMessage: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AdminBacklog = {
  id: string;
  key: string;
  label: string;
  notionAccountId: string;
  notionAccountLabel: string;
  notionDataSourceId: string;
  isActive: boolean;
  notionProperties: NotionPropertyNames;
  notionStatusNames: NotionStatusNames;
  notionPriorityNames: NotionPriorityNames;
  lastValidatedAt: string | null;
  lastValidationOk: boolean | null;
  lastValidationMessage: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ReviewBacklog = {
  id: string;
  key: string;
  label: string;
  isActive: boolean;
};

export type RuntimeBacklogSelection = {
  cacheKey: string;
  backlog: ReviewBacklog;
  config: BacklogConfig;
};

type AccountRow = {
  id: string;
  label: string;
  workspaceName: string | null;
  tokenCiphertext: string;
  notionVersion: string;
  lastValidatedAt: string | null;
  lastValidationOk: boolean | null;
  lastValidationMessage: string | null;
  createdAt: string;
  updatedAt: string;
};

type BacklogRow = {
  id: string;
  key: string;
  label: string;
  notionAccountId: string;
  notionDataSourceId: string;
  isActive: boolean;
  notionProperties: NotionPropertyNames;
  notionStatusNames: NotionStatusNames;
  notionPriorityNames: NotionPriorityNames;
  lastValidatedAt: string | null;
  lastValidationOk: boolean | null;
  lastValidationMessage: string | null;
  createdAt: string;
  updatedAt: string;
};

type NotionAccountIdentity = {
  workspaceName: string | null;
  integrationName: string | null;
  error: string | null;
};

function nowIso(): string {
  return new Date().toISOString();
}

function readString(row: RowRecord, key: string): string {
  const value = row[key];
  return value == null ? "" : String(value);
}

function readNullableString(row: RowRecord, key: string): string | null {
  const value = row[key];
  if (value == null) {
    return null;
  }

  const text = String(value);
  return text ? text : null;
}

function readBoolean(row: RowRecord, key: string): boolean {
  const value = row[key];
  return value === 1 || value === "1" || value === true;
}

function readNullableBoolean(row: RowRecord, key: string): boolean | null {
  const value = row[key];
  if (value == null) {
    return null;
  }
  return value === 1 || value === "1" || value === true;
}

function readNumber(row: RowRecord, key: string): number {
  const value = Number(row[key] ?? 0);
  return Number.isFinite(value) ? value : 0;
}

function sanitizeMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.trim().slice(0, 500) || "Unknown error";
}

function normalizeOptionalText(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function workspaceNameFromMeResponse(response: Record<string, unknown>): string | null {
  const bot = response.bot;
  if (!bot || typeof bot !== "object") {
    return null;
  }

  const workspaceName = (bot as Record<string, unknown>).workspace_name;
  return normalizeOptionalText(workspaceName);
}

function actorNameFromMeResponse(response: Record<string, unknown>): string | null {
  return normalizeOptionalText(response.name);
}

function connectionMessage(workspaceName: string | null, actorName: string | null): string {
  const workspace = workspaceName ?? "Notion";
  return actorName ? `Connected to ${workspace} via ${actorName}` : `Connected to ${workspace}`;
}

function plainTextFromRichText(value: unknown): string | null {
  if (!Array.isArray(value)) {
    return null;
  }

  const text = value
    .map((part) => {
      if (!part || typeof part !== "object") {
        return "";
      }
      const record = part as Record<string, unknown>;
      const plainText = normalizeOptionalText(record.plain_text);
      if (plainText) {
        return plainText;
      }
      const textObject = record.text;
      if (textObject && typeof textObject === "object") {
        return normalizeOptionalText((textObject as Record<string, unknown>).content) ?? "";
      }
      return "";
    })
    .join("")
    .trim();

  return text || null;
}

function dataSourceTitleFromResponse(response: Record<string, unknown>): string | null {
  return plainTextFromRichText(response.title) ?? normalizeOptionalText(response.name);
}

function requireText(field: string, value: unknown): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new RegistryError(400, `${field} is required`);
  }

  return value.trim();
}

function backlogKeyFromName(value: string): string {
  const key = value
    .trim()
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  if (!key) {
    throw new RegistryError(400, "backlog name must include at least one letter or number");
  }

  return normalizeBacklogKey(key);
}

function backlogKeyFromInput(input: Record<string, unknown>): string {
  const explicitKey = normalizeOptionalText(input.key);
  if (explicitKey) {
    return normalizeBacklogKey(explicitKey);
  }

  return backlogKeyFromName(requireText("label", input.label));
}

function backlogConnectionMessage(label: string): string {
  return `Connected to ${label}.`;
}

function parseActiveFlag(value: unknown): boolean {
  return value === true || value === "true" || value === 1 || value === "1";
}

function propertyNamesFromRow(row: RowRecord): NotionPropertyNames {
  return {
    title: readString(row, "property_title"),
    group: readString(row, "property_group"),
    description: readString(row, "property_description"),
    additionalRemarks: readString(row, "property_additional_remarks"),
    status: readString(row, "property_status"),
    priority: readString(row, "property_priority"),
  };
}

function statusNamesFromRow(row: RowRecord): NotionStatusNames {
  return {
    todo: readString(row, "status_todo"),
    doing: readString(row, "status_doing"),
    blocked: readString(row, "status_blocked"),
    done: readString(row, "status_done"),
  };
}

function priorityNamesFromRow(row: RowRecord): NotionPriorityNames {
  return {
    1: readString(row, "priority_1"),
    2: readString(row, "priority_2"),
    3: readString(row, "priority_3"),
    4: readString(row, "priority_4"),
  };
}

function accountRowFromResult(row: RowRecord): AccountRow {
  return {
    id: readString(row, "id"),
    label: readString(row, "label"),
    workspaceName: readNullableString(row, "workspace_name"),
    tokenCiphertext: readString(row, "token_ciphertext"),
    notionVersion: readString(row, "notion_version"),
    lastValidatedAt: readNullableString(row, "last_validated_at"),
    lastValidationOk: readNullableBoolean(row, "last_validation_ok"),
    lastValidationMessage: readNullableString(row, "last_validation_message"),
    createdAt: readString(row, "created_at"),
    updatedAt: readString(row, "updated_at"),
  };
}

function backlogRowFromResult(row: RowRecord): BacklogRow {
  return {
    id: readString(row, "id"),
    key: readString(row, "key"),
    label: readString(row, "label"),
    notionAccountId: readString(row, "notion_account_id"),
    notionDataSourceId: readString(row, "notion_data_source_id"),
    isActive: readBoolean(row, "is_default"),
    notionProperties: propertyNamesFromRow(row),
    notionStatusNames: statusNamesFromRow(row),
    notionPriorityNames: priorityNamesFromRow(row),
    lastValidatedAt: readNullableString(row, "last_validated_at"),
    lastValidationOk: readNullableBoolean(row, "last_validation_ok"),
    lastValidationMessage: readNullableString(row, "last_validation_message"),
    createdAt: readString(row, "created_at"),
    updatedAt: readString(row, "updated_at"),
  };
}

function adminAccountFromRow(row: RowRecord, identity?: NotionAccountIdentity): AdminAccount {
  return {
    id: readString(row, "id"),
    label: readString(row, "label"),
    workspaceName: identity ? identity.workspaceName : readNullableString(row, "workspace_name"),
    integrationName: identity?.integrationName ?? null,
    identityError: identity?.error ?? null,
    notionVersion: readString(row, "notion_version"),
    backlogCount: readNumber(row, "backlog_count"),
    lastValidatedAt: readNullableString(row, "last_validated_at"),
    lastValidationOk: readNullableBoolean(row, "last_validation_ok"),
    lastValidationMessage: readNullableString(row, "last_validation_message"),
    createdAt: readString(row, "created_at"),
    updatedAt: readString(row, "updated_at"),
  };
}

function reviewBacklogFromRow(row: RowRecord): ReviewBacklog {
  return {
    id: readString(row, "id"),
    key: readString(row, "key"),
    label: readString(row, "label"),
    isActive: readBoolean(row, "is_default"),
  };
}

function adminBacklogFromRow(row: RowRecord): AdminBacklog {
  return {
    id: readString(row, "id"),
    key: readString(row, "key"),
    label: readString(row, "label"),
    notionAccountId: readString(row, "notion_account_id"),
    notionAccountLabel: readString(row, "account_label"),
    notionDataSourceId: readString(row, "notion_data_source_id"),
    isActive: readBoolean(row, "is_default"),
    notionProperties: propertyNamesFromRow(row),
    notionStatusNames: statusNamesFromRow(row),
    notionPriorityNames: priorityNamesFromRow(row),
    lastValidatedAt: readNullableString(row, "last_validated_at"),
    lastValidationOk: readNullableBoolean(row, "last_validation_ok"),
    lastValidationMessage: readNullableString(row, "last_validation_message"),
    createdAt: readString(row, "created_at"),
    updatedAt: readString(row, "updated_at"),
  };
}

function applyMappingDefaults(
  input: Record<string, unknown>,
  defaults: NotionDefaults
): {
  notionProperties: NotionPropertyNames;
  notionStatusNames: NotionStatusNames;
  notionPriorityNames: NotionPriorityNames;
} {
  return {
    notionProperties: {
      title: normalizeOptionalText(input.propertyTitle) ?? defaults.notionProperties.title,
      group: normalizeOptionalText(input.propertyGroup) ?? defaults.notionProperties.group,
      description: normalizeOptionalText(input.propertyDescription) ?? defaults.notionProperties.description,
      additionalRemarks:
        normalizeOptionalText(input.propertyAdditionalRemarks) ?? defaults.notionProperties.additionalRemarks,
      status: normalizeOptionalText(input.propertyStatus) ?? defaults.notionProperties.status,
      priority: normalizeOptionalText(input.propertyPriority) ?? defaults.notionProperties.priority,
    },
    notionStatusNames: {
      todo: normalizeOptionalText(input.statusTodo) ?? defaults.notionStatusNames.todo,
      doing: normalizeOptionalText(input.statusDoing) ?? defaults.notionStatusNames.doing,
      blocked: normalizeOptionalText(input.statusBlocked) ?? defaults.notionStatusNames.blocked,
      done: normalizeOptionalText(input.statusDone) ?? defaults.notionStatusNames.done,
    },
    notionPriorityNames: {
      1: normalizeOptionalText(input.priority1) ?? defaults.notionPriorityNames[1],
      2: normalizeOptionalText(input.priority2) ?? defaults.notionPriorityNames[2],
      3: normalizeOptionalText(input.priority3) ?? defaults.notionPriorityNames[3],
      4: normalizeOptionalText(input.priority4) ?? defaults.notionPriorityNames[4],
    },
  };
}

export class RegistryStore {
  constructor(
    private readonly db: Client,
    private readonly env: AppEnv
  ) {}

  async init(): Promise<void> {
    await ensureSchema(this.db);
    await this.bootstrapFromLegacyEnv();
    await this.ensureActiveBacklog();
  }

  async getAdminState(): Promise<{
    defaults: NotionDefaults;
    accounts: AdminAccount[];
    backlogs: AdminBacklog[];
  }> {
    return {
      defaults: this.env.notionDefaults,
      accounts: await this.listAccounts(),
      backlogs: await this.listBacklogs(),
    };
  }

  async getBacklogOverview(): Promise<{ activeBacklogKey: string | null; backlogs: ReviewBacklog[] }> {
    const backlogs = await this.listReviewBacklogs();
    const activeBacklog = backlogs.find((backlog) => backlog.isActive) ?? null;
    return {
      activeBacklogKey: activeBacklog?.key ?? null,
      backlogs,
    };
  }

  async backlogCount(): Promise<number> {
    const result = await this.db.execute("select count(*) as count from notion_backlogs");
    return readNumber(result.rows[0] as RowRecord, "count");
  }

  async listAccounts(): Promise<AdminAccount[]> {
    const result = await this.db.execute(`
      select
        a.*,
        (
          select count(*)
          from notion_backlogs b
          where b.notion_account_id = a.id
        ) as backlog_count
      from notion_accounts a
      order by datetime(a.updated_at) desc, datetime(a.created_at) desc
    `);

    return Promise.all(
      result.rows.map(async (row) => {
        const record = row as RowRecord;
        const account = accountRowFromResult(record);
        return adminAccountFromRow(record, await this.fetchAccountIdentity(account));
      })
    );
  }

  async createAccount(input: Record<string, unknown>): Promise<AdminAccount> {
    const label = requireText("label", input.label);
    const notionToken = requireText("notionToken", input.notionToken);
    const notionVersion = normalizeOptionalText(input.notionVersion) ?? this.env.notionDefaults.notionVersion;
    const response = await this.requestNotion(notionToken, notionVersion, "/users/me");
    const workspaceName = workspaceNameFromMeResponse(response);
    const actorName = actorNameFromMeResponse(response);
    const now = nowIso();
    const id = crypto.randomUUID();

    await this.db.execute({
      sql: `insert into notion_accounts (
        id, label, workspace_name, token_ciphertext, notion_version,
        last_validated_at, last_validation_ok, last_validation_message, created_at, updated_at
      ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        id,
        label,
        workspaceName,
        encryptSecret(this.env.appEncryptionKey, notionToken),
        notionVersion,
        now,
        1,
        connectionMessage(workspaceName, actorName),
        now,
        now,
      ],
    });

    return this.requireAdminAccount(id);
  }

  async updateAccount(id: string, input: Record<string, unknown>): Promise<AdminAccount> {
    const existing = await this.getAccountRow(id);
    if (!existing) {
      throw new RegistryError(404, "account not found");
    }

    const updates: string[] = [];
    const args: Array<string | number | null> = [];

    if (input.label !== undefined) {
      updates.push("label = ?");
      args.push(requireText("label", input.label));
    }

    if (input.workspaceName !== undefined) {
      updates.push("workspace_name = ?");
      args.push(normalizeOptionalText(input.workspaceName));
    }

    if (input.notionVersion !== undefined) {
      updates.push("notion_version = ?");
      args.push(normalizeOptionalText(input.notionVersion) ?? this.env.notionDefaults.notionVersion);
    }

    if (input.notionToken !== undefined) {
      const notionToken = requireText("notionToken", input.notionToken);
      const notionVersion = input.notionVersion !== undefined
        ? normalizeOptionalText(input.notionVersion) ?? this.env.notionDefaults.notionVersion
        : existing.notionVersion;
      const response = await this.requestNotion(notionToken, notionVersion, "/users/me");
      const workspaceName = workspaceNameFromMeResponse(response);
      const actorName = actorNameFromMeResponse(response);
      updates.push("token_ciphertext = ?");
      args.push(encryptSecret(this.env.appEncryptionKey, notionToken));
      updates.push("workspace_name = ?");
      args.push(workspaceName);
      updates.push("last_validated_at = ?");
      args.push(nowIso());
      updates.push("last_validation_ok = ?");
      args.push(1);
      updates.push("last_validation_message = ?");
      args.push(connectionMessage(workspaceName, actorName));
    }

    if (!updates.length) {
      throw new RegistryError(400, "no account fields to update");
    }

    updates.push("updated_at = ?");
    args.push(nowIso());
    args.push(id);

    await this.db.execute({
      sql: `update notion_accounts set ${updates.join(", ")} where id = ?`,
      args,
    });

    return this.requireAdminAccount(id);
  }

  async revealAccountToken(id: string): Promise<{ notionToken: string }> {
    const account = await this.getAccountRow(id);
    if (!account) {
      throw new RegistryError(404, "account not found");
    }

    return {
      notionToken: decryptSecret(this.env.appEncryptionKey, account.tokenCiphertext),
    };
  }

  async deleteAccount(id: string): Promise<void> {
    const linked = await this.db.execute({
      sql: "select count(*) as count from notion_backlogs where notion_account_id = ?",
      args: [id],
    });

    if (readNumber(linked.rows[0] as RowRecord, "count") > 0) {
      throw new RegistryError(409, "remove or move linked backlogs before deleting this account");
    }

    const result = await this.db.execute({
      sql: "delete from notion_accounts where id = ?",
      args: [id],
    });

    if (!result.rowsAffected) {
      throw new RegistryError(404, "account not found");
    }
  }

  async testAccount(id: string): Promise<{ ok: boolean; message: string }> {
    const account = await this.getAccountRow(id);
    if (!account) {
      throw new RegistryError(404, "account not found");
    }

    try {
      const token = decryptSecret(this.env.appEncryptionKey, account.tokenCiphertext);
      const response = await this.requestNotion(token, account.notionVersion, "/users/me");
      const workspaceName = workspaceNameFromMeResponse(response);
      const actorName = actorNameFromMeResponse(response);
      const message = connectionMessage(workspaceName, actorName);
      await this.setAccountValidation(id, true, message, workspaceName);
      return { ok: true, message };
    } catch (error) {
      const message = sanitizeMessage(error);
      await this.setAccountValidation(id, false, message);
      return { ok: false, message };
    }
  }

  async listBacklogs(): Promise<AdminBacklog[]> {
    const result = await this.db.execute(`
      select
        b.*,
        a.label as account_label
      from notion_backlogs b
      join notion_accounts a on a.id = b.notion_account_id
      order by b.is_default desc, lower(b.label) asc, lower(b.key) asc
    `);

    return result.rows.map((row) => adminBacklogFromRow(row as RowRecord));
  }

  async createBacklog(input: Record<string, unknown>): Promise<AdminBacklog> {
    const notionAccountId = requireText("notionAccountId", input.notionAccountId);
    const notionDataSourceId = requireText("notionDataSourceId", input.notionDataSourceId);
    const identity = await this.resolveBacklogIdentity(notionAccountId, notionDataSourceId);
    const label = identity.label;
    const key = normalizeOptionalText(input.key)
      ? backlogKeyFromInput({ key: input.key, label })
      : backlogKeyFromName(label);
    const isActive = parseActiveFlag(input.isActive);
    const mappings = applyMappingDefaults(input, this.env.notionDefaults);
    const now = nowIso();
    const id = crypto.randomUUID();

    if (isActive) {
      await this.db.execute("update notion_backlogs set is_default = 0 where is_default = 1");
    }

    try {
      await this.db.execute({
        sql: `insert into notion_backlogs (
          id, key, label, notion_account_id, notion_data_source_id, is_default,
          property_title, property_group, property_description, property_additional_remarks, property_status, property_priority,
          status_todo, status_doing, status_blocked, status_done,
          priority_1, priority_2, priority_3, priority_4,
          last_validated_at, last_validation_ok, last_validation_message, created_at, updated_at
        ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, null, null, null, ?, ?)`,
        args: [
          id,
          key,
          label,
          notionAccountId,
          notionDataSourceId,
          isActive ? 1 : 0,
          mappings.notionProperties.title,
          mappings.notionProperties.group,
          mappings.notionProperties.description,
          mappings.notionProperties.additionalRemarks,
          mappings.notionProperties.status,
          mappings.notionProperties.priority,
          mappings.notionStatusNames.todo,
          mappings.notionStatusNames.doing,
          mappings.notionStatusNames.blocked,
          mappings.notionStatusNames.done,
          mappings.notionPriorityNames[1],
          mappings.notionPriorityNames[2],
          mappings.notionPriorityNames[3],
          mappings.notionPriorityNames[4],
          now,
          now,
        ],
      });
    } catch (error) {
      const message = sanitizeMessage(error);
      if (message.toLowerCase().includes("unique")) {
        throw new RegistryError(409, "backlog key already exists");
      }
      throw error;
    }

    await this.ensureActiveBacklog();
    return this.requireAdminBacklog(id);
  }

  async updateBacklog(id: string, input: Record<string, unknown>): Promise<AdminBacklog> {
    const existing = await this.getBacklogRow(id);
    if (!existing) {
      throw new RegistryError(404, "backlog not found");
    }

    const updates: string[] = [];
    const args: Array<string | number | null> = [];
    const shouldRefreshIdentity =
      input.key !== undefined ||
      input.label !== undefined ||
      input.notionAccountId !== undefined ||
      input.notionDataSourceId !== undefined;

    if (shouldRefreshIdentity) {
      const notionAccountId =
        input.notionAccountId !== undefined
          ? requireText("notionAccountId", input.notionAccountId)
          : existing.notionAccountId;
      const notionDataSourceId =
        input.notionDataSourceId !== undefined
          ? requireText("notionDataSourceId", input.notionDataSourceId)
          : existing.notionDataSourceId;
      const identity = await this.resolveBacklogIdentity(notionAccountId, notionDataSourceId);

      updates.push("key = ?");
      args.push(
        normalizeOptionalText(input.key)
          ? backlogKeyFromInput({ key: input.key, label: identity.label })
          : backlogKeyFromName(identity.label)
      );
      updates.push("label = ?");
      args.push(identity.label);
    }

    if (input.notionAccountId !== undefined) {
      const notionAccountId = requireText("notionAccountId", input.notionAccountId);
      await this.assertAccountExists(notionAccountId);
      updates.push("notion_account_id = ?");
      args.push(notionAccountId);
      updates.push("last_validated_at = null");
      updates.push("last_validation_ok = null");
      updates.push("last_validation_message = null");
    }

    if (input.notionDataSourceId !== undefined) {
      updates.push("notion_data_source_id = ?");
      args.push(requireText("notionDataSourceId", input.notionDataSourceId));
      updates.push("last_validated_at = null");
      updates.push("last_validation_ok = null");
      updates.push("last_validation_message = null");
    }

    const mappings = applyMappingDefaults(input, this.env.notionDefaults);
    const mappingEntries: Array<[keyof NotionPropertyNames | keyof NotionStatusNames | keyof NotionPriorityNames, string, unknown]> =
      [
        ["title", "property_title", input.propertyTitle],
        ["group", "property_group", input.propertyGroup],
        ["description", "property_description", input.propertyDescription],
        ["additionalRemarks", "property_additional_remarks", input.propertyAdditionalRemarks],
        ["status", "property_status", input.propertyStatus],
        ["priority", "property_priority", input.propertyPriority],
        ["todo", "status_todo", input.statusTodo],
        ["doing", "status_doing", input.statusDoing],
        ["blocked", "status_blocked", input.statusBlocked],
        ["done", "status_done", input.statusDone],
        [1, "priority_1", input.priority1],
        [2, "priority_2", input.priority2],
        [3, "priority_3", input.priority3],
        [4, "priority_4", input.priority4],
      ];

    for (const [, column, rawValue] of mappingEntries) {
      if (rawValue !== undefined) {
        updates.push(`${column} = ?`);
      }
    }

    if (input.propertyTitle !== undefined) args.push(mappings.notionProperties.title);
    if (input.propertyGroup !== undefined) args.push(mappings.notionProperties.group);
    if (input.propertyDescription !== undefined) args.push(mappings.notionProperties.description);
    if (input.propertyAdditionalRemarks !== undefined) args.push(mappings.notionProperties.additionalRemarks);
    if (input.propertyStatus !== undefined) args.push(mappings.notionProperties.status);
    if (input.propertyPriority !== undefined) args.push(mappings.notionProperties.priority);
    if (input.statusTodo !== undefined) args.push(mappings.notionStatusNames.todo);
    if (input.statusDoing !== undefined) args.push(mappings.notionStatusNames.doing);
    if (input.statusBlocked !== undefined) args.push(mappings.notionStatusNames.blocked);
    if (input.statusDone !== undefined) args.push(mappings.notionStatusNames.done);
    if (input.priority1 !== undefined) args.push(mappings.notionPriorityNames[1]);
    if (input.priority2 !== undefined) args.push(mappings.notionPriorityNames[2]);
    if (input.priority3 !== undefined) args.push(mappings.notionPriorityNames[3]);
    if (input.priority4 !== undefined) args.push(mappings.notionPriorityNames[4]);

    if (input.isActive !== undefined) {
      if (parseActiveFlag(input.isActive)) {
        await this.db.execute({
          sql: "update notion_backlogs set is_default = 0 where is_default = 1 and id != ?",
          args: [id],
        });
        updates.push("is_default = 1");
      } else {
        updates.push("is_default = 0");
      }
    }

    if (!updates.length) {
      throw new RegistryError(400, "no backlog fields to update");
    }

    updates.push("updated_at = ?");
    args.push(nowIso());
    args.push(id);

    try {
      await this.db.execute({
        sql: `update notion_backlogs set ${updates.join(", ")} where id = ?`,
        args,
      });
    } catch (error) {
      const message = sanitizeMessage(error);
      if (message.toLowerCase().includes("unique")) {
        throw new RegistryError(409, "backlog key already exists");
      }
      throw error;
    }

    await this.ensureActiveBacklog();
    return this.requireAdminBacklog(id);
  }

  async deleteBacklog(id: string): Promise<void> {
    const result = await this.db.execute({
      sql: "delete from notion_backlogs where id = ?",
      args: [id],
    });

    if (!result.rowsAffected) {
      throw new RegistryError(404, "backlog not found");
    }

    await this.ensureActiveBacklog();
  }

  async setActiveBacklog(id: string): Promise<AdminBacklog> {
    const existing = await this.getBacklogRow(id);
    if (!existing) {
      throw new RegistryError(404, "backlog not found");
    }

    await this.db.execute("update notion_backlogs set is_default = 0 where is_default = 1");
    await this.db.execute({
      sql: "update notion_backlogs set is_default = 1, updated_at = ? where id = ?",
      args: [nowIso(), id],
    });

    return this.requireAdminBacklog(id);
  }

  async setActiveBacklogByKey(key: string): Promise<ReviewBacklog> {
    let normalizedKey: string;
    try {
      normalizedKey = normalizeBacklogKey(key);
    } catch (error) {
      throw new RegistryError(400, sanitizeMessage(error));
    }

    const result = await this.db.execute({
      sql: "select id from notion_backlogs where key = ? limit 1",
      args: [normalizedKey],
    });
    const id = result.rows[0] ? readString(result.rows[0] as RowRecord, "id") : "";
    if (!id) {
      throw new RegistryError(404, "backlog not found");
    }

    const activeBacklog = await this.setActiveBacklog(id);
    return {
      id: activeBacklog.id,
      key: activeBacklog.key,
      label: activeBacklog.label,
      isActive: activeBacklog.isActive,
    };
  }

  async testBacklog(id: string): Promise<{ ok: boolean; message: string }> {
    const selection = await this.getRuntimeBacklogSelectionById(id);
    if (!selection) {
      throw new RegistryError(404, "backlog not found");
    }

    try {
      const store = new NotionBacklogStore(selection.config);
      await store.init();
      const message = backlogConnectionMessage(selection.backlog.label);
      await this.setBacklogValidation(id, true, message);
      return { ok: true, message };
    } catch (error) {
      const message = sanitizeMessage(error);
      await this.setBacklogValidation(id, false, message);
      return { ok: false, message };
    }
  }

  async listReviewBacklogs(): Promise<ReviewBacklog[]> {
    const result = await this.db.execute(`
      select id, key, label, is_default
      from notion_backlogs
      order by is_default desc, lower(label) asc, lower(key) asc
    `);

    return result.rows.map((row) => reviewBacklogFromRow(row as RowRecord));
  }

  async getRuntimeBacklogSelection(requestedKey?: string | null): Promise<RuntimeBacklogSelection | null> {
    const trimmedKey = requestedKey?.trim() ? requestedKey.trim() : null;
    const result = trimmedKey
      ? await this.db.execute({
          sql: `
            select
              b.*,
              a.label as account_label,
              a.token_ciphertext,
              a.notion_version,
              a.updated_at as account_updated_at
            from notion_backlogs b
            join notion_accounts a on a.id = b.notion_account_id
            where b.key = ?
            limit 1
          `,
          args: [trimmedKey],
        })
      : await this.db.execute(`
          select
            b.*,
            a.label as account_label,
            a.token_ciphertext,
            a.notion_version,
            a.updated_at as account_updated_at
          from notion_backlogs b
          join notion_accounts a on a.id = b.notion_account_id
          order by b.is_default desc, datetime(b.created_at) asc
          limit 1
        `);

    const row = result.rows[0] as RowRecord | undefined;
    if (!row) {
      return null;
    }

    return this.runtimeSelectionFromJoinedRow(row);
  }

  private async getRuntimeBacklogSelectionById(id: string): Promise<RuntimeBacklogSelection | null> {
    const result = await this.db.execute({
      sql: `
        select
          b.*,
          a.label as account_label,
          a.token_ciphertext,
          a.notion_version,
          a.updated_at as account_updated_at
        from notion_backlogs b
        join notion_accounts a on a.id = b.notion_account_id
        where b.id = ?
        limit 1
      `,
      args: [id],
    });

    const row = result.rows[0] as RowRecord | undefined;
    if (!row) {
      return null;
    }

    return this.runtimeSelectionFromJoinedRow(row);
  }

  private runtimeSelectionFromJoinedRow(row: RowRecord): RuntimeBacklogSelection {
    const backlog = reviewBacklogFromRow(row);
    const config: BacklogConfig = {
      key: backlog.key,
      label: backlog.label,
      notionToken: decryptSecret(this.env.appEncryptionKey, readString(row, "token_ciphertext")),
      notionDataSourceId: readString(row, "notion_data_source_id"),
      notionVersion: readString(row, "notion_version"),
      notionProperties: propertyNamesFromRow(row),
      notionStatusNames: statusNamesFromRow(row),
      notionPriorityNames: priorityNamesFromRow(row),
    };

    return {
      backlog,
      config,
      cacheKey: [
        backlog.id,
        readString(row, "updated_at"),
        readString(row, "account_updated_at"),
      ].join(":"),
    };
  }

  private async bootstrapFromLegacyEnv(): Promise<void> {
    const existingBacklogCount = await this.backlogCount();
    if (existingBacklogCount > 0 || this.env.legacyBacklogs.length === 0) {
      return;
    }

    const defaultKey = this.env.legacyDefaultBacklogKey ?? this.env.legacyBacklogs[0]?.key ?? null;
    const accountIdsBySignature = new Map<string, string>();
    const now = nowIso();
    let importedAccountIndex = 0;

    for (const backlog of this.env.legacyBacklogs) {
      const signature = `${backlog.notionVersion}\u0000${backlog.notionToken}`;
      let accountId = accountIdsBySignature.get(signature);

      if (!accountId) {
        importedAccountIndex += 1;
        accountId = crypto.randomUUID();
        accountIdsBySignature.set(signature, accountId);

        await this.db.execute({
          sql: `insert into notion_accounts (
            id, label, workspace_name, token_ciphertext, notion_version,
            last_validated_at, last_validation_ok, last_validation_message, created_at, updated_at
          ) values (?, ?, ?, ?, ?, null, null, ?, ?, ?)`,
          args: [
            accountId,
            importedAccountIndex === 1 ? "Imported Notion account" : `Imported Notion account ${importedAccountIndex}`,
            null,
            encryptSecret(this.env.appEncryptionKey, backlog.notionToken),
            backlog.notionVersion,
            "Imported from legacy environment variables.",
            now,
            now,
          ],
        });
      }

      await this.db.execute({
        sql: `insert into notion_backlogs (
          id, key, label, notion_account_id, notion_data_source_id, is_default,
          property_title, property_group, property_description, property_additional_remarks, property_status, property_priority,
          status_todo, status_doing, status_blocked, status_done,
          priority_1, priority_2, priority_3, priority_4,
          last_validated_at, last_validation_ok, last_validation_message, created_at, updated_at
        ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, null, null, ?, ?, ?)`,
        args: [
          crypto.randomUUID(),
          backlog.key,
          backlog.label,
          accountId,
          backlog.notionDataSourceId,
          backlog.key === defaultKey ? 1 : 0,
          backlog.notionProperties.title,
          backlog.notionProperties.group,
          backlog.notionProperties.description,
          backlog.notionProperties.additionalRemarks,
          backlog.notionProperties.status,
          backlog.notionProperties.priority,
          backlog.notionStatusNames.todo,
          backlog.notionStatusNames.doing,
          backlog.notionStatusNames.blocked,
          backlog.notionStatusNames.done,
          backlog.notionPriorityNames[1],
          backlog.notionPriorityNames[2],
          backlog.notionPriorityNames[3],
          backlog.notionPriorityNames[4],
          "Imported from legacy environment variables.",
          now,
          now,
        ],
      });
    }
  }

  private async ensureActiveBacklog(): Promise<void> {
    const count = await this.backlogCount();
    if (count === 0) {
      return;
    }

    const currentDefault = await this.db.execute(`
      select id
      from notion_backlogs
      where is_default = 1
      limit 1
    `);

    if (currentDefault.rows.length > 0) {
      return;
    }

    const fallback = await this.db.execute(`
      select id
      from notion_backlogs
      order by datetime(created_at) asc
      limit 1
    `);

    const firstId = readString(fallback.rows[0] as RowRecord, "id");
    if (firstId) {
      await this.db.execute({
        sql: "update notion_backlogs set is_default = 1, updated_at = ? where id = ?",
        args: [nowIso(), firstId],
      });
    }
  }

  private async getAccountRow(id: string): Promise<AccountRow | null> {
    const result = await this.db.execute({
      sql: "select * from notion_accounts where id = ? limit 1",
      args: [id],
    });

    const row = result.rows[0] as RowRecord | undefined;
    return row ? accountRowFromResult(row) : null;
  }

  private async getBacklogRow(id: string): Promise<BacklogRow | null> {
    const result = await this.db.execute({
      sql: "select * from notion_backlogs where id = ? limit 1",
      args: [id],
    });

    const row = result.rows[0] as RowRecord | undefined;
    return row ? backlogRowFromResult(row) : null;
  }

  private async requireAdminAccount(id: string): Promise<AdminAccount> {
    const result = await this.db.execute({
      sql: `
        select
          a.*,
          (
            select count(*)
            from notion_backlogs b
            where b.notion_account_id = a.id
          ) as backlog_count
        from notion_accounts a
        where a.id = ?
        limit 1
      `,
      args: [id],
    });

    const row = result.rows[0] as RowRecord | undefined;
    if (!row) {
      throw new RegistryError(404, "account not found");
    }

    return adminAccountFromRow(row);
  }

  private async fetchAccountIdentity(account: AccountRow): Promise<NotionAccountIdentity> {
    try {
      const token = decryptSecret(this.env.appEncryptionKey, account.tokenCiphertext);
      const response = await this.requestNotion(token, account.notionVersion, "/users/me");
      return {
        workspaceName: workspaceNameFromMeResponse(response),
        integrationName: actorNameFromMeResponse(response),
        error: null,
      };
    } catch (error) {
      return {
        workspaceName: null,
        integrationName: null,
        error: sanitizeMessage(error),
      };
    }
  }

  private async requireAdminBacklog(id: string): Promise<AdminBacklog> {
    const result = await this.db.execute({
      sql: `
        select
          b.*,
          a.label as account_label
        from notion_backlogs b
        join notion_accounts a on a.id = b.notion_account_id
        where b.id = ?
        limit 1
      `,
      args: [id],
    });

    const row = result.rows[0] as RowRecord | undefined;
    if (!row) {
      throw new RegistryError(404, "backlog not found");
    }

    return adminBacklogFromRow(row);
  }

  private async assertAccountExists(id: string): Promise<void> {
    const account = await this.getAccountRow(id);
    if (!account) {
      throw new RegistryError(400, "selected account does not exist");
    }
  }

  private async resolveBacklogIdentity(
    notionAccountId: string,
    notionDataSourceId: string
  ): Promise<{ label: string }> {
    const account = await this.getAccountRow(notionAccountId);
    if (!account) {
      throw new RegistryError(400, "selected account does not exist");
    }

    const token = decryptSecret(this.env.appEncryptionKey, account.tokenCiphertext);
    let response: Record<string, unknown>;
    try {
      response = await this.requestNotion(
        token,
        account.notionVersion,
        `/data_sources/${encodeURIComponent(notionDataSourceId)}`
      );
    } catch (error) {
      throw new RegistryError(
        400,
        `Notion cannot access this data source. Share it with the selected Notion integration, then try again. Notion said: ${sanitizeMessage(error)}`
      );
    }
    const label = dataSourceTitleFromResponse(response);

    if (!label) {
      throw new RegistryError(400, "Notion data source is missing a title");
    }

    return { label };
  }

  private async setAccountValidation(id: string, ok: boolean, message: string, workspaceName?: string | null): Promise<void> {
    const timestamp = nowIso();
    if (workspaceName !== undefined) {
      await this.db.execute({
        sql: `
          update notion_accounts
          set workspace_name = ?, last_validated_at = ?, last_validation_ok = ?, last_validation_message = ?, updated_at = ?
          where id = ?
        `,
        args: [workspaceName, timestamp, ok ? 1 : 0, message, timestamp, id],
      });
      return;
    }

    await this.db.execute({
      sql: `
        update notion_accounts
        set last_validated_at = ?, last_validation_ok = ?, last_validation_message = ?, updated_at = ?
        where id = ?
      `,
      args: [timestamp, ok ? 1 : 0, message, timestamp, id],
    });
  }

  private async setBacklogValidation(id: string, ok: boolean, message: string): Promise<void> {
    await this.db.execute({
      sql: `
        update notion_backlogs
        set last_validated_at = ?, last_validation_ok = ?, last_validation_message = ?, updated_at = ?
        where id = ?
      `,
      args: [nowIso(), ok ? 1 : 0, message, nowIso(), id],
    });
  }

  private async requestNotion(token: string, notionVersion: string, path: string): Promise<Record<string, unknown>> {
    const response = await fetch(`https://api.notion.com/v1${path}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "Notion-Version": notionVersion,
      },
    });

    const text = await response.text();
    let data: unknown = null;

    if (text) {
      try {
        data = JSON.parse(text) as unknown;
      } catch {
        data = { message: text };
      }
    }

    if (!response.ok) {
      const message =
        data && typeof data === "object" && "message" in data && typeof data.message === "string"
          ? data.message
          : `Notion request failed with status ${response.status}`;
      throw new Error(message);
    }

    return (data as Record<string, unknown>) ?? {};
  }
}
