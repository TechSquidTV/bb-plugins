import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { createHash } from "node:crypto";
import { posix, win32 } from "node:path";
import { requireProject } from "../project";
import { TriggerError } from "../core/errors";
import { factoryFileCount, fileLimit, files, type Files } from "./contract";

/** A transfer always targets the default project source, never the server's process directory. */
export async function repository(bb: BbPluginApi, projectId: string) {
  const project = await requireProject(bb, projectId);
  const source = project.sources.find((s) => s.projectId === projectId && s.isDefault);
  if (!source) throw new TriggerError("unsupported_factory");
  const { hostId, path: rootPath } = source;
  const paths = win32.isAbsolute(rootPath) && !posix.isAbsolute(rootPath) ? win32 : posix;
  const dir = paths.join(rootPath, ".foundry");
  const location = (relative: string) => {
    if (
      !/^(factory\.yaml|workers\/[a-z][a-z0-9-]*\/worker\.md|automations\/[a-z][a-z0-9-]*\/automation\.md)$/.test(
        relative,
      )
    )
      throw new TriggerError("unsupported_factory");
    return { hostId, rootPath, path: paths.join(dir, relative) };
  };
  return {
    target(this: void, relative: string) {
      return { hostId, path: location(relative).path };
    },
    location: `${dir} on ${hostId}`,
    source: hostId + " · " + dir,
    async writeWorker(key: string, content: string, prior?: string) {
      await bb.sdk.files.write({
        ...location(key),
        content,
        createParents: true,
        expectedSha256: prior === undefined ? null : createHash("sha256").update(prior).digest("hex"),
      });
    },
    async read() {
      const listing = await bb.sdk.files.list({ hostId, path: dir, limit: factoryFileCount, includeHidden: true });
      if (listing.truncated) throw new TriggerError("unsupported_factory");
      const tree: Files = {};
      for (const file of listing.files) {
        const key = (paths.isAbsolute(file.path) ? paths.relative(dir, file.path) : file.path)
          .split(paths.sep)
          .join("/");
        const data = await bb.sdk.files.read(location(key));
        if (data.contentEncoding !== "utf8" || data.sizeBytes > fileLimit)
          throw new TriggerError("unsupported_factory");
        tree[key] = data.content;
      }
      return files.parse(tree);
    },
    async write(tree: Files) {
      // Create a new root only. Never replace a dirty file, even after a partial transfer.
      if (!files.safeParse(tree).success) throw new TriggerError("factory_file_size");
      await bb.sdk.files.mkdir({ hostId, rootPath, path: dir, recursive: false });
      for (const [key, content] of Object.entries(tree).sort(
        ([a], [b]) => Number(a === "factory.yaml") - Number(b === "factory.yaml"),
      ))
        await bb.sdk.files.write({ ...location(key), content, createParents: true, expectedSha256: null });
      return { root: dir, paths: Object.keys(tree) };
    },
  };
}
