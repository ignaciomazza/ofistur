"use client";
import { WebsiteColorField } from "../WebsiteControls";
import styles from "../WebsiteEditor.module.css";
import { WebsiteIcon } from "../WebsiteIcon";
import { WebsiteField } from "../WebsiteInspector";
import { WebsiteSelect } from "../WebsiteSelect";
import type { ReadyWebsiteEditorSession } from "./useWebsiteEditorSession";

type Props = Pick<ReadyWebsiteEditorSession, "document" | "busy" | "run">;
export function WebsiteSiteSettings({ document, busy, run }: Props) {
  return (
    <fieldset disabled={busy} className={styles.inspector}>
      <div className={styles.inspectorHeading}>
        <span className={styles.elementBadge}>
          <WebsiteIcon name="palette" size={20} />
        </span>
        <div>
          <span className={styles.eyebrow}>Global</span>
          <h2>Estilo del sitio</h2>
        </div>
      </div>
      <section className={styles.section}>
        <WebsiteField label="Nombre del sitio">
          <input
            value={document.name}
            maxLength={100}
            onChange={(event) =>
              run({
                type: "document.settings",
                name: event.target.value,
                theme: document.theme,
              })
            }
          />
        </WebsiteField>
      </section>
      <section className={styles.section}>
        <h3 className={styles.panelTitle}>
          <WebsiteIcon name="palette" size={15} />
          Colores
        </h3>
        {(
          [
            ["background", "Fondo"],
            ["color", "Texto"],
            ["accent", "Principal"],
          ] as const
        ).map(([key, label]) => (
          <WebsiteColorField
            key={key}
            label={label}
            value={document.theme[key]}
            onChange={(value) =>
              run({
                type: "document.settings",
                name: document.name,
                theme: { ...document.theme, [key]: value },
              })
            }
          />
        ))}
      </section>
      <section className={styles.section}>
        <h3 className={styles.panelTitle}>
          <WebsiteIcon name="layers" size={15} />
          Cabecera
        </h3>
        <label className={styles.visibilityOption}>
          <span>Mantener visible al desplazarse</span>
          <input
            type="checkbox"
            checked={document.stickyHeader ?? false}
            onChange={(event) =>
              run({
                type: "document.settings",
                name: document.name,
                theme: document.theme,
                stickyHeader: event.target.checked,
              })
            }
          />
        </label>
        <p className={styles.hint}>
          Se aplica a la cabecera compartida. Probalo en la vista previa.
        </p>
      </section>
      <section className={styles.section}>
        <h3 className={styles.panelTitle}>
          <WebsiteIcon name="text" size={15} />
          Tipografía
        </h3>
        <WebsiteField label="Familia tipográfica" hideLabel>
          <WebsiteSelect
            aria-label="Familia tipográfica"
            value={document.theme.font}
            onValueChange={(nextValue) =>
              run({
                type: "document.settings",
                name: document.name,
                theme: {
                  ...document.theme,
                  font: nextValue as "sans" | "serif",
                },
              })
            }
          >
            <option value="sans">Sans serif</option>
            <option value="serif">Serif</option>
          </WebsiteSelect>
        </WebsiteField>
      </section>
      <p className={styles.selectionHint}>
        <WebsiteIcon name="layers" size={16} />
        Seleccioná un elemento en el lienzo para editarlo.
      </p>
    </fieldset>
  );
}
