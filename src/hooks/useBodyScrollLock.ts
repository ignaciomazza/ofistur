"use client";

import { useEffect } from "react";

/** Lock page scrolling only while the overlay is visible at its breakpoint. */
export function useBodyScrollLock(locked: boolean, mediaQuery: string) {
  useEffect(() => {
    if (!locked) return;

    const media = window.matchMedia(mediaQuery);
    const body = document.body;
    let previousOverflow: string | null = null;

    const unlock = () => {
      if (previousOverflow === null) return;
      body.style.overflow = previousOverflow;
      previousOverflow = null;
    };
    const sync = () => {
      if (!media.matches) {
        unlock();
      } else if (previousOverflow === null) {
        previousOverflow = body.style.overflow;
        body.style.overflow = "hidden";
      }
    };

    sync();
    media.addEventListener("change", sync);
    return () => {
      media.removeEventListener("change", sync);
      unlock();
    };
  }, [locked, mediaQuery]);
}
