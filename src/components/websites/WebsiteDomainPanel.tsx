"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import type { WebsiteDomainConfiguration } from "@/services/websites/domains";
import { websitesRequest } from "@/utils/websitesApi";

const endpoint = "/api/websites/domain";
const button =
  "rounded-xl border border-sky-950/15 px-4 py-2 text-sm font-medium disabled:opacity-50 dark:border-white/25";
const errorText = (error: unknown) =>
  error instanceof Error ? error.message : "No se pudo actualizar el dominio.";

export function WebsiteDomainPanel() {
  const [settings, setSettings] = useState<WebsiteDomainConfiguration>();
  const [hostname, setHostname] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const request = new AbortController();
    websitesRequest<WebsiteDomainConfiguration>(
      endpoint,
      undefined,
      "GET",
      request.signal,
    )
      .then((value) => {
        setSettings(value);
        setHostname(value.domain?.hostname ?? "");
      })
      .catch((error) => {
        if (!request.signal.aborted) setError(errorText(error));
      });
    return () => request.abort();
  }, []);

  async function update(method: "PUT" | "POST" | "DELETE") {
    setSaving(true);
    setError("");
    try {
      const next = await websitesRequest<WebsiteDomainConfiguration>(
        endpoint,
        method === "PUT" ? { hostname } : {},
        method,
      );
      setSettings(next);
      setHostname(next.domain?.hostname ?? "");
      if (method === "POST" && next.domain?.status === "pending")
        setError(
          "Todavía no encontramos el TXT indicado. Revisá el registro y esperá la propagación del DNS.",
        );
    } catch (error) {
      setError(errorText(error));
    } finally {
      setSaving(false);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void update("PUT");
  }

  const domain = settings?.domain;
  return (
    <section className="mx-auto max-w-3xl space-y-5 px-2 py-8 md:px-6">
      <Link className="text-sm underline" href="/websites">
        ← Diseñar mi web
      </Link>
      <h1 className="text-3xl font-semibold">Dominio propio</h1>
      {error && (
        <p
          role="alert"
          className="rounded-xl border border-amber-500/40 p-3 text-sm"
        >
          {error}
        </p>
      )}
      {!settings && !error && <p role="status">Cargando configuración…</p>}
      {settings && !settings.hasWebsite && (
        <p>Creá tu web para poder asociar un dominio.</p>
      )}
      {settings && !settings.enabled && (
        <p>
          El operador de Ofistur todavía tiene que habilitar la recepción de
          dominios propios.
        </p>
      )}

      {settings?.hasWebsite && settings.enabled && (
        <form className="space-y-2" onSubmit={save}>
          <label className="block text-sm font-medium" htmlFor="website-domain">
            Nombre de dominio
          </label>
          <div className="flex flex-wrap gap-2">
            <input
              className="min-w-0 flex-1 rounded-xl border border-sky-950/15 bg-white px-3 py-2 dark:border-white/25 dark:bg-sky-950"
              id="website-domain"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="viajes.tuagencia.com"
              value={hostname}
              maxLength={254}
              onChange={(event) => setHostname(event.target.value)}
              required
              disabled={saving}
            />
            <button
              className={button}
              disabled={saving || !hostname.trim()}
              type="submit"
            >
              Guardar dominio
            </button>
          </div>
          {domain && hostname.trim() !== domain.hostname && (
            <p className="text-sm">
              Si guardás otro dominio, se desvinculará el anterior.
            </p>
          )}
        </form>
      )}

      {domain && (
        <div className="space-y-4 rounded-2xl border border-sky-950/15 p-4 dark:border-white/25">
          <p className="break-all font-medium" role="status">
            {domain.hostname} ·{" "}
            {domain.status === "verified"
              ? "Pertenencia verificada"
              : "Pendiente de verificación"}
          </p>
          <p className="text-sm">
            Agregá este registro TXT con tu proveedor de DNS y luego verificá la
            pertenencia. Para abrir el sitio, el operador también debe
            configurar el destino del dominio y el certificado HTTPS.
          </p>
          <dl className="space-y-2 text-sm">
            <div>
              <dt className="font-medium">Nombre del TXT</dt>
              <dd>
                <code className="break-all">{domain.txtName}</code>
              </dd>
            </div>
            <div>
              <dt className="font-medium">Valor del TXT</dt>
              <dd>
                <code className="break-all">{domain.txtValue}</code>
              </dd>
            </div>
          </dl>
          <div className="flex flex-wrap gap-2">
            {settings?.enabled && (
              <button
                className={button}
                type="button"
                disabled={saving}
                onClick={() => void update("POST")}
              >
                {domain.status === "verified"
                  ? "Volver a verificar"
                  : "Verificar pertenencia"}
              </button>
            )}
            <button
              className={button}
              type="button"
              disabled={saving}
              onClick={() => {
                if (window.confirm(`¿Querés desvincular ${domain.hostname}?`))
                  void update("DELETE");
              }}
            >
              Quitar dominio
            </button>
          </div>
          {!settings?.isPublished && (
            <p className="text-sm">
              Publicá tu sitio desde el editor para habilitar la navegación
              pública.
            </p>
          )}
          {settings?.enabled && settings.isPublished && domain.publicUrl && (
            <a
              className="inline-block text-sm underline"
              href={domain.publicUrl}
              target="_blank"
              rel="noreferrer"
            >
              Abrir dominio público ↗
            </a>
          )}
        </div>
      )}
      {settings?.fallbackUrl && (
        <a
          className="inline-block text-sm underline"
          href={settings.fallbackUrl}
          target="_blank"
          rel="noreferrer"
        >
          Abrir enlace público de Ofistur ↗
        </a>
      )}
    </section>
  );
}
