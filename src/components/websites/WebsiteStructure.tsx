import React, { useState } from "react";
import type { WebsiteDevice, WebsiteElement } from "@/types/websites";
import { websiteElementVisible } from "@/lib/websites/visibility";
import { WebsiteIcon } from "./WebsiteIcon";
import styles from "./WebsiteEditor.module.css";

export function WebsiteStructure({
  elements,
  selectedId,
  onSelect,
  device,
  hiddenBy,
}: {
  elements: WebsiteElement[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  device: WebsiteDevice;
  hiddenBy?: string;
}) {
  return (
    <ul className={styles.tree}>
      {elements.map((element) => (
        <StructureItem
          key={element.id}
          element={element}
          selectedId={selectedId}
          onSelect={onSelect}
          device={device}
          hiddenBy={hiddenBy}
        />
      ))}
    </ul>
  );
}

function StructureItem({
  element,
  selectedId,
  onSelect,
  device,
  hiddenBy,
}: {
  element: WebsiteElement;
  selectedId: string | null;
  onSelect: (id: string) => void;
  device: WebsiteDevice;
  hiddenBy?: string;
}) {
  const [expanded, setExpanded] = useState(true);
  const children = element.type === "container" ? element.children : [];
  const hidden = hiddenBy || !websiteElementVisible(element, device);
  const status = hiddenBy
    ? `Oculto por ${hiddenBy}`
    : `Oculto en ${device === "desktop" ? "computadora" : "celular"}`;
  return (
    <li>
      <div
        className={`${styles.treeRow} ${hidden ? styles.treeHidden : ""} ${selectedId === element.id ? styles.treeSelected : ""}`}
      >
        {children.length > 0 ? (
          <button
            type="button"
            className={styles.treeChevron}
            aria-label={`${expanded ? "Contraer" : "Expandir"} ${element.label}`}
            aria-expanded={expanded}
            onClick={() => setExpanded((value) => !value)}
          >
            <WebsiteIcon
              name="chevron"
              size={12}
              className={expanded ? styles.rotated : undefined}
            />
          </button>
        ) : (
          <span className={styles.treeIndent} />
        )}
        <button
          type="button"
          aria-pressed={selectedId === element.id}
          className={styles.treeButton}
          onClick={() => onSelect(element.id)}
          title={element.label || "Sin nombre"}
        >
          <WebsiteIcon name={element.type} size={15} />
          <span>{element.label || "Sin nombre"}</span>
        </button>
        {hidden && (
          <span
            className={styles.hiddenBadge}
            role="img"
            aria-label={status}
            title={status}
          >
            <WebsiteIcon name="eyeOff" size={13} />
          </span>
        )}
      </div>
      {children.length > 0 && expanded && (
        <WebsiteStructure
          elements={children}
          selectedId={selectedId}
          onSelect={onSelect}
          device={device}
          hiddenBy={
            hiddenBy ||
            (!websiteElementVisible(element, device)
              ? element.label || "Contenedor"
              : undefined)
          }
        />
      )}
    </li>
  );
}
