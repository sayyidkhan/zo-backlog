export type NotionPropertyNames = {
  title: string;
  group: string;
  description: string;
  additionalRemarks: string;
  status: string;
  priority: string;
};

export type NotionStatusNames = {
  todo: string;
  doing: string;
  blocked: string;
  done: string;
};

export type NotionPriorityNames = {
  1: string;
  2: string;
  3: string;
  4: string;
};

export type NotionDefaults = {
  notionVersion: string;
  notionProperties: NotionPropertyNames;
  notionStatusNames: NotionStatusNames;
  notionPriorityNames: NotionPriorityNames;
};

export type BacklogConfig = {
  key: string;
  label: string;
  notionToken: string;
  notionDataSourceId: string;
  notionVersion: string;
  notionProperties: NotionPropertyNames;
  notionStatusNames: NotionStatusNames;
  notionPriorityNames: NotionPriorityNames;
};

export type AppEnv = {
  port: number;
  appBasePath: string;
  tursoDatabaseUrl: string;
  tursoAuthToken: string;
  appEncryptionKey: string;
  mcpToken: string | null;
  notionDefaults: NotionDefaults;
  legacyBacklogs: BacklogConfig[];
  legacyDefaultBacklogKey: string | null;
};

function read(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

function required(name: string, fallbackName?: string): string {
  const value = read(name) ?? (fallbackName ? read(fallbackName) : undefined);
  if (!value) {
    if (fallbackName) {
      throw new Error(`Missing required environment variable: ${name} (or fallback ${fallbackName})`);
    }
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export function normalizeBacklogKey(value: string): string {
  const key = value.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]*$/.test(key)) {
    throw new Error(
      `Invalid backlog key: ${value}. Use lowercase letters, numbers, underscores, or hyphens.`
    );
  }
  return key;
}

export function defaultLabelForBacklog(key: string): string {
  return key
    .split(/[_-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function uniqueBacklogKeys(value: string): string[] {
  const keys = value
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map(normalizeBacklogKey);

  if (!keys.length) {
    throw new Error("BACKLOG_KEYS must contain at least one backlog key.");
  }

  const seen = new Set<string>();
  for (const key of keys) {
    if (seen.has(key)) {
      throw new Error(`Duplicate backlog key in BACKLOG_KEYS: ${key}`);
    }
    seen.add(key);
  }

  return keys;
}

function envPrefixForBacklog(key: string): string {
  return `BACKLOG_${key.replace(/[^a-z0-9]/g, "_").toUpperCase()}`;
}

function parsePort(): number {
  const portValue = process.env.PORT?.trim() ?? "3000";
  const port = Number(portValue);
  if (!Number.isInteger(port) || port <= 0) {
    throw new Error(`Invalid PORT value: ${portValue}`);
  }
  return port;
}

function normalizeBasePath(value: string | undefined): string {
  const raw = value?.trim();
  if (!raw || raw === "/") {
    return "";
  }

  const withLeadingSlash = raw.startsWith("/") ? raw : `/${raw}`;
  const withoutTrailingSlash = withLeadingSlash.replace(/\/+$/, "");
  if (!/^\/[A-Za-z0-9/_-]+$/.test(withoutTrailingSlash)) {
    throw new Error(
      `Invalid APP_BASE_PATH value: ${value}. Use a slash-prefixed path like /backlog or leave it empty.`
    );
  }

  return withoutTrailingSlash;
}

function loadNotionDefaults(): NotionDefaults {
  return {
    notionVersion: read("NOTION_VERSION") ?? "2026-03-11",
    notionProperties: {
      title: read("NOTION_PROPERTY_TITLE") ?? "Name",
      group: read("NOTION_PROPERTY_GROUP") ?? "Group",
      description: read("NOTION_PROPERTY_DESCRIPTION") ?? "Description",
      additionalRemarks: read("NOTION_PROPERTY_ADDITIONAL_REMARKS") ?? "Additional Remarks",
      status: read("NOTION_PROPERTY_STATUS") ?? "Status",
      priority: read("NOTION_PROPERTY_PRIORITY") ?? "Priority",
    },
    notionStatusNames: {
      todo: read("NOTION_STATUS_TODO") ?? "Todo",
      doing: read("NOTION_STATUS_DOING") ?? "Doing",
      blocked: read("NOTION_STATUS_BLOCKED") ?? "Blocked",
      done: read("NOTION_STATUS_DONE") ?? "Done",
    },
    notionPriorityNames: {
      1: read("NOTION_PRIORITY_1") ?? "1",
      2: read("NOTION_PRIORITY_2") ?? "2",
      3: read("NOTION_PRIORITY_3") ?? "3",
      4: read("NOTION_PRIORITY_4") ?? "4",
    },
  };
}

function loadBacklogConfig(key: string, defaults: NotionDefaults): BacklogConfig {
  const prefix = envPrefixForBacklog(key);

  return {
    key,
    label: read(`${prefix}_LABEL`) ?? defaultLabelForBacklog(key),
    notionToken: required(`${prefix}_NOTION_TOKEN`, "NOTION_TOKEN"),
    notionDataSourceId: required(`${prefix}_DATA_SOURCE_ID`, "NOTION_DATA_SOURCE_ID"),
    notionVersion: read(`${prefix}_NOTION_VERSION`) ?? defaults.notionVersion,
    notionProperties: {
      title: read(`${prefix}_PROPERTY_TITLE`) ?? defaults.notionProperties.title,
      group: read(`${prefix}_PROPERTY_GROUP`) ?? defaults.notionProperties.group,
      description: read(`${prefix}_PROPERTY_DESCRIPTION`) ?? defaults.notionProperties.description,
      additionalRemarks:
        read(`${prefix}_PROPERTY_ADDITIONAL_REMARKS`) ?? defaults.notionProperties.additionalRemarks,
      status: read(`${prefix}_PROPERTY_STATUS`) ?? defaults.notionProperties.status,
      priority: read(`${prefix}_PROPERTY_PRIORITY`) ?? defaults.notionProperties.priority,
    },
    notionStatusNames: {
      todo: read(`${prefix}_STATUS_TODO`) ?? defaults.notionStatusNames.todo,
      doing: read(`${prefix}_STATUS_DOING`) ?? defaults.notionStatusNames.doing,
      blocked: read(`${prefix}_STATUS_BLOCKED`) ?? defaults.notionStatusNames.blocked,
      done: read(`${prefix}_STATUS_DONE`) ?? defaults.notionStatusNames.done,
    },
    notionPriorityNames: {
      1: read(`${prefix}_PRIORITY_1`) ?? defaults.notionPriorityNames[1],
      2: read(`${prefix}_PRIORITY_2`) ?? defaults.notionPriorityNames[2],
      3: read(`${prefix}_PRIORITY_3`) ?? defaults.notionPriorityNames[3],
      4: read(`${prefix}_PRIORITY_4`) ?? defaults.notionPriorityNames[4],
    },
  };
}

function loadLegacyBacklog(defaults: NotionDefaults): BacklogConfig {
  return {
    key: "default",
    label: read("BACKLOG_DEFAULT_LABEL") ?? "Default backlog",
    notionToken: required("NOTION_TOKEN"),
    notionDataSourceId: required("NOTION_DATA_SOURCE_ID"),
    notionVersion: defaults.notionVersion,
    notionProperties: defaults.notionProperties,
    notionStatusNames: defaults.notionStatusNames,
    notionPriorityNames: defaults.notionPriorityNames,
  };
}

function hasLegacyBootstrapInput(): boolean {
  return Boolean(read("BACKLOG_KEYS") || read("NOTION_TOKEN") || read("NOTION_DATA_SOURCE_ID"));
}

function loadLegacyBootstrap(defaults: NotionDefaults): {
  backlogs: BacklogConfig[];
  defaultBacklogKey: string | null;
} {
  if (!hasLegacyBootstrapInput()) {
    return { backlogs: [], defaultBacklogKey: null };
  }

  const backlogKeysValue = read("BACKLOG_KEYS");
  const backlogs = backlogKeysValue
    ? uniqueBacklogKeys(backlogKeysValue).map((key) => loadBacklogConfig(key, defaults))
    : [loadLegacyBacklog(defaults)];

  const requestedDefault = read("BACKLOG_DEFAULT_KEY");
  const defaultBacklogKey = requestedDefault ? normalizeBacklogKey(requestedDefault) : backlogs[0]?.key ?? null;

  if (defaultBacklogKey && !backlogs.some((backlog) => backlog.key === defaultBacklogKey)) {
    throw new Error(`BACKLOG_DEFAULT_KEY does not match a configured backlog: ${defaultBacklogKey}`);
  }

  return {
    backlogs,
    defaultBacklogKey,
  };
}

export function loadEnv(): AppEnv {
  const notionDefaults = loadNotionDefaults();
  const legacyBootstrap = loadLegacyBootstrap(notionDefaults);

  return {
    port: parsePort(),
    appBasePath: normalizeBasePath(read("APP_BASE_PATH")),
    tursoDatabaseUrl: required("TURSO_DATABASE_URL"),
    tursoAuthToken: required("TURSO_AUTH_TOKEN"),
    appEncryptionKey: required("APP_ENCRYPTION_KEY"),
    mcpToken: read("BACKLOG_MCP_TOKEN") ?? null,
    notionDefaults,
    legacyBacklogs: legacyBootstrap.backlogs,
    legacyDefaultBacklogKey: legacyBootstrap.defaultBacklogKey,
  };
}
