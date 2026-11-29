"use client";

import React, { useState } from "react";
import type { AlternativaUI, PlatilloUI } from "./tipos";
import { formatoPesos } from "./tipos";
import { IconoOpciones, IconoChevron } from "./IconosPedir";

interface Props {
  platillo: PlatilloUI;
  ubicacionAbierta: boolean;
  motivoCerrado: string;
  cantidadEnCarrito: number;
  onAbrirOpciones: (platillo: PlatilloUI) => void;
  onAgregarDirecto: (platillo: PlatilloUI) => void;
  onCambiarCantidadSimple: (menuItemId: string, delta: number) => void;
  onSeleccionarAlternativa: (alternativa: AlternativaUI) => void;
}

/**
 * Tarjeta de platillo en la carta de `/pedir`.
 *
 * Comportamientos explícitos según modificadores (brief v3):
 *   1. Tiene grupo OBLIGATORIO (ej. Cocción huevos, Aderezo):
 *      - Insignia visible «Requiere elegir: Cocción huevos»
 *      - Botón dice «Elegir opciones» (NUNCA «+ Agregar» directo)
 *      - Tocar la tarjeta o el botón abre obligatoriamente HojaPlatillo
 *   2. Tiene solo extras OPCIONALES (ej. Café/Latte, Pizza, Chilaquiles):
 *      - Muestra explícitamente los extras disponibles (ej. «Leche +$20 · Shot extra +$40 · endulzantes»)
 *      - Ofrece «Personalizar» (abre HojaPlatillo) y «+ Agregar» rápido
 *   3. Sin modificadores (ej. Muffin, Agua):
 *      - «+ Agregar» en 1 toque → stepper «− 1 +»
 *   4. Agotado hoy:
 *      - Foto B/N atenuada, etiqueta AGOTADO, precio tachado, sin botón de compra
 *      - Si la ubicación está abierta, cajón de hasta 3 alternativas disponibles con acción directa
 */
export function TarjetaPlatillo({
  platillo,
  ubicacionAbierta,
  motivoCerrado,
  cantidadEnCarrito,
  onAbrirOpciones,
  onAgregarDirecto,
  onCambiarCantidadSimple,
  onSeleccionarAlternativa,
}: Props) {
  const [verAlternativas, setVerAlternativas] = useState(false);

  const tieneVariantes = platillo.variants.length > 0;
  const tieneGrupos = platillo.modifierGroups.length > 0;
  const esObligatorio = platillo.tieneObligatorios || tieneVariantes;

  // Resumen explícito de extras opcionales (para que nadie olvide su shot extra o leche)
  const resumenOpcionales = React.useMemo(() => {
    const opcionales = platillo.modifierGroups.filter((g) => !g.isRequired);
    if (opcionales.length === 0) return null;
    const conCosto = opcionales
      .flatMap((g) => g.modifiers)
      .filter((m) => m.priceDelta > 0)
      .slice(0, 3);
    const gratuitos = opcionales
      .flatMap((g) => g.modifiers)
      .filter((m) => m.priceDelta === 0);

    const partes = conCosto.map((m) => `${m.name} +${formatoPesos(m.priceDelta)}`);
    if (gratuitos.length > 0) {
      partes.push(
        gratuitos.length <= 2
          ? gratuitos.map((m) => m.name).join(", ")
          : `${gratuitos.length} sin costo`
      );
    }
    return partes.length > 0 ? partes.join(" · ") : null;
  }, [platillo.modifierGroups]);

  // ── Caso AGOTADO ────────────────────────────────────────────────────────
  if (platillo.agotado) {
    return (
      <article className="rounded-2xl border border-dashed border-[#D9CFC0] bg-[#F8F2EA]/70 p-3.5">
        <div className="flex gap-3">
          {platillo.imageUrl && (
            <div className="relative w-20 h-20 rounded-xl overflow-hidden shrink-0 bg-[#EFE7DC]">
              <img
                src={platillo.imageUrl}
                alt={platillo.name}
                className="w-full h-full object-cover grayscale opacity-60"
                loading="lazy"
              />
              <span className="absolute inset-x-1 bottom-1 text-center text-[10px] font-extrabold uppercase tracking-wider bg-[#1C1917]/85 text-white py-0.5 rounded">
                Agotado
              </span>
            </div>
          )}

          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-[15px] font-bold text-[#57534E] leading-snug">
                {platillo.name}
              </h3>
              <span className="text-[14px] text-[#706964] line-through tabular-nums shrink-0">
                {formatoPesos(platillo.basePrice)}
              </span>
            </div>
            <p className="text-[12px] text-[#706964] mt-1">
              Sin existencias hoy en este punto.
            </p>

            {ubicacionAbierta && platillo.alternativas.length > 0 && (
              <button
                type="button"
                onClick={() => setVerAlternativas((v) => !v)}
                className="mt-2 inline-flex items-center gap-1.5 text-[12px] font-bold text-[#3A5A44] hover:text-[#2F4A38] cursor-pointer"
              >
                <span>
                  {verAlternativas
                    ? "Ocultar opciones similares"
                    : `Ver ${platillo.alternativas.length} opciones similares disponibles`}
                </span>
                <IconoChevron
                  size={14}
                  className={`transition-transform ${verAlternativas ? "rotate-90" : ""}`}
                />
              </button>
            )}
          </div>
        </div>

        {ubicacionAbierta && verAlternativas && platillo.alternativas.length > 0 && (
          <div className="mt-3 pt-3 border-t border-[#E7DED2] space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#706964]">
              Disponible ahora en esta categoría
            </p>
            {platillo.alternativas.map((alt) => (
              <div
                key={alt.id}
                className="flex items-center justify-between gap-2 bg-[#FFFEFB] border border-[#E7DED2] rounded-xl px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold text-[#1C1917] truncate">
                    {alt.name}
                  </p>
                  <p className="text-[12px] font-semibold text-[#3A5A44] tabular-nums">
                    {formatoPesos(alt.basePrice)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onSeleccionarAlternativa(alt)}
                  className="h-9 px-3 rounded-lg bg-[#3A5A44] hover:bg-[#2F4A38] text-white text-[12px] font-bold shrink-0 cursor-pointer"
                >
                  {alt.tieneObligatorios ? "Elegir" : "+ Agregar"}
                </button>
              </div>
            ))}
          </div>
        )}
      </article>
    );
  }

  // ── Caso DISPONIBLE ─────────────────────────────────────────────────────
  return (
    <article
      className={`rounded-2xl border bg-[#FFFEFB] p-3.5 transition-colors flex flex-col justify-between ${
        cantidadEnCarrito > 0
          ? "border-[#3A5A44]/55 shadow-xs"
          : "border-[#E7DED2] hover:border-[#D9CFC0]"
      }`}
    >
      <div
        className={`flex gap-3 ${ubicacionAbierta && (esObligatorio || tieneGrupos) ? "cursor-pointer" : ""}`}
        onClick={() => {
          if (!ubicacionAbierta) return;
          if (esObligatorio || tieneGrupos) onAbrirOpciones(platillo);
        }}
      >
        {platillo.imageUrl && (
          <div className="w-22 h-22 rounded-xl overflow-hidden shrink-0 bg-[#F4EFE8] border border-[#E7DED2]/60">
            <img
              src={platillo.imageUrl}
              alt={platillo.name}
              className="w-full h-full object-cover"
              loading="lazy"
            />
          </div>
        )}

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <h3 className="text-[15px] font-bold text-[#1C1917] leading-snug">
              {platillo.name}
            </h3>
            <span className="text-[15px] font-extrabold text-[#3A5A44] tabular-nums shrink-0">
              {formatoPesos(platillo.basePrice)}
            </span>
          </div>

          {platillo.description && (
            <p className="text-[13px] text-[#57534E] leading-snug mt-1 line-clamp-2">
              {platillo.description}
            </p>
          )}

          {/* Indicador explícito de grupos OBLIGATORIOS */}
          {esObligatorio && (
            <div className="mt-2 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[#FBF2F0] border border-[#E6C5BE] text-[#9A3D2F] text-[11px] font-bold">
              <IconoOpciones size={12} />
              <span>
                Requiere elegir:{" "}
                {platillo.obligatoriosNombres.length > 0
                  ? platillo.obligatoriosNombres.join(", ")
                  : "Presentación"}
              </span>
            </div>
          )}

          {/* Resumen explícito de extras OPCIONALES */}
          {resumenOpcionales && (
            <p className="mt-1.5 text-[12px] text-[#57534E] leading-snug">
              <span className="font-semibold text-[#2A2622]">Extras:</span> {resumenOpcionales}
            </p>
          )}
        </div>
      </div>

      {/* Pie de acciones */}
      <div className="mt-3 pt-2.5 border-t border-[#F0E9DF] flex items-center justify-between gap-2">
        {!ubicacionAbierta ? (
          <span className="text-[12px] font-semibold text-[#706964]">
            {motivoCerrado === "PAUSADO"
              ? "Pausado temporalmente"
              : "Solo consulta · Cerrado"}
          </span>
        ) : esObligatorio ? (
          /* Platillo con obligatorios: JAMÁS permite agregar directo */
          <div className="flex items-center justify-between w-full gap-2">
            <span className="text-[12px] font-medium text-[#706964]">
              {cantidadEnCarrito > 0
                ? `${cantidadEnCarrito} en tu pedido`
                : "Personalización obligatoria"}
            </span>
            <button
              type="button"
              onClick={() => onAbrirOpciones(platillo)}
              className="h-10 px-4 rounded-xl bg-[#3A5A44] hover:bg-[#2F4A38] text-white text-[13px] font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <IconoOpciones size={14} />
              <span>{cantidadEnCarrito > 0 ? "Agregar otro" : "Elegir opciones"}</span>
            </button>
          </div>
        ) : tieneGrupos ? (
          /* Platillo con extras opcionales: permite Personalizar (muy visible) o + Agregar rápido */
          <div className="flex items-center justify-between w-full gap-2">
            <button
              type="button"
              onClick={() => onAbrirOpciones(platillo)}
              className="h-10 px-3 rounded-xl border border-[#3A5A44]/40 bg-[#ECF1ED]/70 hover:bg-[#ECF1ED] text-[#2F4A38] text-[13px] font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <IconoOpciones size={14} />
              <span>Personalizar</span>
            </button>

            <button
              type="button"
              onClick={() => onAgregarDirecto(platillo)}
              className="h-10 px-3.5 rounded-xl bg-[#3A5A44] hover:bg-[#2F4A38] text-white text-[13px] font-bold cursor-pointer transition-colors"
            >
              {cantidadEnCarrito > 0 ? `+ Otro (${cantidadEnCarrito})` : "+ Agregar"}
            </button>
          </div>
        ) : cantidadEnCarrito > 0 ? (
          /* Platillo simple ya en carrito: stepper directo */
          <div className="flex items-center justify-between w-full gap-2">
            <span className="text-[12px] font-semibold text-[#3A5A44]">
              En tu pedido
            </span>
            <div className="inline-flex items-center rounded-xl border border-[#3A5A44]/40 bg-[#ECF1ED]/60 overflow-hidden">
              <button
                type="button"
                onClick={() => onCambiarCantidadSimple(platillo.id, -1)}
                aria-label={`Quitar uno de ${platillo.name}`}
                className="w-10 h-10 flex items-center justify-center text-[#1C1917] font-bold text-lg hover:bg-[#E0EAE2] cursor-pointer"
              >
                −
              </button>
              <span className="w-8 text-center text-[14px] font-extrabold text-[#1C1917] tabular-nums">
                {cantidadEnCarrito}
              </span>
              <button
                type="button"
                onClick={() => onCambiarCantidadSimple(platillo.id, 1)}
                aria-label={`Agregar uno más de ${platillo.name}`}
                className="w-10 h-10 flex items-center justify-center text-[#1C1917] font-bold text-lg hover:bg-[#E0EAE2] cursor-pointer"
              >
                +
              </button>
            </div>
          </div>
        ) : (
          /* Platillo simple sin agregar */
          <div className="flex items-center justify-end w-full">
            <button
              type="button"
              onClick={() => onAgregarDirecto(platillo)}
              className="h-10 px-4 rounded-xl bg-[#3A5A44] hover:bg-[#2F4A38] text-white text-[13px] font-bold cursor-pointer transition-colors"
            >
              + Agregar
            </button>
          </div>
        )}
      </div>
    </article>
  );
}
