import { useEffect, useState } from "react";

const searchDelay = 250;

/** Typed text once it has stopped changing for a moment, so a search runs once per pause, not per key. */
export function useSettled(text: string, active = true) {
  const [settled, setSettled] = useState(text);
  useEffect(() => {
    if (text === settled || !active) return;
    const timer = setTimeout(() => setSettled(text), searchDelay);
    return () => clearTimeout(timer);
  }, [text, settled, active]);
  return settled;
}
