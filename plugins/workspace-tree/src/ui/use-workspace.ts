import { useCallback, useState, useRef, useEffect, type Dispatch, type SetStateAction } from "react";
import { useRpc, useRealtime } from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "../server";
import { emptyResult, errorMessage, TREE_CHANGED, watchKey } from "../shared/workspace";
import type { Operation, Scope } from "../shared/contract";
import type { View } from "./state";
import { treeSnapshot, reconcile } from "./tree";

// Pass a memoized `scope`: a new object restarts the read loop.
export function useWorkspace(scope: Scope, expanded: Set<string>, set: Dispatch<SetStateAction<View>>) {
  const rpc = useRpc<typeof rpcContract>();
  const [snapshot, update] = useState(() => treeSnapshot({ ...emptyResult(), hostId: "" }, expanded));
  const [readError, readFailed] = useState("");
  const [loading, load] = useState(true);
  const [tick, refresh] = useState(0);
  const busy = useRef(false);
  const revision = useRef(0);
  const retry = () => refresh((n) => n + 1);

  const invalidate = useRef<() => void>(() => {});
  const key = watchKey(scope);
  useRealtime(TREE_CHANGED, (changed) => {
    if (changed === key) invalidate.current();
  });
  const call = useCallback((operation: Operation) => rpc.call("tree", { scope, operation }), [rpc, scope]);
  useEffect(() => {
    let stale = false,
      timer: ReturnType<typeof setTimeout>;
    let failed = false,
      delay = 2500,
      reading = false,
      pending = false;
    invalidate.current = () => {
      if (reading) {
        pending = true;
        return;
      }
      clearTimeout(timer);
      timer = setTimeout(() => void read(), 30);
    };
    async function read() {
      reading = true;
      pending = false;
      try {
        if (!busy.current) {
          const sequence = revision.current;
          const next = await call({
            kind: "read",
            expanded: [...expanded],
          });
          if (stale || busy.current || sequence !== revision.current) return;
          load(false);
          readFailed("");
          failed = false;
          delay = next.watching ? 40000 : 2500;
          const tree = treeSnapshot(next, expanded);
          update(tree);
          set((v) => (v.expanded === expanded ? reconcile(v, tree.rowsFor(expanded)) : v));
        }
      } catch (err) {
        // A host reload can end the worker during a read. Retry once before
        // reporting it. Mutations are never retried here.
        if (!failed) {
          failed = true;
          delay = 400;
          return;
        }
        delay = 2500;
        if (!stale) {
          readFailed(errorMessage(err));
          load(false);
        }
      } finally {
        reading = false;
        if (!stale) timer = setTimeout(() => void read(), pending ? 30 : delay);
      }
    }
    void read();
    return () => {
      stale = true;
      invalidate.current = () => {};
      clearTimeout(timer);
    };
  }, [call, expanded, tick]);
  return { ...snapshot, loading, readError, retry, call, busy, revision };
}
