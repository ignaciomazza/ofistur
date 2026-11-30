import { WebsiteSelect } from "./WebsiteSelect";
import type { WebsiteElement, WebsiteDevice } from "@/types/websites";
import {
  updateWebsiteBackground,
  websiteBackgroundForDevice,
} from "@/lib/websites/background";
import { WebsiteColorField, WebsiteIconButton } from "./WebsiteControls";
import { WebsiteIcon } from "./WebsiteIcon";
import styles from "./WebsiteEditor.module.css";
import backgroundStyles from "./WebsiteBackgroundControls.module.css";

const positions = [
  { x: 0, y: 0, label: "Arriba a la izquierda" },
  { x: 50, y: 0, label: "Arriba al centro" },
  { x: 100, y: 0, label: "Arriba a la derecha" },
  { x: 0, y: 50, label: "Centro a la izquierda" },
  { x: 50, y: 50, label: "Centro" },
  { x: 100, y: 50, label: "Centro a la derecha" },
  { x: 0, y: 100, label: "Abajo a la izquierda" },
  { x: 50, y: 100, label: "Abajo al centro" },
  { x: 100, y: 100, label: "Abajo a la derecha" },
] as const;

function Percentage({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className={`${styles.field} ${backgroundStyles.range}`}>
      <span>
        {label}
        <output>{value}%</output>
      </span>
      <input
        type="range"
        min={0}
        max={100}
        step={1}
        value={value}
        aria-label={label}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </label>
  );
}

export function WebsiteBackgroundControls({
  element,
  onChange,
  onImage,
  defaultTextColor,
  device,
}: {
  element: Extract<WebsiteElement, { type: "container" }>;
  onChange: (element: WebsiteElement) => void;
  onImage: () => void;
  defaultTextColor: string;
  device: WebsiteDevice;
}) {
  const image = element.backgroundImage;
  const activeImage = image ? websiteBackgroundForDevice(image, device) : null;
  const updateView = (patch: Parameters<typeof updateWebsiteBackground>[2]) => {
    if (image)
      onChange({
        ...element,
        backgroundImage: updateWebsiteBackground(image, device, patch),
      });
  };
  const update = (patch: Partial<NonNullable<typeof image>>) => {
    if (image)
      onChange({ ...element, backgroundImage: { ...image, ...patch } });
  };
  return (
    <section className={styles.section}>
      <h3 className={styles.panelTitle}>
        <WebsiteIcon name="image" size={15} />
        Fondo
      </h3>
      <WebsiteColorField
        label="Color de fondo"
        value={element.appearance.background}
        onChange={(background) =>
          onChange({
            ...element,
            appearance: { ...element.appearance, background },
          })
        }
      />
      {image && activeImage ? (
        <>
          <div className={backgroundStyles.imageRow}>
            <button
              type="button"
              className={backgroundStyles.thumbnail}
              onClick={onImage}
              aria-label="Cambiar imagen de fondo"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={`/api/websites/media/${encodeURIComponent(image.assetId)}`}
                alt=""
              />
            </button>
            <span>Imagen de fondo</span>
            <WebsiteIconButton
              icon="image"
              label="Elegir otra imagen de fondo"
              onClick={onImage}
            />
            <WebsiteIconButton
              icon="close"
              label="Quitar imagen de fondo"
              onClick={() => onChange({ ...element, backgroundImage: null })}
            />
          </div>
          <label className={styles.field}>
            <span>Ajuste del fondo</span>
            <WebsiteSelect
              value={activeImage.fit}
              onValueChange={(nextValue) =>
                updateView({ fit: nextValue as "cover" | "contain" })
              }
            >
              <option value="cover">Cubrir y recortar</option>
              <option value="contain">Mostrar completa</option>
            </WebsiteSelect>
          </label>
          <div className={backgroundStyles.positionRow}>
            <span>Posición de la imagen</span>
            <div
              className={backgroundStyles.positionGrid}
              role="group"
              aria-label="Posición de la imagen de fondo"
            >
              {positions.map(({ x, y, label }) => (
                <button
                  key={label}
                  type="button"
                  title={label}
                  aria-label={`Fondo: ${label}`}
                  aria-pressed={
                    activeImage.position.x === x && activeImage.position.y === y
                  }
                  onClick={() => updateView({ position: { x, y } })}
                >
                  <span />
                </button>
              ))}
            </div>
          </div>
          <details className={styles.limits}>
            <summary>
              <WebsiteIcon name="chevron" size={12} />
              Ajuste fino de posición
            </summary>
            <div className={styles.detailsContent}>
              <Percentage
                label="Posición horizontal"
                value={activeImage.position.x}
                onChange={(x) =>
                  updateView({ position: { ...activeImage.position, x } })
                }
              />
              <Percentage
                label="Posición vertical"
                value={activeImage.position.y}
                onChange={(y) =>
                  updateView({ position: { ...activeImage.position, y } })
                }
              />
            </div>
          </details>
          <div className={backgroundStyles.overlay}>
            <p className={styles.hint}>
              Imagen y colores compartidos entre vistas.
            </p>
            <WebsiteColorField
              label="Capa de color"
              value={image.overlay.color}
              onChange={(color) =>
                update({ overlay: { ...image.overlay, color } })
              }
            />
            <Percentage
              label="Opacidad de la capa"
              value={image.overlay.opacity}
              onChange={(opacity) =>
                update({ overlay: { ...image.overlay, opacity } })
              }
            />
            <WebsiteColorField
              label="Color del contenido"
              emptyLabel="Heredado"
              fallbackValue={defaultTextColor}
              value={element.appearance.color}
              onChange={(color) =>
                onChange({
                  ...element,
                  appearance: { ...element.appearance, color },
                })
              }
            />
          </div>
        </>
      ) : (
        <button
          type="button"
          className={`${styles.button} ${styles.mediaPickerButton}`}
          onClick={onImage}
        >
          <WebsiteIcon name="image" size={16} />
          Elegir imagen de fondo
        </button>
      )}
    </section>
  );
}
