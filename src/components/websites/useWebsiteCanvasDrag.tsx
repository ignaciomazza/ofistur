"use client";

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import type { WebsitePage, WebsiteDevice } from "@/types/websites";
import { visitVisibleWebsiteElements } from "@/lib/websites/visibility";
import {
  websiteDragTree,
  websiteDropAvailability,
  websiteDropAtPoint,
  websiteDropChildren,
  websiteDropLayout,
  websiteDragScrollDelta,
  websiteKeyboardDrop,
  type WebsiteDrop,
  type WebsiteTree,
  type WebsiteDragPoint,
  type WebsiteDragRect,
} from "@/lib/websites/drag-drop";
import {
  WebsiteCanvasDragLayer,
  type WebsiteDragFeedback,
} from "./WebsiteCanvasDragLayer";

type Options = {
  device: WebsiteDevice;
  page: WebsitePage | null;
  canvasRef: RefObject<HTMLDivElement | null>;
  selectedId: string | null;
  busy: boolean;
  onSelect: (id: string) => void;
  onMove: (elementId: string, drop: WebsiteDrop) => boolean;
};
type Session = {
  visibleIds: Set<string>;
  device: WebsiteDevice;
  sourceId: string;
  page: WebsitePage;
  tree: WebsiteTree;
  nodes: Map<string, HTMLElement>;
  mode: "pointer" | "keyboard";
  pointerId: number | null;
  capture: HTMLElement | null;
  start: WebsiteDragPoint;
  point: WebsiteDragPoint;
  active: boolean;
  drop: WebsiteDrop | null;
  abort: AbortController;
  frame: number;
  restoreBody: (() => void) | null;
};

const plainRect = (rect: DOMRect): WebsiteDragRect => ({
  left: rect.left,
  top: rect.top,
  right: rect.right,
  bottom: rect.bottom,
  width: rect.width,
  height: rect.height,
});
function disposeSession(session: Session) {
  session.abort.abort();
  cancelAnimationFrame(session.frame);
  if (
    session.pointerId !== null &&
    session.capture?.hasPointerCapture(session.pointerId)
  )
    session.capture.releasePointerCapture(session.pointerId);
  session.restoreBody?.();
}

function markerFor(session: Session, drop: WebsiteDrop, canvas: HTMLElement) {
  const children =
    websiteDropChildren(session.page, session.tree, drop.parentId) ?? [];
  const parent =
    drop.parentId === null ? canvas : session.nodes.get(drop.parentId);
  if (!parent) return { marker: null, highlight: null };
  const parentRect = plainRect(parent.getBoundingClientRect());
  const css = getComputedStyle(parent);
  const left = parentRect.left + Number.parseFloat(css.paddingLeft || "0");
  const right = parentRect.right - Number.parseFloat(css.paddingRight || "0");
  const top = parentRect.top + Number.parseFloat(css.paddingTop || "0");
  const bottom =
    parentRect.bottom - Number.parseFloat(css.paddingBottom || "0");
  const highlight = drop.parentId === null ? null : parentRect;
  const visibleChildren = children.filter((child) =>
    session.visibleIds.has(child.id),
  );
  if (!visibleChildren.length)
    return {
      marker: {
        left,
        right: Math.max(left + 2, right),
        top: top + 6,
        bottom: top + 9,
        width: Math.max(2, right - left),
        height: 3,
      },
      highlight,
    };
  const following = children
    .slice(drop.index)
    .find((child) => session.visibleIds.has(child.id));
  const before = Boolean(following);
  const anchorItem = following ?? visibleChildren[visibleChildren.length - 1];
  const element = session.nodes.get(anchorItem.id);
  if (!element || !element.getClientRects().length)
    return { marker: null, highlight };
  const anchor = element.getBoundingClientRect();
  const { flow } = websiteDropLayout(
    session.tree,
    drop.parentId,
    canvas.getBoundingClientRect().width,
    session.device,
  );
  if (flow !== "column") {
    const x = before ? anchor.left : anchor.right;
    const height =
      flow === "grid" ? anchor.height : Math.max(anchor.height, bottom - top);
    const y = flow === "grid" ? anchor.top : top;
    return {
      marker: {
        left: x - 1.5,
        right: x + 1.5,
        top: y,
        bottom: y + Math.max(14, height),
        width: 3,
        height: Math.max(14, height),
      },
      highlight,
    };
  }
  let y = before ? anchor.top : anchor.bottom;
  const visibleIndex = visibleChildren.findIndex(
    (child) => child.id === anchorItem.id,
  );
  if (before && visibleIndex > 0) {
    const previous = session.nodes
      .get(visibleChildren[visibleIndex - 1].id)
      ?.getBoundingClientRect();
    if (previous && previous.bottom <= anchor.top)
      y = (previous.bottom + anchor.top) / 2;
  }
  return {
    marker: {
      left,
      right: Math.max(left + 2, right),
      top: y - 1.5,
      bottom: y + 1.5,
      width: Math.max(2, right - left),
      height: 3,
    },
    highlight,
  };
}

function canvasArea(canvas: HTMLElement | null) {
  return (
    canvas?.closest<HTMLElement>("[data-website-canvas-area]") ??
    canvas?.parentElement
  );
}

function scrollWithPointer(session: Session, canvas: HTMLElement) {
  const point = session.point;
  const canvasRect = canvas.getBoundingClientRect();
  if (point.x < canvasRect.left - 40 || point.x > canvasRect.right + 40) return;
  let consumedX = false;
  let consumedY = false;
  let node = document
    .elementsFromPoint(point.x, point.y)
    .find(
      (candidate) =>
        candidate instanceof HTMLElement &&
        canvas.contains(candidate) &&
        !candidate.closest("[data-website-drag-ui]"),
    ) as HTMLElement | undefined;
  while (node && canvas.contains(node)) {
    const rect = node.getBoundingClientRect();
    const style = getComputedStyle(node);
    const x =
      !consumedX &&
      /auto|scroll/.test(style.overflowX) &&
      node.scrollWidth > node.clientWidth
        ? websiteDragScrollDelta(
            point.x,
            Math.max(0, rect.left),
            Math.min(window.innerWidth, rect.right),
          )
        : 0;
    const y =
      !consumedY &&
      /auto|scroll/.test(style.overflowY) &&
      node.scrollHeight > node.clientHeight
        ? websiteDragScrollDelta(
            point.y,
            Math.max(0, rect.top),
            Math.min(window.innerHeight, rect.bottom),
          )
        : 0;
    const beforeX = node.scrollLeft;
    const beforeY = node.scrollTop;
    if (x) node.scrollLeft += x;
    if (y) node.scrollTop += y;
    consumedX ||= beforeX !== node.scrollLeft;
    consumedY ||= beforeY !== node.scrollTop;
    node = node.parentElement ?? undefined;
  }
  const x = consumedX
    ? 0
    : websiteDragScrollDelta(point.x, 0, window.innerWidth);
  const y = consumedY
    ? 0
    : websiteDragScrollDelta(point.y, 0, window.innerHeight);
  if (x || y) window.scrollBy(x, y);
}

export function useWebsiteCanvasDrag(options: Options) {
  const latest = useRef(options);
  useLayoutEffect(() => {
    latest.current = options;
  });
  const sessionRef = useRef<Session | null>(null);
  const [feedback, setFeedback] = useState<WebsiteDragFeedback | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [handle, setHandle] = useState<{
    id: string;
    label: string;
    left: number;
    top: number;
  } | null>(null);
  const [status, setStatus] = useState("");
  const handleRef = useRef<HTMLButtonElement>(null);
  const suppressClickUntil = useRef(0);
  const instructionsId = useId();
  const handleId = feedback?.sourceId ?? hovered ?? options.selectedId;
  const pageId = options.page?.id;

  const cancel = useCallback((message = "Movimiento cancelado.") => {
    const session = sessionRef.current;
    if (!session) return;
    sessionRef.current = null;
    disposeSession(session);
    if (session.active) {
      suppressClickUntil.current = Date.now() + 250;
      setStatus(message);
    }
    setFeedback(null);
  }, []);

  const paint = useCallback((session: Session) => {
    const canvas = latest.current.canvasRef.current;
    if (!canvas) return null;
    if (session.mode === "pointer") {
      const point = session.point;
      const pageDrop = canvasArea(canvas)
        ?.querySelector<HTMLElement>("[data-website-page-drop]")
        ?.getBoundingClientRect();
      const rect = canvas.getBoundingClientRect();
      const inCanvas =
        point.x >= rect.left &&
        point.x <= rect.right &&
        point.y >= rect.top &&
        point.y <= rect.bottom;
      if (
        pageDrop &&
        point.x >= pageDrop.left &&
        point.x <= pageDrop.right &&
        point.y >= pageDrop.top &&
        point.y <= pageDrop.bottom
      )
        session.drop = { parentId: null, index: session.page.elements.length };
      else if (!inCanvas) session.drop = null;
      else {
        const hit = document
          .elementsFromPoint(point.x, point.y)
          .find(
            (element) =>
              canvas.contains(element) &&
              !element.closest("[data-website-drag-ui]"),
          );
        const node = hit?.closest<HTMLElement>("[data-website-element]");
        session.drop = websiteDropAtPoint({
          page: session.page,
          tree: session.tree,
          hoveredId: node?.dataset.websiteElement ?? null,
          point,
          rectOf: (id) => {
            const element = session.nodes.get(id);
            return element?.isConnected && element.getClientRects().length
              ? plainRect(element.getBoundingClientRect())
              : null;
          },
          canvasWidth: rect.width,
          device: session.device,
          isVisible: (id) => session.visibleIds.has(id),
        });
      }
    }
    const source = session.tree.get(session.sourceId)!;
    const availability = session.drop
      ? websiteDropAvailability(
          session.page,
          session.tree,
          session.sourceId,
          session.drop,
        )
      : {
          valid: false,
          noop: false,
          reason: "Soltá dentro del lienzo para mover el bloque.",
        };
    let label = availability.reason ?? "";
    let marker: WebsiteDragRect | null = null;
    let highlight: WebsiteDragRect | null = null;
    if (session.drop) {
      const parentLabel =
        session.drop.parentId === null
          ? `En la página ${session.page.title}`
          : `Dentro de ${session.tree.get(session.drop.parentId)?.element.label || "Contenedor"}`;
      const position =
        session.drop.index -
        (source.parentId === session.drop.parentId &&
        source.index < session.drop.index
          ? 1
          : 0) +
        1;
      if (availability.valid)
        label = availability.noop
          ? "Ya está en esta posición."
          : `${parentLabel} · posición ${position}`;
      ({ marker, highlight } = markerFor(session, session.drop, canvas));
    }
    const next: WebsiteDragFeedback = {
      active: session.active,
      sourceId: session.sourceId,
      sourceLabel: source.element.label || "Elemento",
      mode: session.mode,
      point:
        session.mode === "keyboard" && marker
          ? { x: marker.left + 8, y: marker.top + 8 }
          : session.point,
      drop: session.drop,
      valid: availability.valid,
      noop: availability.noop,
      label,
      marker,
      highlight,
    };
    setFeedback((current) =>
      JSON.stringify(current) === JSON.stringify(next) ? current : next,
    );
    setStatus(`${next.sourceLabel}. ${label}`);
    return next;
  }, []);

  const finish = useCallback(() => {
    const session = sessionRef.current;
    if (!session) return;
    if (!session.active) {
      cancel();
      return;
    }
    if (
      latest.current.busy ||
      latest.current.page !== session.page ||
      latest.current.device !== session.device
    ) {
      cancel("La página cambió. Volvé a iniciar el movimiento.");
      return;
    }
    const result = paint(session);
    const label =
      session.tree.get(session.sourceId)?.element.label || "Elemento";
    sessionRef.current = null;
    disposeSession(session);
    suppressClickUntil.current = Date.now() + 250;
    setFeedback(null);
    if (result?.valid && result.drop && !result.noop) {
      const moved = latest.current.onMove(session.sourceId, result.drop);
      setStatus(
        moved
          ? `${label} movido. ${result.label}.`
          : "No se pudo mover el bloque. Conserva su posición anterior.",
      );
    } else
      setStatus(
        result?.noop
          ? "El bloque conserva su posición."
          : "Movimiento cancelado. El bloque conserva su posición.",
      );
  }, [cancel, paint]);

  const startSession = useCallback(
    (
      sourceId: string,
      mode: "pointer" | "keyboard",
      point: WebsiteDragPoint,
      pointerId: number | null,
      capture: HTMLElement | null,
    ) => {
      const { page, busy, canvasRef, onSelect, device } = latest.current;
      const canvas = canvasRef.current;
      if (!page || busy || !canvas || sessionRef.current) return null;
      const tree = websiteDragTree(page);
      const source = tree.get(sourceId);
      if (!source) return null;
      const nodes = new Map(
        Array.from(
          canvas.querySelectorAll<HTMLElement>("[data-website-element]"),
        ).map((element) => [element.dataset.websiteElement!, element]),
      );
      const visibleIds = new Set<string>();
      visitVisibleWebsiteElements(page.elements, device, (element) =>
        visibleIds.add(element.id),
      );
      if (
        !visibleIds.has(sourceId) ||
        !nodes.get(sourceId)?.getClientRects().length
      )
        return null;
      if (document.activeElement instanceof HTMLElement)
        document.activeElement.blur();
      onSelect(sourceId);
      const session: Session = {
        visibleIds,
        device,
        sourceId,
        page,
        tree,
        nodes,
        mode,
        pointerId,
        capture,
        start: point,
        point,
        active: mode === "keyboard",
        drop: { parentId: source.parentId, index: source.index },
        abort: new AbortController(),
        frame: 0,
        restoreBody: null,
      };
      sessionRef.current = session;
      const { signal } = session.abort;
      window.addEventListener("blur", () => cancel(), { signal });
      window.addEventListener(
        "keydown",
        (event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            cancel();
          }
        },
        { signal, capture: true },
      );
      if (mode === "keyboard") {
        window.addEventListener("pointerdown", () => cancel(), {
          signal,
          capture: true,
        });
        window.addEventListener(
          "focusin",
          (event) => {
            if (
              !(event.target instanceof Element) ||
              !event.target.closest("[data-website-drag-ui]")
            )
              cancel();
          },
          { signal },
        );
      }
      setFeedback({
        active: session.active,
        sourceId,
        sourceLabel: source.element.label || "Elemento",
        mode,
        point,
        drop: session.drop,
        valid: true,
        noop: true,
        label: "Ya está en esta posición.",
        marker: null,
        highlight: null,
      });
      if (mode === "keyboard") {
        session.nodes
          .get(sourceId)
          ?.scrollIntoView({ block: "nearest", inline: "nearest" });
        paint(session);
      }
      return session;
    },
    [cancel, paint],
  );

  const beginPointer = useCallback(
    (sourceId: string, event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0 || !event.isPrimary || latest.current.busy) return;
      event.preventDefault();
      event.stopPropagation();
      if (sessionRef.current?.mode === "keyboard") cancel();
      const session = startSession(
        sourceId,
        "pointer",
        { x: event.clientX, y: event.clientY },
        event.pointerId,
        event.currentTarget,
      );
      if (!session) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      const { signal } = session.abort;
      const tick = () => {
        if (sessionRef.current !== session || !session.active) return;
        const canvas = latest.current.canvasRef.current;
        if (canvas) {
          scrollWithPointer(session, canvas);
          paint(session);
        }
        session.frame = requestAnimationFrame(tick);
      };
      window.addEventListener(
        "pointermove",
        (move) => {
          if (move.pointerId !== session.pointerId) return;
          session.point = { x: move.clientX, y: move.clientY };
          if (
            !session.active &&
            Math.hypot(
              move.clientX - session.start.x,
              move.clientY - session.start.y,
            ) >= 6
          ) {
            const current = latest.current.page;
            if (
              !current ||
              latest.current.busy ||
              current.id !== session.page.id
            ) {
              cancel();
              return;
            }
            session.page = current;
            session.tree = websiteDragTree(current);
            if (!session.tree.has(session.sourceId)) {
              cancel();
              return;
            }
            session.active = true;
            const { cursor, userSelect } = document.body.style;
            document.body.style.cursor = "grabbing";
            document.body.style.userSelect = "none";
            session.restoreBody = () => {
              document.body.style.cursor = cursor;
              document.body.style.userSelect = userSelect;
            };
            tick();
          }
        },
        { signal },
      );
      window.addEventListener(
        "pointerup",
        (up) => {
          if (up.pointerId === session.pointerId) {
            session.point = { x: up.clientX, y: up.clientY };
            finish();
          }
        },
        { signal },
      );
      window.addEventListener("pointercancel", () => cancel(), { signal });
      session.capture?.addEventListener(
        "lostpointercapture",
        () => {
          if (sessionRef.current === session) cancel();
        },
        { signal },
      );
    },
    [cancel, finish, paint, startSession],
  );

  const keyboard = useCallback(
    (sourceId: string, event: ReactKeyboardEvent<HTMLButtonElement>) => {
      let session = sessionRef.current;
      if (!session) {
        if (![" ", "Enter"].includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        const rect = event.currentTarget.getBoundingClientRect();
        session = startSession(
          sourceId,
          "keyboard",
          { x: rect.right, y: rect.bottom },
          null,
          null,
        );
        event.currentTarget.focus();
        return;
      }
      if (session.mode !== "keyboard") return;
      if (event.key === "Tab") {
        cancel();
        return;
      }
      if ([" ", "Enter"].includes(event.key)) {
        event.preventDefault();
        event.stopPropagation();
        finish();
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        cancel();
        return;
      }
      if (
        !["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(
          event.key,
        ) ||
        !session.drop
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      session.drop = websiteKeyboardDrop(
        session.page,
        session.tree,
        sourceId,
        session.drop,
        event.key,
        (id) => session.visibleIds.has(id),
      );
      const children =
        websiteDropChildren(
          session.page,
          session.tree,
          session.drop.parentId,
        ) ?? [];
      const anchor =
        children
          .slice(session.drop.index)
          .find((child) => session.visibleIds.has(child.id)) ??
        children.filter((child) => session.visibleIds.has(child.id)).at(-1);
      const node = anchor
        ? session.nodes.get(anchor.id)
        : session.drop.parentId
          ? session.nodes.get(session.drop.parentId)
          : latest.current.canvasRef.current;
      node?.scrollIntoView({ block: "nearest", inline: "nearest" });
      paint(session);
    },
    [cancel, finish, paint, startSession],
  );

  useLayoutEffect(() => {
    const session = sessionRef.current;
    if (
      session &&
      (options.busy ||
        options.device !== session.device ||
        !options.page ||
        options.page.id !== session.page.id ||
        (session.active && options.page !== session.page))
    )
      cancel("La página cambió. Volvé a iniciar el movimiento.");
  }, [options.busy, options.page, options.device, cancel]);

  useEffect(
    () => () => {
      if (sessionRef.current) disposeSession(sessionRef.current);
      sessionRef.current = null;
    },
    [],
  );

  useEffect(() => {
    const canvas = options.canvasRef.current;
    const area = canvasArea(canvas);
    if (!canvas || !area || !pageId) return;
    const hover = (event: PointerEvent) => {
      if (sessionRef.current || event.pointerType === "touch") return;
      const grip = handleRef.current;
      const gripRect = grip?.getBoundingClientRect();
      if (
        gripRect &&
        event.clientX >= gripRect.left - 8 &&
        event.clientX <= gripRect.right + 14 &&
        event.clientY >= gripRect.top - 10 &&
        event.clientY <= gripRect.bottom + 10
      )
        return;
      const element =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>("[data-website-element]")
          : null;
      setHovered(
        element && canvas.contains(element)
          ? (element.dataset.websiteElement ?? null)
          : null,
      );
    };
    const leave = (event: PointerEvent) => {
      if (
        !(event.relatedTarget instanceof Element) ||
        !event.relatedTarget.closest("[data-website-drag-ui]")
      )
        setHovered(null);
    };
    area.addEventListener("pointermove", hover);
    area.addEventListener("pointerleave", leave);
    return () => {
      area.removeEventListener("pointermove", hover);
      area.removeEventListener("pointerleave", leave);
    };
  }, [options.canvasRef, pageId]);

  useEffect(() => {
    setHovered(null);
  }, [pageId]);

  useLayoutEffect(() => {
    const canvas = options.canvasRef.current;
    const node =
      handleId &&
      canvas?.querySelector<HTMLElement>(
        `[data-website-element="${handleId}"]`,
      );
    const area = canvasArea(canvas);
    const visibleIds = new Set<string>();
    if (options.page)
      visitVisibleWebsiteElements(
        options.page.elements,
        options.device,
        (element) => visibleIds.add(element.id),
      );
    if (
      !node ||
      !visibleIds.has(handleId!) ||
      !node.getClientRects().length ||
      !area ||
      options.busy ||
      !options.page
    ) {
      setHandle(null);
      return;
    }
    const tree = websiteDragTree(options.page);
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!node.getClientRects().length) {
          setHandle(null);
          return;
        }
        const rect = node.getBoundingClientRect();
        const bounds = area.getBoundingClientRect();
        const next = {
          id: handleId,
          label: tree.get(handleId)?.element.label || "Elemento",
          left: Math.max(bounds.left + 2, rect.left - 26),
          top: rect.top + 3,
        };
        setHandle((current) =>
          JSON.stringify(current) === JSON.stringify(next) ? current : next,
        );
      });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    observer.observe(canvas!);
    window.addEventListener("scroll", measure, true);
    window.addEventListener("resize", measure);
    measure();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", measure, true);
      window.removeEventListener("resize", measure);
    };
  }, [handleId, options.canvasRef, options.page, options.busy, options.device]);

  const clickHandle = (
    id: string,
    event: ReactMouseEvent<HTMLButtonElement>,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    if (Date.now() < suppressClickUntil.current) return;
    latest.current.onSelect(id);
    event.currentTarget.focus();
  };
  return {
    active: Boolean(feedback?.active),
    draggingId: feedback?.active ? feedback.sourceId : null,
    onPointerDown: beginPointer,
    onClickCapture: (event: ReactMouseEvent) => {
      if (event.detail > 0 && Date.now() < suppressClickUntil.current) {
        suppressClickUntil.current = 0;
        event.preventDefault();
        event.stopPropagation();
      }
    },
    layer: (
      <WebsiteCanvasDragLayer
        handle={handle}
        feedback={feedback}
        status={status}
        instructionsId={instructionsId}
        handleRef={handleRef}
        onStart={beginPointer}
        onKeyDown={keyboard}
        onClick={clickHandle}
      />
    ),
  };
}
