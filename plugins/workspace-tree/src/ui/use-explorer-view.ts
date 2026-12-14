import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { views, loadView, saveView, onReveal, reveal } from "./state";

// A tab may unmount before the debounced storage write runs.
export function useExplorerView(id: string) {
  const [view, set] = useState(() => loadView(id));
  const [top, setTop] = useState(view.scroll);
  const scroll = useRef(view.scroll);
  useLayoutEffect(() => {
    views.set(id, view);
    const persist = () => saveView(id, { ...view, scroll: scroll.current });
    window.addEventListener("pagehide", persist);
    return () => {
      window.removeEventListener("pagehide", persist);
      views.set(id, { ...view, scroll: scroll.current });
    };
  }, [id, view]);
  useLayoutEffect(
    () => () => {
      const last = views.get(id);
      if (last) saveView(id, { ...last, scroll: scroll.current });
    },
    [id],
  );
  useEffect(() => onReveal(id, (path) => set((current) => reveal(current, path))), [id]);
  useEffect(() => {
    const timer = setTimeout(() => saveView(id, { ...view, scroll: scroll.current }), 200);
    return () => clearTimeout(timer);
  }, [view, id, top]);
  return { view, set, top, setTop, scroll };
}
