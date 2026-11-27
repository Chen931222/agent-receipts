/**
 * The ingest token: a random secret the hook sends with every receipt.
 *
 * Stored with Forge KVS secret storage, which is encrypted and never returned by queries.
 * An admin creates or replaces it on the setup page; it is shown once, at creation.
 */

import { kvs } from "@forge/kvs";
import { randomBytes } from "node:crypto";

const KEY = "ingest-token";

export async function getToken() {
  const v = await kvs.getSecret(KEY);
  return typeof v === "string" && v ? v : null;
}

/** Creates a new token, replacing the old one (old hooks stop working). Returns it once. */
export async function rotateToken() {
  const token = randomBytes(32).toString("base64url");
  await kvs.setSecret(KEY, token);
  return token;
}
