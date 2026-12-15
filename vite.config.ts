import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { defineConfig } from "vite-plus";
import collection from "./.bb/plugins.json" with { type: "json" };

export default defineConfig({
  fmt: {
    printWidth: 120,
    ignorePatterns: [
      "plugins/workspace-tree/{material,seti}/**",
      "plugins/sentry-traces/src/core/model-namespaces.ts",
      "**/dist/**",
      "**/docs/**",
      "**/*.md",
      "**/*lock.yaml",
      "**/*lock.json",
      "**/*.lock",
    ],
  },
  lint: {
    options: { typeAware: true },
    plugins: ["unicorn", "oxc", "typescript", "import"],
    ignorePatterns: ["**/dist/**"],
    rules: {
      "no-console": "warn",
      "unicorn/throw-new-error": "error",
      "unicorn/filename-case": ["error", { case: "kebabCase" }],
      "import/extensions": ["error", "never", { css: "always", json: "always" }],
      "typescript/no-explicit-any": "error",
      "typescript/no-floating-promises": "error",
      "typescript/no-misused-promises": "error",
      "typescript/await-thenable": "error",
      "typescript/no-unsafe-class-instance-assignment": "error",
      "typescript/no-unsafe-declaration-merging": "error",
      "typescript/no-unsafe-enum-assignment": "error",
      "typescript/no-unsafe-enum-comparison": "error",
      "typescript/no-unsafe-function-type": "error",
      "typescript/no-unsafe-unary-minus": "error",
      "typescript/no-unsafe-argument": "error",
      "typescript/no-unsafe-assignment": "error",
      "typescript/no-unsafe-call": "error",
      "typescript/no-unsafe-member-access": "error",
      "typescript/no-unsafe-return": "error",
      "typescript/no-unsafe-type-assertion": "error",
      "typescript/no-unnecessary-type-assertion": "error",
      "typescript/switch-exhaustiveness-check": "error",
      "typescript/restrict-template-expressions": "error",
    },
    // Node runs shipped examples and scripts directly, which needs the real extension.
    overrides: [{ files: ["**/examples/**", "**/scripts/**"], rules: { "import/extensions": "off" } }],
  },
  test: {
    projects: [
      { test: { name: "workspace", include: ["workspace.test.ts", "packages/*/tests/**/*.test.{ts,tsx}"] } },
      ...collection.plugins.map(({ source }) => ({
        root: source,
        test: {
          name: source.slice(2),
          include: ["tests/**/*.test.{ts,tsx}"],
          setupFiles: existsSync(resolve(source, "tests/setup.ts")) ? ["./tests/setup.ts"] : [],
          // Shared CI runners run the storage-heavy tests several times slower than a workstation.
          testTimeout: 20_000,
          globalSetup: createRequire(resolve(source, "package.json")).resolve(
            "@get-bb/plugin-sdk/testing/vitest-global-setup",
          ),
        },
      })),
    ],
  },
});
