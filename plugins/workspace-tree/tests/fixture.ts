import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function fixture(root: string) {
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=Explorer Test",
        "-c",
        "user.email=test@example.invalid",
        "-c",
        "commit.gpgSign=false",
        "-c",
        "core.hooksPath=/dev/null",
        ...args,
      ],
      { cwd: root, stdio: "pipe" },
    );
  const dir = join(root, "zz-fixture");
  mkdirSync(join(dir, "pkg", "compact", "src"), { recursive: true });
  const write = (path: string, text = path) => writeFileSync(join(dir, path), text);
  git("init", "-b", "main");
  write(".gitignore", "ignored/\n");
  write("conflict.txt", "base");
  write("old name.txt");
  write("pkg/compact/src/file10");
  write("pkg/compact/src/file2");
  write("modified.txt");
  git("add", "zz-fixture");
  const commit = () => git("commit", "-am", "test: fixture");
  commit();
  git("switch", "-c", "other");
  write("conflict.txt", "theirs");
  commit();
  git("switch", "main");
  write("conflict.txt", "ours");
  commit();
  try {
    git("merge", "other");
  } catch {
    if (!git("ls-files", "-u").length) throw new Error("Expected a merge conflict");
  }
  write("modified.txt", "edited");
  write("added.txt");
  git("add", "zz-fixture/added.txt");
  git("mv", "zz-fixture/old name.txt", "zz-fixture/new name.txt");
  write("pkg/compact/src/untracked");
  mkdirSync(join(dir, "ignored"));
  write("ignored/log");
  return git;
}
