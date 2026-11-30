export default function PublicWebsiteNotFound() {
  return (
    <main className="grid min-h-screen place-items-center bg-[#fbfaf7] px-6 text-[#172e35]">
      <div className="max-w-md">
        <p className="mb-3 text-sm text-slate-500">Sitio no disponible</p>
        <h1 className="text-3xl font-semibold tracking-tight">
          Esta página no está disponible.
        </h1>
        <p className="mt-4 text-sm leading-7 text-slate-600">
          Revisá la dirección o volvé a intentar más tarde.
        </p>
      </div>
    </main>
  );
}
