"use client";
/* eslint-disable @next/next/no-img-element */
import { useRef, useState } from "react";
import { PackageCatalogPagination } from "./packages/PackageCatalogPagination";
import type { WebPackageCatalogItem } from "@/types/webPackages";
import { WebsiteIcon } from "./WebsiteIcon";
import { WebsiteSelect } from "./WebsiteSelect";
import styles from "./WebsitePackages.module.css";

export const PACKAGE_STATUS_LABELS = {
  DRAFT: "Borrador",
  PUBLISHED: "Publicado",
  PAUSED: "Pausado",
  ARCHIVED: "Archivado",
};
type Props = {
  view: "grid" | "list";
  onViewChange: (view: "grid" | "list") => void;
  sort: string;
  onSortChange: (value: string) => void;
  items: WebPackageCatalogItem[];
  total: number;
  page: number;
  pages: number;
  pageSize: number;
  onPageChange: (value: number) => void;
  loading: boolean;
  error: string;
  onRetry: () => void;
  busy: boolean;
  search: string;
  onSearch: (value: string) => void;
  filter: string;
  onFilter: (value: string) => void;
  onChoose: (item: WebPackageCatalogItem) => void;
  onCreate: () => void;
  publicUrl?: string;
};
export function WebsitePackagesOverview({
  total,
  page,
  pages,
  pageSize,
  onPageChange,
  loading,
  error,
  onRetry,
  busy,
  view,
  onViewChange,
  sort,
  onSortChange,
  items,
  search,
  onSearch,
  filter,
  onFilter,
  onChoose,
  onCreate,
  publicUrl,
}: Props) {
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersActive = filter !== "ALL" || sort !== "recent";
  const libraryRef = useRef<HTMLElement>(null);
  const changePage = (value: number) => {
    onPageChange(value);
    libraryRef.current?.focus({ preventScroll: true });
    libraryRef.current?.scrollIntoView({ block: "start" });
  };
  const clearFilters = () => {
    onFilter("ALL");
    onSortChange("recent");
  };
  return (
    <section
      ref={libraryRef}
      tabIndex={-1}
      aria-busy={loading}
      className={styles.library}
      aria-label="Biblioteca de paquetes"
    >
      <div className={styles.libraryTools}>
        <label className={styles.searchBox}>
          <WebsiteIcon name="search" size={18} />
          <input
            type="search"
            maxLength={280}
            aria-label="Buscar paquetes"
            placeholder="Buscar por nombre o destino"
            value={search}
            onChange={(e) => onSearch(e.target.value)}
          />
          {search && (
            <button
              type="button"
              aria-label="Limpiar búsqueda"
              onClick={() => onSearch("")}
            >
              <WebsiteIcon name="close" size={14} />
            </button>
          )}
        </label>
        <button
          type="button"
          className={styles.filterButton}
          aria-expanded={filtersOpen}
          aria-controls="package-filters"
          data-active={filtersActive || undefined}
          onClick={() => setFiltersOpen((open) => !open)}
        >
          <WebsiteIcon name="settings" size={16} />
          <span>
            {filter === "ALL"
              ? "Filtros"
              : PACKAGE_STATUS_LABELS[
                  filter as keyof typeof PACKAGE_STATUS_LABELS
                ]}
          </span>
        </button>
        <div
          className={styles.viewToggle}
          role="group"
          aria-label="Vista del catálogo"
        >
          {(["list", "grid"] as const).map((value) => (
            <button
              key={value}
              type="button"
              title={value === "list" ? "Vista de lista" : "Vista de tarjetas"}
              aria-label={
                value === "list" ? "Vista de lista" : "Vista de tarjetas"
              }
              aria-pressed={view === value}
              onClick={() => onViewChange(value)}
            >
              <WebsiteIcon
                name={value === "list" ? "list" : "grid"}
                size={17}
              />
            </button>
          ))}
        </div>
      </div>
      {filtersOpen && (
        <div className={styles.filterPanel} id="package-filters">
          <label className={styles.field}>
            <span>Estado</span>
            <WebsiteSelect
              aria-label="Estado"
              value={filter}
              onValueChange={onFilter}
            >
              <option value="ALL">Todos los estados</option>
              {Object.entries(PACKAGE_STATUS_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </WebsiteSelect>
          </label>
          <label className={styles.field}>
            <span>Ordenar por</span>
            <WebsiteSelect
              aria-label="Orden de paquetes"
              value={sort}
              onValueChange={onSortChange}
            >
              <option value="recent">Más recientes</option>
              <option value="title">Nombre · A a Z</option>
              <option value="order">Orden en la web</option>
            </WebsiteSelect>
          </label>
          {filtersActive && (
            <button
              type="button"
              className={styles.textButton}
              onClick={clearFilters}
            >
              Restablecer
            </button>
          )}
        </div>
      )}
      <div className={styles.resultsBar}>
        <p role="status">
          {loading ? (
            "Cargando paquetes…"
          ) : (
            <>
              {pages > 1
                ? `Mostrando ${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, total)} de `
                : ""}
              {total} {total === 1 ? "paquete" : "paquetes"}
            </>
          )}
          {search ? ` para «${search}»` : ""}
          {filtersActive && !filtersOpen && (
            <button type="button" onClick={clearFilters}>
              Restablecer filtros
            </button>
          )}
        </p>
        {publicUrl && (
          <a href={`${publicUrl}/viajes`} target="_blank" rel="noreferrer">
            Ver en la web
            <WebsiteIcon name="external" size={13} />
          </a>
        )}
      </div>
      {loading ? (
        <p className={styles.loading} role="status">
          Cargando propuestas…
        </p>
      ) : error ? (
        <div className={styles.error} role="alert">
          {error}
          <button type="button" className={styles.button} onClick={onRetry}>
            Volver a intentar
          </button>
        </div>
      ) : items.length ? (
        <section
          aria-label="Catálogo de paquetes"
          className={view === "list" ? styles.packageTable : styles.packageGrid}
        >
          {view === "list" && (
            <div className={styles.tableHead} aria-hidden="true">
              <span />
              <span>Paquete</span>
              <span>Tarifa</span>
              <span>Estado</span>
              <span />
            </div>
          )}
          {items.map((p) => {
            const c = p;
            return (
              <button
                type="button"
                key={p.id}
                className={styles.packageTile}
                disabled={busy}
                onClick={() => onChoose(p)}
                aria-label={`Editar ${c.title}`}
              >
                <span className={styles.tileImage}>
                  {c.coverAssetId ? (
                    <img src={`/api/websites/media/${c.coverAssetId}`} alt="" />
                  ) : (
                    <WebsiteIcon name="image" size={22} />
                  )}
                </span>
                <span className={styles.tileInfo}>
                  <strong>{c.title}</strong>
                  <span className={styles.tileDestination}>
                    {c.destination || "Destino a consultar"}
                    {c.demo && <small> · Ejemplo local</small>}
                  </span>
                  {p.hasUnpublishedChanges && p.status === "PUBLISHED" && (
                    <span className={styles.pendingNote}>
                      Cambios sin publicar
                    </span>
                  )}
                </span>
                <span className={styles.tilePrice}>{p.price}</span>
                <span
                  className={styles.tileState}
                  data-state={p.publicationExpired ? "EXPIRED" : p.status}
                >
                  <span />
                  {p.publicationExpired
                    ? "Vencido"
                    : PACKAGE_STATUS_LABELS[p.status]}
                </span>
                <span className={styles.tileEdit}>
                  <WebsiteIcon name="chevron" size={15} />
                </span>
              </button>
            );
          })}
        </section>
      ) : (
        <section className={styles.libraryEmpty}>
          <WebsiteIcon name={search ? "search" : "package"} size={27} />
          <h2>
            {search || filter !== "ALL"
              ? "No encontramos paquetes"
              : "Todavía no hay paquetes"}
          </h2>
          <p>
            {search || filter !== "ALL"
              ? "Probá con otro nombre, destino o estado."
              : "Creá tu primera propuesta para mostrarla en la web."}
          </p>
          {search || filter !== "ALL" ? (
            <button
              type="button"
              className={styles.button}
              onClick={() => {
                onSearch("");
                clearFilters();
              }}
            >
              Limpiar filtros
            </button>
          ) : (
            <button type="button" className={styles.primary} onClick={onCreate}>
              <WebsiteIcon name="plus" size={16} />
              Nuevo paquete
            </button>
          )}
        </section>
      )}
      <PackageCatalogPagination
        page={page}
        pages={pages}
        disabled={loading || busy || Boolean(error)}
        onChange={changePage}
      />
    </section>
  );
}
