"use client";
import { packagePageNumbers } from "@/lib/web-packages/catalog";
import { WebsiteIcon } from "../WebsiteIcon";
import styles from "../WebsitePackages.module.css";

type Props = {
  page: number;
  pages: number;
  disabled: boolean;
  onChange: (page: number) => void;
};
export function PackageCatalogPagination({
  page,
  pages,
  disabled,
  onChange,
}: Props) {
  if (pages <= 1) return null;
  return (
    <nav className={styles.pagination} aria-label="Páginas de paquetes">
      <button
        type="button"
        className={styles.pageButton}
        disabled={disabled || page === 1}
        onClick={() => onChange(page - 1)}
        aria-label="Página anterior de paquetes"
      >
        <WebsiteIcon name="back" size={15} />
        <span>Anterior</span>
      </button>
      <div className={styles.pageNumbers}>
        {packagePageNumbers(page, pages).map((value, index) =>
          value === "gap" ? (
            <span key={`gap-${index}`} aria-hidden="true">
              …
            </span>
          ) : (
            <button
              type="button"
              key={value}
              className={styles.pageButton}
              aria-current={value === page ? "page" : undefined}
              aria-label={`Página ${value} de paquetes`}
              disabled={disabled}
              onClick={() => onChange(value)}
            >
              {value}
            </button>
          ),
        )}
      </div>
      <span className={styles.mobilePage}>
        Página {page} de {pages}
      </span>
      <button
        type="button"
        className={styles.pageButton}
        disabled={disabled || page === pages}
        onClick={() => onChange(page + 1)}
        aria-label="Página siguiente de paquetes"
      >
        <span>Siguiente</span>
        <WebsiteIcon name="chevron" size={15} />
      </button>
    </nav>
  );
}
