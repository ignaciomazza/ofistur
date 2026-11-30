// Adapted from Cobots Sites editor-history.ts, HEAD 854cc69cbf93be2e6879b6d31e44266d71a31cab.
// Generic document contract; no dependency on the Cobots runtime or domain.
export type WebsiteHistory<T> = { past: T[]; present: T; future: T[] };
export type WebsiteHistoryAction<T> =
  | { type: "commit"; document: T; merge?: boolean }
  | { type: "replace"; document: T }
  | { type: "undo" }
  | { type: "redo" };

export function websiteHistoryReducer<T>(
  state: WebsiteHistory<T>,
  action: WebsiteHistoryAction<T>,
): WebsiteHistory<T> {
  if (action.type === "replace")
    return { past: [], present: action.document, future: [] };
  if (action.type === "undo") {
    const previous = state.past.at(-1);
    return previous === undefined
      ? state
      : {
          past: state.past.slice(0, -1),
          present: previous,
          future: [state.present, ...state.future].slice(0, 60),
        };
  }
  if (action.type === "redo") {
    const [next, ...future] = state.future;
    return next === undefined
      ? state
      : {
          past: [...state.past, state.present].slice(-60),
          present: next,
          future,
        };
  }
  return action.document === state.present
    ? state
    : {
        past: action.merge
          ? state.past
          : [...state.past, state.present].slice(-60),
        present: action.document,
        future: [],
      };
}
