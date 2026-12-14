import { repositoryName } from "./core/schema";

const hosts = new Set(["github.com", "www.github.com"]);
const protocols = new Set(["https:", "http:", "ssh:", "git:", "git+ssh:", "ssh+git:"]);
// scp-like syntax: [user@]github.com:owner/repo[.git]
const scp = /^(?:[^@/\s]+@)?([^:/\s]+):([^\s]+)$/;

/**
 * Reduces a git remote to `owner/repo` when it points at github.com.
 * User information is stripped. Other hosts, nonstandard ports, queries
 * and local paths yield nothing. The raw input is never echoed.
 */
export function githubRepository(remote: string | null | undefined): string | null {
  if (!remote || remote.length > 2048) return null;
  const text = remote.trim();
  let host: string;
  let path: string;
  const short = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? null : scp.exec(text);
  if (short) {
    host = short[1] ?? "";
    path = short[2] ?? "";
  } else {
    let url: URL;
    try {
      url = new URL(text);
    } catch {
      return null;
    }
    if (!protocols.has(url.protocol) || url.port || url.search || url.hash) return null;
    host = url.hostname;
    path = url.pathname;
  }
  if (!hosts.has(host.toLowerCase())) return null;
  const segments = path
    .replace(/^\/+/, "")
    .replace(/\/+$/, "")
    .replace(/\.git$/i, "")
    .split("/");
  if (segments.length !== 2) return null;
  const parsed = repositoryName.safeParse(segments.join("/"));
  return parsed.success ? parsed.data : null;
}
