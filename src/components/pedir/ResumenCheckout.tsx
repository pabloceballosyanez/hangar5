"use client";

import React, { useMemo, useState } from "react";
import {
  minutosAHHMM,
  parseHHMM,
  minutosAHoraCorta,
} from "@/lib/horario-ubicacion";
import type { LineaCarrito, UbicacionUI } from "./tipos";
import { formatoPesos, precioUnitarioLinea } from "./tipos";
import {
  IconoAlerta,
  IconoBasura,
  IconoCerrar,
  IconoOpciones,
  IconoPin,
  IconoReloj,
  IconoTarjeta,
  IconoUsuario,
} from "./IconosPedir";

export interface ErrorStockCheckout {
  mensaje: string;
  afectados: Array<{
    menuItemId: string;
    nombre: string;
    solicitado: number;
    disponible: number;
    alternativas: Array<{
      menuItemId: string;
      nombre: string;
      basePrice: number;
      imageUrl: string | null;
    }>;
  }>;
}

interface Props {
  ubicacion: UbicacionUI;
  lineas: LineaCarrito[];
  customerName: string;
  onChangeCustomerName: (val: string) => void;
  recogidaTipo: "AHORA" | "PROGRAMADA";
  onChangeRecogidaTipo: (t: "AHORA" | "PROGRAMADA") => void;
  recogidaHora: string;
  onChangeRecogidaHora: (hhmm: string) => void;
  onCambiarCantidad: (lineKey: string, delta: number) => void;
  onQuitarLinea: (lineKey: string) => void;
  onEditarLinea: (linea: LineaCarrito) => void;
  onSustituirAgotado: (menuItemIdViejo: string, menuItemIdNuevo: string) => void;
  onQuitarPorMenuItemId: (menuItemId: string) => void;
  onPagar: () => Promise<void>;
  pagando: boolean;
  errorGeneral: string | null;
  errorHoraServidor: { mensaje: string; sugeridaHHMM?: string | null } | null;
  errorStock: ErrorStockCheckout | null;
  modoPruebaPago?: boolean;
  onCerrarModal?: () => void;
  esModal?: boolean;
}

/**
 * Resumen completo y editable antes de pagar (brief v3 §2 y §3).
 *
 * Incluye:
 *   · Punto de recogida destacado (solo recoger: barra del café o cocina)
 *   · Selector de hora: «Lo antes posible» vs. «Elegir hora» con <input type="time">
 *     (SIN franjas; valida en vivo contra horario + tiempo mínimo de preparación
 *     y ofrece botón 1-toque con la hora mínima válida sin redondear en silencio)
 *   · Cada platillo con sus opciones obligatorias y extras desglosados, editable
 *     en la misma vista (stepper −/+, Quitar, Editar opciones)
 *   · Subtotal · IVA incluido (16%) · Total
 *   · Nombre obligatorio de quien recoge
 *   · Botón único «Aceptar y pagar con MercadoPago» (deshabilitado si falta
 *     nombre, carrito vacío o hora inválida)
 */
export function ResumenCheckout({
  ubicacion,
  lineas,
  customerName,
  onChangeCustomerName,
  recogidaTipo,
  onChangeRecogidaTipo,
  recogidaHora,
  onChangeRecogidaHora,
  onCambiarCantidad,
  onQuitarLinea,
  onEditarLinea,
  onSustituirAgotado,
  onQuitarPorMenuItemId,
  onPagar,
  pagando,
  errorGeneral,
  errorHoraServidor,
  errorStock,
  onCerrarModal,
  esModal = false,
}: Props) {
  const [nombreTocado, setNombreTocado] = useState(false);

  const estado = ubicacion.estado;
  const subtotal = lineas.reduce((s, l) => s + precioUnitarioLinea(l) * l.quantity, 0);
  const tax = Math.round(subtotal - subtotal / 1.16);
  const total = subtotal;

  // Validación en vivo de la hora elegida (sin redondear en silencio)
  const validacionHoraLocal = useMemo(() => {
    if (!estado.abierto) {
      return { ok: false, mensaje: estado.mensaje, sugeridaHHMM: null as string | null };
    }
    if (recogidaTipo === "AHORA") {
      return { ok: true, mensaje: null as string | null, sugeridaHHMM: null as string | null };
    }
    const minHHMM = estado.minRecogidaHHMM;
    const maxHHMM = estado.maxRecogidaHHMM;
    if (!minHHMM || !maxHHMM) {
      return { ok: false, mensaje: estado.mensaje, sugeridaHHMM: null };
    }

    const elegida = parseHHMM(recogidaHora);
    const minMin = parseHHMM(minHHMM)!;
    const maxMin = parseHHMM(maxHHMM)!;
    const ahoraMin = parseHHMM(estado.ahoraHHMM) ?? 0;

    if (elegida === null) {
      return {
        ok: false,
        mensaje: `Elige una hora entre ${minHHMM} y ${maxHHMM}.`,
        sugeridaHHMM: minHHMM,
      };
    }

    const nombreCorto = ubicacion.clave === "cafe" ? "El Despegue" : "Cocina";

    if (elegida > maxMin) {
      return {
        ok: false,
        mensaje: `${nombreCorto} cierra a las ${minutosAHoraCorta(maxMin)}. Elige una hora entre ${minHHMM} y ${maxHHMM}.`,
        sugeridaHHMM: maxHHMM,
      };
    }
    if (elegida < estado.horaAperturaMin) {
      return {
        ok: false,
        mensaje: `${nombreCorto} abre a las ${minutosAHoraCorta(estado.horaAperturaMin)}. La hora más temprana hoy es ${minHHMM}.`,
        sugeridaHHMM: minHHMM,
      };
    }
    if (elegida <= ahoraMin) {
      return {
        ok: false,
        mensaje: `Esa hora (${minutosAHHMM(elegida)}) ya pasó. La hora más temprana disponible es ${minHHMM}.`,
        sugeridaHHMM: minHHMM,
      };
    }
    if (elegida < minMin) {
      return {
        ok: false,
        mensaje: `Necesitamos al menos ${estado.prepMinutos} min para prepararlo. La hora más temprana disponible es ${minHHMM}.`,
        sugeridaHHMM: minHHMM,
      };
    }

    return { ok: true, mensaje: null, sugeridaHHMM: null };
  }, [estado, recogidaTipo, recogidaHora, ubicacion.clave]);

  const nombreValido = customerName.trim().length > 0;
  const horaValida = validacionHoraLocal.ok;
  const puedePagar =
    estado.abierto &&
    lineas.length > 0 &&
    nombreValido &&
    horaValida &&
    !pagando;

  const avisoHora = errorHoraServidor
    ? errorHoraServidor
    : !validacionHoraLocal.ok && validacionHoraLocal.mensaje
    ? { mensaje: validacionHoraLocal.mensaje, sugeridaHHMM: validacionHoraLocal.sugeridaHHMM }
    : null;

  return (
    <div
      className={`bg-[#FFFEFB] border border-[#E7DED2] flex flex-col ${
        esModal
          ? "rounded-t-3xl sm:rounded-2xl max-h-[92vh] w-full sm:max-w-lg overflow-hidden shadow-xl"
          : "rounded-2xl overflow-hidden"
      }`}
    >
      {/* Cabecera del resumen */}
      <div className="px-4 py-3.5 bg-[#FAF7F2] border-b border-[#E7DED2] flex items-center justify-between gap-2">
        <div>
          <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-[#3A5A44]">
            Resumen de tu pedido
          </p>
          <h2 className="text-[17px] font-extrabold text-[#1C1917] leading-tight mt-0.5">
            Revisa y confirma antes de pagar
          </h2>
        </div>
        {esModal && onCerrarModal && (
          <button
            type="button"
            onClick={onCerrarModal}
            aria-label="Cerrar resumen"
            className="w-9 h-9 rounded-full bg-[#EFE7DC] hover:bg-[#E4D9C9] text-[#1C1917] flex items-center justify-center shrink-0 cursor-pointer"
          >
            <IconoCerrar size={18} />
          </button>
        )}
      </div>

      {/* Cuerpo scrollable */}
      <div className={`p-4 space-y-4 ${esModal ? "flex-1 overflow-y-auto" : ""}`}>
        {/* 1. Punto de recogida */}
        <div className="rounded-xl bg-[#ECF1ED] border border-[#C6D8CB] p-3 flex items-start gap-2.5">
          <span className="w-8 h-8 rounded-lg bg-[#3A5A44] text-white flex items-center justify-center shrink-0 mt-0.5">
            <IconoPin size={16} />
          </span>
          <div className="min-w-0">
            <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#2F4A38]">
              Solo para recoger
            </p>
            <p className="text-[14px] font-bold text-[#1C1917] leading-snug">
              {ubicacion.puntoRecogida}
            </p>
            <p className="text-[12px] text-[#57534E] mt-0.5">
              Preparación aprox. {estado.prepMinutos} min · {estado.diasTexto} {estado.horarioTexto}
            </p>
          </div>
        </div>

        {/* 2. Selector de horario: «Lo antes posible» vs. «Elegir hora» (SIN franjas) */}
        <section className="rounded-xl border border-[#E7DED2] bg-[#FAF7F2] p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-bold text-[#1C1917] inline-flex items-center gap-1.5">
              <IconoReloj size={15} className="text-[#3A5A44]" />
              <span>¿Cuándo pasas a recoger?</span>
            </span>
            <span className="text-[11px] font-medium text-[#706964]">Hora centro</span>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              disabled={!estado.abierto}
              onClick={() => onChangeRecogidaTipo("AHORA")}
              aria-pressed={recogidaTipo === "AHORA"}
              className={`min-h-[46px] px-3 py-2 rounded-xl border text-left transition-colors cursor-pointer ${
                recogidaTipo === "AHORA"
                  ? "bg-[#3A5A44] text-white border-[#3A5A44]"
                  : "bg-[#FFFEFB] text-[#1C1917] border-[#D9CFC0] hover:border-[#3A5A44]/50"
              }`}
            >
              <span className="block text-[13px] font-bold leading-tight">
                Lo antes posible
              </span>
              <span
                className={`block text-[11px] mt-0.5 ${
                  recogidaTipo === "AHORA" ? "text-white/85" : "text-[#706964]"
                }`}
              >
                {estado.estimadaAhoraHHMM
                  ? `~${estado.prepMinutos} min (aprox. ${estado.estimadaAhoraHHMM})`
                  : "No disponible"}
              </span>
            </button>

            <button
              type="button"
              disabled={!estado.abierto}
              onClick={() => {
                onChangeRecogidaTipo("PROGRAMADA");
                if (!recogidaHora && estado.minRecogidaHHMM) {
                  onChangeRecogidaHora(estado.minRecogidaHHMM);
                }
              }}
              aria-pressed={recogidaTipo === "PROGRAMADA"}
              className={`min-h-[46px] px-3 py-2 rounded-xl border text-left transition-colors cursor-pointer ${
                recogidaTipo === "PROGRAMADA"
                  ? "bg-[#3A5A44] text-white border-[#3A5A44]"
                  : "bg-[#FFFEFB] text-[#1C1917] border-[#D9CFC0] hover:border-[#3A5A44]/50"
              }`}
            >
              <span className="block text-[13px] font-bold leading-tight">
                Elegir hora
              </span>
              <span
                className={`block text-[11px] mt-0.5 ${
                  recogidaTipo === "PROGRAMADA" ? "text-white/85" : "text-[#706964]"
                }`}
              >
                Hora exacta hoy
              </span>
            </button>
          </div>

          {recogidaTipo === "PROGRAMADA" && estado.abierto && (
            <div className="pt-1 space-y-2">
              <div className="flex items-center gap-2">
                <label
                  htmlFor="hora-recogida-input"
                  className="text-[12px] font-semibold text-[#57534E] shrink-0"
                >
                  Hora de recogida:
                </label>
                <input
                  id="hora-recogida-input"
                  type="time"
                  value={recogidaHora}
                  min={estado.minRecogidaHHMM ?? undefined}
                  max={estado.maxRecogidaHHMM ?? undefined}
                  onChange={(e) => onChangeRecogidaHora(e.target.value)}
                  className="flex-1 h-11 px-3 rounded-xl bg-[#FFFEFB] border border-[#D9CFC0] text-[15px] font-bold text-[#1C1917] tabular-nums focus:outline-none focus:border-[#3A5A44]"
                />
              </div>
              <p className="text-[11px] text-[#706964]">
                Horario disponible hoy: de{" "}
                <strong className="text-[#1C1917]">{estado.minRecogidaHHMM}</strong> a{" "}
                <strong className="text-[#1C1917]">{estado.maxRecogidaHHMM}</strong> (último pedido{" "}
                {minutosAHoraCorta(estado.ultimoPedidoMin)}).
              </p>
            </div>
          )}

          {avisoHora && (
            <div className="rounded-xl bg-[#FBF2F0] border border-[#E6C5BE] p-2.5 text-[12px] text-[#9A3D2F] space-y-2">
              <p className="flex items-start gap-1.5 font-semibold leading-snug">
                <IconoAlerta size={15} className="shrink-0 mt-0.5" />
                <span>{avisoHora.mensaje}</span>
              </p>
              {avisoHora.sugeridaHHMM && estado.abierto && (
                <button
                  type="button"
                  onClick={() => {
                    onChangeRecogidaTipo("PROGRAMADA");
                    onChangeRecogidaHora(avisoHora.sugeridaHHMM!);
                  }}
                  className="h-9 px-3 rounded-lg bg-[#9A3D2F] hover:bg-[#813024] text-white text-[12px] font-bold cursor-pointer"
                >
                  Usar {avisoHora.sugeridaHHMM}
                </button>
              )}
            </div>
          )}
        </section>

        {/* 3. Alerta de stock si un producto se agotó justo al pagar */}
        {errorStock && (
          <div className="rounded-xl bg-[#FBF2F0] border border-[#E6C5BE] p-3.5 space-y-2.5">
            <div className="flex items-start gap-2 text-[#9A3D2F]">
              <IconoAlerta size={17} className="shrink-0 mt-0.5" />
              <div>
                <p className="text-[13px] font-extrabold leading-snug">
                  {errorStock.mensaje}
                </p>
                <p className="text-[12px] text-[#7C3529] mt-0.5">
                  No hicimos ningún cargo. Puedes cambiarlo por otra opción disponible o quitarlo:
                </p>
              </div>
            </div>

            {errorStock.afectados.map((af) => (
              <div
                key={af.menuItemId}
                className="rounded-lg bg-[#FFFEFB] border border-[#E6C5BE] p-2.5 space-y-2"
              >
                <p className="text-[12px] font-bold text-[#1C1917]">
                  Sin stock: {af.nombre}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {af.alternativas.map((alt) => (
                    <button
                      key={alt.menuItemId}
                      type="button"
                      onClick={() => onSustituirAgotado(af.menuItemId, alt.menuItemId)}
                      className="h-8 px-2.5 rounded-lg bg-[#3A5A44] hover:bg-[#2F4A38] text-white text-[11px] font-bold cursor-pointer"
                    >
                      Cambiar por {alt.nombre} ({formatoPesos(alt.basePrice)})
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => onQuitarPorMenuItemId(af.menuItemId)}
                    className="h-8 px-2.5 rounded-lg border border-[#D9CFC0] bg-[#FAF7F2] text-[#57534E] text-[11px] font-bold cursor-pointer"
                  >
                    Solo quitarlo
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* 4. Lista editable de productos con opciones y extras desglosados */}
        {lineas.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#D9CFC0] bg-[#FAF7F2] p-6 text-center">
            <p className="text-[14px] font-bold text-[#57534E]">
              Tu pedido está vacío
            </p>
            <p className="text-[12px] text-[#706964] mt-1">
              Elige tus platillos de la carta para ver aquí el resumen completo.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-[13px] font-bold text-[#1C1917]">
                Tus productos ({lineas.reduce((s, l) => s + l.quantity, 0)})
              </h3>
              <span className="text-[11px] text-[#706964]">
                Puedes editar cantidades u opciones aquí mismo
              </span>
            </div>

            <div className="divide-y divide-[#EFE7DC] rounded-xl border border-[#E7DED2] bg-[#FAF7F2]/60 overflow-hidden">
              {lineas.map((l) => {
                const unitario = precioUnitarioLinea(l);
                const totalLinea = unitario * l.quantity;
                const obligs = l.modificadores.filter((m) => m.isRequired);
                const extras = l.modificadores.filter((m) => !m.isRequired);

                return (
                  <div key={l.lineKey} className="p-3 bg-[#FFFEFB]">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="text-[14px] font-bold text-[#1C1917] leading-snug">
                          {l.nombre}
                          {l.variantName && (
                            <span className="font-normal text-[#57534E]">
                              {" "}
                              ({l.variantName})
                            </span>
                          )}
                        </p>

                        {/* Opciones obligatorias elegidas (siempre explícitas) */}
                        {obligs.length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {obligs.map((m) => (
                              <span
                                key={m.id}
                                className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#ECF1ED] text-[#2F4A38] text-[11px] font-bold"
                              >
                                {m.groupName}: {m.name}
                              </span>
                            ))}
                          </div>
                        )}

                        {/* Extras desglosados con su precio */}
                        {extras.length > 0 && (
                          <ul className="mt-1 space-y-0.5">
                            {extras.map((m) => (
                              <li
                                key={m.id}
                                className="text-[12px] text-[#57534E] flex items-center justify-between gap-2"
                              >
                                <span>+ {m.name}</span>
                                <span className="tabular-nums font-semibold text-[#3A5A44]">
                                  {m.priceDelta > 0 ? `+${formatoPesos(m.priceDelta)}` : "Sin costo"}
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}

                        {l.specialInstructions && (
                          <p className="mt-1 text-[12px] italic text-[#8A5A14]">
                            Nota: {l.specialInstructions}
                          </p>
                        )}
                      </div>

                      <span className="text-[14px] font-extrabold text-[#1C1917] tabular-nums shrink-0">
                        {formatoPesos(totalLinea)}
                      </span>
                    </div>

                    {/* Controles inline: stepper, editar opciones, quitar */}
                    <div className="mt-2.5 flex items-center justify-between gap-2">
                      <div className="inline-flex items-center rounded-lg border border-[#D9CFC0] bg-[#FAF7F2] overflow-hidden">
                        <button
                          type="button"
                          onClick={() => onCambiarCantidad(l.lineKey, -1)}
                          aria-label={`Quitar uno de ${l.nombre}`}
                          className="w-8 h-8 flex items-center justify-center text-[#1C1917] font-bold hover:bg-[#EFE7DC] cursor-pointer"
                        >
                          −
                        </button>
                        <span className="w-7 text-center text-[13px] font-extrabold text-[#1C1917] tabular-nums">
                          {l.quantity}
                        </span>
                        <button
                          type="button"
                          onClick={() => onCambiarCantidad(l.lineKey, 1)}
                          aria-label={`Agregar uno de ${l.nombre}`}
                          className="w-8 h-8 flex items-center justify-center text-[#1C1917] font-bold hover:bg-[#EFE7DC] cursor-pointer"
                        >
                          +
                        </button>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onEditarLinea(l)}
                          className="text-[12px] font-bold text-[#3A5A44] hover:text-[#2F4A38] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <IconoOpciones size={13} />
                          <span>Editar opciones</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onQuitarLinea(l.lineKey)}
                          aria-label={`Eliminar ${l.nombre}`}
                          className="p-1.5 rounded-lg text-[#706964] hover:text-[#B3261E] hover:bg-[#FBF2F0] cursor-pointer"
                        >
                          <IconoBasura size={14} />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* 5. Desglose fiscal: Subtotal · IVA incluido · Total */}
        {lineas.length > 0 && (
          <div className="rounded-xl border border-[#E7DED2] bg-[#FAF7F2] p-3 space-y-1.5 text-[13px]">
            <div className="flex justify-between text-[#57534E]">
              <span>Subtotal</span>
              <span className="tabular-nums font-semibold">{formatoPesos(subtotal)}</span>
            </div>
            <div className="flex justify-between text-[#706964] text-[12px]">
              <span>IVA incluido (16%)</span>
              <span className="tabular-nums">{formatoPesos(tax)}</span>
            </div>
            <div className="pt-2 mt-1 border-t border-[#E7DED2] flex justify-between items-baseline">
              <span className="text-[15px] font-extrabold text-[#1C1917]">Total a pagar</span>
              <span className="text-[20px] font-extrabold text-[#3A5A44] tabular-nums">
                {formatoPesos(total)}
              </span>
            </div>
          </div>
        )}

        {/* 6. Nombre de quien recoge (único campo obligatorio) */}
        <section className="space-y-1.5">
          <label
            htmlFor="nombre-recoge-input"
            className="flex items-center gap-1.5 text-[13px] font-bold text-[#1C1917]"
          >
            <IconoUsuario size={15} className="text-[#3A5A44]" />
            <span>¿A nombre de quién preparamos el pedido? *</span>
          </label>
          <input
            id="nombre-recoge-input"
            type="text"
            autoComplete="name"
            maxLength={60}
            value={customerName}
            onBlur={() => setNombreTocado(true)}
            onChange={(e) => onChangeCustomerName(e.target.value)}
            placeholder="Tu nombre para llamarte al entregar"
            className={`w-full h-12 px-3.5 rounded-xl bg-[#FFFEFB] border text-[15px] text-[#1C1917] placeholder:text-[#706964] focus:outline-none ${
              nombreTocado && !nombreValido
                ? "border-[#B3261E] focus:border-[#B3261E]"
                : "border-[#D9CFC0] focus:border-[#3A5A44]"
            }`}
          />
          {nombreTocado && !nombreValido && (
            <p className="text-[12px] font-semibold text-[#B3261E]">
              Escribe tu nombre para poder identificar tu pedido en barra o cocina.
            </p>
          )}
        </section>

        {/* Error general del servidor */}
        {errorGeneral && (
          <div className="rounded-xl bg-[#FBF2F0] border border-[#E6C5BE] p-3 text-[13px] font-semibold text-[#9A3D2F] flex items-start gap-2">
            <IconoAlerta size={16} className="shrink-0 mt-0.5" />
            <span>{errorGeneral}</span>
          </div>
        )}
      </div>

      {/* Pie fijo: botón único «Aceptar y pagar con MercadoPago» */}
      <div className="p-4 bg-[#FAF7F2] border-t border-[#E7DED2] space-y-2">
        <button
          type="button"
          disabled={!puedePagar}
          onClick={() => {
            setNombreTocado(true);
            if (puedePagar) onPagar();
          }}
          className="w-full h-13 px-4 rounded-xl bg-[#3A5A44] hover:bg-[#2F4A38] disabled:bg-[#C9C2B8] disabled:text-[#57534E] text-white text-[15px] font-extrabold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:cursor-not-allowed"
        >
          <IconoTarjeta size={18} />
          <span>
            {pagando
              ? "Preparando pago…"
              : lineas.length > 0
              ? `Aceptar y pagar con MercadoPago · ${formatoPesos(total)}`
              : "Aceptar y pagar con MercadoPago"}
          </span>
        </button>

        <p className="text-[11px] text-center text-[#706964] leading-snug">
          Tu pedido se envía a {ubicacion.clave === "cafe" ? "la barra" : "cocina"} solo cuando el
          pago quede confirmado. Si vuelves sin pagar, tu carrito se conserva.
        </p>
      </div>
    </div>
  );
}
