"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import type { GrupoModificadorUI, LineaCarrito, PlatilloUI } from "./tipos";
import { construirLineKey, formatoPesos } from "./tipos";
import { IconoCheck, IconoCerrar, IconoAlerta } from "./IconosPedir";

interface Props {
  platillo: PlatilloUI;
  lineaEditando?: LineaCarrito | null;
  onCerrar: () => void;
  onConfirmar: (linea: LineaCarrito, reemplazarLineKey?: string) => void;
}

/**
 * Hoja de personalización de platillo.
 *
 * Garantías de UX (brief v3 §1):
 *   1. Los grupos OBLIGATORIOS aparecen siempre PRIMERO, con borde acentuado
 *      y pastilla «OBLIGATORIO · Elige 1» que cambia en vivo a «LISTO · [opción]».
 *   2. Los grupos OPCIONALES muestran claramente cada extra y su precio (+$20, +$40)
 *      con checkboxes grandes táctiles (min-h-[48px]).
 *   3. El botón inferior NO permite agregar si falta cualquier obligatorio:
 *      indica exactamente qué grupo falta y, si se toca igual, hace scroll suave
 *      y resalta el primer grupo pendiente.
 */
export function HojaPlatillo({
  platillo,
  lineaEditando,
  onCerrar,
  onConfirmar,
}: Props) {
  const defaultVariant = useMemo(() => {
    if (lineaEditando?.variantId) return lineaEditando.variantId;
    if (platillo.variants.length === 0) return null;
    return (
      platillo.variants.find((v) => v.isDefault)?.id ?? platillo.variants[0].id
    );
  }, [platillo.variants, lineaEditando]);

  const [variantId, setVariantId] = useState<string | null>(defaultVariant);
  const [modifierIds, setModifierIds] = useState<string[]>(
    () => lineaEditando?.modificadores.map((m) => m.id) ?? []
  );
  const [quantity, setQuantity] = useState<number>(lineaEditando?.quantity ?? 1);
  const [nota, setNota] = useState<string>(lineaEditando?.specialInstructions ?? "");
  const [resaltarGrupoId, setResaltarGrupoId] = useState<string | null>(null);

  const refsGrupos = useRef<Record<string, HTMLElement | null>>({});

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCerrar();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCerrar]);

  // Grupos obligatorios primero (ya vienen ordenados del API, reforzamos por seguridad)
  const gruposOrdenados = useMemo(() => {
    return [...platillo.modifierGroups].sort((a, b) => {
      if (a.isRequired !== b.isRequired) return a.isRequired ? -1 : 1;
      return a.name.localeCompare(b.name, "es");
    });
  }, [platillo.modifierGroups]);

  // Detectar qué grupos obligatorios faltan por responder
  const gruposFaltantes = useMemo(() => {
    const faltan: GrupoModificadorUI[] = [];
    for (const g of gruposOrdenados) {
      if (!g.isRequired) continue;
      const idsGrupo = new Set(g.modifiers.map((m) => m.id));
      const elegidos = modifierIds.filter((id) => idsGrupo.has(id));
      if (elegidos.length < g.minSelections) faltan.push(g);
    }
    return faltan;
  }, [gruposOrdenados, modifierIds]);

  const faltaVariante = platillo.variants.length > 0 && !variantId;
  const puedeAgregar = gruposFaltantes.length === 0 && !faltaVariante;

  const varianteElegida = platillo.variants.find((v) => v.id === variantId) ?? null;

  const modificadoresElegidos = useMemo(() => {
    const lista: LineaCarrito["modificadores"] = [];
    for (const g of gruposOrdenados) {
      for (const m of g.modifiers) {
        if (modifierIds.includes(m.id)) {
          lista.push({
            id: m.id,
            name: m.name,
            priceDelta: m.priceDelta,
            groupId: g.id,
            groupName: g.name,
            isRequired: g.isRequired,
          });
        }
      }
    }
    return lista;
  }, [gruposOrdenados, modifierIds]);

  const precioUnitario =
    platillo.basePrice +
    (varianteElegida?.priceDelta ?? 0) +
    modificadoresElegidos.reduce((s, m) => s + m.priceDelta, 0);
  const totalLinea = precioUnitario * quantity;

  function alternarOpcion(grupo: GrupoModificadorUI, modId: string) {
    setModifierIds((prev) => {
      const delGrupo = new Set(grupo.modifiers.map((m) => m.id));
      const yaEsta = prev.includes(modId);

      // Radio (selección única: maxSelections === 1)
      if (grupo.maxSelections === 1) {
        if (yaEsta) {
          // Si es obligatorio no desmarcamos con toque accidental; si es opcional sí
          return grupo.isRequired ? prev : prev.filter((id) => id !== modId);
        }
        return [...prev.filter((id) => !delGrupo.has(id)), modId];
      }

      // Checkbox múltiple
      if (yaEsta) {
        return prev.filter((id) => id !== modId);
      }
      const actuales = prev.filter((id) => delGrupo.has(id));
      if (actuales.length >= grupo.maxSelections) {
        return prev;
      }
      return [...prev, modId];
    });
  }

  function intentarConfirmar() {
    if (!puedeAgregar) {
      const primero = gruposFaltantes[0];
      if (primero) {
        setResaltarGrupoId(primero.id);
        refsGrupos.current[primero.id]?.scrollIntoView({
          behavior: "smooth",
          block: "center",
        });
        setTimeout(() => setResaltarGrupoId(null), 1800);
      }
      return;
    }

    const lineKey = construirLineKey({
      menuItemId: platillo.id,
      variantId: varianteElegida?.id ?? null,
      modifierIds: modificadoresElegidos.map((m) => m.id),
      specialInstructions: nota,
    });

    onConfirmar(
      {
        lineKey,
        menuItemId: platillo.id,
        nombre: platillo.name,
        imageUrl: platillo.imageUrl,
        basePrice: platillo.basePrice,
        quantity,
        variantId: varianteElegida?.id ?? null,
        variantName: varianteElegida?.name ?? null,
        variantDelta: varianteElegida?.priceDelta ?? 0,
        modificadores: modificadoresElegidos,
        specialInstructions: nota.trim(),
      },
      lineaEditando?.lineKey
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#1C1917]/55 backdrop-blur-[2px] p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="hoja-platillo-titulo"
      onClick={onCerrar}
    >
      <div
        className="w-full sm:max-w-lg max-h-[92vh] bg-[#FAF7F2] rounded-t-3xl sm:rounded-2xl border border-[#E7DED2] flex flex-col overflow-hidden shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Encabezado con foto y precio base */}
        <div className="flex items-start gap-3 p-4 bg-[#FFFEFB] border-b border-[#E7DED2]">
          {platillo.imageUrl && (
            <img
              src={platillo.imageUrl}
              alt={platillo.name}
              className="w-16 h-16 rounded-xl object-cover shrink-0 border border-[#E7DED2]"
            />
          )}
          <div className="min-w-0 flex-1">
            <h2
              id="hoja-platillo-titulo"
              className="text-[18px] font-extrabold text-[#1C1917] leading-tight"
            >
              {platillo.name}
            </h2>
            <p className="text-[14px] font-bold text-[#3A5A44] mt-0.5 tabular-nums">
              Precio base {formatoPesos(platillo.basePrice)}
            </p>
            {platillo.description && (
              <p className="text-[12px] text-[#57534E] mt-1 line-clamp-2">
                {platillo.description}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onCerrar}
            aria-label="Cerrar"
            className="w-9 h-9 rounded-full bg-[#F4EFE8] hover:bg-[#EAE1D5] text-[#1C1917] flex items-center justify-center shrink-0 cursor-pointer"
          >
            <IconoCerrar size={18} />
          </button>
        </div>

        {/* Contenido scrollable: OBLIGATORIOS primero → Variantes → Extras → Nota */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {gruposOrdenados.map((grupo) => {
            const idsGrupo = new Set(grupo.modifiers.map((m) => m.id));
            const elegidos = grupo.modifiers.filter((m) => modifierIds.includes(m.id));
            const cumplido = !grupo.isRequired || elegidos.length >= grupo.minSelections;
            const resaltado = resaltarGrupoId === grupo.id;
            const esRadio = grupo.maxSelections === 1;
            const lleno = !esRadio && elegidos.length >= grupo.maxSelections;

            return (
              <section
                key={grupo.id}
                ref={(el) => {
                  refsGrupos.current[grupo.id] = el;
                }}
                className={`rounded-2xl p-3.5 border transition-all ${
                  grupo.isRequired && !cumplido
                    ? resaltado
                      ? "bg-[#FBF2F0] border-[#B3261E] ring-2 ring-[#B3261E]/35"
                      : "bg-[#FFFEFB] border-[#DFC0B9] border-l-4 border-l-[#A34A3C]"
                    : grupo.isRequired && cumplido
                    ? "bg-[#FFFEFB] border-[#C6D8CB] border-l-4 border-l-[#3A5A44]"
                    : "bg-[#FFFEFB] border-[#E7DED2]"
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-2.5">
                  <div>
                    <h3 className="text-[15px] font-bold text-[#1C1917]">
                      {grupo.name}
                    </h3>
                    <p className="text-[12px] text-[#706964]">
                      {esRadio
                        ? grupo.isRequired
                          ? "Elige 1 opción"
                          : "Elige hasta 1 opción"
                        : `Puedes elegir hasta ${grupo.maxSelections}`}
                    </p>
                  </div>

                  {grupo.isRequired ? (
                    cumplido ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-extrabold uppercase tracking-wide bg-[#3A5A44] text-white shrink-0">
                        <IconoCheck size={12} />
                        <span>Listo · {elegidos[0]?.name}</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-extrabold uppercase tracking-wide bg-[#FBF2F0] text-[#9A3D2F] border border-[#E6C5BE] shrink-0">
                        <IconoAlerta size={12} />
                        <span>Obligatorio</span>
                      </span>
                    )
                  ) : (
                    <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold uppercase tracking-wide bg-[#F4EFE8] text-[#57534E] shrink-0">
                      Opcional · {elegidos.length}/{grupo.maxSelections}
                    </span>
                  )}
                </div>

                <div className="space-y-1.5">
                  {grupo.modifiers.map((mod) => {
                    const seleccionado = modifierIds.includes(mod.id);
                    const bloqueado = !seleccionado && lleno;

                    return (
                      <button
                        key={mod.id}
                        type="button"
                        disabled={bloqueado}
                        onClick={() => alternarOpcion(grupo, mod.id)}
                        aria-pressed={seleccionado}
                        className={`w-full min-h-[48px] px-3.5 py-2.5 rounded-xl border flex items-center justify-between gap-3 text-left transition-colors ${
                          seleccionado
                            ? "bg-[#ECF1ED] border-[#3A5A44] text-[#1C1917]"
                            : bloqueado
                            ? "bg-[#F8F2EA]/60 border-[#E7DED2] text-[#706964] opacity-55 cursor-not-allowed"
                            : "bg-[#FAF7F2] border-[#E7DED2] hover:border-[#C9BFAF] text-[#1C1917] cursor-pointer"
                        }`}
                      >
                        <span className="flex items-center gap-3 min-w-0">
                          <span
                            className={`w-5 h-5 flex items-center justify-center shrink-0 border-2 ${
                              esRadio ? "rounded-full" : "rounded-md"
                            } ${
                              seleccionado
                                ? "border-[#3A5A44] bg-[#3A5A44] text-white"
                                : "border-[#A89F94] bg-white"
                            }`}
                          >
                            {seleccionado && <IconoCheck size={12} />}
                          </span>
                          <span className="text-[14px] font-semibold truncate">
                            {mod.name}
                          </span>
                        </span>

                        <span
                          className={`text-[14px] font-bold tabular-nums shrink-0 ${
                            mod.priceDelta > 0 ? "text-[#3A5A44]" : "text-[#706964]"
                          }`}
                        >
                          {mod.priceDelta > 0 ? `+${formatoPesos(mod.priceDelta)}` : "Sin costo"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })}

          {/* Variantes / presentación (si el platillo tiene) */}
          {platillo.variants.length > 0 && (
            <section className="rounded-2xl p-3.5 border border-[#E7DED2] bg-[#FFFEFB]">
              <div className="flex items-center justify-between mb-2.5">
                <h3 className="text-[15px] font-bold text-[#1C1917]">Presentación</h3>
                <span className="px-2.5 py-1 rounded-full text-[11px] font-extrabold uppercase bg-[#3A5A44] text-white">
                  Obligatorio
                </span>
              </div>
              <div className="space-y-1.5">
                {platillo.variants.map((v) => {
                  const sel = variantId === v.id;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => setVariantId(v.id)}
                      className={`w-full min-h-[48px] px-3.5 py-2.5 rounded-xl border flex items-center justify-between text-left cursor-pointer ${
                        sel
                          ? "bg-[#ECF1ED] border-[#3A5A44] text-[#1C1917]"
                          : "bg-[#FAF7F2] border-[#E7DED2] text-[#1C1917]"
                      }`}
                    >
                      <span className="text-[14px] font-semibold">{v.name}</span>
                      <span className="text-[14px] font-bold tabular-nums text-[#3A5A44]">
                        {v.priceDelta > 0 ? `+${formatoPesos(v.priceDelta)}` : "Incluido"}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Nota para cocina / barra */}
          <section className="rounded-2xl p-3.5 border border-[#E7DED2] bg-[#FFFEFB]">
            <label
              htmlFor="nota-platillo"
              className="block text-[13px] font-bold text-[#1C1917] mb-1.5"
            >
              Nota para cocina o barra{" "}
              <span className="font-normal text-[#706964]">(opcional)</span>
            </label>
            <input
              id="nota-platillo"
              type="text"
              maxLength={140}
              value={nota}
              onChange={(e) => setNota(e.target.value)}
              placeholder="Ej. Sin cebolla, muy caliente, salsa aparte…"
              className="w-full h-11 px-3 rounded-xl bg-[#FAF7F2] border border-[#D9CFC0] text-[14px] text-[#1C1917] placeholder:text-[#706964] focus:outline-none focus:border-[#3A5A44]"
            />
          </section>
        </div>

        {/* Pie fijo: cantidad + botón con candado duro */}
        <div className="p-4 bg-[#FFFEFB] border-t border-[#E7DED2] flex items-center gap-3">
          <div className="inline-flex items-center rounded-xl border border-[#D9CFC0] bg-[#FAF7F2] overflow-hidden shrink-0">
            <button
              type="button"
              onClick={() => setQuantity((q) => Math.max(1, q - 1))}
              aria-label="Disminuir cantidad"
              className="w-11 h-12 flex items-center justify-center text-[#1C1917] font-bold text-lg hover:bg-[#EFE7DC] cursor-pointer"
            >
              −
            </button>
            <span className="w-8 text-center text-[15px] font-extrabold text-[#1C1917] tabular-nums">
              {quantity}
            </span>
            <button
              type="button"
              onClick={() => setQuantity((q) => q + 1)}
              aria-label="Aumentar cantidad"
              className="w-11 h-12 flex items-center justify-center text-[#1C1917] font-bold text-lg hover:bg-[#EFE7DC] cursor-pointer"
            >
              +
            </button>
          </div>

          <button
            type="button"
            onClick={intentarConfirmar}
            className={`flex-1 h-12 px-4 rounded-xl text-[14px] font-extrabold transition-colors cursor-pointer ${
              puedeAgregar
                ? "bg-[#3A5A44] hover:bg-[#2F4A38] text-white"
                : "bg-[#EAE1D5] text-[#57534E] border border-[#D9CFC0]"
            }`}
          >
            {!puedeAgregar
              ? `Elige ${gruposFaltantes[0]?.name ?? "las opciones"} para continuar`
              : lineaEditando
              ? `Guardar cambios · ${formatoPesos(totalLinea)}`
              : `Agregar al pedido · ${formatoPesos(totalLinea)}`}
          </button>
        </div>
      </div>
    </div>
  );
}
