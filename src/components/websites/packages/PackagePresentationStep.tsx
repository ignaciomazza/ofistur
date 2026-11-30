"use client";
/* eslint-disable @next/next/no-img-element */
import type { WebPackageState } from "@/types/webPackages";
import { WebsiteIcon } from "../WebsiteIcon";
import styles from "../WebsitePackages.module.css";
import { PackageField as Field } from "./PackageField";
import type { PackageContentFields } from "./types";
import { slugify } from "./types";

type Props = PackageContentFields & {
  selected?: WebPackageState;
  slug: string;
  setSlug: (value: string) => void;
  setMedia: (value: "cover" | "gallery") => void;
};
export function PackagePresentationStep({
  content,
  patch,
  selected,
  slug,
  setSlug,
  setMedia,
}: Props) {
  return (
    <>
      <Field label="Nombre del paquete">
        <input
          value={content.title}
          maxLength={100}
          onChange={(e) => {
            const title = e.target.value;
            patch("title", title);
            if (!selected && (!slug || slug === slugify(content.title)))
              setSlug(slugify(title));
          }}
          placeholder="Ej. Escapada a Iguazú"
        />
      </Field>
      <Field
        label="Resumen"
        hint={`${content.summary.length}/500 · Se muestra en el catálogo.`}
      >
        <textarea
          rows={3}
          value={content.summary}
          maxLength={500}
          onChange={(e) => patch("summary", e.target.value)}
          placeholder="Qué hace especial este viaje, en dos o tres frases."
        />
      </Field>
      <div className={styles.grid}>
        <Field label="Destino">
          <input
            value={content.destination}
            maxLength={180}
            disabled={content.destinationOnRequest}
            onChange={(e) => patch("destination", e.target.value)}
            placeholder="Ciudad, región o país"
          />
        </Field>
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={content.destinationOnRequest}
            onChange={(e) => patch("destinationOnRequest", e.target.checked)}
          />
          Destino a consultar con el vendedor
        </label>
      </div>
      <div className={styles.media}>
        <div>
          {content.coverAssetId ? (
            <img
              src={`/api/websites/media/${content.coverAssetId}`}
              alt={content.coverAlt || "Portada del paquete"}
            />
          ) : (
            <div className={styles.noImage}>
              <WebsiteIcon name="image" size={30} />
              <span>La foto principal de tu propuesta</span>
            </div>
          )}
        </div>
        <div>
          <h3>Portada</h3>
          <p>Usá una foto propia o reutilizá una imagen de la biblioteca.</p>
          <button
            type="button"
            className={styles.button}
            onClick={() => setMedia("cover")}
          >
            {content.coverAssetId ? "Cambiar portada" : "Elegir portada"}
          </button>
          <Field label="Descripción de la imagen">
            <input
              value={content.coverAlt}
              maxLength={300}
              onChange={(e) => patch("coverAlt", e.target.value)}
              placeholder="Describí qué se ve en la foto"
            />
          </Field>
        </div>
      </div>
      <details className={styles.optionalDetails}>
        <summary>
          Más detalles <span>Descripción, galería y dirección</span>
          <WebsiteIcon name="chevron" size={14} />
        </summary>
        <div>
          <Field label="Descripción del viaje">
            <textarea
              rows={5}
              value={content.description}
              maxLength={10000}
              onChange={(e) => patch("description", e.target.value)}
              placeholder="La experiencia, los lugares y para quién puede ser una buena propuesta."
            />
          </Field>
          <div>
            <div className={styles.sectionHeading}>
              <h3>
                Galería <small>Opcional · Hasta 3 imágenes</small>
              </h3>
            </div>
            <div className={styles.gallery}>
              {content.galleryAssetIds.map((id, index) => (
                <div key={id}>
                  <img
                    src={`/api/websites/media/${id}`}
                    alt={`Imagen ${index + 1} de la galería`}
                  />
                  <button
                    type="button"
                    aria-label={`Quitar imagen ${index + 1}`}
                    onClick={() =>
                      patch(
                        "galleryAssetIds",
                        content.galleryAssetIds.filter((v) => v !== id),
                      )
                    }
                  >
                    ×
                  </button>
                </div>
              ))}
              {content.galleryAssetIds.length < 3 && (
                <button
                  type="button"
                  className={styles.button}
                  onClick={() => setMedia("gallery")}
                >
                  <WebsiteIcon name="plus" />
                  Agregar imagen
                </button>
              )}
            </div>
          </div>
          <Field
            label="Dirección de la ficha"
            hint={
              selected
                ? "La dirección queda estable aunque cambie el nombre."
                : "Se reserva al guardar el primer borrador."
            }
          >
            <div className={styles.slug}>
              <span>/viajes/</span>
              <input
                aria-label="Slug del paquete"
                value={slug}
                disabled={Boolean(selected)}
                maxLength={80}
                onChange={(e) => setSlug(slugify(e.target.value))}
              />
            </div>
          </Field>
        </div>
      </details>
    </>
  );
}
