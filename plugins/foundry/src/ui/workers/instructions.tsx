import { useComposer, type ComposerMention, type FollowUpRequest } from "@get-bb/plugin-sdk/app";
import { Composer } from "../bb";
import { useState, useEffect, useRef, type RefObject } from "react";
import { useCommands } from "./commands";
import type { Definition } from "../../factory/contract";
import "./workers.css";

export function draftMentions({ mentions = [] }: Definition): ComposerMention[] {
  return mentions.map(({ start: from, end: to, resource }) => {
    if (resource.kind === "plugin") {
      const { itemId, ...rest } = resource;
      const i = itemId.indexOf(":");
      return { ...rest, icon: rest.icon ?? null, from, to, provider: itemId.slice(0, i), id: itemId.slice(i + 1) };
    }
    if (resource.kind === "thread") {
      const { projectId, ...rest } = resource;
      return { ...rest, from, to, ...(projectId && { projectId }) };
    }
    return { ...resource, from, to };
  });
}

export function submittedInstructions({ input, sendAt, pluginSubmission }: FollowUpRequest) {
  const [part] = input;
  if (input.length !== 1 || part?.type !== "text" || sendAt !== undefined || pluginSubmission)
    throw new Error("Use text and reusable mentions only. Attachments and scheduled sends cannot be saved.");
  const instructions = part.text.trim();
  const offset = part.text.length - part.text.trimStart().length;
  return {
    instructions,
    ...(part.mentions.length && {
      mentions: part.mentions.map(({ start, end, resource }) => ({
        start: start - offset,
        end: end - offset,
        resource,
      })),
    }),
  };
}

type Editor = ReturnType<typeof useComposer>;
type Props = { initial: Definition; handle: RefObject<Editor | null>; dirty: () => void };
// The destination slot is bound to this editor, even when a separate chat is focused.
function Draft({ initial, handle, dirty, update }: Props & { update: ReturnType<typeof useCommands>["update"] }) {
  const editor = useComposer();
  const seed = useRef(initial);
  const ready = useRef(false);
  const { draft } = editor;
  useEffect(() => {
    if (editor.scope.kind !== "threads") return;
    handle.current = editor;
    let mounted = true;
    queueMicrotask(() => {
      if (mounted) {
        editor.replace({ text: seed.current.instructions, mentions: draftMentions(seed.current), attachments: [] });
        ready.current = true;
      }
    });
    return () => {
      ready.current = false;
      mounted = false;
      handle.current = null;
    };
  }, [editor, handle]);
  useEffect(() => {
    if (!ready.current) return;
    update(draft);
    if (
      draft.text !== seed.current.instructions ||
      draft.attachments.length ||
      draft.mentions.length !== (seed.current.mentions?.length ?? 0)
    )
      dirty();
  }, [draft, dirty, update]);
  return null;
}
export function Instructions({
  initial,
  projectId,
  providerId,
  hostId,
  handle,
  dirty,
  onSubmit,
}: Props & {
  projectId: string | null;
  providerId: string;
  hostId: string | undefined;
  onSubmit: (value: FollowUpRequest) => Promise<void>;
}) {
  const commands = useCommands(projectId, providerId, handle, initial.instructions, hostId);
  const [key] = useState(() => crypto.randomUUID());
  return (
    <div
      className="fd-instructions-field"
      role="group"
      aria-label="Instructions"
      onKeyDownCapture={commands.keyDown}
      onBlur={commands.close}
    >
      <strong>Instructions</strong>
      <div className="fd-instructions">
        <Composer
          threadIds={[]}
          projectId={projectId}
          providerId={providerId || null}
          environmentId={null}
          draftKey={key}
          placeholder={
            projectId ? "Write instructions. @ to mention, / for commands" : "Write instructions for any project"
          }
          destination={<Draft initial={initial} handle={handle} dirty={dirty} update={commands.update} />}
          submitLabel="Save worker"
          onSubmit={onSubmit}
        />
        {commands.menu}
      </div>
      <p className="trg-muted">Enter saves the worker. Shift+Enter adds a line. Saving never starts a run.</p>
    </div>
  );
}
