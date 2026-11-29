"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  IconoAlerta,
  IconoCheck,
  IconoPin,
  IconoReloj,
} from "@/components/pedir/IconosPedir";

const STORAGE_KEY = "hangar5_pedir_v3";

interface OrdenPublica {
  id: string;
  status: string;
  source: string;
  customerName: string | null;
  codigoRecogida: string | null;
  recogidaTipo: string | null;
  recogidaAt: string | null;
  recogidaHoraMX: string | null;
  paidAt: string | null;
  pagado: boolean;
  entregadoAt: string | null;
  ubicacion: {
    clave: string;
    nombre: string;
    puntoRecogida: string;
    prepMinutos: number;
  } | null;
  subtotal: number;
  tax: number;
  total: number;
  orderItems: Array<{
    id: string;
    status: string;
    quantity: number;
    unitPrice: number;
    menuItem: { name: string };
    variant: { name: string } | null;
    modifiers: Array<{ modifierName: string; priceDelta: number }>;
    specialInstructions: string | null;
  }>;
}

function pesos(n: number): string {
  return `$${n.toLocaleString("es-MX", {
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

function ConfirmacionContenido() {
  const sp = useSearchParams();
  const orderId = sp.get("orderId");
  const statusUrl = sp.get("status");

  const [orden, setOrden] = useState<OrdenPublica | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    if (!orderId) {
      setError("No encontramos el folio de tu pedido.");
      setCargando(false);
      return;
    }
    try {
      const res = await fetch(
        `/api/restaurant/orders/${encodeURIComponent(orderId)}/public-status`,
        { cache: "no-store" }
      );
      if (!res.ok) {
        setError("No encontramos ese pedido.");
        return;
      }
      const data = (await res.json()) as OrdenPublica;
      setOrden(data);

      // Limpia el carrito de esa ubicación SOLO cuando el pago está confirmado
      if (data.pagado && data.ubicacion?.clave) {
        try {
          const raw = localStorage.getItem(STORAGE_KEY);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed?.porUbicacion?.[data.ubicacion.clave]) {
              parsed.porUbicacion[data.ubicacion.clave] = [];
              localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
            }
          }
        } catch {
          // ignore
        }
      }
    } catch {
      setError("Sin conexión para verificar tu pedido.");
    } finally {
      setCargando(false);
    }
  }, [orderId]);

  useEffect(() => {
    cargar();
    const t = setInterval(cargar, 4500);
    return () => clearInterval(t);
  }, [cargar]);

  const lugarHref = orden?.ubicacion?.clave
    ? `/pedir?lugar=${orden.ubicacion.clave}`
    : "/pedir";

  if (cargando) {
    return (
      <div className="min-h-screen bg-[#FAF7F2] text-[#1C1917] flex items-center justify-center p-6">
        <div className="text-center">
          <div className="w-8 h-8 border-2 border-[#3A5A44] border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-[14px] text-[#57534E]">Verificando tu pedido…</p>
        </div>
      </div>
    );
  }

  if (error || !orden) {
    return (
      <div className="min-h-screen bg-[#FAF7F2] text-[#1C1917] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-[#FFFEFB] border border-[#E7DED2] rounded-2xl p-6 text-center space-y-4">
          <p className="text-[16px] font-bold">{error ?? "Pedido no encontrado"}</p>
          <Link
            href="/pedir"
            className="inline-flex h-11 px-5 rounded-xl bg-[#3A5A44] text-white text-[14px] font-bold items-center justify-center"
          >
            Volver a pedir
          </Link>
        </div>
      </div>
    );
  }

  const rechazado = !orden.pagado && (statusUrl === "rejected" || statusUrl === "failure");
  const pendientePago = !orden.pagado && !rechazado;

  const etiquetaEstadoCocina = orden.entregadoAt
    ? "Entregado"
    : orden.status === "READY"
    ? "Listo para recoger"
    : orden.status === "IN_KITCHEN" || orden.status === "PLACED"
    ? "En preparación"
    : "Esperando pago";

  return (
    <div className="min-h-screen bg-[#FAF7F2] text-[#1C1917] py-8 px-4">
      <div className="max-w-lg mx-auto space-y-5">
        <div className="flex items-center justify-between">
          <Link href={lugarHref} className="inline-flex items-center gap-2.5">
            <img
              src="/img/logo-hangar.gif"
              alt="Hangar 5"
              className="h-8 w-auto object-contain"
            />
            <span className="text-[12px] font-bold uppercase tracking-[0.18em] text-[#3A5A44]">
              Hangar 5
            </span>
          </Link>
          <Link
            href={lugarHref}
            className="text-[13px] font-bold text-[#3A5A44] hover:text-[#2F4A38]"
          >
            ← Volver a la carta
          </Link>
        </div>

        {/* Estado principal */}
        {rechazado ? (
          <div className="bg-[#FFFEFB] border border-[#E6C5BE] rounded-2xl p-6 space-y-4">
            <div className="flex items-start gap-3 text-[#9A3D2F]">
              <IconoAlerta size={22} className="shrink-0 mt-0.5" />
              <div>
                <h1 className="text-[20px] font-extrabold text-[#1C1917]">
                  El pago no se completó
                </h1>
                <p className="text-[14px] text-[#57534E] mt-1">
                  No enviamos nada a preparación y conservamos tu carrito intacto para que puedas
                  reintentar o editar tu pedido.
                </p>
              </div>
            </div>
            <div className="flex gap-2">
              <Link
                href={lugarHref}
                className="flex-1 h-12 rounded-xl bg-[#3A5A44] hover:bg-[#2F4A38] text-white text-[14px] font-extrabold inline-flex items-center justify-center"
              >
                Volver a mi pedido
              </Link>
            </div>
          </div>
        ) : pendientePago ? (
          <div className="bg-[#FFFEFB] border border-[#E2CCA0] rounded-2xl p-6 space-y-3">
            <div className="flex items-center gap-2 text-[#8A5A14]">
              <IconoReloj size={20} />
              <h1 className="text-[19px] font-extrabold text-[#1C1917]">
                Confirmando tu pago…
              </h1>
            </div>
            <p className="text-[14px] text-[#57534E]">
              Tu pedido aún no entra a preparación. En cuanto MercadoPago confirme el cobro,
              aparecerá aquí tu código de recogida automáticamente.
            </p>
            <Link
              href={lugarHref}
              className="inline-flex h-10 px-4 rounded-xl border border-[#D9CFC0] text-[13px] font-bold text-[#1C1917] items-center"
            >
              Volver a la carta (tu carrito sigue guardado)
            </Link>
          </div>
        ) : (
          /* PAGO APROBADO: Comprobante editorial con código de 4 caracteres + punto de recogida */
          <div className="bg-[#FFFEFB] border border-[#C6D8CB] rounded-3xl overflow-hidden shadow-xs">
            <div className="bg-[#3A5A44] text-white px-6 py-4 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="w-7 h-7 rounded-full bg-white/20 flex items-center justify-center">
                  <IconoCheck size={16} />
                </span>
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-white/85">
                    Pago confirmado
                  </p>
                  <p className="text-[15px] font-extrabold">{etiquetaEstadoCocina}</p>
                </div>
              </div>
              <span className="px-3 py-1 rounded-full bg-white/15 text-[11px] font-extrabold uppercase tracking-wider">
                Pedido en línea
              </span>
            </div>

            <div className="p-6 text-center space-y-4 border-b border-[#EFE7DC]">
              <div>
                <p className="text-[11px] font-extrabold uppercase tracking-[0.2em] text-[#706964]">
                  Muestra este código al recoger
                </p>
                <p
                  className="text-[54px] leading-none text-[#1C1917] tracking-[0.16em] mt-2"
                  style={{ fontFamily: "var(--font-display), Georgia, serif" }}
                >
                  {orden.codigoRecogida ?? orden.id.slice(-4).toUpperCase()}
                </p>
              </div>

              {orden.ubicacion && (
                <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#ECF1ED] border border-[#C6D8CB] text-[#2F4A38] text-[13px] font-extrabold uppercase tracking-wide">
                  <IconoPin size={15} />
                  <span>{orden.ubicacion.puntoRecogida}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[13px] text-[#57534E]">
                {orden.customerName && (
                  <span>
                    A nombre de <strong className="text-[#1C1917]">{orden.customerName}</strong>
                  </span>
                )}
                {orden.recogidaHoraMX && (
                  <span className="inline-flex items-center gap-1">
                    <IconoReloj size={14} className="text-[#3A5A44]" />
                    <span>
                      {orden.recogidaTipo === "PROGRAMADA"
                        ? `Recoger a las ${orden.recogidaHoraMX}`
                        : `Listo aprox. ${orden.recogidaHoraMX}`}
                    </span>
                  </span>
                )}
              </div>
            </div>

            {/* Desglose del pedido pagado */}
            <div className="p-5 space-y-3">
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#706964]">
                Detalle del pedido
              </p>
              <ul className="divide-y divide-[#F0E9DF]">
                {orden.orderItems.map((it) => (
                  <li key={it.id} className="py-2.5 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[14px] font-bold text-[#1C1917]">
                        {it.quantity}× {it.menuItem.name}
                        {it.variant && (
                          <span className="font-normal text-[#57534E]">
                            {" "}
                            ({it.variant.name})
                          </span>
                        )}
                      </p>
                      {it.modifiers.length > 0 && (
                        <p className="text-[12px] text-[#57534E] mt-0.5">
                          {it.modifiers
                            .map((m) =>
                              m.priceDelta > 0
                                ? `${m.modifierName} (+${pesos(m.priceDelta)})`
                                : m.modifierName
                            )
                            .join(" · ")}
                        </p>
                      )}
                      {it.specialInstructions && (
                        <p className="text-[12px] italic text-[#8A5A14] mt-0.5">
                          Nota: {it.specialInstructions}
                        </p>
                      )}
                    </div>
                    <span className="text-[14px] font-bold text-[#1C1917] tabular-nums shrink-0">
                      {pesos(it.unitPrice * it.quantity)}
                    </span>
                  </li>
                ))}
              </ul>

              <div className="pt-3 border-t border-[#E7DED2] space-y-1 text-[13px]">
                <div className="flex justify-between text-[#706964]">
                  <span>IVA incluido (16%)</span>
                  <span className="tabular-nums">{pesos(orden.tax)}</span>
                </div>
                <div className="flex justify-between text-[16px] font-extrabold text-[#1C1917]">
                  <span>Total pagado</span>
                  <span className="text-[#3A5A44] tabular-nums">{pesos(orden.total)}</span>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function PedirConfirmacionPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#FAF7F2] flex items-center justify-center p-6">
          <p className="text-[14px] text-[#57534E]">Cargando confirmación…</p>
        </div>
      }
    >
      <ConfirmacionContenido />
    </Suspense>
  );
}
