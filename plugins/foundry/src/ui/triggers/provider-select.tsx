import { ProviderIcon, useProviders } from "../bb";
import type { ComponentProps } from "react";
import { Picker, type Choice } from "../shared/picker";

type ProviderInfo = ReturnType<typeof useProviders>["providers"][number];
type ProviderArt = ComponentProps<typeof ProviderIcon>["provider"];
// Pass only the artwork fields the host icon reads.
function art({ id, logoUrl, icon, strings }: ProviderInfo): ProviderArt {
  return { id, logoUrl, ...(icon && { icon }), ...(strings?.iconTint && { strings: { iconTint: strings.iconTint } }) };
}
function ProviderGlyph({ provider }: { provider: ProviderArt }) {
  return <ProviderIcon providerKind="agent" provider={provider} className="trg-icon" aria-hidden />;
}

export function ProviderSelect({
  id,
  value,
  onChange,
  invalid,
  disabled,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  invalid?: boolean;
  disabled?: boolean;
}) {
  const { status, providers } = useProviders();
  const choices: Choice[] = [
    { value: "", label: "Any provider" },
    ...providers.map((provider) => ({
      value: provider.id,
      label: provider.displayName,
      aliases: [provider.id],
      icon: <ProviderGlyph provider={art(provider)} />,
      note: provider.available ? provider.id : `${provider.id} (unavailable)`,
    })),
  ];
  // Keep a saved ID the host no longer lists so editing never drops it.
  if (value && !providers.some((provider) => provider.id === value))
    choices.push({
      value,
      label: value,
      icon: <ProviderGlyph provider={{ id: value }} />,
      note: status === "ready" ? "Not installed" : "Saved ID",
    });
  return (
    <Picker
      id={id}
      listLabel="Providers"
      choices={choices}
      value={value}
      onChange={onChange}
      invalid={invalid}
      disabled={disabled}
      placeholder="Any provider"
      status={
        status === "loading"
          ? "Loading providers…"
          : status === "error"
            ? "Could not load providers. Type an exact provider ID."
            : undefined
      }
      custom={(query) =>
        query.length <= 256 ? { value: query, label: `Use “${query}”`, note: "Custom provider ID" } : null
      }
    />
  );
}

export function ProviderName({ id }: { id: string }) {
  const { providers } = useProviders();
  if (!id) return <span className="trg-provider-name">Any provider</span>;
  const provider = providers.find((candidate) => candidate.id === id);
  return (
    <span className="trg-provider-name" title={id}>
      <ProviderGlyph provider={provider ? art(provider) : { id }} />
      {provider?.displayName ?? id}
    </span>
  );
}
