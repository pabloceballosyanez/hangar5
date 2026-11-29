import type { Metadata } from "next";
import { obtenerCatalogoPedir } from "@/lib/catalogo-pedir";
import { PedirClient } from "@/components/pedir/PedirClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Pedir para recoger — Hangar 5",
  description:
    "Haz tu pedido en línea y recógelo en la barra del Café El Despegue o en la cocina de Hangar 5.",
};

export default async function PedirPage({
  searchParams,
}: {
  searchParams: Promise<{ lugar?: string; simularAhora?: string }>;
}) {
  const sp = await searchParams;
  const permiteSimular =
    process.env.IS_PREVIEW === "true" || process.env.NODE_ENV !== "production";

  let ahora = new Date();
  let simularValido: string | null = null;
  if (sp.simularAhora && permiteSimular) {
    const parsed = new Date(sp.simularAhora);
    if (!Number.isNaN(parsed.getTime())) {
      ahora = parsed;
      simularValido = parsed.toISOString();
    }
  }

  const catalogo = await obtenerCatalogoPedir(sp.lugar ?? null, ahora);

  if (!catalogo) {
    return (
      <div className="min-h-screen bg-[#FAF7F2] text-[#1C1917] flex items-center justify-center p-6">
        <div className="max-w-md text-center bg-[#FFFEFB] border border-[#E7DED2] rounded-2xl p-8">
          <h1 className="text-xl font-bold mb-2">Pedidos temporalmente no disponibles</h1>
          <p className="text-sm text-[#57534E]">
            No encontramos ubicaciones configuradas en este momento.
          </p>
        </div>
      </div>
    );
  }

  return (
    <PedirClient
      catalogoInicial={{
        ...catalogo,
        modoPruebaPago: !process.env.MP_ACCESS_TOKEN,
        esPreview: permiteSimular,
      }}
      simularAhora={simularValido}
    />
  );
}
