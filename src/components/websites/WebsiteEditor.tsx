"use client";
import { WEBSITE_REGION_LABELS } from "@/lib/websites/regions";
import { useWebsiteEditorCanvas } from "./editor/useWebsiteEditorCanvas";
import { useWebsiteEditorSession } from "./editor/useWebsiteEditorSession";
import { useWebsiteEditorWorkspace } from "./editor/useWebsiteEditorWorkspace";
import { useWebsiteElementActions } from "./editor/useWebsiteElementActions";
import { WebsiteEditorSelectionPanel } from "./editor/WebsiteEditorSelectionPanel";
import { WebsiteEditorToolbar } from "./editor/WebsiteEditorToolbar";
import { WebsiteEditorToolsPanel } from "./editor/WebsiteEditorToolsPanel";
import { WebsiteIconButton } from "./WebsiteControls";
import styles from "./WebsiteEditor.module.css";
import { WebsiteIcon } from "./WebsiteIcon";
import { WebsiteMediaPicker } from "./WebsiteMediaPicker";
export function WebsiteEditor() {
  const session = useWebsiteEditorSession();
  const workspace = useWebsiteEditorWorkspace();
  const actions = useWebsiteElementActions(session, workspace);
  const { drag, canvasContent } = useWebsiteEditorCanvas(session, workspace);
  const {
    site,
    document,
    history,
    page,
    setPageId,
    region,
    setRegion,
    selected,
    setSelectedId,
    parent,
    regionElements,
    mediaTarget,
    setMediaTarget,
    mediaElement,
    clipboard,
    setClipboard,
    loading,
    busy,
    error,
    notice,
    setNotice,
    dirty,
    issues,
    draftIsPublished,
    run,
    navigateHistory,
    mutate,
    reload,
    create,
    askDiscard,
    discardDialog,
  } = session;
  const {
    mobile,
    setMobile,
    panel,
    setPanel,
    mobilePanel,
    setMobilePanel,
    canvasRef,
    focusText,
  } = workspace;
  const {
    add,
    addSection,
    duplicate,
    copySelection,
    pasteSelection,
    openSiteSettings,
    move,
    chooseImage,
  } = actions;
  if (loading)
    return (
      <div className={styles.workspace}>
        <p className={styles.empty} role="status">
          Cargando tu sitio…
        </p>
      </div>
    );
  if (!site || !document || !history || !page)
    return (
      <div className={styles.workspace}>
        <div className={styles.empty}>
          <a href="/profile" className={styles.hint}>
            ← Volver a Ofistur
          </a>
          <p className={styles.eyebrow}>Mi web</p>
          <h1>Un espacio para presentar tu agencia.</h1>
          <p>
            Empezá con una composición editable. Personalizá el contenido,
            guardá tu borrador y publicá cuando esté listo.
          </p>
          {error ? (
            <>
              <p role="alert">{error}</p>
              <button
                className={styles.button}
                onClick={() => void reload()}
                disabled={busy}
              >
                Reintentar
              </button>
            </>
          ) : (
            <button className={styles.primary} onClick={create} disabled={busy}>
              {busy ? "Creando…" : "Crear mi web"}
            </button>
          )}
        </div>
      </div>
    );

  return (
    <div className={styles.workspace} data-website-editor>
      {discardDialog}
      <WebsiteEditorToolbar
        document={document}
        site={site}
        dirty={dirty}
        busy={busy}
        history={history}
        draftIsPublished={draftIsPublished}
        issues={issues}
        navigateHistory={navigateHistory}
        mutate={mutate}
        reload={reload}
        askDiscard={askDiscard}
        mobile={mobile}
        setMobile={setMobile}
        openSiteSettings={openSiteSettings}
      />
      {error && (
        <p role="alert" className={styles.message}>
          {error}
          <button
            className={styles.button}
            onClick={() => void reload()}
            disabled={busy}
          >
            Recargar versión guardada
          </button>
        </p>
      )}
      {notice && (
        <p role="status" className={`${styles.message} ${styles.success}`}>
          <WebsiteIcon name="check" size={15} />
          {notice}
          <WebsiteIconButton
            icon="close"
            label="Cerrar aviso"
            onClick={() => setNotice("")}
          />
        </p>
      )}
      {mobilePanel && (
        <button
          type="button"
          className={styles.panelBackdrop}
          aria-label="Cerrar panel"
          tabIndex={-1}
          onClick={() => setMobilePanel(null)}
        />
      )}
      <div className={styles.layout}>
        <WebsiteEditorToolsPanel
          document={document}
          page={page}
          site={site}
          selected={selected}
          region={region}
          setRegion={setRegion}
          setSelectedId={setSelectedId}
          setPageId={setPageId}
          regionElements={regionElements}
          busy={busy}
          run={run}
          mutate={mutate}
          mobile={mobile}
          panel={panel}
          setPanel={setPanel}
          mobilePanel={mobilePanel}
          setMobilePanel={setMobilePanel}
          add={add}
          addSection={addSection}
          openSiteSettings={openSiteSettings}
        />
        <section
          className={styles.canvasArea}
          aria-label="Lienzo del sitio"
          data-website-canvas-area
          data-website-drag-active={drag.active}
          onClickCapture={drag.onClickCapture}
        >
          <div className={styles.canvasTools}>
            <button
              type="button"
              className={`${styles.iconButton} ${styles.mobileOnly}`}
              aria-label="Abrir herramientas"
              aria-expanded={mobilePanel === "left"}
              onClick={() => setMobilePanel("left")}
            >
              <WebsiteIcon name="leftPanel" />
            </button>
            <span
              className={`${styles.canvasPath} ${drag.active ? styles.pageDrop : ""}`}
              data-website-page-drop
            >
              <WebsiteIcon name="home" size={13} />
              {drag.active ? (
                `Soltar en ${region === "page" ? "la página" : WEBSITE_REGION_LABELS[region].toLowerCase()}`
              ) : (
                <>
                  <span>
                    {region === "page"
                      ? page.title
                      : WEBSITE_REGION_LABELS[region]}
                  </span>
                  <span className={styles.pathSeparator}>/</span>
                  <small>
                    {page.path === "/" ? "Inicio" : page.path.slice(1)}
                  </small>
                </>
              )}
            </span>
            <span className={styles.canvasViewLabel}>
              {mobile ? "390 px" : "Computadora"}
            </span>
            <button
              type="button"
              className={`${styles.iconButton} ${styles.mobileOnly}`}
              aria-label="Abrir propiedades"
              aria-expanded={mobilePanel === "right"}
              onClick={() => setMobilePanel("right")}
            >
              <WebsiteIcon name="rightPanel" />
            </button>
          </div>
          <div
            className={styles.canvas}
            ref={canvasRef}
            data-website-canvas
            style={{ maxWidth: mobile ? 390 : 1280 }}
          >
            {canvasContent}
          </div>
          {issues.length > 0 && (
            <details
              className={`${styles.section} ${styles.publicationIssues}`}
            >
              <summary>Antes de publicar · {issues.length} pendientes</summary>
              <ul className={styles.hint}>
                {issues.map((issue, index) => (
                  <li key={`${issue}-${index}`}>{issue}</li>
                ))}
              </ul>
            </details>
          )}
        </section>
        <WebsiteEditorSelectionPanel
          document={document}
          page={page}
          site={site}
          selected={selected}
          parent={parent}
          region={region}
          regionElements={regionElements}
          setSelectedId={setSelectedId}
          clipboard={clipboard}
          setClipboard={setClipboard}
          busy={busy}
          run={run}
          setMediaTarget={setMediaTarget}
          mobile={mobile}
          setMobile={setMobile}
          mobilePanel={mobilePanel}
          setMobilePanel={setMobilePanel}
          focusText={focusText}
          copySelection={copySelection}
          duplicate={duplicate}
          pasteSelection={pasteSelection}
          move={move}
        />
      </div>
      {!mobilePanel && !mediaTarget && drag.layer}
      {mediaTarget && (
        <WebsiteMediaPicker
          currentId={
            mediaElement?.type === "image"
              ? mediaElement.assetId
              : mediaElement?.type === "container"
                ? (mediaElement.backgroundImage?.assetId ?? null)
                : null
          }
          onChoose={chooseImage}
          onClose={() => setMediaTarget(null)}
        />
      )}
    </div>
  );
}
