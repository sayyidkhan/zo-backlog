export type AppEnv = {
  port: number;
  tursoDatabaseUrl: string;
  tursoAuthToken: string;
};

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export function loadEnv(): AppEnv {
  const portValue = process.env.PORT?.trim() ?? "3000";
  const port = Number(portValue);
  if (!Number.isInteger(port) || port <= 0) {
    throw new Error(`Invalid PORT value: ${portValue}`);
  }

  return {
    port,
    tursoDatabaseUrl: required("TURSO_DATABASE_URL"),
    tursoAuthToken: required("TURSO_AUTH_TOKEN"),
  };
}
