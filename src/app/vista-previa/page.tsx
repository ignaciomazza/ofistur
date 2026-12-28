"use client";

import { useEffect, useState } from "react";
import UnavailablePreview from "./not-found";

export default function OpenPreview() {
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    const key = window.location.hash.slice(1);
    if (!key) {
      setUnavailable(true);
      return;
    }
    const controller = new AbortController();
    fetch("/api/public/websites/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key }),
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) throw new Error();
        const { path } = await res.json();
        if (!controller.signal.aborted) window.location.replace(path);
      })
      .catch(() => {
        if (!controller.signal.aborted) setUnavailable(true);
      });
    return () => controller.abort();
  }, []);
  return unavailable ? (
    <UnavailablePreview />
  ) : (
    <main className="grid min-h-screen place-items-center bg-[#fbfaf7] text-sm text-slate-600">
      <p role="status">Abriendo la vista previa…</p>
    </main>
  );
}
