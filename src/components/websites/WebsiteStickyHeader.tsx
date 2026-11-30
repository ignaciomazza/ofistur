"use client";

import React, { useEffect, useRef } from "react";
import styles from "./WebsiteRenderer.module.css";

export function WebsiteStickyHeader({
  children,
}: {
  children: React.ReactNode;
}) {
  const header = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = header.current;
    const viewport = element?.closest<HTMLElement>("[data-website-viewport]");
    if (!element || !viewport) return;
    const measure = () => {
      viewport.style.setProperty(
        "--website-header-height",
        `${element.getBoundingClientRect().height}px`,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);

    // A direct URL may jump before hydration knows the actual header height.
    let anchor = "";
    try {
      anchor = decodeURIComponent(window.location.hash.slice(1));
    } catch {
      // A malformed fragment has no matching destination.
    }
    if (anchor)
      Array.from(viewport.querySelectorAll<HTMLElement>("[id]"))
        .find((target) => target.id === anchor)
        ?.scrollIntoView({ block: "start" });

    return () => {
      observer.disconnect();
      viewport.style.removeProperty("--website-header-height");
    };
  }, []);

  return (
    <div
      ref={header}
      className={styles.stickyHeader}
      data-website-sticky-header=""
    >
      {children}
    </div>
  );
}
