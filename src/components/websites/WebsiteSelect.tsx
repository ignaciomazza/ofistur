"use client";

import {
  Children,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { websiteSearchMatches } from "@/lib/websites/search";
import { WebsiteIcon, type WebsiteIconName } from "./WebsiteIcon";
import styles from "./WebsiteSelect.module.css";

type Choice = { value: string; label: string; disabled: boolean };
type Props = Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "value" | "onChange" | "children"
> & {
  value: string;
  onValueChange: (value: string) => void;
  children: ReactNode;
  compact?: boolean;
  icon?: WebsiteIconName;
};
const text = (nodes: ReactNode): string =>
  Children.toArray(nodes)
    .map((node) =>
      isValidElement<{ children?: ReactNode }>(node)
        ? text(node.props.children)
        : typeof node === "string" || typeof node === "number"
          ? String(node)
          : "",
    )
    .join("");
function choicesFrom(nodes: ReactNode): Choice[] {
  return Children.toArray(nodes).flatMap((node) => {
    if (
      !isValidElement<{
        value?: string;
        disabled?: boolean;
        children?: ReactNode;
      }>(node)
    )
      return [];
    if (node.type !== "option") return choicesFrom(node.props.children);
    const label = text(node.props.children).trim();
    return [
      {
        value: node.props.value ?? label,
        label,
        disabled: Boolean(node.props.disabled),
      },
    ];
  });
}

/** Shared listbox: the popup is portalled so inspector and toolbar clipping cannot hide it. */
export function WebsiteSelect({
  value,
  onValueChange,
  children,
  compact,
  icon,
  className = "",
  disabled,
  ...props
}: Props) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [dark, setDark] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [position, setPosition] = useState({
    left: 0,
    top: 0,
    width: 200,
    maxHeight: 300,
  });
  const choices = choicesFrom(children);
  const selected = choices.find((c) => c.value === value);
  const filtered = choices.filter((c) => websiteSearchMatches(c.label, query));
  const searchable = choices.length > 7;
  const close = useCallback((restoreFocus = false) => {
    setOpen(false);
    setQuery("");
    if (restoreFocus) trigger.current?.focus({ preventScroll: true });
  }, []);
  const show = (last = false) => {
    if (disabled || trigger.current?.matches(":disabled")) return;
    setDark(
      Boolean(
        trigger.current?.closest("[data-package-workspace]") &&
          document.documentElement.classList.contains("dark"),
      ),
    );
    setQuery("");
    const selectedIndex = choices.findIndex(
      (c) => c.value === value && !c.disabled,
    );
    setActive(
      last
        ? choices.findLastIndex((c) => !c.disabled)
        : selectedIndex < 0
          ? choices.findIndex((c) => !c.disabled)
          : selectedIndex,
    );
    setOpen(true);
  };
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const rect = trigger.current?.getBoundingClientRect();
      if (!rect) return;
      const width = Math.min(
        Math.max(rect.width, compact ? 190 : 230),
        window.innerWidth - 20,
      );
      const desiredHeight = Math.min(
        340,
        filtered.length * 38 + (searchable ? 58 : 12),
      );
      const below = window.innerHeight - rect.bottom - 12;
      const above = rect.top - 12;
      const upwards = below < desiredHeight && above > below;
      const maxHeight = Math.max(80, Math.min(340, upwards ? above : below));
      setPosition({
        left: Math.max(10, Math.min(rect.left, window.innerWidth - width - 10)),
        top: upwards
          ? Math.max(10, rect.top - Math.min(desiredHeight, maxHeight) - 6)
          : rect.bottom + 6,
        width,
        maxHeight,
      });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, compact, filtered.length, searchable]);
  useEffect(() => {
    if (!open) return;
    (searchable ? searchInput.current : list.current)?.focus({
      preventScroll: true,
    });
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (
        !popup.current?.contains(target) &&
        !trigger.current?.contains(target)
      )
        close();
    };
    const focus = (event: FocusEvent) => {
      const target = event.target as Node;
      if (
        !popup.current?.contains(target) &&
        !trigger.current?.contains(target)
      )
        close();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", focus);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", focus);
    };
  }, [open, searchable, close]);
  useEffect(() => {
    if (open)
      popup.current
        ?.querySelector(`[data-option-index="${active}"]`)
        ?.scrollIntoView({ block: "nearest" });
  }, [open, active]);
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);
  const pick = (choice: Choice | undefined) => {
    if (!choice || choice.disabled || trigger.current?.matches(":disabled"))
      return;
    close(true);
    onValueChange(choice.value);
  };
  const move = (direction: number) => {
    if (!filtered.some((c) => !c.disabled)) return;
    let index = active;
    do {
      index = (index + direction + filtered.length) % filtered.length;
    } while (filtered[index].disabled);
    setActive(index);
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Tab") {
      close(true);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      move(event.key === "ArrowDown" ? 1 : -1);
    } else if (event.key === "Enter" || (event.key === " " && !searchable)) {
      event.preventDefault();
      pick(filtered[active]);
    } else if (!searchable && (event.key === "Home" || event.key === "End")) {
      event.preventDefault();
      setActive(
        event.key === "Home"
          ? filtered.findIndex((c) => !c.disabled)
          : filtered.findLastIndex((c) => !c.disabled),
      );
    } else if (
      !searchable &&
      event.key.length === 1 &&
      !event.metaKey &&
      !event.ctrlKey
    ) {
      const index = filtered.findIndex(
        (c) =>
          !c.disabled &&
          c.label.toLocaleLowerCase().startsWith(event.key.toLocaleLowerCase()),
      );
      if (index >= 0) {
        event.preventDefault();
        setActive(index);
      }
    }
  };
  const label = props["aria-label"] ?? "Opciones";
  return (
    <>
      <button
        {...props}
        ref={trigger}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        disabled={disabled}
        data-website-select=""
        data-compact={compact || undefined}
        className={`${styles.trigger} ${className}`}
        onClick={() => (open ? close() : show())}
        onKeyDown={(event) => {
          if (["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) {
            event.preventDefault();
            show(event.key === "ArrowUp");
          } else props.onKeyDown?.(event);
        }}
      >
        {icon && <WebsiteIcon name={icon} size={16} />}
        <span>{selected?.label || "Elegir opción"}</span>
        <WebsiteIcon name="chevron" size={13} className={styles.caret} />
      </button>
      {open &&
        createPortal(
          <div
            ref={popup}
            className={styles.popup}
            data-website-select-popup=""
            data-theme={dark ? "dark" : undefined}
            style={position}
            onKeyDown={onKey}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
          >
            {searchable && (
              <div className={styles.search}>
                <WebsiteIcon name="search" size={16} />
                <input
                  ref={searchInput}
                  value={query}
                  placeholder="Buscar opción…"
                  aria-label={`Buscar en ${label}`}
                  aria-controls={id}
                  aria-activedescendant={
                    active >= 0 && filtered[active]
                      ? `${id}-${active}`
                      : undefined
                  }
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setActive(0);
                  }}
                />
              </div>
            )}
            <div
              ref={list}
              className={styles.options}
              id={id}
              role="listbox"
              aria-label={label}
              tabIndex={-1}
              aria-activedescendant={
                active >= 0 && filtered[active] ? `${id}-${active}` : undefined
              }
            >
              {filtered.map((choice, index) => (
                <div
                  key={choice.value}
                  id={`${id}-${index}`}
                  role="option"
                  aria-selected={choice.value === value}
                  aria-disabled={choice.disabled || undefined}
                  data-option-index={index}
                  data-active={active === index || undefined}
                  className={styles.option}
                  onPointerMove={() => !choice.disabled && setActive(index)}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => pick(choice)}
                >
                  <span>{choice.label}</span>
                  {choice.value === value && (
                    <WebsiteIcon name="check" size={16} />
                  )}
                </div>
              ))}
              {!filtered.length && (
                <p className={styles.empty}>No hay coincidencias.</p>
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
