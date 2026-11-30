"use client";
/* eslint-disable @next/next/no-img-element */
import type { WebPackageContent } from "@/types/webPackages";
import { WebsiteIcon } from "../WebsiteIcon";
import styles from "../WebsitePackages.module.css";
import { WebsiteSelect } from "../WebsiteSelect";
import { PackageField as Field } from "./PackageField";
import type { PackageContentFields } from "./types";

type Props = PackageContentFields;
export function PackageDatesPriceStep({ content, patch }: Props) {
  return (
    <>
      <div className={styles.sectionHeading}>
        <h3>Duración y fechas</h3>
        <p>
          Elegí la modalidad real. A consultar es una opción válida; pendiente
          significa que falta decidir.
        </p>
      </div>
      <Field label="Duración">
        <WebsiteSelect
          aria-label="Duración"
          value={content.duration.mode}
          onValueChange={(nextValue) =>
            patch("duration", {
              ...content.duration,
              mode: nextValue as WebPackageContent["duration"]["mode"],
            })
          }
        >
          <option value="UNCONFIRMED">Pendiente de definir</option>
          <option value="EXACT">Duración exacta</option>
          <option value="MINIMUM">Estadía mínima</option>
          <option value="ON_REQUEST">A consultar</option>
        </WebsiteSelect>
      </Field>
      {["EXACT", "MINIMUM"].includes(content.duration.mode) && (
        <div className={styles.grid}>
          {(["days", "nights"] as const).map((key, index) => (
            <Field key={key} label={index ? "Noches" : "Días"}>
              <input
                type="number"
                min={0}
                max={365}
                value={content.duration[key] ?? ""}
                onChange={(e) =>
                  patch("duration", {
                    ...content.duration,
                    [key]:
                      e.target.value === "" ? null : Number(e.target.value),
                  })
                }
              />
            </Field>
          ))}
        </div>
      )}
      <Field label="Modalidad de fechas">
        <WebsiteSelect
          aria-label="Modalidad de fechas"
          value={content.schedule.mode}
          onValueChange={(nextValue) =>
            patch("schedule", {
              ...content.schedule,
              mode: nextValue as WebPackageContent["schedule"]["mode"],
            })
          }
        >
          <option value="UNCONFIRMED">Pendiente de definir</option>
          <option value="FIXED">Salidas con fecha fija</option>
          <option value="SEASON">Propuesta de temporada</option>
          <option value="ON_REQUEST">Fechas a coordinar</option>
        </WebsiteSelect>
      </Field>
      {content.schedule.mode === "FIXED" && (
        <div className={styles.repeater}>
          {content.schedule.departures.map((d, index) => (
            <div key={index} className={styles.dateRow}>
              <Field label={`Salida ${index + 1}`}>
                <input
                  type="date"
                  value={d.date}
                  onChange={(e) =>
                    patch("schedule", {
                      ...content.schedule,
                      departures: content.schedule.departures.map((v, i) =>
                        i === index ? { ...v, date: e.target.value } : v,
                      ),
                    })
                  }
                />
              </Field>
              <Field label={`Vuelta ${index + 1} (opcional)`}>
                <input
                  type="date"
                  value={d.returnDate}
                  onChange={(e) =>
                    patch("schedule", {
                      ...content.schedule,
                      departures: content.schedule.departures.map((v, i) =>
                        i === index
                          ? {
                              ...v,
                              returnDate: e.target.value,
                            }
                          : v,
                      ),
                    })
                  }
                />
              </Field>
              <button
                type="button"
                className={styles.iconButton}
                aria-label={`Quitar salida ${index + 1}`}
                onClick={() =>
                  patch("schedule", {
                    ...content.schedule,
                    departures: content.schedule.departures.filter(
                      (_, i) => i !== index,
                    ),
                  })
                }
              >
                <WebsiteIcon name="trash" />
              </button>
            </div>
          ))}
          <button
            type="button"
            className={styles.button}
            disabled={content.schedule.departures.length >= 20}
            onClick={() =>
              patch("schedule", {
                ...content.schedule,
                departures: [
                  ...content.schedule.departures,
                  { date: "", returnDate: "" },
                ],
              })
            }
          >
            Agregar salida
          </button>
        </div>
      )}
      {content.schedule.mode === "SEASON" && (
        <div className={styles.repeater}>
          {content.schedule.periods.map((p, index) => (
            <div key={index} className={styles.dateRow}>
              <Field label={`Temporada ${index + 1}: desde`}>
                <input
                  type="date"
                  value={p.from}
                  onChange={(e) =>
                    patch("schedule", {
                      ...content.schedule,
                      periods: content.schedule.periods.map((v, i) =>
                        i === index ? { ...v, from: e.target.value } : v,
                      ),
                    })
                  }
                />
              </Field>
              <Field label={`Temporada ${index + 1}: hasta`}>
                <input
                  type="date"
                  value={p.to}
                  onChange={(e) =>
                    patch("schedule", {
                      ...content.schedule,
                      periods: content.schedule.periods.map((v, i) =>
                        i === index ? { ...v, to: e.target.value } : v,
                      ),
                    })
                  }
                />
              </Field>
              <button
                type="button"
                className={styles.iconButton}
                aria-label={`Quitar temporada ${index + 1}`}
                onClick={() =>
                  patch("schedule", {
                    ...content.schedule,
                    periods: content.schedule.periods.filter(
                      (_, i) => i !== index,
                    ),
                  })
                }
              >
                <WebsiteIcon name="trash" />
              </button>
            </div>
          ))}
          <button
            type="button"
            className={styles.button}
            disabled={content.schedule.periods.length >= 12}
            onClick={() =>
              patch("schedule", {
                ...content.schedule,
                periods: [...content.schedule.periods, { from: "", to: "" }],
              })
            }
          >
            Agregar período
          </button>
        </div>
      )}
      <div className={styles.sectionHeading}>
        <h3>Tarifa</h3>
        <p>
          El precio necesita moneda, base y condiciones. También podés ofrecer
          cotización a consulta.
        </p>
      </div>
      <Field label="Cómo mostrar el precio">
        <WebsiteSelect
          aria-label="Cómo mostrar el precio"
          value={content.pricing.mode}
          onValueChange={(nextValue) =>
            patch("pricing", {
              ...content.pricing,
              mode: nextValue as WebPackageContent["pricing"]["mode"],
              ...(["ON_REQUEST", "UNCONFIRMED"].includes(nextValue)
                ? { amount: "" }
                : !["FROM", "EXACT"].includes(content.pricing.mode)
                  ? { currency: null }
                  : {}),
            })
          }
        >
          <option value="UNCONFIRMED">Pendiente de definir</option>
          <option value="EXACT">Precio exacto</option>
          <option value="FROM">Precio desde</option>
          <option value="ON_REQUEST">Tarifa a consultar</option>
        </WebsiteSelect>
      </Field>
      {["EXACT", "FROM"].includes(content.pricing.mode) && (
        <>
          <div className={styles.grid}>
            <Field label="Importe">
              <input
                inputMode="decimal"
                value={content.pricing.amount}
                onChange={(e) =>
                  patch("pricing", {
                    ...content.pricing,
                    amount: e.target.value.replace(",", "."),
                  })
                }
                placeholder="Ej. 1250.00"
              />
            </Field>
            <Field label="Moneda">
              <WebsiteSelect
                aria-label="Moneda"
                value={content.pricing.currency ?? ""}
                onValueChange={(nextValue) =>
                  patch("pricing", {
                    ...content.pricing,
                    currency: (nextValue ||
                      null) as WebPackageContent["pricing"]["currency"],
                  })
                }
              >
                <option value="">Elegir moneda</option>
                <option>ARS</option>
                <option>USD</option>
                <option>EUR</option>
              </WebsiteSelect>
            </Field>
            <Field label="Base del precio">
              <WebsiteSelect
                aria-label="Base del precio"
                value={content.pricing.basis}
                onValueChange={(nextValue) =>
                  patch("pricing", {
                    ...content.pricing,
                    basis: nextValue as WebPackageContent["pricing"]["basis"],
                  })
                }
              >
                <option value="PER_PERSON">Por persona</option>
                <option value="PER_GROUP">Por grupo</option>
                <option value="PER_SERVICE">Por servicio</option>
              </WebsiteSelect>
            </Field>
          </div>
          <Field label="Condiciones de la tarifa">
            <textarea
              rows={3}
              value={content.pricing.conditions}
              maxLength={1200}
              onChange={(e) =>
                patch("pricing", {
                  ...content.pricing,
                  conditions: e.target.value,
                })
              }
              placeholder="Ocupación, impuestos y condiciones que explican este valor."
            />
          </Field>
        </>
      )}
    </>
  );
}
