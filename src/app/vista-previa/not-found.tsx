export default function UnavailablePreview() {
  return (
    <main className="grid min-h-screen place-items-center bg-[#fbfaf7] px-6 text-[#172e35]">
      <div className="max-w-md">
        <h1 className="text-3xl font-semibold tracking-tight">
          Vista previa no disponible
        </h1>
        <p className="mt-4 text-sm leading-7 text-slate-600">
          Abrí el enlace original completo. Si venció o se desactivó, pedile uno
          nuevo a quien te lo compartió.
        </p>
      </div>
    </main>
  );
}
