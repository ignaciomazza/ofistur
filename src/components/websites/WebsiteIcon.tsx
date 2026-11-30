import React, { type ReactNode } from "react";

const drawings = {
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="m16 16 5 5" />
    </>
  ),
  list: (
    <>
      <path d="M9 5h12M9 12h12M9 19h12" />
      <circle cx="4" cy="5" r="1" />
      <circle cx="4" cy="12" r="1" />
      <circle cx="4" cy="19" r="1" />
    </>
  ),
  calendar: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="3" />
      <path d="M7 3v4m10-4v4M3 11h18m-13 4h2m4 0h2" />
    </>
  ),
  location: (
    <>
      <path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z" />
      <circle cx="12" cy="10" r="2.5" />
    </>
  ),
  star: (
    <path d="m12 3 2.8 5.8 6.4.9-4.6 4.5 1.1 6.3-5.7-3-5.7 3 1.1-6.3-4.6-4.5 6.4-.9L12 3Z" />
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  pause: (
    <>
      <rect x="6" y="4" width="4" height="16" rx="1" />
      <rect x="14" y="4" width="4" height="16" rx="1" />
    </>
  ),
  archive: (
    <>
      <path d="M4 8v13h16V8M9 12h6" />
      <rect x="2" y="3" width="20" height="5" rx="1" />
    </>
  ),
  package: (
    <>
      <path d="m12 3 9 5-9 5-9-5 9-5Zm-9 5v10l9 5 9-5V8M12 13v10M7 5.8l9 5" />
    </>
  ),
  back: <path d="m12 5-7 7 7 7M5 12h15" />,
  up: <path d="m6 10 6-6 6 6M12 4v16" />,
  down: <path d="m6 14 6 6 6-6M12 4v16" />,
  plus: <path d="M12 5v14M5 12h14" />,
  close: <path d="m6 6 12 12M6 18 18 6" />,
  chevron: <path d="m9 5 7 7-7 7" />,
  undo: (
    <path
      d="M4 10h10a6 6 0 0 1 0 12M4 10l5-5M4 10l5 5"
      transform="translate(0 -2)"
    />
  ),
  redo: (
    <path
      d="M20 10H10a6 6 0 0 0 0 12M20 10l-5-5M20 10l-5 5"
      transform="translate(0 -2)"
    />
  ),
  save: (
    <>
      <path d="M5 3h12l4 4v14H3V3h2Z" />
      <path d="M7 3v6h10V3M7 21v-8h10v8" />
    </>
  ),
  publish: (
    <>
      <path d="M12 15V3m-4 4 4-4 4 4M4 14v6h16v-6" />
    </>
  ),
  eye: (
    <>
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  eyeOff: (
    <>
      <path d="m3 3 18 18M10.5 5.2A11 11 0 0 1 22 12a17 17 0 0 1-3 4M6.2 6.2A17 17 0 0 0 2 12s3.5 7 10 7a11 11 0 0 0 5.8-1.7M10 10a3 3 0 0 0 4 4" />
    </>
  ),
  desktop: (
    <>
      <rect x="3" y="4" width="18" height="13" rx="2" />
      <path d="M8 21h8m-4-4v4" />
    </>
  ),
  phone: (
    <>
      <rect x="6" y="2" width="12" height="20" rx="2" />
      <path d="M10 18h4" />
    </>
  ),
  layers: (
    <>
      <path d="m12 3 10 5-10 5L2 8l10-5ZM2 12l10 5 10-5M2 16l10 5 10-5" />
    </>
  ),
  pages: (
    <>
      <rect x="7" y="7" width="14" height="14" rx="2" />
      <path d="M17 7V3H3v14h4" />
    </>
  ),
  history: (
    <>
      <path d="M3 11a9 9 0 1 1 2 7M3 4v7h7M12 7v5l3 2" />
    </>
  ),
  container: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M8 4v16M8 9h13" />
    </>
  ),
  text: <path d="M4 6V3h16v3M12 3v18M8 21h8" />,
  image: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <circle cx="8" cy="8" r="1.5" />
      <path d="m21 15-5-5L5 21" />
    </>
  ),
  button: (
    <>
      <rect x="2" y="7" width="20" height="10" rx="3" />
      <path d="M7 12h10m-3-3 3 3-3 3" />
    </>
  ),
  home: (
    <>
      <path d="m3 10 9-7 9 7v11H3V10Z" />
      <path d="M9 21v-8h6v8" />
    </>
  ),
  copy: (
    <>
      <rect x="8" y="8" width="13" height="13" rx="2" />
      <path d="M16 8V3H3v13h5" />
    </>
  ),
  paste: (
    <>
      <path d="M8 5H5v16h14V5h-3" />
      <rect x="8" y="2" width="8" height="6" rx="2" />
      <path d="M8 12h8M8 16h6" />
    </>
  ),
  duplicate: (
    <>
      <path d="M15 4H4v11M9 9h12v12H9Z" />
      <path d="M15 12v6m-3-3h6" />
    </>
  ),
  trash: (
    <>
      <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7" />
    </>
  ),
  external: (
    <>
      <path d="M14 3h7v7m0-7L10 14M10 3H3v18h18v-7" />
    </>
  ),
  more: (
    <>
      <circle cx="5" cy="12" r="1" />
      <circle cx="12" cy="12" r="1" />
      <circle cx="19" cy="12" r="1" />
    </>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="9" />
      <ellipse cx="12" cy="12" rx="4" ry="9" />
      <path d="M3 12h18" />
    </>
  ),
  check: <path d="m5 12 4 4L19 6" />,
  link: (
    <>
      <path
        d="m10 13 4-4m-5 7-2 2a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m2 0 2-2a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0"
        transform="translate(1 0)"
      />
    </>
  ),
  palette: (
    <>
      <path d="M12 3a9 9 0 1 0 0 18h1a2 2 0 0 0 1-4 1.6 1.6 0 0 1 1-3h3a3 3 0 0 0 3-3 9 9 0 0 0-9-8Z" />
      <circle cx="7" cy="10" r=".7" />
      <circle cx="10" cy="7" r=".7" />
      <circle cx="15" cy="7" r=".7" />
    </>
  ),
  column: (
    <>
      <rect x="4" y="3" width="16" height="7" rx="1" />
      <rect x="4" y="14" width="16" height="7" rx="1" />
    </>
  ),
  row: (
    <>
      <rect x="3" y="4" width="7" height="16" rx="1" />
      <rect x="14" y="4" width="7" height="16" rx="1" />
    </>
  ),
  grid: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <rect x="14" y="14" width="7" height="7" rx="1" />
    </>
  ),
  start: (
    <>
      <path d="M3 3v18" />
      <rect x="7" y="5" width="13" height="5" rx="1" />
      <rect x="7" y="14" width="8" height="5" rx="1" />
    </>
  ),
  center: (
    <>
      <path d="M12 2v20" />
      <rect x="4" y="5" width="16" height="5" rx="1" />
      <rect x="7" y="14" width="10" height="5" rx="1" />
    </>
  ),
  end: (
    <>
      <path d="M21 3v18" />
      <rect x="4" y="5" width="13" height="5" rx="1" />
      <rect x="9" y="14" width="8" height="5" rx="1" />
    </>
  ),
  stretch: (
    <>
      <path d="M3 3v18M21 3v18" />
      <rect x="6" y="5" width="12" height="14" rx="1" />
    </>
  ),
  spacing: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <rect x="8" y="8" width="8" height="8" rx="1" />
    </>
  ),
  size: (
    <>
      <path d="M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6M3 3l6 6m6 6 6 6" />
    </>
  ),
  settings: (
    <>
      <path d="M4 7h16M4 17h16" />
      <circle cx="9" cy="7" r="3" />
      <circle cx="15" cy="17" r="3" />
    </>
  ),
  edit: (
    <>
      <path d="m16 3 5 5-12 12-6 1 1-6L16 3ZM13 6l5 5" />
    </>
  ),
  leftPanel: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M9 3v18" />
    </>
  ),
  rightPanel: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M15 3v18" />
    </>
  ),
  alignLeft: <path d="M3 5h18M3 10h12M3 15h18M3 20h12" />,
  alignCenter: <path d="M3 5h18M6 10h12M3 15h18M6 20h12" />,
  alignRight: <path d="M3 5h18M9 10h12M3 15h18M9 20h12" />,
} satisfies Record<string, ReactNode>;

export type WebsiteIconName = keyof typeof drawings;

export function WebsiteIcon({
  name,
  size = 18,
  className,
}: {
  name: WebsiteIconName;
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      {drawings[name]}
    </svg>
  );
}
