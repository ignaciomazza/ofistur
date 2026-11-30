"use client";
/* eslint-disable @next/next/no-img-element */
import styles from "../WebsitePackages.module.css";
import { WebsiteSelect } from "../WebsiteSelect";
import { PackageField as Field } from "./PackageField";
import type { PackageContentFields } from "./types";

type Props = PackageContentFields;
export function PackageServicesStep({ content, patch }: Props) {
  return (
    <>
      <div className={styles.sectionHeading}>
        <h3>Qué incluye la propuesta</h3>
        <p>
          Marcá solo lo confirmado. Los servicios pendientes no se muestran como
          incluidos ni excluidos.
        </p>
      </div>
      <div className={styles.services}>
        {content.services.map((service, index) => (
          <div key={index}>
            <div className={styles.serviceRow}>
              <strong>{service.name}</strong>
              <WebsiteSelect
                aria-label={`Estado de ${service.name}`}
                value={service.status}
                onValueChange={(nextValue) =>
                  patch(
                    "services",
                    content.services.map((v, i) =>
                      i === index
                        ? {
                            ...v,
                            status: nextValue as typeof service.status,
                          }
                        : v,
                    ),
                  )
                }
              >
                <option value="UNKNOWN">Sin confirmar</option>
                <option value="INCLUDED">Incluido</option>
                <option value="EXCLUDED">No incluido</option>
                <option value="ON_REQUEST">A consultar</option>
              </WebsiteSelect>
            </div>
            {service.status !== "UNKNOWN" && (
              <Field label={`Detalle de ${service.name}`}>
                <input
                  value={service.detail}
                  maxLength={600}
                  onChange={(e) =>
                    patch(
                      "services",
                      content.services.map((v, i) =>
                        i === index ? { ...v, detail: e.target.value } : v,
                      ),
                    )
                  }
                  placeholder="Qué servicio se confirma y con qué alcance"
                />
              </Field>
            )}
          </div>
        ))}
      </div>
      <Field
        label="Alcance de la propuesta a medida"
        hint="Completalo si todavía no hay servicios incluidos confirmados."
      >
        <textarea
          rows={3}
          value={content.scope}
          maxLength={2500}
          onChange={(e) => patch("scope", e.target.value)}
          placeholder="Qué se define con el vendedor y cómo se prepara la cotización."
        />
      </Field>
      <Field label="Itinerario (opcional)">
        <textarea
          rows={5}
          value={content.itinerary}
          maxLength={6000}
          onChange={(e) => patch("itinerary", e.target.value)}
          placeholder="Recorrido o actividades, únicamente cuando estén confirmados."
        />
      </Field>
      <Field label="Condiciones y aclaraciones">
        <textarea
          rows={4}
          value={content.conditions}
          maxLength={5000}
          onChange={(e) => patch("conditions", e.target.value)}
          placeholder="Disponibilidad, documentación requerida y condiciones propias de esta propuesta."
        />
      </Field>
    </>
  );
}
