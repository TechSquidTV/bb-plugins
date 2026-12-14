import { useSdk, type ComposerDraftSnapshot, type ComposerMention, type useComposer } from "@get-bb/plugin-sdk/app";
import { searchOptions as search } from "../bb";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useRef, useState, type RefObject } from "react";
import { editEnd, useComposerOptions } from "../shared/composer-options";
import { queries } from "../data/queries";

type Target = { draft: ComposerDraftSnapshot; start: number; end: number; trigger: "/" | "$"; query: string };
// The embedded composer exposes draft changes, not a DOM caret. Only complete the token just edited.
export function commandTarget(previous: string, draft: ComposerDraftSnapshot): Target | null {
  const { text, mentions } = draft;
  if (text === previous) return null;
  const end = editEnd(previous, text);
  const match = /(?:^|\s)([/$])([\w:.-]*)$/u.exec(text.slice(0, end));
  const trigger = match?.[1],
    query = match?.[2] ?? "";
  if (trigger !== "/" && trigger !== "$") return null;
  const start = end - query.length - 1;
  if (mentions.some((m) => m.from < end && m.to > start)) return null;
  return { draft, start, end, trigger, query };
}
type Command = Awaited<ReturnType<ReturnType<typeof useSdk>["projects"]["commands"]>>["commands"][number];
export function completeCommand(
  { draft, start, end, trigger }: Target,
  { name, origin, argumentHint, source }: Command,
) {
  const label = trigger + name;
  const mention: ComposerMention = {
    kind: "command",
    from: start,
    to: start + label.length,
    trigger,
    label,
    name,
    origin,
    source,
    argumentHint,
  };
  const replacement = label + (/^\s/.test(draft.text.slice(end)) ? "" : " ");
  const delta = replacement.length - (end - start);
  return {
    text: draft.text.slice(0, start) + replacement + draft.text.slice(end),
    mentions: [
      ...draft.mentions.filter((m) => m.to <= start),
      mention,
      ...draft.mentions.filter((m) => m.from >= end).map((m) => ({ ...m, from: m.from + delta, to: m.to + delta })),
    ],
  };
}
export function useCommands(
  projectId: string | null,
  provider: string,
  handle: RefObject<ReturnType<typeof useComposer> | null>,
  initial: string,
  hostId: string | undefined,
) {
  const sdk = useSdk();
  const before = useRef(initial);
  const [target, set] = useState<Target | null>(null);
  const query = useQuery(
    {
      queryKey: ["commands", projectId, provider, hostId],
      staleTime: 30000,
      enabled: !!projectId && !!target && !!provider,
      queryFn: ({ signal }) =>
        projectId ? sdk.projects.commands({ projectId, provider, signal, ...(hostId && { hostId }) }) : null,
    },
    queries,
  );
  const items = target
    ? search({
        options: (query.data?.commands ?? []).filter((c) => target.trigger === "/" || c.source === "skill"),
        query: target.query,
        getLabel: (c) => c.name,
      })
    : [];
  const options = useComposerOptions({
    open: !!target,
    label: "Commands and skills",
    items,
    pending: query.isFetching,
    dismiss: () => set(null),
    insert(command) {
      if (target)
        handle.current?.replace((current) =>
          current.text === target.draft.text ? completeCommand({ ...target, draft: current }, command) : current,
        );
    },
    itemKey: (item, i) => item.name + i,
    render: (item) => (
      <span className="trg-picker-text">
        {target?.trigger}
        {item.name}
        <span className="trg-picker-note">{item.description}</span>
      </span>
    ),
  });
  const { reset } = options;
  return {
    ...options,
    update: useCallback(
      (draft: ComposerDraftSnapshot) => {
        set(commandTarget(before.current, draft));
        before.current = draft.text;
        reset();
      },
      [reset],
    ),
  };
}
