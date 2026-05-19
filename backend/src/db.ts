import { createClient, type Client } from "@libsql/client";
import { loadEnv } from "./env";

let client: Client | null = null;

export function getDb(): Client {
  if (!client) {
    const env = loadEnv();
    client = createClient({
      url: env.tursoDatabaseUrl,
      authToken: env.tursoAuthToken,
    });
  }

  return client;
}
