import type { RenderSlotOptions } from "@get-bb/plugin-sdk/testing/app";
type Providers = NonNullable<RenderSlotOptions["providers"]>;
type ProviderInfo = NonNullable<Providers["providers"]>[number];
export const provider = (id: string, displayName: string, available = true): ProviderInfo => ({
  id,
  displayName,
  available,
  pluginId: id,
  logoUrl: null,
  composerActions: [],
  completedTurnDisplay: "flat",
  maintenance: { health: false, installation: false, usage: false },
  capabilities: {
    modelCatalogScope: "host",
    permissionModes: ["auto"],
    supportsFork: false,
    supportsNativeUserQuestion: false,
    supportsServiceTier: false,
    supportsSessionRewind: false,
    supportsThreadArchive: false,
    supportsThreadRename: false,
  },
});
