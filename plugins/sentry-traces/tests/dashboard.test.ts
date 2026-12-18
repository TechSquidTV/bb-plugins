import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { DASHBOARD_PROMPT } from "../src/dashboard";
import { openDashboardChat, readDashboardsUrl } from "../src/ui/dashboard";
import { asPlugin, disposeHosts, setup } from "./host";

afterEach(disposeHosts);

const asClient = { experimental_caller: { kind: "client" as const } };

describe("dashboard tip", () => {
  it("stays hidden until a turn reached Sentry, then shows until dismissed", async () => {
    const { harness, history, emit } = await setup();
    const tip = () => harness.behavior.callRpc("dashboard.tip", {}, asClient);
    expect(await tip()).toEqual({ show: false });

    history.turn();
    await emit("thread.idle");
    expect(await tip()).toEqual({ show: true });

    expect(await harness.behavior.callRpc("dashboard.dismissTip", {}, asClient)).toEqual({ show: false });
    expect(await tip()).toEqual({ show: false });
  });

  it("answers bb's UI only, and is not offered to other plugins", async () => {
    const { harness } = await setup();
    await expect(harness.behavior.callRpc("dashboard.tip", {}, asPlugin("other"))).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(harness.behavior.callRpc("dashboard.dismissTip", {}, asPlugin("other"))).rejects.toMatchObject({
      code: "forbidden",
    });
    const published = harness.inspection.registrations.experimental_publishedRpcMethods.map((m) => m.method);
    expect(published).not.toContain("dashboard.tip");
  });
});

describe("dashboard offer", () => {
  it("opens the new-thread screen with the prompt, in place of a draft", () => {
    const toCompose = vi.fn();
    openDashboardChat({ toCompose });
    expect(toCompose).toHaveBeenCalledWith({
      initialPrompt: DASHBOARD_PROMPT,
      experimental_replacePrompt: true,
      focusPrompt: true,
    });
    expect(DASHBOARD_PROMPT).toContain("sentry-dashboard skill");
  });

  it("links to the organization's dashboards only when the setting names one", () => {
    expect(readDashboardsUrl("acme")).toBe("https://acme.sentry.io/dashboards/");
    expect(readDashboardsUrl("https://sentry.example.com/organizations/acme/issues/")).toBe(
      "https://sentry.example.com/organizations/acme/dashboards/",
    );
    expect(readDashboardsUrl("")).toBeNull();
    expect(readDashboardsUrl(undefined)).toBeNull();
  });
});
