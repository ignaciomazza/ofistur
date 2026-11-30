"use client";
/* eslint-disable @next/next/no-img-element */
import { packageLabels } from "@/lib/web-packages/content";
import type { WebPackageState } from "@/types/webPackages";
import type { WebPackageSiteContext } from "@/types/webPackages";
import styles from "../WebsitePackages.module.css";
import { WebsiteSelect } from "../WebsiteSelect";
import { PackageField as Field } from "./PackageField";
import type { PackageContentFields } from "./types";

type Props = PackageContentFields & {
  selected?: WebPackageState;
  issues: string[];
  revision: string;
  setRevision: (value: string) => void;
  busy: boolean;
  dirty: boolean;
  site: WebPackageSiteContext | null;
  publicHref: string;
  action: (
    kind: "save" | "publish" | "pause" | "archive" | "restore",
  ) => Promise<void>;
};
export function PackageReviewStep({
  content,
  patch,
  selected,
  issues,
  revision,
  setRevision,
  busy,
  dirty,
  site,
  publicHref,
  action,
}: Props) {
  const labels = packageLabels(content);
  return (
    <>
      <div className={styles.sectionHeading}>
        <h3>Prepará la consulta</h3>
        <p>
          El visitante hablará con una persona. La consulta identifica el
          paquete y enlaza su ficha.
        </p>
      </div>
      <div className={styles.grid}>
        <Field label="Nombre del contacto comercial">
          <input
            value={content.contact.name}
            maxLength={100}
            onChange={(e) =>
              patch("contact", {
                ...content.contact,
                name: e.target.value,
              })
            }
          />
        </Field>
        <Field
          label="WhatsApp comercial"
          hint="Código de país y número, sin + ni espacios. Ej. 54911…"
        >
          <input
            inputMode="tel"
            value={content.contact.whatsapp}
            maxLength={15}
            onChange={(e) =>
              patch("contact", {
                ...content.contact,
                whatsapp: e.target.value.replace(/\D/g, ""),
              })
            }
          />
        </Field>
      </div>
      <div className={styles.grid}>
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={content.featured}
            onChange={(e) => patch("featured", e.target.checked)}
          />
          Destacar en la portada
        </label>
        <Field
          label="Orden en el catálogo"
          hint="Los números más bajos aparecen primero."
        >
          <input
            type="number"
            min={0}
            max={9999}
            value={content.order}
            onChange={(e) => patch("order", Number(e.target.value))}
          />
        </Field>
      </div>
      <label className={styles.check}>
        <input
          type="checkbox"
          checked={content.demo}
          onChange={(e) => patch("demo", e.target.checked)}
        />
        Es un ejemplo de demostración (se avisa al visitante)
      </label>
      <section
        className={issues.length ? styles.checklist : styles.ready}
        aria-label="Revisión antes de publicar"
      >
        <h3>
          {issues.length
            ? `${issues.length} ${issues.length === 1 ? "dato pendiente" : "datos pendientes"}`
            : "Listo para publicar"}
        </h3>
        {issues.length ? (
          <ul>
            {issues.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
        ) : (
          <p>
            La información básica está completa. Guardá el borrador y publicalo
            cuando hayas revisado la propuesta.
          </p>
        )}
      </section>
      <div className={styles.previewCard}>
        <div>
          {content.coverAssetId && (
            <img
              src={`/api/websites/media/${content.coverAssetId}`}
              alt={content.coverAlt}
            />
          )}
        </div>
        <div>
          {content.demo && <small>EJEMPLO LOCAL</small>}
          <h3>{content.title || "Nombre de la propuesta"}</h3>
          <p>{content.summary || "El resumen de tu paquete."}</p>
          <p>
            {labels.duration} · {labels.schedule}
          </p>
          <strong>{labels.price}</strong>
        </div>
      </div>
      {!content.description && (
        <p className={styles.hint}>
          Para una ficha más útil, podés sumar una descripción ampliada.
        </p>
      )}
      {selected && (
        <details className={styles.history}>
          <summary>Versiones y estado</summary>
          <Field label="Revisión anterior">
            <WebsiteSelect
              aria-label="Revisión anterior"
              value={revision}
              onValueChange={(nextValue) => setRevision(nextValue)}
            >
              <option value="">Elegí una revisión</option>
              {selected.revisions.map((r) => (
                <option key={r.id} value={r.id}>
                  Versión {r.number}
                  {r.isDraft ? " · borrador actual" : ""}
                  {r.isPublished ? " · publicada" : ""}
                </option>
              ))}
            </WebsiteSelect>
          </Field>
          <div className={styles.actions}>
            <button
              type="button"
              className={styles.button}
              disabled={busy || dirty || !revision}
              onClick={() => void action("restore")}
            >
              Recuperar como borrador
            </button>
            {site?.canPublish && selected.status === "PUBLISHED" && (
              <button
                type="button"
                className={styles.button}
                disabled={busy || dirty}
                onClick={() => void action("pause")}
              >
                Pausar publicación
              </button>
            )}
            {site?.canPublish && selected.status !== "ARCHIVED" && (
              <button
                type="button"
                className={styles.button}
                disabled={busy || dirty}
                onClick={() => void action("archive")}
              >
                Archivar paquete
              </button>
            )}
          </div>
          <p className={styles.hint}>
            Recuperar no modifica la versión pública. Pausar o archivar retira
            el paquete del catálogo; se conserva su historial.
          </p>
          {selected.status === "PUBLISHED" && (
            <a href={publicHref} target="_blank" rel="noreferrer">
              Abrir ficha publicada ↗
            </a>
          )}
        </details>
      )}
    </>
  );
}
