import type { BbPluginApi } from "@get-bb/plugin-sdk";

export type Kv = BbPluginApi["storage"]["kv"];

/** Entries by the part of their key after the prefix. A concurrent delete may leave a listed key empty. */
export async function readEntries<T>(store: Kv, prefix: string, listed?: readonly string[]) {
  const found = new Map<string, T>();
  const keys = listed ?? (await store.list(prefix));
  for (const key of keys) {
    const value = await store.get<T>(key);
    if (value !== undefined) found.set(key.slice(prefix.length), value);
  }
  return found;
}
