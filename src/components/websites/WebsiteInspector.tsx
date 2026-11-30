import { WebsiteSelect } from "./WebsiteSelect";
import {
  PACKAGE_FIELDS,
  type PackageField,
  type WebPackageView,
} from "@/types/webPackages";
import { useEffect, useState, type ReactNode } from "react";
import type {
  WebsiteDocument,
  WebsiteElement,
  WebsiteLayoutValues,
} from "@/types/websites";
import {
  updateWebsiteLayout,
  websiteLayoutForDevice,
} from "@/lib/websites/responsive";
import { visitWebsiteElements } from "@/lib/websites/document";
import {
  updateWebsiteVisibility,
  websiteElementVisible,
} from "@/lib/websites/visibility";
import {
  WebsiteColorField,
  WebsiteIconButton,
  WebsiteSegments,
} from "./WebsiteControls";
import { WebsiteIcon, type WebsiteIconName } from "./WebsiteIcon";
import { WebsiteBackgroundControls } from "./WebsiteBackgroundControls";
import styles from "./WebsiteEditor.module.css";

export function WebsiteField({
  label,
  children,
  hideLabel = false,
}: {
  label: string;
  children: ReactNode;
  hideLabel?: boolean;
}) {
  return (
    <label className={styles.field}>
      <span className={hideLabel ? styles.srOnly : undefined}>{label}</span>
      {children}
    </label>
  );
}

function OptionalNumber({
  value,
  min = 1,
  max = 4000,
  placeholder = "Auto",
  onChange,
}: {
  value: number | null | undefined;
  min?: number;
  max?: number;
  placeholder?: string;
  onChange: (value: number | null) => void;
}) {
  const [draft, setDraft] = useState(value == null ? "" : String(value));
  useEffect(() => setDraft(value == null ? "" : String(value)), [value]);
  return (
    <span className={styles.numberControl}>
      <input
        type="number"
        min={min}
        max={max}
        value={draft}
        placeholder={placeholder}
        onChange={(event) => {
          const next = event.target.value;
          setDraft(next);
          if (!next) onChange(null);
          else if (
            Number.isFinite(Number(next)) &&
            Number(next) >= min &&
            Number(next) <= max
          )
            onChange(Number(next));
        }}
        onBlur={() => {
          if (
            draft &&
            (!Number.isFinite(Number(draft)) ||
              Number(draft) < min ||
              Number(draft) > max)
          )
            setDraft(value == null ? "" : String(value));
        }}
      />
      <span aria-hidden="true">px</span>
    </span>
  );
}

const alignments = [
  { value: "start", label: "Inicio", icon: "start" },
  { value: "center", label: "Centro", icon: "center" },
  { value: "end", label: "Final", icon: "end" },
  { value: "stretch", label: "Ocupar espacio", icon: "stretch" },
] as const;
const flows = [
  { value: "column", label: "Columna", icon: "column" },
  { value: "row", label: "Fila", icon: "row" },
  { value: "grid", label: "Grilla", icon: "grid" },
] as const;

function SectionHeading({
  icon,
  children,
}: {
  icon: WebsiteIconName;
  children: ReactNode;
}) {
  return (
    <h3 className={styles.panelTitle}>
      <WebsiteIcon name={icon} size={15} />
      {children}
    </h3>
  );
}

export function WebsiteInspector({
  element,
  packages = [],
  document,
  onChange,
  onImage,
  onBackgroundImage,
  onEditText,
  busy,
  previewMobile,
  onPreviewMobileChange,
  hiddenBy,
  onSelectHiddenParent,
}: {
  element: WebsiteElement;
  packages?: WebPackageView[];
  document: WebsiteDocument;
  onChange: (element: WebsiteElement) => void;
  onImage: () => void;
  onBackgroundImage: () => void;
  onEditText: () => void;
  busy: boolean;
  previewMobile: boolean;
  onPreviewMobileChange: (mobile: boolean) => void;
  hiddenBy?: WebsiteElement | null;
  onSelectHiddenParent?: (id: string) => void;
}) {
  const layoutDevice = previewMobile ? "mobile" : "desktop";
  const activeLayout = websiteLayoutForDevice(element.layout, layoutDevice);
  const hidden =
    Boolean(hiddenBy) || !websiteElementVisible(element, layoutDevice);
  const layout = (patch: Partial<WebsiteLayoutValues>) =>
    onChange({
      ...element,
      layout: updateWebsiteLayout(element.layout, layoutDevice, patch),
    });
  const appearance = (patch: Partial<WebsiteElement["appearance"]>) =>
    onChange({ ...element, appearance: { ...element.appearance, ...patch } });
  const linkOptions: { value: string; title: string }[] = [];
  for (const page of document.pages.filter((p) => !p.packageTemplate)) {
    linkOptions.push({ value: page.path, title: page.title });
    visitWebsiteElements({ ...document, pages: [page] }, (node) => {
      if (node.anchor)
        linkOptions.push({
          value: `${page.path}#${node.anchor}`,
          title: `${page.title} · ${node.label || node.anchor}`,
        });
    });
  }
  for (const p of packages)
    linkOptions.push({
      value: `/viajes/${p.slug}`,
      title: `Paquete · ${p.content.title}${p.status !== "PUBLISHED" ? " (borrador o pausado)" : ""}`,
    });
  const hasText = element.type === "text" || element.type === "button";
  const effectiveFlow = activeLayout.flow;
  const typeLabel = {
    text: "Texto",
    container: "Contenedor",
    image: "Imagen",
    button: "Botón",
  }[element.type];
  return (
    <fieldset disabled={busy} className={styles.inspector}>
      <div className={styles.inspectorHeading}>
        <span className={styles.elementBadge}>
          <WebsiteIcon name={element.type} size={19} />
        </span>
        <div>
          <span className={styles.eyebrow}>{typeLabel}</span>
          <h2>{element.label || typeLabel}</h2>
        </div>
        {hasText && (
          <WebsiteIconButton
            icon="edit"
            label="Editar texto en el lienzo"
            disabled={hidden}
            onClick={onEditText}
          />
        )}
      </div>
      <div
        className={styles.deviceControls}
        role="group"
        aria-label="Editar propiedades por dispositivo"
      >
        <span className={styles.deviceLabel}>
          Editando {previewMobile ? "celular" : "computadora"}
        </span>
        <div className={styles.miniSegments}>
          <WebsiteIconButton
            icon="desktop"
            label="Editar propiedades en computadora"
            aria-pressed={!previewMobile}
            onClick={() => onPreviewMobileChange(false)}
          />
          <WebsiteIconButton
            icon="phone"
            label="Editar propiedades en celular"
            aria-pressed={previewMobile}
            onClick={() => onPreviewMobileChange(true)}
          />
        </div>
      </div>
      <section className={styles.section}>
        <SectionHeading icon="package">Datos de paquetes</SectionHeading>
        {element.type === "container" ? (
          <>
            <label className={styles.visibilityOption}>
              <span>Repetir hijos por cada paquete</span>
              <input
                type="checkbox"
                checked={Boolean(element.packageCollection)}
                onChange={(e) => {
                  const next = { ...element };
                  if (e.target.checked)
                    next.packageCollection = { featuredOnly: false, limit: 12 };
                  else delete next.packageCollection;
                  onChange(next);
                }}
              />
            </label>
            {element.packageCollection && (
              <>
                <label className={styles.visibilityOption}>
                  <span>Solo destacados</span>
                  <input
                    type="checkbox"
                    checked={element.packageCollection.featuredOnly}
                    onChange={(e) =>
                      onChange({
                        ...element,
                        packageCollection: {
                          ...element.packageCollection!,
                          featuredOnly: e.target.checked,
                        },
                      })
                    }
                  />
                </label>
                <label className={styles.visibilityOption}>
                  <span>Excluir el paquete de esta ficha</span>
                  <input
                    type="checkbox"
                    checked={element.packageCollection.excludeCurrent ?? false}
                    onChange={(e) =>
                      onChange({
                        ...element,
                        packageCollection: {
                          ...element.packageCollection!,
                          excludeCurrent: e.target.checked,
                        },
                      })
                    }
                  />
                </label>
                <WebsiteField label="Cantidad máxima">
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={element.packageCollection.limit}
                    onChange={(e) =>
                      onChange({
                        ...element,
                        packageCollection: {
                          ...element.packageCollection!,
                          limit: Number(e.target.value),
                        },
                      })
                    }
                  />
                </WebsiteField>
                <p className={styles.hint}>
                  Diseñá una tarjeta con los hijos de este contenedor. La vista
                  previa la repite con los paquetes disponibles.
                </p>
              </>
            )}
          </>
        ) : (
          <WebsiteField label="Dato conectado">
            <WebsiteSelect
              aria-label="Dato conectado"
              value={element.packageField ?? ""}
              onValueChange={(nextValue) => {
                const next = { ...element };
                if (nextValue) next.packageField = nextValue as PackageField;
                else delete next.packageField;
                onChange(next);
              }}
            >
              <option value="">Contenido manual</option>
              {PACKAGE_FIELDS.filter((field) =>
                element.type === "image"
                  ? ["cover", "gallery1", "gallery2", "gallery3"].includes(
                      field,
                    )
                  : element.type === "button"
                    ? ["detailLink", "inquiryLink"].includes(field)
                    : ![
                        "cover",
                        "gallery1",
                        "gallery2",
                        "gallery3",
                        "detailLink",
                        "inquiryLink",
                      ].includes(field),
              ).map((field) => (
                <option key={field} value={field}>
                  {
                    {
                      notice: "Aviso de demostración",
                      servicesOnRequest: "Servicios a consultar",
                      title: "Nombre",
                      summary: "Resumen",
                      description: "Descripción",
                      destination: "Destino",
                      duration: "Duración",
                      schedule: "Fechas",
                      price: "Precio y condiciones",
                      inclusions: "Servicios incluidos",
                      exclusions: "Servicios no incluidos",
                      conditions: "Condiciones",
                      itinerary: "Itinerario",
                      scope: "Alcance",
                      cover: "Portada",
                      gallery1: "Galería 1",
                      gallery2: "Galería 2",
                      gallery3: "Galería 3",
                      detailLink: "Enlace a la ficha",
                      inquiryLink: "Consulta por WhatsApp",
                    }[field]
                  }
                </option>
              ))}
            </WebsiteSelect>
          </WebsiteField>
        )}
        {element.packageField && (
          <p className={styles.hint}>
            El contenido se carga desde{" "}
            <a href="/websites/packages">Paquetes</a>. Acá podés editar su
            diseño y sus tamaños.
          </p>
        )}
      </section>
      <section className={styles.visibilitySection}>
        <SectionHeading icon="eye">Visibilidad</SectionHeading>
        <div className={styles.visibilityOptions}>
          {(["desktop", "mobile"] as const).map((device) => (
            <label key={device} className={styles.visibilityOption}>
              <WebsiteIcon
                name={device === "desktop" ? "desktop" : "phone"}
                size={15}
              />
              <span>{device === "desktop" ? "Computadora" : "Celular"}</span>
              <input
                type="checkbox"
                aria-label={`Mostrar en ${device === "desktop" ? "computadora" : "celular"}`}
                checked={websiteElementVisible(element, device)}
                onChange={(event) =>
                  onChange(
                    updateWebsiteVisibility(
                      element,
                      device,
                      event.target.checked,
                    ),
                  )
                }
              />
            </label>
          ))}
        </div>
        {hidden && (
          <div className={styles.visibilityNotice} role="status">
            <WebsiteIcon name="eyeOff" size={14} />
            <div>
              {hiddenBy ? (
                <>Oculto por «{hiddenBy.label || "Contenedor"}».</>
              ) : (
                <>Oculto en {previewMobile ? "celular" : "computadora"}.</>
              )}
              {hiddenBy ? (
                <button
                  type="button"
                  onClick={() => onSelectHiddenParent?.(hiddenBy.id)}
                >
                  Ir al contenedor
                </button>
              ) : (
                <span>Podés recuperarlo desde estos controles.</span>
              )}
            </div>
          </div>
        )}
      </section>
      {hasText && !hidden && !element.packageField && (
        <p className={styles.inspectorNote}>
          Escribí directamente sobre el texto.
        </p>
      )}
      {(element.type === "button" || element.type === "image") && (
        <section className={styles.section}>
          <SectionHeading icon="link">Acción</SectionHeading>
          {element.type === "button" && (
            <WebsiteField label="Estilo del enlace">
              <WebsiteSelect
                aria-label="Estilo del enlace"
                value={element.variant ?? "solid"}
                onValueChange={(nextValue) =>
                  onChange({
                    ...element,
                    variant: nextValue as "solid" | "outline" | "text",
                  })
                }
              >
                <option value="solid">Botón sólido</option>
                <option value="outline">Botón con borde</option>
                <option value="text">Enlace de texto</option>
              </WebsiteSelect>
            </WebsiteField>
          )}
          <WebsiteField label="Página o sección">
            <WebsiteSelect
              aria-label="Página o sección"
              disabled={Boolean(element.packageField)}
              value={
                linkOptions.some((option) => element.href === option.value)
                  ? (element.href ?? "")
                  : ""
              }
              onValueChange={(nextValue) => {
                if (nextValue || element.type === "image")
                  onChange({ ...element, href: nextValue });
              }}
            >
              <option value="">
                {element.type === "image" ? "Sin enlace" : "Elegir destino…"}
              </option>
              {linkOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.title}
                </option>
              ))}
            </WebsiteSelect>
          </WebsiteField>
          <WebsiteField
            label={
              element.type === "image"
                ? "Enlace de la imagen (opcional)"
                : "Enlace"
            }
          >
            <input
              disabled={Boolean(element.packageField)}
              value={element.href ?? ""}
              onChange={(event) =>
                onChange({ ...element, href: event.target.value })
              }
              placeholder="/contacto, https://…, mailto:… o tel:…"
            />
          </WebsiteField>
        </section>
      )}
      {element.type === "image" && (
        <section className={styles.section}>
          <SectionHeading icon="image">Imagen</SectionHeading>
          <WebsiteField label="Descripción">
            <input
              disabled={Boolean(element.packageField)}
              value={element.alt}
              maxLength={300}
              onChange={(event) =>
                onChange({ ...element, alt: event.target.value })
              }
              placeholder="Qué muestra la imagen"
            />
          </WebsiteField>
          <WebsiteField label="Proporción de imagen">
            <WebsiteSelect
              aria-label="Proporción de imagen"
              value={element.aspectRatio ?? ""}
              onValueChange={(nextValue) =>
                onChange({
                  ...element,
                  aspectRatio: nextValue
                    ? (nextValue as "16:9" | "4:3" | "1:1" | "3:4")
                    : null,
                })
              }
            >
              <option value="">Original</option>
              <option value="16:9">Panorámica · 16:9</option>
              <option value="4:3">Horizontal · 4:3</option>
              <option value="1:1">Cuadrada · 1:1</option>
              <option value="3:4">Vertical · 3:4</option>
            </WebsiteSelect>
          </WebsiteField>
          <WebsiteField label="Ajuste de imagen">
            <WebsiteSelect
              aria-label="Ajuste de imagen"
              value={element.fit ?? "cover"}
              onValueChange={(nextValue) =>
                onChange({
                  ...element,
                  fit: nextValue as "cover" | "contain",
                })
              }
            >
              <option value="cover">Cubrir y recortar</option>
              <option value="contain">Mostrar completa</option>
            </WebsiteSelect>
          </WebsiteField>
          <button
            type="button"
            className={`${styles.button} ${styles.mediaPickerButton}`}
            disabled={Boolean(element.packageField)}
            onClick={onImage}
          >
            <WebsiteIcon name="image" size={16} />
            {element.assetId ? "Cambiar imagen" : "Elegir imagen"}
          </button>
          <p className={styles.hint}>
            Tus fotos y logos, disponibles en todas las páginas.
          </p>
        </section>
      )}
      {element.type === "container" && (
        <WebsiteBackgroundControls
          element={element}
          device={layoutDevice}
          defaultTextColor={document.theme.color}
          onChange={onChange}
          onImage={onBackgroundImage}
        />
      )}
      <section className={styles.section}>
        <SectionHeading icon="size">Tamaño</SectionHeading>
        <div className={styles.row}>
          <WebsiteField label="Ancho">
            <OptionalNumber
              value={activeLayout.width}
              placeholder="Disponible"
              onChange={(width) => layout({ width })}
            />
          </WebsiteField>
          <WebsiteField label="Alto">
            <OptionalNumber
              value={activeLayout.height}
              onChange={(height) => layout({ height })}
            />
          </WebsiteField>
        </div>
        <details className={styles.limits}>
          <summary>
            <WebsiteIcon name="chevron" size={12} />
            Mínimos y máximos
          </summary>
          <div className={`${styles.row} ${styles.detailsContent}`}>
            <WebsiteField label="Ancho mínimo">
              <OptionalNumber
                value={activeLayout.minWidth}
                placeholder="Sin límite"
                onChange={(minWidth) => layout({ minWidth })}
              />
            </WebsiteField>
            <WebsiteField label="Ancho máximo">
              <OptionalNumber
                value={activeLayout.maxWidth}
                placeholder="Sin límite"
                onChange={(maxWidth) => layout({ maxWidth })}
              />
            </WebsiteField>
            <WebsiteField label="Alto mínimo">
              <OptionalNumber
                value={activeLayout.minHeight}
                placeholder="Sin límite"
                onChange={(minHeight) => layout({ minHeight })}
              />
            </WebsiteField>
            <WebsiteField label="Alto máximo">
              <OptionalNumber
                value={activeLayout.maxHeight}
                placeholder="Sin límite"
                onChange={(maxHeight) => layout({ maxHeight })}
              />
            </WebsiteField>
          </div>
        </details>
        <WebsiteSegments
          label="Posición del bloque"
          value={activeLayout.selfAlign}
          options={alignments}
          onChange={(selfAlign) => layout({ selfAlign })}
        />
      </section>
      {element.type === "container" && (
        <section className={styles.section}>
          <SectionHeading icon="grid">Distribución</SectionHeading>
          <label className={styles.visibilityOption}>
            <span>Desplegar como menú en celular</span>
            <input
              type="checkbox"
              checked={element.mobileMenu ?? false}
              onChange={(event) =>
                onChange({ ...element, mobileMenu: event.target.checked })
              }
            />
          </label>
          {element.mobileMenu && (
            <p className={styles.hint}>
              Los enlaces se editan acá. Probá el menú en la vista previa.
            </p>
          )}
          <label className={styles.visibilityOption}>
            <span>Apilar columnas en pantallas medianas</span>
            <input
              type="checkbox"
              checked={element.layout.stackOnTablet ?? false}
              onChange={(event) =>
                onChange({
                  ...element,
                  layout: {
                    ...element.layout,
                    stackOnTablet: event.target.checked,
                  },
                })
              }
            />
          </label>
          <WebsiteSegments
            label={layoutDevice === "desktop" ? "En computadora" : "En celular"}
            value={effectiveFlow}
            options={flows}
            onChange={(flow) => layout({ flow })}
          />
          <div className={styles.row}>
            {effectiveFlow === "grid" && (
              <WebsiteField label="Columnas">
                <input
                  type="number"
                  min={1}
                  max={layoutDevice === "desktop" ? 6 : 3}
                  value={activeLayout.columns}
                  onChange={(event) =>
                    layout({ columns: Number(event.target.value) })
                  }
                />
              </WebsiteField>
            )}
            <WebsiteField label="Separación">
              <OptionalNumber
                value={activeLayout.gap}
                min={0}
                max={120}
                onChange={(gap) => layout({ gap: gap ?? 0 })}
              />
            </WebsiteField>
          </div>
          <WebsiteSegments
            label="Alineación del contenido"
            value={activeLayout.align}
            options={alignments}
            onChange={(align) => layout({ align })}
          />
        </section>
      )}
      <section className={styles.section}>
        <SectionHeading icon="spacing">Espaciado</SectionHeading>
        <WebsiteField label="Interior">
          <OptionalNumber
            value={activeLayout.padding}
            min={0}
            max={160}
            onChange={(padding) => layout({ padding: padding ?? 0 })}
          />
        </WebsiteField>
        <div className={styles.row}>
          <WebsiteField label="Exterior arriba">
            <OptionalNumber
              value={activeLayout.marginTop}
              min={0}
              max={240}
              onChange={(marginTop) => layout({ marginTop: marginTop ?? 0 })}
            />
          </WebsiteField>
          <WebsiteField label="Exterior abajo">
            <OptionalNumber
              value={activeLayout.marginBottom}
              min={0}
              max={240}
              onChange={(marginBottom) =>
                layout({ marginBottom: marginBottom ?? 0 })
              }
            />
          </WebsiteField>
        </div>
      </section>
      <details className={`${styles.section} ${styles.disclosure}`}>
        <summary>
          <WebsiteIcon name="palette" size={15} />
          Apariencia
          <WebsiteIcon name="chevron" size={13} />
        </summary>
        <div className={styles.detailsContent}>
          {element.type !== "container" &&
            !(
              element.type === "button" &&
              element.variant &&
              element.variant !== "solid"
            ) && (
              <WebsiteColorField
                label={element.type === "button" ? "Fondo del botón" : "Fondo"}
                value={element.appearance.background}
                onChange={(background) => appearance({ background })}
              />
            )}
          <div className={styles.row}>
            <WebsiteField label="Grosor del borde">
              <OptionalNumber
                value={element.appearance.border?.width ?? 0}
                min={0}
                max={6}
                onChange={(width) =>
                  appearance({
                    border: {
                      color: element.appearance.border?.color ?? "#d9d5cc",
                      width: width ?? 0,
                    },
                  })
                }
              />
            </WebsiteField>
            <WebsiteColorField
              label="Color del borde"
              value={element.appearance.border?.color ?? "#d9d5cc"}
              onChange={(color) =>
                appearance({
                  border: {
                    width: element.appearance.border?.width ?? 1,
                    color: color ?? "#d9d5cc",
                  },
                })
              }
            />
          </div>
          <div className={styles.row}>
            <WebsiteField label="Esquinas">
              <OptionalNumber
                value={element.appearance.radius}
                min={0}
                max={100}
                onChange={(radius) => appearance({ radius: radius ?? 0 })}
              />
            </WebsiteField>
            {!(
              element.type === "button" &&
              element.variant &&
              element.variant !== "solid"
            ) && (
              <div className={styles.field}>
                <span>Fondo</span>
                <button
                  type="button"
                  className={styles.button}
                  onClick={() => appearance({ background: null })}
                >
                  Quitar color
                </button>
              </div>
            )}
          </div>
        </div>
      </details>
      <details className={`${styles.section} ${styles.disclosure}`}>
        <summary>
          <WebsiteIcon name="settings" size={15} />
          Identidad
          <WebsiteIcon name="chevron" size={13} />
        </summary>
        <div className={styles.detailsContent}>
          <WebsiteField label="Nombre del elemento">
            <input
              value={element.label}
              maxLength={100}
              onChange={(event) =>
                onChange({ ...element, label: event.target.value })
              }
            />
          </WebsiteField>
          <WebsiteField label="Ancla de sección">
            <input
              value={element.anchor ?? ""}
              placeholder="ejemplo: consultas"
              onChange={(event) =>
                onChange({ ...element, anchor: event.target.value || null })
              }
            />
          </WebsiteField>
        </div>
      </details>
    </fieldset>
  );
}
