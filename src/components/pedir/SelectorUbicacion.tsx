"use client";

import React from "react";
import type { UbicacionUI } from "./tipos";
import { IconoCafe, IconoCocina, IconoReloj, IconoPausa } from "./IconosPedir";

interface Props {
  ubicaciones: UbicacionUI[];
  claveActiva: string;
  cantidadesPorUbicacion: Record<string, number>;
  onCambiar: (clave: string) => void;
}

/**
 * Selector segmentado sticky de la Variante A ("Mostrador Directo").
 * Muestra siempre ambos puntos de recogida (solo recoger), sus días/horarios,
 * estado en tiempo real y el conteo del carrito independiente de cada uno.
 */
export function SelectorUbicacion({
  ubicaciones,
  claveActiva,
  cantidadesPorUbicacion,
  onCambiar,
}: Props) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
      {ubicaciones.map((u) => {
        const activa = u.clave === claveActiva;
        const esCafe = u.clave === "cafe";
        const abierto = u.estado.abierto;
        const pausado = u.estado.motivo === "PAUSADO";
        const cant = cantidadesPorUbicacion[u.clave] ?? 0;

        return (
          <button
            key={u.clave}
            type="button"
            onClick={() => onCambiar(u.clave)}
            aria-pressed={activa}
            className={`text-left rounded-xl p-3 border transition-all flex items-start gap-3 cursor-pointer ${
              activa
                ? "bg-[#FFFEFB] border-[#3A5A44] ring-1 ring-[#3A5A44]/25 shadow-xs"
                : "bg-[#F8F2EA]/75 border-[#E7DED2] hover:border-[#D9CFC0] hover:bg-[#FFFEFB]"
            }`}
          >
            <span
              className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                activa
                  ? "bg-[#3A5A44] text-white"
                  : "bg-[#EFE7DC] text-[#57534E]"
              }`}
            >
              {esCafe ? <IconoCafe size={18} /> : <IconoCocina size={18} />}
            </span>

            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[15px] font-bold text-[#1C1917] truncate">
                  {u.nombre}
                </span>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wide shrink-0 ${
                    abierto
                      ? "bg-[#ECF1ED] text-[#2F4A38] border border-[#C6D8CB]"
                      : pausado
                      ? "bg-[#FBF6EA] text-[#8A5A14] border border-[#E2CCA0]"
                      : "bg-[#F2EFEA] text-[#57534E] border border-[#DFD7CB]"
                  }`}
                >
                  {abierto ? (
                    <span className="w-1.5 h-1.5 rounded-full bg-[#167D2E]" />
                  ) : pausado ? (
                    <IconoPausa size={11} />
                  ) : (
                    <IconoReloj size={11} />
                  )}
                  {u.estado.etiquetaCorta}
                </span>
              </div>

              <p className="text-[12px] text-[#57534E] mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="font-semibold text-[#2A2622]">
                  Solo recoger · {u.puntoRecogidaCorto}
                </span>
                <span className="text-[#706964]">
                  {u.estado.diasTexto} {u.estado.horarioTexto}
                </span>
              </p>

              {cant > 0 && (
                <p className="text-[11px] font-semibold text-[#3A5A44] mt-1">
                  {cant} {cant === 1 ? "producto en tu pedido" : "productos en tu pedido"}
                </p>
              )}
            </div>
          </button>
        );
      })}
    </div>
  );
}
