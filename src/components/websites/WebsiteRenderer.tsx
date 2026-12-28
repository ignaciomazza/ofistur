import { packagePath } from "@/lib/web-packages/content";
import type { WebPackageView } from "@/types/webPackages";
import {
  resolvePackagePage,
  bindPackageElement,
  packageCollectionItems,
  repeatPackageElements,
} from "@/lib/web-packages/bindings";
import React, { type CSSProperties, type RefObject } from "react";
import type {
  WebsiteDocument,
  WebsiteElement,
  WebsiteTextValue,
  WebsiteRegion,
  WebsiteDevice,
} from "@/types/websites";
import { isSafeWebsiteHref } from "@/lib/websites/document";
import { websiteBackgroundStyle } from "@/lib/websites/background";
import { websiteLayoutStyle } from "@/lib/websites/responsive";
import { websiteTypographyStyle } from "@/lib/websites/text-responsive";
import {
  websiteElementVisible,
  websiteVisibilityStyle,
} from "@/lib/websites/visibility";
import { WebsiteTextContent } from "./WebsiteTextContent";
import { WebsiteEditableText } from "./WebsiteEditableText";
import { WebsiteMobileNavigation } from "./WebsiteMobileNavigation";
import { WebsiteStickyHeader } from "./WebsiteStickyHeader";
import styles from "./WebsiteRenderer.module.css";

type Props = {
  packages?: WebPackageView[];
  includeDraftPackages?: boolean;
  previewPackageId?: string;
  canonicalBaseUrl?: string;
  document: WebsiteDocument;
  landmarks?: boolean;
  desktopPreview?: boolean;
  onInsert?: () => void;
  editableRegion?: WebsiteRegion;
  regionRef?: RefObject<HTMLDivElement>;
  onRegionSelect?: (region: WebsiteRegion, elementId?: string) => void;
  path?: string;
  basePath?: string;
  mediaBasePath?: string;
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  onNavigate?: (path: string) => void;
  draggingId?: string | null;
  onElementPointerDown?: (
    id: string,
    event: React.PointerEvent<HTMLElement>,
  ) => void;
  textEditing?: {
    device: WebsiteDevice;
    onDeviceChange: (device: WebsiteDevice) => void;
    busy: boolean;
    onChange: (id: string, value: WebsiteTextValue) => void;
    onElementChange: (element: WebsiteElement) => void;
    onHistory: (direction: "undo" | "redo") => void;
    onEditingEnd: () => void;
  };
};

export function WebsiteRenderer({
  document,
  packages = [],
  includeDraftPackages = false,
  previewPackageId,
  canonicalBaseUrl = "",
  landmarks = false,
  desktopPreview = false,
  path = "/",
  basePath = "",
  mediaBasePath = "/api/websites/media",
  selectedId,
  onSelect,
  onNavigate,
  textEditing,
  draggingId,
  onElementPointerDown,
  onInsert,
  editableRegion = "page",
  regionRef,
  onRegionSelect,
}: Props) {
  const resolved = resolvePackagePage(document, path, packages);
  const page =
    resolved?.page ??
    (onSelect || onNavigate
      ? document.pages.find((p) => p.path === path)
      : undefined);
  const pagePackage =
    resolved?.package ??
    (page?.packageTemplate
      ? (packages.find((p) => p.id === previewPackageId) ?? packages[0])
      : undefined);
  if (!page) return null;
  const stickyHeader = Boolean(
    document.stickyHeader && document.shared?.header.length && !onSelect,
  );
  const render = (
    node: WebsiteElement,
    region: WebsiteRegion,
    ancestorHidden = false,
    packageItem = pagePackage,
    withinCollection = false,
  ): React.ReactNode => {
    const sourceNode = node;
    node = bindPackageElement(node, packageItem, canonicalBaseUrl);
    if (
      !onSelect &&
      node.type === "text" &&
      Boolean(node.packageField) &&
      ["notice", "itinerary", "conditions", "servicesOnRequest"].includes(
        node.packageField!,
      ) &&
      !node.text
    )
      return null;
    if (
      !onSelect &&
      node.type === "image" &&
      node.packageField &&
      !node.assetId
    )
      return null;
    if (
      !onSelect &&
      node.type === "container" &&
      node.children.length &&
      node.children.every(
        (child) =>
          child.type === "image" &&
          child.packageField &&
          !(
            bindPackageElement(child, packageItem, canonicalBaseUrl) as Extract<
              WebsiteElement,
              { type: "image" }
            >
          ).assetId,
      )
    )
      return null;
    const select = editableRegion === region ? onSelect : undefined;
    const hidden =
      ancestorHidden ||
      Boolean(textEditing && !websiteElementVisible(node, textEditing.device));
    const { layout: l, appearance: a } = node;
    const style = {
      ...websiteLayoutStyle(l),
      ...websiteVisibilityStyle(node),
      ...websiteTypographyStyle(a),
      ...(node.type === "container"
        ? websiteBackgroundStyle(node.backgroundImage, mediaBasePath)
        : {}),
      "--background":
        node.type === "button"
          ? "transparent"
          : (a.background ?? "transparent"),
      "--color": a.color ?? "inherit",
      "--radius": `${a.radius}px`,
      "--border": a.border
        ? `${a.border.width}px solid ${a.border.color}`
        : "0px solid transparent",
      "--font-family":
        a.fontFamily === "serif"
          ? "Georgia, serif"
          : a.fontFamily === "sans"
            ? "var(--font-poppins), sans-serif"
            : "inherit",
      "--font-weight": a.fontWeight ?? "initial",
      "--font-style": a.italic ? "italic" : "normal",
    } as CSSProperties;
    const attributes = {
      id: node.anchor ?? undefined,
      style,
      "data-website-node": node.id,
      "data-website-font": a.fontFamily ?? document.theme.font,
      "data-website-stack-tablet":
        node.type === "container" && l.stackOnTablet ? "true" : undefined,
      "data-website-element": !onSelect || select ? node.id : undefined,
      className: `${styles.element} ${select ? styles.editable : ""} ${select && selectedId === node.id ? styles.selected : ""} ${draggingId === node.id ? styles.dragging : ""}`,
      ...(onElementPointerDown && select
        ? {
            onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
              if (event.pointerType === "touch") return;
              if (
                node.type === "image" ||
                (node.type === "container" &&
                  event.target === event.currentTarget)
              )
                onElementPointerDown(node.id, event);
            },
          }
        : {}),
      ...(select
        ? {
            tabIndex: 0,
            "aria-label": `Editar ${node.label || "elemento"}`,
            onClick: (event: React.MouseEvent) => {
              event.preventDefault();
              event.stopPropagation();
              select(node.id);
            },
            onKeyDown: (event: React.KeyboardEvent) => {
              if (
                event.target === event.currentTarget &&
                ["Enter", " "].includes(event.key)
              ) {
                event.preventDefault();
                event.stopPropagation();
                select(node.id);
              }
            },
          }
        : {}),
    };
    if (node.type === "container" && node.packageCollection && !onSelect) {
      const items = packageCollectionItems(
        node,
        packages,
        pagePackage,
        includeDraftPackages,
      );
      return (
        <div
          key={node.id}
          {...attributes}
          className={`${attributes.className} ${styles.container}`}
        >
          {items.length ? (
            items.map((item) =>
              repeatPackageElements(node.children, item).map((child) =>
                render(child, region, hidden, item, true),
              ),
            )
          ) : (
            <p className={styles.collectionEmpty}>
              Estamos preparando nuevas propuestas. Consultanos por tu próximo
              viaje.
            </p>
          )}
        </div>
      );
    }
    if (node.type === "container")
      return (
        <div
          key={node.id}
          {...attributes}
          className={`${attributes.className} ${styles.container} ${node.mobileMenu ? (onSelect ? styles.expandedMenu : styles.mobileMenu) : ""}`}
        >
          {node.mobileMenu && !onSelect ? (
            <WebsiteMobileNavigation
              key={`${node.id}:${path}`}
              label={node.label}
            >
              {node.children.map((child) =>
                render(
                  child,
                  region,
                  hidden,
                  node.type === "container" && node.packageCollection
                    ? packages[0]
                    : packageItem,
                  withinCollection,
                ),
              )}
            </WebsiteMobileNavigation>
          ) : (
            node.children.map((child) =>
              render(
                child,
                region,
                hidden,
                node.type === "container" && node.packageCollection
                  ? packages[0]
                  : packageItem,
                withinCollection,
              ),
            )
          )}
          {select && !node.children.length && (
            <div className={styles.empty}>
              Arrastrá elementos acá o agregalos desde la estructura
            </div>
          )}
        </div>
      );
    if (node.type === "text") {
      const Tag = node.tag;
      return (
        <div key={node.id} {...attributes}>
          {select && textEditing && !hidden ? (
            <WebsiteEditableText
              readOnlyContent={
                sourceNode.type === "text" && Boolean(sourceNode.packageField)
              }
              device={textEditing.device}
              onDeviceChange={textEditing.onDeviceChange}
              element={node}
              selected={selectedId === node.id}
              font={document.theme.font}
              className={styles.text}
              busy={textEditing.busy}
              onSelect={select}
              onTextChange={textEditing.onChange}
              onElementChange={(changed) => {
                if (
                  sourceNode.type === "text" &&
                  sourceNode.packageField &&
                  changed.type === "text"
                )
                  textEditing.onElementChange({
                    ...changed,
                    text: sourceNode.text,
                    inlineStyles: sourceNode.inlineStyles,
                  });
                else if (
                  sourceNode.type === "button" &&
                  sourceNode.packageField &&
                  changed.type === "button"
                )
                  textEditing.onElementChange({
                    ...changed,
                    href: sourceNode.href,
                  });
                else textEditing.onElementChange(changed);
              }}
              onHistory={textEditing.onHistory}
              onEditingEnd={textEditing.onEditingEnd}
            />
          ) : (
            <Tag className={styles.text}>
              <WebsiteTextContent value={node} />
            </Tag>
          )}
        </div>
      );
    }
    let nodeHref =
      node.type === "button" || node.type === "image" ? node.href : undefined;
    if (
      node.type === "image" &&
      node.packageField === "cover" &&
      withinCollection &&
      packageItem &&
      !nodeHref
    )
      nodeHref = packagePath(packageItem);
    const safe = Boolean(nodeHref && isSafeWebsiteHref(nodeHref));
    const href =
      safe && nodeHref
        ? nodeHref.startsWith("/")
          ? `${basePath}${nodeHref === "/" ? "" : nodeHref}` || "/"
          : nodeHref
        : undefined;
    const navigate =
      onNavigate &&
      nodeHref &&
      safe &&
      (nodeHref.startsWith("/") || nodeHref.startsWith("#"))
        ? (event: React.MouseEvent<HTMLAnchorElement>) => {
            event.preventDefault();
            onNavigate(nodeHref);
          }
        : undefined;
    if (node.type === "image") {
      const picture = node.assetId ? (
        // Asset URLs are generated by the renderer, never supplied as arbitrary markup.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          className={styles.image}
          style={{
            objectFit: node.fit ?? "cover",
            aspectRatio: node.aspectRatio?.replace(":", " / "),
          }}
          src={`${mediaBasePath}/${encodeURIComponent(node.assetId)}`}
          alt={node.alt}
          loading={region === "header" ? "eager" : "lazy"}
          draggable={onSelect ? false : undefined}
        />
      ) : onSelect ? (
        <div className={styles.placeholder}>Elegí una imagen</div>
      ) : null;
      return (
        <figure key={node.id} {...attributes}>
          {!onSelect && href ? (
            <a className={styles.imageLink} href={href} onClick={navigate}>
              {picture}
            </a>
          ) : (
            picture
          )}
        </figure>
      );
    }
    return (
      <div key={node.id} {...attributes}>
        <a
          href={onSelect ? undefined : href}
          onClick={navigate}
          aria-current={
            !onSelect && node.href === page.path ? "page" : undefined
          }
          aria-disabled={
            onSelect ? (textEditing ? undefined : true) : !safe || undefined
          }
          tabIndex={onSelect ? -1 : undefined}
          className={`${styles.action} ${node.variant === "text" ? styles.textAction : node.variant === "outline" ? styles.outlineAction : ""} ${onSelect ? styles.editingAction : ""}`}
          style={{
            backgroundColor:
              node.variant === "outline" || node.variant === "text"
                ? "transparent"
                : (a.background ?? document.theme.accent),
            color:
              a.color ??
              (node.variant === "outline" || node.variant === "text"
                ? document.theme.color
                : "#ffffff"),
          }}
        >
          {select && textEditing && !hidden ? (
            <WebsiteEditableText
              readOnlyContent={
                sourceNode.type === "text" && Boolean(sourceNode.packageField)
              }
              device={textEditing.device}
              onDeviceChange={textEditing.onDeviceChange}
              element={node}
              selected={selectedId === node.id}
              font={document.theme.font}
              className={styles.buttonText}
              busy={textEditing.busy}
              onSelect={select}
              onTextChange={textEditing.onChange}
              onElementChange={(changed) => {
                if (
                  sourceNode.type === "text" &&
                  sourceNode.packageField &&
                  changed.type === "text"
                )
                  textEditing.onElementChange({
                    ...changed,
                    text: sourceNode.text,
                    inlineStyles: sourceNode.inlineStyles,
                  });
                else if (
                  sourceNode.type === "button" &&
                  sourceNode.packageField &&
                  changed.type === "button"
                )
                  textEditing.onElementChange({
                    ...changed,
                    href: sourceNode.href,
                  });
                else textEditing.onElementChange(changed);
              }}
              onHistory={textEditing.onHistory}
              onEditingEnd={textEditing.onEditingEnd}
            />
          ) : (
            <WebsiteTextContent value={node} />
          )}
        </a>
      </div>
    );
  };
  const renderRegion = (region: WebsiteRegion, elements: WebsiteElement[]) => {
    const active = Boolean(onSelect && editableRegion === region);
    if (!elements.length && !active) return null;
    const label =
      region === "header"
        ? "Cabecera"
        : region === "footer"
          ? "Pie de página"
          : page.title;
    const Region =
      landmarks && !onSelect
        ? region === "header"
          ? "header"
          : region === "footer"
            ? "footer"
            : "main"
        : "div";
    const content = (
      <Region
        key={region}
        ref={active ? regionRef : undefined}
        data-website-region={region}
        id={landmarks && region === "page" ? "_website-content" : undefined}
        tabIndex={landmarks && region === "page" ? -1 : undefined}
        className={`${styles.region} ${onSelect ? styles.editorRegion : ""} ${active ? styles.activeRegion : ""}`}
        onClick={
          onSelect && !active
            ? (event) => {
                event.preventDefault();
                event.stopPropagation();
                const target =
                  event.target instanceof Element
                    ? event.target.closest<HTMLElement>("[data-website-node]")
                    : null;
                onRegionSelect?.(region, target?.dataset.websiteNode);
              }
            : undefined
        }
      >
        {onSelect && region !== "page" && (
          <button
            type="button"
            className={styles.regionLabel}
            aria-label={`Editar ${label.toLowerCase()} ${region === "header" ? "compartida" : "compartido"}`}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              onRegionSelect?.(region);
            }}
          >
            {label}
            <span>{region === "header" ? "Compartida" : "Compartido"}</span>
          </button>
        )}
        {!elements.length && active && (
          <div className={styles.empty}>
            Agregá elementos a{" "}
            {region === "header"
              ? "la cabecera"
              : region === "footer"
                ? "el pie de página"
                : "esta página"}
            .
            {onInsert && (
              <button
                type="button"
                className={styles.emptyInsert}
                onClick={(event) => {
                  event.stopPropagation();
                  onInsert();
                }}
              >
                Agregar contenido
              </button>
            )}
          </div>
        )}
        {elements.map((node) => render(node, region))}
      </Region>
    );
    return region === "header" && stickyHeader ? (
      <WebsiteStickyHeader key={region}>{content}</WebsiteStickyHeader>
    ) : (
      content
    );
  };
  return (
    <div
      className={`${styles.viewport} ${!onSelect ? styles.reading : ""}`}
      data-website-viewport=""
      data-website-sticky={stickyHeader ? "true" : undefined}
      data-website-preview={desktopPreview ? "desktop" : undefined}
    >
      <div
        className={styles.document}
        style={
          {
            "--site-background": document.theme.background,
            "--site-color": document.theme.color,
            "--site-accent": document.theme.accent,
            "--site-font":
              document.theme.font === "serif"
                ? "Georgia, serif"
                : "var(--font-poppins), sans-serif",
          } as CSSProperties
        }
      >
        {landmarks && !onSelect && (
          <a className={styles.skipLink} href="#_website-content">
            Saltar al contenido
          </a>
        )}
        {renderRegion("header", document.shared?.header ?? [])}
        {renderRegion("page", page.elements)}
        {renderRegion("footer", document.shared?.footer ?? [])}
      </div>
    </div>
  );
}
