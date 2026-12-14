import { experimental_BbHttpError } from "@get-bb/plugin-sdk";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { expect, it, onTestFinished } from "vite-plus/test";
import triggers from "../src/server";
import { githubRepository } from "../src/discovery";
import { managementContract } from "../src/management-contract";
import { projects } from "./fixtures";

it("reduces GitHub remotes to owner and repository", () => {
  for (const remote of [
    "https://github.com/get-bb/example.git",
    "https://github.com/get-bb/example",
    "https://github.com/get-bb/example/",
    "http://www.github.com/get-bb/example.git",
    "git@github.com:get-bb/example.git",
    "github.com:get-bb/example",
    "ssh://git@github.com/get-bb/example.git",
    "git+ssh://git@GitHub.com/get-bb/example.git",
    "  https://x-access-token:SECRET_TOKEN@github.com/get-bb/example.git  ",
  ])
    expect(githubRepository(remote), remote).toBe("get-bb/example");
});

it("returns nothing for other hosts, paths, extra segments and malformed names", () => {
  for (const remote of [
    null,
    undefined,
    "",
    "/Users/someone/private/repo",
    "file:///Users/someone/repo.git",
    "C:/repo",
    "https://gitlab.com/get-bb/example.git",
    "https://github.example.com/get-bb/example.git",
    "https://github.com:8443/get-bb/example.git",
    "https://github.com/get-bb/example/tree/main",
    "https://github.com/get-bb",
    "https://github.com/get-bb/..",
    "https://github.com/-bad/example",
    "https://github.com/get-bb/example?token=SECRET",
    "ftp://github.com/get-bb/example",
    "https://github.com/" + "a".repeat(2048) + "/b",
  ])
    expect(githubRepository(remote), String(remote)).toBeNull();
});

function host(gitRemoteUrl: string | null) {
  const fake = createFakePluginHost({
    pluginId: "foundry",
    sdk: {
      projects: {
        get: async ({ projectId }) => {
          const project = projects.find(({ id }) => id === projectId);
          if (!project)
            throw new experimental_BbHttpError({ status: 404, code: "not_found", message: "No project", body: null });
          return {
            ...project,
            gitRemoteUrl,
            sources: [
              {
                id: "src_1",
                projectId,
                hostId: "host_1",
                type: "local_path" as const,
                path: "/Users/someone/PRIVATE_PATH",
                isDefault: true,
                createdAt: 0,
                updatedAt: 0,
              },
            ],
          };
        },
      },
    },
  });
  onTestFinished(() => fake.harness.lifecycle.dispose());
  triggers(fake.bb);
  return (projectId: string) =>
    fake.harness.behavior.callRpc(
      "discovery.get",
      { projectId },
      {
        experimental_caller: { kind: "client" },
      },
    );
}

it("discovers the selected project's repository without exposing the remote or paths", async () => {
  const discover = host("https://user:SECRET_TOKEN@github.com/get-bb/example.git");
  const result = await discover("proj_demo");
  expect(managementContract["discovery.get"].output.parse(result)).toEqual({ githubRepository: "get-bb/example" });
  const text = JSON.stringify(result);
  expect(text).not.toContain("SECRET_TOKEN");
  expect(text).not.toContain("PRIVATE_PATH");
});

it("reports no repository for a project without a GitHub remote and propagates a missing project", async () => {
  expect(await host(null)("proj_demo")).toEqual({ githubRepository: null });
  expect(await host("git@gitlab.com:get-bb/example.git")("proj_demo")).toEqual({ githubRepository: null });
  await expect(host(null)("proj_missing")).rejects.toMatchObject({ message: "project_not_found" });
});
