"use client";
import { useRef, useState } from "react";
import { useWebsitePackageCatalog } from "./packages/useWebsitePackageCatalog";
import { PackageDatesPriceStep } from "./packages/PackageDatesPriceStep";
import { PackagePresentationStep } from "./packages/PackagePresentationStep";
import { PackageReviewStep } from "./packages/PackageReviewStep";
import { PackageServicesStep } from "./packages/PackageServicesStep";
import { useWebsitePackagesSession } from "./packages/useWebsitePackagesSession";
import { WebsitePackagesToolbar } from "./packages/WebsitePackagesToolbar";
import { WebsiteIcon } from "./WebsiteIcon";
import { WebsiteMediaPicker } from "./WebsiteMediaPicker";
import styles from "./WebsitePackages.module.css";
import { WebsitePackagesOverview } from "./WebsitePackagesOverview";
const steps = ["Presentación", "Fechas y tarifa", "Servicios", "Revisión"];
export function WebsitePackages() {
  const {
    editing,
    site,
    selected,
    content,
    slug,
    setSlug,
    step,
    setStep,
    loading,
    busy,
    error,
    notice,
    media,
    setMedia,
    revision,
    setRevision,
    conflict,
    dirty,
    issues,
    patch,
    choose,
    openPackage,
    backToLibrary,
    action,
    duplicate,
    reloadPackages,
    preserveAsCopy,
    publicHref,
    askDiscard,
    discardDialog,
    retry,
  } = useWebsitePackagesSession();
  const [view, setView] = useState<"grid" | "list">("list");
  const catalog = useWebsitePackageCatalog(
    !editing && Boolean(site) && !loading,
    site?.id ?? null,
  );
  const stepsRef = useRef<HTMLElement>(null);
  const goToStep = (index: number) => {
    setStep(index);
    requestAnimationFrame(() =>
      stepsRef.current?.scrollIntoView({
        block: "start",
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "auto"
          : "smooth",
      }),
    );
  };
  return (
    <div className={styles.workspace} data-package-workspace="">
      {discardDialog}
      <WebsitePackagesToolbar
        editing={editing}
        content={content}
        selected={selected}
        dirty={dirty}
        busy={busy}
        step={step}
        site={site}
        issues={issues}
        loading={loading}
        backToLibrary={backToLibrary}
        duplicate={duplicate}
        action={action}
        choose={choose}
      />
      {loading ? (
        <p className={styles.loading} role="status">
          Cargando paquetes…
        </p>
      ) : (
        <>
          {error && (
            <div className={styles.error} role="alert">
              {error}
              {conflict && (
                <div className={styles.actions}>
                  <button
                    type="button"
                    className={styles.button}
                    disabled={busy}
                    onClick={preserveAsCopy}
                  >
                    Conservar como copia
                  </button>
                  <button
                    type="button"
                    className={styles.button}
                    disabled={busy}
                    onClick={() =>
                      dirty
                        ? askDiscard(() => void reloadPackages())
                        : void reloadPackages()
                    }
                  >
                    Recargar versión guardada
                  </button>
                </div>
              )}
            </div>
          )}
          {notice && (
            <div className={styles.notice} role="status">
              {notice}
            </div>
          )}
          {error && !editing && !catalog.items.length ? (
            <section className={styles.libraryEmpty}>
              <h2>No se pudieron cargar los paquetes</h2>
              <button
                type="button"
                className={styles.button}
                onClick={() => {
                  retry();
                }}
              >
                Volver a intentar
              </button>
            </section>
          ) : !site ? (
            <section className={styles.libraryEmpty}>
              <h2>Primero prepará tu web</h2>
              <p>Creá el sitio de tu agencia para empezar a cargar paquetes.</p>
              <a className={styles.primary} href="/websites">
                Ir al editor de mi web
              </a>
            </section>
          ) : !editing ? (
            <WebsitePackagesOverview
              total={catalog.total}
              page={catalog.page}
              pages={catalog.pages}
              pageSize={catalog.pageSize}
              onPageChange={catalog.onPageChange}
              loading={catalog.loading}
              error={catalog.error}
              onRetry={catalog.retry}
              busy={busy}
              view={view}
              onViewChange={setView}
              sort={catalog.sort}
              onSortChange={catalog.onSortChange}
              items={catalog.items}
              search={catalog.search}
              onSearch={catalog.onSearch}
              filter={catalog.filter}
              onFilter={catalog.onFilter}
              onChoose={(item) => void openPackage(item.id)}
              onCreate={() => choose()}
              publicUrl={site?.isPublished ? site.publicUrl : undefined}
            />
          ) : (
            <div className={styles.editWorkspace}>
              <div className={styles.layout}>
                <section
                  className={styles.main}
                  aria-label="Edición del paquete"
                >
                  <nav
                    ref={stepsRef}
                    className={styles.steps}
                    aria-label="Pasos de carga"
                  >
                    {steps.map((label, index) => (
                      <button
                        type="button"
                        key={label}
                        aria-current={step === index ? "step" : undefined}
                        onClick={() => goToStep(index)}
                      >
                        <span>
                          <WebsiteIcon
                            name={
                              (
                                [
                                  "image",
                                  "calendar",
                                  "layers",
                                  "check",
                                ] as const
                              )[index]
                            }
                            size={16}
                          />
                        </span>
                        {label}
                      </button>
                    ))}
                  </nav>
                  <fieldset className={styles.form} disabled={busy}>
                    {step === 0 && (
                      <PackagePresentationStep
                        content={content}
                        patch={patch}
                        selected={selected}
                        slug={slug}
                        setSlug={setSlug}
                        setMedia={setMedia}
                      />
                    )}
                    {step === 1 && (
                      <PackageDatesPriceStep content={content} patch={patch} />
                    )}
                    {step === 2 && (
                      <PackageServicesStep content={content} patch={patch} />
                    )}
                    {step === 3 && (
                      <PackageReviewStep
                        content={content}
                        patch={patch}
                        selected={selected}
                        issues={issues}
                        revision={revision}
                        setRevision={setRevision}
                        busy={busy}
                        dirty={dirty}
                        site={site}
                        publicHref={publicHref}
                        action={action}
                      />
                    )}
                    <div className={styles.stepFooter}>
                      <button
                        type="button"
                        className={styles.button}
                        disabled={step === 0}
                        onClick={() => goToStep(step - 1)}
                      >
                        <WebsiteIcon name="back" size={15} />
                        Anterior
                      </button>
                      <span>
                        Paso {step + 1} de {steps.length}
                      </span>
                      {step < 3 ? (
                        <button
                          type="button"
                          className={styles.primary}
                          onClick={() => goToStep(step + 1)}
                        >
                          Continuar
                          <WebsiteIcon name="chevron" size={15} />
                        </button>
                      ) : (
                        <button
                          type="button"
                          className={styles.primary}
                          disabled={busy || !dirty || !content.title.trim()}
                          onClick={() => void action("save")}
                        >
                          Guardar borrador
                        </button>
                      )}
                    </div>
                  </fieldset>
                </section>
              </div>
            </div>
          )}
        </>
      )}
      {media && (
        <WebsiteMediaPicker
          currentId={media === "cover" ? content.coverAssetId : null}
          onClose={() => setMedia(null)}
          onChoose={(asset) => {
            if (media === "cover") {
              patch("coverAssetId", asset.id);
              if (!content.coverAlt) patch("coverAlt", asset.name);
            } else
              patch(
                "galleryAssetIds",
                [...new Set([...content.galleryAssetIds, asset.id])].slice(
                  0,
                  3,
                ),
              );
            setMedia(null);
            return true;
          }}
        />
      )}
    </div>
  );
}
