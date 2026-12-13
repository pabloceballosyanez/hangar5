"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { fechaMx } from "@/lib/fechas-mx";
import type {
  ComparativoKpi,
  DatosDashboardCorte1,
  PresetFecha,
  ProductoMetricas,
  ResultadoDashboardCorte1,
} from "@/lib/dashboard-reportes";

/**
 * Formatea un monto guardado en CENTAVOS a pesos MXN.
 * Regla del proyecto: divide entre 100 UNA sola vez, aquí.
 */
function formatPesos(centavos: number): string {
  const pesos = centavos / 100;
  const tieneCentavos = Math.abs(centavos % 100) !== 0;
  return pesos.toLocaleString("es-MX", {
    style: "currency",
    currency: "MXN",
    minimumFractionDigits: tieneCentavos ? 2 : 0,
    maximumFractionDigits: 2,
  });
}

function formatPesosConSigno(centavos: number): string {
  if (centavos > 0) return `+${formatPesos(centavos)}`;
  return formatPesos(centavos);
}

function formatEntero(valor: number): string {
  return valor.toLocaleString("es-MX");
}

function formatCantidad(valor: number): string {
  return Number.isInteger(valor)
    ? valor.toLocaleString("es-MX")
    : valor.toLocaleString("es-MX", { maximumFractionDigits: 2 });
}

function formatearFechaFila(clave: string): { diaSem: string; diaCorto: string } {
  const [y, m, d] = clave.split("-").map(Number);
  const fecha = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const diaSem = new Intl.DateTimeFormat("es-MX", {
    weekday: "short",
    timeZone: "UTC",
  })
    .format(fecha)
    .replace(/\.$/, "");
  const diaCorto = new Intl.DateTimeFormat("es-MX", {
    day: "2-digit",
    month: "short",
    timeZone: "UTC",
  }).format(fecha);
  return { diaSem, diaCorto };
}

function formatearEdadSnapshot(edadSegundos: number): string {
  if (edadSegundos < 45) return "hace unos segundos";
  const min = Math.round(edadSegundos / 60);
  if (min === 1) return "hace 1 min";
  if (min < 60) return `hace ${min} min`;
  const hrs = Math.round(min / 60);
  return hrs === 1 ? "hace 1 h" : `hace ${hrs} h`;
}

// ─── Iconos SVG de línea (cero emojis) ──────────────────────────────────────

function IconoFlechaAtras({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M19 12H5" />
      <path d="M12 19l-7-7 7-7" />
    </svg>
  );
}

function IconoRefrescar({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 3v6h-6" />
    </svg>
  );
}

function IconoCalendario({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <path d="M16 2v4M8 2v4M3 10h18" />
    </svg>
  );
}

function IconoAlerta({ className = "w-5 h-5" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
    </svg>
  );
}

function IconoInfo({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 16v-4" />
      <path d="M12 8h.01" />
    </svg>
  );
}

function IconoTendenciaArriba({ className = "w-3.5 h-3.5" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M7 17 17 7" />
      <path d="M8 7h9v9" />
    </svg>
  );
}

function IconoTendenciaAbajo({ className = "w-3.5 h-3.5" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M7 7 17 17" />
      <path d="M17 8v9H8" />
    </svg>
  );
}

function IconoCaja({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2" y="6" width="20" height="12" rx="2" />
      <circle cx="12" cy="12" r="2.5" />
      <path d="M6 12h.01M18 12h.01" />
    </svg>
  );
}

function IconoBillete({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 2v20" />
      <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
    </svg>
  );
}

function IconoMargen({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 17l6-6 4 4 8-8" />
      <path d="M14 7h7v7" />
    </svg>
  );
}

function IconoRecibo({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z" />
      <path d="M8 7h8M8 11h8M8 15h5" />
    </svg>
  );
}

function IconoTicket({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 9a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v1a2 2 0 0 0 0 4v1a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-1a2 2 0 0 0 0-4V9Z" />
      <path d="M13 7v10" />
    </svg>
  );
}

function IconoRelojCuenta({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

function IconoBalanza({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3v18" />
      <path d="M5 7h14" />
      <path d="M5 7 2.5 13h5L5 7Z" />
      <path d="M19 7l-2.5 6h5L19 7Z" />
      <path d="M8 21h8" />
    </svg>
  );
}

function IconoEscudo({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" />
      <path d="M9 12l2 2 4-4" />
    </svg>
  );
}

function IconoRelojHora({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 6v6l4 2" />
    </svg>
  );
}

function IconoCasa({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 10.5 12 3l9 7.5" />
      <path d="M5 9.5V20h14V9.5" />
      <path d="M9 20v-6h6v6" />
    </svg>
  );
}

function IconoBrujula({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76" />
    </svg>
  );
}

function IconoUsuarios({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  );
}

function IconoCapas({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polygon points="12 2 2 7 12 12 22 7 12 2" />
      <polyline points="2 12 12 17 22 12" />
      <polyline points="2 17 12 22 22 17" />
    </svg>
  );
}

// ─── Componentes de presentación ────────────────────────────────────────────

function DeltaBadge({
  porcentaje,
  inverso = false,
  sufijo = "%",
  mostrarCero = false,
}: {
  porcentaje: number | null;
  inverso?: boolean;
  sufijo?: string;
  mostrarCero?: boolean;
}) {
  if (porcentaje === null) {
    return (
      <span className="cifra text-[12px] text-[var(--color-adp-tenue)]">
        Sin base previa
      </span>
    );
  }
  if (porcentaje === 0 && !mostrarCero) {
    return (
      <span className="cifra text-[12px] text-[var(--color-adp-tinta-2)]">
        Sin cambio
      </span>
    );
  }
  const sube = porcentaje > 0;
  const baja = porcentaje < 0;
  const positivoVisual = inverso ? baja : sube;
  const negativoVisual = inverso ? sube : baja;
  const color = positivoVisual
    ? "text-[var(--color-adp-listo)]"
    : negativoVisual
      ? "text-[var(--color-adp-atencion)]"
      : "text-[var(--color-adp-tinta-2)]";

  return (
    <span className={`cifra inline-flex items-center gap-0.5 text-[12px] font-bold ${color}`}>
      {sube && <IconoTendenciaArriba className="w-3 h-3" />}
      {baja && <IconoTendenciaAbajo className="w-3 h-3" />}
      <span>
        {porcentaje > 0 ? "+" : ""}
        {porcentaje.toFixed(1)}
        {sufijo}
      </span>
    </span>
  );
}

function TarjetaKpi({
  titulo,
  icono,
  valorPrincipal,
  subtituloActual,
  comparativo,
  etiquetaAnterior,
  formatearValor,
  inverso = false,
  historicoIncompleto = false,
  destacado = false,
}: {
  titulo: string;
  icono: React.ReactNode;
  valorPrincipal: string;
  subtituloActual?: string;
  comparativo: ComparativoKpi;
  etiquetaAnterior: string;
  formatearValor: (n: number) => string;
  inverso?: boolean;
  historicoIncompleto?: boolean;
  destacado?: boolean;
}) {
  return (
    <article
      className={`adp-tarjeta rounded-2xl p-5 flex flex-col justify-between gap-3 ${
        destacado ? "border-[var(--color-adp-pino)]/40" : ""
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="op-micro text-[var(--color-adp-tinta-2)]">{titulo}</span>
        <span className="text-[var(--color-adp-pino)]">{icono}</span>
      </div>

      <div>
        <p className="cifra text-[26px] sm:text-[30px] font-extrabold leading-none tracking-tight text-[var(--color-adp-tinta)]">
          {valorPrincipal}
        </p>
        {subtituloActual && (
          <p className="op-small text-[var(--color-adp-tinta-2)] mt-1.5">
            {subtituloActual}
          </p>
        )}
      </div>

      <div className="pt-3 border-t border-[var(--color-adp-borde)] flex flex-wrap items-center justify-between gap-2">
        <div className="op-small text-[var(--color-adp-tinta-2)]">
          <span>Antes: </span>
          <span className="cifra font-semibold text-[var(--color-adp-tinta)]">
            {formatearValor(comparativo.anterior)}
          </span>
          <span className="block text-[11px] text-[var(--color-adp-tenue)]">
            {etiquetaAnterior}
            {historicoIncompleto ? " (parcial)" : ""}
          </span>
        </div>

        <DeltaBadge porcentaje={comparativo.porcentajeCambio} inverso={inverso} />
      </div>
    </article>
  );
}

function TablaProductos({
  items,
  vacioTexto,
  mostrarBasePrecioCuandoCero = false,
}: {
  items: ProductoMetricas[];
  vacioTexto: string;
  mostrarBasePrecioCuandoCero?: boolean;
}) {
  if (items.length === 0) {
    return (
      <p className="op-small text-[var(--color-adp-tinta-2)] p-5">{vacioTexto}</p>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left border-collapse">
        <thead>
          <tr className="bg-[var(--color-adp-papel-3)] border-b border-[var(--color-adp-borde)] text-[11px] font-semibold uppercase tracking-wider text-[var(--color-adp-tinta-2)]">
            <th className="py-2.5 pl-5 pr-3">Producto</th>
            <th className="py-2.5 px-3 text-right">Unid.</th>
            <th className="py-2.5 px-3 text-right">Ingreso</th>
            <th className="py-2.5 px-3 text-right hidden sm:table-cell">Costo</th>
            <th className="py-2.5 px-3 text-right">Margen $</th>
            <th className="py-2.5 pl-3 pr-5 text-right">Margen %</th>
          </tr>
        </thead>
        <tbody>
          {items.map((p, idx) => (
            <tr
              key={p.menuItemId}
              className="border-b border-[var(--color-adp-borde)] last:border-b-0 hover:bg-[var(--color-adp-papel)]/70"
            >
              <td className="py-2.5 pl-5 pr-3">
                <div className="flex items-baseline gap-2 min-w-0">
                  <span className="cifra text-[11px] font-semibold text-[var(--color-adp-tenue)] w-5 shrink-0">
                    {idx + 1}.
                  </span>
                  <div className="min-w-0">
                    <p className="text-[14px] font-semibold text-[var(--color-adp-tinta)] truncate">
                      {p.nombre}
                    </p>
                    <p className="text-[11px] text-[var(--color-adp-tenue)]">
                      {p.categoriaReporte}
                      {p.usaInsumoHuertaCero && " · usa insumo huerta ($0)"}
                      {!p.tieneReceta && " · sin receta"}
                      {mostrarBasePrecioCuandoCero &&
                        p.unidades === 0 &&
                        ` · precio carta ${formatPesos(p.precioBaseCentavos)}`}
                    </p>
                  </div>
                </div>
              </td>

              <td className="py-2.5 px-3 text-right whitespace-nowrap">
                <span className="cifra text-[14px] font-semibold text-[var(--color-adp-tinta)]">
                  {formatEntero(p.unidades)}
                </span>
                <span className="block text-[11px] text-[var(--color-adp-tenue)] cifra">
                  ant. {formatEntero(p.unidadesAnterior)}
                </span>
              </td>

              <td className="py-2.5 px-3 text-right whitespace-nowrap">
                <span className="cifra text-[14px] font-semibold text-[var(--color-adp-tinta)]">
                  {formatPesos(p.ingresoCentavos)}
                </span>
                {p.cambioIngresoPct !== null && (
                  <span className="block text-[11px] cifra text-[var(--color-adp-tenue)]">
                    {p.cambioIngresoPct > 0 ? "+" : ""}
                    {p.cambioIngresoPct.toFixed(0)}%
                  </span>
                )}
              </td>

              <td className="py-2.5 px-3 text-right whitespace-nowrap hidden sm:table-cell">
                {p.costoCentavos !== null ? (
                  <span className="cifra text-[13px] text-[var(--color-adp-tinta-2)]">
                    {formatPesos(p.costoCentavos)}
                  </span>
                ) : (
                  <span className="text-[12px] text-[var(--color-adp-atencion)] font-semibold">
                    Sin costo
                  </span>
                )}
              </td>

              <td className="py-2.5 px-3 text-right whitespace-nowrap">
                {p.margenCentavos !== null ? (
                  <span className="cifra text-[14px] font-bold text-[var(--color-adp-tinta)]">
                    {formatPesos(p.margenCentavos)}
                  </span>
                ) : (
                  <span className="text-[12px] text-[var(--color-adp-atencion)] font-semibold">
                    Desconocido
                  </span>
                )}
              </td>

              <td className="py-2.5 pl-3 pr-5 text-right whitespace-nowrap">
                {p.margenPct !== null ? (
                  <span
                    className={`cifra inline-block text-[13px] font-bold px-2 py-0.5 rounded-md ${
                      p.margenPct >= 65
                        ? "bg-[var(--color-adp-pino-suave)] text-[var(--color-adp-pino)]"
                        : p.margenPct >= 50
                          ? "bg-[var(--color-adp-papel-3)] text-[var(--color-adp-tinta)]"
                          : "bg-[#FBEAE8] text-[var(--color-adp-urgente)]"
                    }`}
                  >
                    {p.margenPct.toFixed(1)}%
                  </span>
                ) : (
                  <span className="text-[12px] text-[var(--color-adp-tenue)]">—</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ─── Dashboard Principal (Client) ───────────────────────────────────────────

const PRESETS: Array<{ id: PresetFecha; etiqueta: string }> = [
  { id: "hoy", etiqueta: "Hoy" },
  { id: "semana", etiqueta: "Semana" },
  { id: "mes", etiqueta: "Mes" },
  { id: "personalizado", etiqueta: "Rango personalizado" },
];

type OrdenCategoria = "ingreso" | "margenPesos" | "margenPct";
type TabProducto = "masVendidos" | "menosVendidos" | "mejorMargen" | "peorMargen" | "sinCosto";
type CriterioMargenProducto = "pct" | "pesos";

export default function DashboardReportesClient({
  inicial,
  presetInicial,
  desdeInicial,
  hastaInicial,
}: {
  inicial: ResultadoDashboardCorte1;
  presetInicial: PresetFecha;
  desdeInicial: string;
  hastaInicial: string;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [resultado, setResultado] = useState<ResultadoDashboardCorte1>(inicial);
  const [preset, setPreset] = useState<PresetFecha>(presetInicial);
  const [desde, setDesde] = useState<string>(desdeInicial);
  const [hasta, setHasta] = useState<string>(hastaInicial);
  const [mostrarPersonalizado, setMostrarPersonalizado] = useState<boolean>(
    presetInicial === "personalizado"
  );
  const [actualizando, setActualizando] = useState<boolean>(false);
  const [errorRed, setErrorRed] = useState<string | null>(null);

  // Controles interactivos de vistas
  const [ordenCategoria, setOrdenCategoria] = useState<OrdenCategoria>("ingreso");
  const [tabProducto, setTabProducto] = useState<TabProducto>("masVendidos");
  const [criterioMargen, setCriterioMargen] = useState<CriterioMargenProducto>("pct");
  const [verDetalleAbonos, setVerDetalleAbonos] = useState<boolean>(false);

  async function cargarDatos(opciones: {
    nuevoPreset: PresetFecha;
    nuevoDesde?: string;
    nuevoHasta?: string;
    refresh?: boolean;
  }) {
    setErrorRed(null);
    setActualizando(true);

    const qs = new URLSearchParams();
    qs.set("preset", opciones.nuevoPreset);
    if (opciones.nuevoPreset === "personalizado") {
      if (opciones.nuevoDesde) qs.set("desde", opciones.nuevoDesde);
      if (opciones.nuevoHasta) qs.set("hasta", opciones.nuevoHasta);
    }
    if (opciones.refresh) {
      qs.set("refresh", "1");
    }

    const urlParams = new URLSearchParams();
    urlParams.set("preset", opciones.nuevoPreset);
    if (
      opciones.nuevoPreset === "personalizado" &&
      opciones.nuevoDesde &&
      opciones.nuevoHasta
    ) {
      urlParams.set("desde", opciones.nuevoDesde);
      urlParams.set("hasta", opciones.nuevoHasta);
    }
    startTransition(() => {
      router.replace(`/admin/reportes/dashboard?${urlParams.toString()}`, {
        scroll: false,
      });
    });

    try {
      const res = await fetch(`/api/admin/reportes/dashboard?${qs.toString()}`, {
        cache: "no-store",
      });
      const data = (await res.json()) as ResultadoDashboardCorte1;
      setResultado(data);
      if (data.ok) {
        setDesde(data.datos.rango.desde);
        setHasta(data.datos.rango.hasta);
      }
    } catch {
      setErrorRed("No se pudo comunicar con el servidor para consultar los datos.");
    } finally {
      setActualizando(false);
    }
  }

  function seleccionarPreset(id: PresetFecha) {
    setPreset(id);
    if (id === "personalizado") {
      setMostrarPersonalizado(true);
      return;
    }
    setMostrarPersonalizado(false);
    void cargarDatos({ nuevoPreset: id });
  }

  function aplicarPersonalizado(e: React.FormEvent) {
    e.preventDefault();
    if (!desde || !hasta) return;
    setPreset("personalizado");
    void cargarDatos({
      nuevoPreset: "personalizado",
      nuevoDesde: desde,
      nuevoHasta: hasta,
    });
  }

  function refrescarSnapshot() {
    void cargarDatos({
      nuevoPreset: preset,
      nuevoDesde: preset === "personalizado" ? desde : undefined,
      nuevoHasta: preset === "personalizado" ? hasta : undefined,
      refresh: true,
    });
  }

  const datos: DatosDashboardCorte1 | null = resultado.ok ? resultado.datos : null;

  const categoriasOrdenadas = useMemo(() => {
    if (!datos) return [];
    const copia = [...datos.ventasPorCategoria];
    if (ordenCategoria === "margenPesos") {
      copia.sort((a, b) => b.margenCentavos - a.margenCentavos || a.orden - b.orden);
    } else if (ordenCategoria === "margenPct") {
      copia.sort(
        (a, b) =>
          (b.margenPct ?? -999) - (a.margenPct ?? -999) ||
          b.margenCentavos - a.margenCentavos
      );
    } else {
      copia.sort((a, b) => b.ventasCentavos - a.ventasCentavos || a.orden - b.orden);
    }
    return copia;
  }, [datos, ordenCategoria]);

  const maxDiaCentavos = datos
    ? Math.max(...datos.ventasPorDia.map((d) => d.totalCentavos), 1)
    : 1;
  const maxHoraCentavos = datos
    ? Math.max(...datos.ventasPorHora.map((h) => h.ventasCentavos), 1)
    : 1;
  const cargando = actualizando || isPending;

  return (
    <div className="min-h-screen adp-fondo">
      {/* Encabezado pegajoso */}
      <header className="sticky top-0 z-30 bg-[var(--color-adp-papel-2)]/95 backdrop-blur border-b border-[var(--color-adp-borde)]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <Link
              href="/admin/restaurant"
              className="op-btn op-btn-ghost op-btn-sm shrink-0"
              aria-label="Volver al panel del restaurante"
            >
              <IconoFlechaAtras />
              <span className="hidden sm:inline">Restaurante</span>
            </Link>
            <div className="min-w-0">
              <p className="op-micro text-[var(--color-adp-pino)]">Hangar 5 · Reportes</p>
              <h1 className="text-[18px] sm:text-[20px] font-extrabold text-[var(--color-adp-tinta)] truncate">
                Dashboard financiero
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {datos && (
              <div className="hidden md:flex flex-col items-end">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--color-adp-pino)]">
                  Producción en vivo (solo lectura)
                </span>
                <span className="text-[12px] text-[var(--color-adp-tenue)]">
                  Actualizado {formatearEdadSnapshot(datos.snapshot.edadSegundos)} ·{" "}
                  {fechaMx(datos.snapshot.actualizadoAt, { corto: true, conHora: true })}
                </span>
              </div>
            )}

            <button
              type="button"
              onClick={refrescarSnapshot}
              disabled={cargando}
              className="op-btn op-btn-ghost op-btn-sm"
            >
              <IconoRefrescar className={`w-4 h-4 ${cargando ? "animate-spin" : ""}`} />
              <span>{cargando ? "Actualizando…" : "Actualizar"}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        {/* Barra de filtros de fecha (America/Mexico_City) */}
        <section
          aria-label="Filtros de fecha"
          className="adp-tarjeta rounded-2xl p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {PRESETS.map((p) => {
                const activo = preset === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => seleccionarPreset(p.id)}
                    className={`op-btn op-btn-sm ${
                      activo ? "op-btn-primary" : "op-btn-ghost"
                    }`}
                  >
                    {p.id === "personalizado" && <IconoCalendario className="w-3.5 h-3.5" />}
                    <span>{p.etiqueta}</span>
                  </button>
                );
              })}
            </div>

            {datos && (
              <div className="op-small text-[var(--color-adp-tinta-2)] flex items-center gap-2">
                <IconoCalendario className="w-4 h-4 text-[var(--color-adp-pino)] shrink-0" />
                <span>
                  <strong className="font-semibold text-[var(--color-adp-tinta)]">
                    {datos.rango.etiqueta}
                  </strong>{" "}
                  · hora centro (CDMX)
                </span>
              </div>
            )}
          </div>

          {mostrarPersonalizado && (
            <form
              onSubmit={aplicarPersonalizado}
              className="pt-3 border-t border-[var(--color-adp-borde)] flex flex-wrap items-end gap-3"
            >
              <div>
                <label
                  htmlFor="filtro-desde"
                  className="block op-micro text-[var(--color-adp-tinta-2)] mb-1"
                >
                  Desde
                </label>
                <input
                  id="filtro-desde"
                  type="date"
                  value={desde}
                  onChange={(e) => setDesde(e.target.value)}
                  required
                  className="adp-campo rounded-lg px-3 h-10 text-sm"
                />
              </div>

              <div>
                <label
                  htmlFor="filtro-hasta"
                  className="block op-micro text-[var(--color-adp-tinta-2)] mb-1"
                >
                  Hasta
                </label>
                <input
                  id="filtro-hasta"
                  type="date"
                  value={hasta}
                  onChange={(e) => setHasta(e.target.value)}
                  required
                  className="adp-campo rounded-lg px-3 h-10 text-sm"
                />
              </div>

              <button type="submit" disabled={cargando} className="op-btn op-btn-primary h-10">
                Aplicar rango
              </button>
            </form>
          )}
        </section>

        {/* Aviso de error de red */}
        {errorRed && (
          <div role="alert" className="adp-aviso rounded-2xl p-4 flex items-start gap-3">
            <IconoAlerta className="w-5 h-5 text-[var(--color-adp-urgente)] shrink-0 mt-0.5" />
            <div>
              <p className="op-body font-bold text-[var(--color-adp-urgente)]">{errorRed}</p>
            </div>
          </div>
        )}

        {/* Error de lectura de producción */}
        {!resultado.ok && (
          <section role="alert" className="adp-aviso rounded-2xl p-6 space-y-3">
            <div className="flex items-start gap-3">
              <IconoAlerta className="w-6 h-6 text-[var(--color-adp-urgente)] shrink-0 mt-0.5" />
              <div className="space-y-1.5">
                <h2 className="op-lead text-[var(--color-adp-urgente)]">
                  No se pudo leer la base de producción
                </h2>
                <p className="op-body text-[var(--color-adp-tinta)]">
                  {resultado.mensaje}
                </p>
                {resultado.detalle && (
                  <p className="op-small text-[var(--color-adp-tinta-2)] font-mono">
                    Detalle: {resultado.detalle}
                  </p>
                )}
                <p className="op-small text-[var(--color-adp-tinta-2)] pt-1">
                  El dashboard no muestra cifras estimadas ni de prueba cuando falla la
                  lectura de producción.
                </p>
              </div>
            </div>
            <div>
              <button
                type="button"
                onClick={refrescarSnapshot}
                disabled={cargando}
                className="op-btn op-btn-primary op-btn-sm"
              >
                <IconoRefrescar className="w-4 h-4" />
                <span>Reintentar lectura</span>
              </button>
            </div>
          </section>
        )}

        {/* Contenido real del dashboard */}
        {datos && (
          <div
            className={`space-y-6 transition-opacity ${
              cargando ? "opacity-60" : "opacity-100"
            }`}
          >
            {datos.snapshot.avisoStale && (
              <div
                role="status"
                className="adp-aviso rounded-xl px-4 py-3 flex items-start gap-2.5"
              >
                <IconoAlerta className="w-4 h-4 text-[var(--color-adp-urgente)] shrink-0 mt-0.5" />
                <p className="op-small text-[var(--color-adp-tinta)]">
                  {datos.snapshot.avisoStale}
                </p>
              </div>
            )}

            {/* ── COBERTURA DEL CÁLCULO (siempre visible) ── */}
            <section
              aria-label="Cobertura del cálculo de costos"
              className="adp-tarjeta rounded-2xl px-4 py-3.5 flex flex-wrap items-center justify-between gap-3 border-l-4 border-l-[var(--color-adp-pino)]"
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <IconoEscudo className="w-4 h-4 text-[var(--color-adp-pino)] shrink-0 mt-0.5" />
                <div className="op-small text-[var(--color-adp-tinta)]">
                  <span>
                    Cobertura de costos:{" "}
                    <strong className="cifra font-bold text-[var(--color-adp-pino)]">
                      {datos.coberturaCosteo.porcentajeVentasConCosto.toFixed(1)}%
                    </strong>{" "}
                    de las ventas ({formatPesos(datos.coberturaCosteo.ventasConCostoCentavos)} de{" "}
                    {formatPesos(datos.coberturaCosteo.ventasTotalesCentavos)}) tienen receta con costo.
                  </span>
                  <span className="block text-[12px] text-[var(--color-adp-tinta-2)] mt-0.5">
                    {datos.coberturaCosteo.productosVendidosSinReceta > 0 ? (
                      <>
                        {datos.coberturaCosteo.productosVendidosSinReceta} productos vendidos sin
                        receta ({formatPesos(datos.coberturaCosteo.ventasSinCostoCentavos)}) se
                        excluyen de los márgenes para no inflarlos.
                      </>
                    ) : (
                      <>Todos los productos vendidos en este rango tienen receta registrada.</>
                    )}
                    {datos.coberturaCosteo.insumosActivosSinCosto > 0 && (
                      <>
                        {" "}
                        · {datos.coberturaCosteo.insumosActivosSinCosto} insumos en $0 (huerta:{" "}
                        {datos.coberturaCosteo.nombresInsumosSinCosto.join(", ")}), presentes en{" "}
                        {datos.coberturaCosteo.productosVendidosConInsumoSinCosto} productos vendidos.
                      </>
                    )}
                  </span>
                </div>
              </div>
              <span className="op-micro text-[var(--color-adp-tenue)] shrink-0">
                Precios al cliente (sin separar IVA)
              </span>
            </section>

            {/* ── D) VENTAS POR ÁREA (Total Hangar 5: 4 fuentes) ── */}
            <section
              aria-label="Ventas por área del Hangar 5"
              className="adp-tarjeta rounded-2xl overflow-hidden border-[var(--color-adp-pino)]/35"
            >
              <div className="p-5 border-b border-[var(--color-adp-borde)] flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-start gap-2.5 min-w-0">
                  <IconoCapas className="w-5 h-5 text-[var(--color-adp-pino)] shrink-0 mt-0.5" />
                  <div>
                    <p className="op-micro text-[var(--color-adp-pino)]">
                      Total del Hangar 5 · 4 áreas
                    </p>
                    <h2 className="op-lead text-[var(--color-adp-tinta)]">
                      Ventas por área del periodo
                    </h2>
                    <p className="op-small text-[var(--color-adp-tinta-2)] mt-0.5">
                      Incluye Restaurante + Café del Despegue (tabla{" "}
                      <code className="text-[12px] font-mono">Order</code>, sin canceladas ni
                      borradores) + Alojamiento y Actividades (tabla{" "}
                      <code className="text-[12px] font-mono">ServicioCuenta</code>, campo{" "}
                      <code className="text-[12px] font-mono">total</code> con descuentos ya
                      aplicados). No incluye reservas en{" "}
                      <code className="text-[12px] font-mono">Booking</code> (hoy vacía) ni cobros
                      fuera del sistema.
                    </p>
                  </div>
                </div>

                <div className="text-left sm:text-right shrink-0">
                  <span className="op-micro text-[var(--color-adp-tinta-2)] block">
                    Total Hangar 5
                  </span>
                  <p className="cifra text-[28px] sm:text-[32px] font-extrabold leading-none tracking-tight text-[var(--color-adp-pino)] mt-1">
                    {formatPesos(datos.ventasPorArea.totalHangarCentavos)}
                  </p>
                  <div className="flex flex-wrap sm:justify-end items-center gap-2 mt-1.5">
                    <span className="text-[12px] text-[var(--color-adp-tinta-2)] cifra">
                      Antes: {formatPesos(datos.ventasPorArea.totalHangarAnteriorCentavos)}
                    </span>
                    <DeltaBadge
                      porcentaje={datos.ventasPorArea.comparativoTotalHangar.porcentajeCambio}
                    />
                  </div>
                </div>
              </div>

              <div className="p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                {[
                  {
                    clave: "restaurante",
                    titulo: "Restaurante",
                    fuente: "Order (ubicación restaurante)",
                    monto: datos.ventasPorArea.restauranteCentavos,
                    anterior: datos.ventasPorArea.restauranteAnteriorCentavos,
                    detalle: `${formatEntero(datos.ventasPorArea.restauranteOrdenes)} órdenes`,
                  },
                  {
                    clave: "cafe",
                    titulo: "Café del Despegue",
                    fuente: "Order (ubicación café)",
                    monto: datos.ventasPorArea.cafeCentavos,
                    anterior: datos.ventasPorArea.cafeAnteriorCentavos,
                    detalle: `${formatEntero(datos.ventasPorArea.cafeOrdenes)} órdenes`,
                  },
                  {
                    clave: "alojamiento",
                    titulo: "Alojamiento",
                    fuente: "ServicioCuenta (cabaña/glamping/camping)",
                    monto: datos.ventasPorArea.alojamientoCentavos,
                    anterior: datos.ventasPorArea.alojamientoAnteriorCentavos,
                    detalle: `${formatEntero(datos.ventasPorArea.alojamientoNoches)} noches · ${datos.ventasPorArea.alojamientoCargos} cargos`,
                  },
                  {
                    clave: "actividades",
                    titulo: "Actividades",
                    fuente: "ServicioCuenta / Item",
                    monto: datos.ventasPorArea.actividadesCentavos,
                    anterior: datos.ventasPorArea.actividadesAnteriorCentavos,
                    detalle:
                      datos.ventasPorArea.actividadesCargos === 0
                        ? `${datos.actividades.totalActivasEnCatalogo} activas · 0 registradas`
                        : `${datos.ventasPorArea.actividadesCargos} cargos`,
                  },
                ].map((area) => {
                  const pct =
                    datos.ventasPorArea.totalHangarCentavos > 0
                      ? (area.monto / datos.ventasPorArea.totalHangarCentavos) * 100
                      : 0;
                  return (
                    <div
                      key={area.clave}
                      className="rounded-xl border border-[var(--color-adp-borde)] bg-[var(--color-adp-papel)]/60 p-4 flex flex-col justify-between gap-2.5"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[13px] font-bold text-[var(--color-adp-tinta)]">
                            {area.titulo}
                          </span>
                          <span className="cifra text-[12px] font-semibold text-[var(--color-adp-pino)]">
                            {pct.toFixed(1)}%
                          </span>
                        </div>
                        <p className="cifra text-[22px] font-extrabold text-[var(--color-adp-tinta)] mt-1 leading-tight">
                          {formatPesos(area.monto)}
                        </p>
                        <p className="text-[12px] text-[var(--color-adp-tinta-2)] mt-0.5">
                          {area.detalle}
                        </p>
                      </div>

                      <div className="space-y-1.5 pt-2 border-t border-[var(--color-adp-borde)]">
                        <div className="h-1.5 w-full rounded-full bg-[var(--color-adp-papel-3)] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[var(--color-adp-pino)]"
                            style={{ width: `${Math.min(100, pct)}%` }}
                          />
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--color-adp-tenue)]">
                          <span className="truncate">{area.fuente}</span>
                          <span className="cifra shrink-0">Ant. {formatPesos(area.anterior)}</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {datos.ventasPorArea.diferenciaCuadreCentavos !== 0 &&
                datos.ventasPorArea.motivoDescuadre && (
                  <div className="px-5 py-3 bg-[#FBEAE8]/70 border-t border-[var(--color-adp-borde)] flex items-start gap-2 text-[12px] text-[var(--color-adp-urgente)]">
                    <IconoAlerta className="w-4 h-4 shrink-0 mt-0.5" />
                    <p>
                      <strong>Aviso de cuadre:</strong> {datos.ventasPorArea.motivoDescuadre}
                    </p>
                  </div>
                )}

              <div className="px-5 py-2.5 bg-[var(--color-adp-papel-3)] border-t border-[var(--color-adp-borde)] flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--color-adp-tinta-2)]">
                <span>
                  Cuadre de las 4 fuentes:{" "}
                  <strong className="cifra text-[var(--color-adp-tinta)]">
                    {formatPesos(datos.ventasPorArea.restauranteCentavos)}
                  </strong>{" "}
                  +{" "}
                  <strong className="cifra text-[var(--color-adp-tinta)]">
                    {formatPesos(datos.ventasPorArea.cafeCentavos)}
                  </strong>{" "}
                  +{" "}
                  <strong className="cifra text-[var(--color-adp-tinta)]">
                    {formatPesos(datos.ventasPorArea.alojamientoCentavos)}
                  </strong>{" "}
                  +{" "}
                  <strong className="cifra text-[var(--color-adp-tinta)]">
                    {formatPesos(datos.ventasPorArea.actividadesCentavos)}
                  </strong>{" "}
                  ={" "}
                  <strong className="cifra text-[var(--color-adp-pino)]">
                    {formatPesos(datos.ventasPorArea.totalHangarCentavos)}
                  </strong>
                </span>
                <span className="text-[11px] text-[var(--color-adp-tenue)]">
                  Los KPIs de abajo mantienen Restaurante + Café (Order) para cuadrar con recetas y caja
                </span>
              </div>
            </section>

            {/* ── 1) KPIs principales: Ventas vs Cobrado + Margen + Operación ── */}
            <section aria-label="Indicadores principales" className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <TarjetaKpi
                  titulo="Ventas restaurante y café (Order)"
                  icono={<IconoCaja />}
                  valorPrincipal={formatPesos(datos.kpis.ventasCentavos.actual)}
                  subtituloActual={`${formatEntero(datos.kpis.ordenes.actual)} órdenes válidas · sin IVA separado`}
                  comparativo={datos.kpis.ventasCentavos}
                  etiquetaAnterior={datos.rangoAnterior.etiqueta}
                  formatearValor={formatPesos}
                  historicoIncompleto={!datos.rangoAnterior.tieneHistoricoCompleto}
                  destacado
                />

                <TarjetaKpi
                  titulo="Cobrado en el periodo (dinero real)"
                  icono={<IconoBillete />}
                  valorPrincipal={formatPesos(datos.kpis.cobradoRealCentavos.actual)}
                  subtituloActual={
                    datos.kpis.cobradoRealCentavos.abonosSinOrdenPagos > 0
                      ? `Incluye ${formatPesos(
                          datos.kpis.cobradoRealCentavos.abonosSinOrdenCentavos
                        )} de ${datos.kpis.cobradoRealCentavos.abonosSinOrdenPagos} abonos sin orden`
                      : "Efectivo, tarjeta y transferencia (excluye a cuenta)"
                  }
                  comparativo={datos.kpis.cobradoRealCentavos}
                  etiquetaAnterior={datos.rangoAnterior.etiqueta}
                  formatearValor={formatPesos}
                  historicoIncompleto={!datos.rangoAnterior.tieneHistoricoCompleto}
                  destacado
                />

                <TarjetaKpi
                  titulo="Margen bruto (recetas)"
                  icono={<IconoMargen />}
                  valorPrincipal={formatPesos(datos.kpis.margenBrutoCentavos.actual)}
                  subtituloActual={
                    datos.kpis.margenBrutoCentavos.margenPctActual !== null
                      ? `${datos.kpis.margenBrutoCentavos.margenPctActual.toFixed(
                          1
                        )}% sobre el ${datos.kpis.margenBrutoCentavos.coberturaPctActual.toFixed(
                          1
                        )}% de ventas con receta`
                      : "Sin ventas con receta en este periodo"
                  }
                  comparativo={datos.kpis.margenBrutoCentavos}
                  etiquetaAnterior={datos.rangoAnterior.etiqueta}
                  formatearValor={formatPesos}
                  historicoIncompleto={!datos.rangoAnterior.tieneHistoricoCompleto}
                  destacado
                />

                <TarjetaKpi
                  titulo="Órdenes"
                  icono={<IconoRecibo />}
                  valorPrincipal={formatEntero(datos.kpis.ordenes.actual)}
                  subtituloActual={
                    datos.rango.dias === 1
                      ? "Órdenes válidas del día"
                      : `${(datos.kpis.ordenes.actual / datos.rango.dias).toFixed(1)} órdenes/día`
                  }
                  comparativo={datos.kpis.ordenes}
                  etiquetaAnterior={datos.rangoAnterior.etiqueta}
                  formatearValor={formatEntero}
                  historicoIncompleto={!datos.rangoAnterior.tieneHistoricoCompleto}
                />

                <TarjetaKpi
                  titulo="Ticket promedio"
                  icono={<IconoTicket />}
                  valorPrincipal={formatPesos(datos.kpis.ticketPromedioCentavos.actual)}
                  subtituloActual="Venta promedio por orden"
                  comparativo={datos.kpis.ticketPromedioCentavos}
                  etiquetaAnterior={datos.rangoAnterior.etiqueta}
                  formatearValor={formatPesos}
                  historicoIncompleto={!datos.rangoAnterior.tieneHistoricoCompleto}
                />

                <TarjetaKpi
                  titulo="Por cobrar (saldo acumulado)"
                  icono={<IconoRelojCuenta />}
                  valorPrincipal={formatPesos(datos.kpis.porCobrarCentavos.actual)}
                  subtituloActual={`${datos.kpis.porCobrarCentavos.clientesConSaldoActual} cliente${
                    datos.kpis.porCobrarCentavos.clientesConSaldoActual === 1 ? "" : "s"
                  } con saldo a cuenta`}
                  comparativo={datos.kpis.porCobrarCentavos}
                  etiquetaAnterior={`Al cierre del ${fechaMx(datos.rangoAnterior.hasta, {
                    corto: true,
                  })}`}
                  formatearValor={formatPesos}
                  inverso
                />
              </div>

              {/* ── Reconciliación explícita Ventas vs Cobrado ── */}
              <section
                aria-label="Reconciliación entre ventas y dinero cobrado"
                className="adp-tarjeta rounded-2xl p-5 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <IconoBalanza className="w-5 h-5 text-[var(--color-adp-pino)] shrink-0 mt-0.5" />
                    <div>
                      <h2 className="op-lead text-[var(--color-adp-tinta)]">
                        Reconciliación: Ventas vs Cobrado en el periodo
                      </h2>
                      <p className="op-small text-[var(--color-adp-tinta-2)] mt-0.5">
                        {datos.reconciliacionCaja.abonosSinOrdenPagos > 0 ? (
                          <>
                            Cobrado incluye{" "}
                            <strong className="cifra text-[var(--color-adp-tinta)]">
                              {formatPesos(datos.reconciliacionCaja.abonosSinOrdenCentavos)}
                            </strong>{" "}
                            de abonos a cuentas anteriores y servicios (
                            {datos.reconciliacionCaja.abonosSinOrdenPagos} pagos sin orden). Los
                            cargos «a su cuenta» (
                            <strong className="cifra text-[var(--color-adp-tinta)]">
                              {formatPesos(datos.reconciliacionCaja.aCuentaCentavos)}
                            </strong>
                            ) NO se suman a Cobrado porque aún no entra ese dinero.
                          </>
                        ) : (
                          <>
                            No hubo abonos sin orden en este periodo. Los cargos «a su cuenta» (
                            {formatPesos(datos.reconciliacionCaja.aCuentaCentavos)}) se muestran
                            aparte porque no son dinero cobrado.
                          </>
                        )}
                      </p>
                    </div>
                  </div>
                  {datos.reconciliacionCaja.detalleAbonosSinOrden.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setVerDetalleAbonos((v) => !v)}
                      className="op-btn op-btn-ghost op-btn-sm shrink-0"
                    >
                      {verDetalleAbonos
                        ? "Ocultar abonos"
                        : `Ver ${datos.reconciliacionCaja.abonosSinOrdenPagos} abonos sin orden`}
                    </button>
                  )}
                </div>

                {/* Puente aritmético exacto */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-[var(--color-adp-borde)]">
                  <div className="space-y-1.5 text-[13px]">
                    <p className="op-micro text-[var(--color-adp-pino)] mb-2">
                      De Ventas a Cobrado real
                    </p>
                    <div className="flex justify-between gap-2">
                      <span className="text-[var(--color-adp-tinta-2)]">
                        Ventas del periodo (órdenes válidas)
                      </span>
                      <span className="cifra font-bold text-[var(--color-adp-tinta)]">
                        {formatPesos(datos.reconciliacionCaja.ventasCentavos)}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-[var(--color-adp-tinta-2)]">
                        − Consumido «a cuenta» ({datos.reconciliacionCaja.aCuentaPagos} cargos)
                      </span>
                      <span className="cifra font-semibold text-[var(--color-adp-atencion)]">
                        −{formatPesos(datos.reconciliacionCaja.aCuentaCentavos)}
                      </span>
                    </div>
                    {datos.reconciliacionCaja.ordenesSinPagoCount > 0 && (
                      <div className="flex justify-between gap-2">
                        <span className="text-[var(--color-adp-tinta-2)]">
                          − Órdenes sin pago registrado ({datos.reconciliacionCaja.ordenesSinPagoCount})
                        </span>
                        <span className="cifra font-semibold text-[var(--color-adp-atencion)]">
                          −{formatPesos(datos.reconciliacionCaja.ordenesSinPagoCentavos)}
                        </span>
                      </div>
                    )}
                    {datos.reconciliacionCaja.cobradoOrdenesAnterioresPagos > 0 && (
                      <div className="flex justify-between gap-2">
                        <span className="text-[var(--color-adp-tinta-2)]">
                          + Órdenes de días previos cobradas ahora (
                          {datos.reconciliacionCaja.cobradoOrdenesAnterioresPagos})
                        </span>
                        <span className="cifra font-semibold text-[var(--color-adp-listo)]">
                          +{formatPesos(datos.reconciliacionCaja.cobradoOrdenesAnterioresCentavos)}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between gap-2">
                      <span className="text-[var(--color-adp-tinta-2)]">
                        + Abonos sin orden desde admin (
                        {datos.reconciliacionCaja.abonosSinOrdenPagos})
                      </span>
                      <span className="cifra font-semibold text-[var(--color-adp-listo)]">
                        +{formatPesos(datos.reconciliacionCaja.abonosSinOrdenCentavos)}
                      </span>
                    </div>
                    {datos.reconciliacionCaja.excedentePagosDuplicadosCentavos > 0 && (
                      <div className="flex justify-between gap-2">
                        <span className="text-[var(--color-adp-tinta-2)]">
                          + Pagos duplicados en {datos.reconciliacionCaja.ordenesConPagoDuplicado}{" "}
                          órdenes (aviso)
                        </span>
                        <span className="cifra font-semibold text-[var(--color-adp-urgente)]">
                          +{formatPesos(datos.reconciliacionCaja.excedentePagosDuplicadosCentavos)}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between gap-2 pt-2 border-t border-[var(--color-adp-borde)] font-bold">
                      <span className="text-[var(--color-adp-tinta)]">
                        = Cobrado real en el periodo
                      </span>
                      <span className="cifra text-[var(--color-adp-pino)]">
                        {formatPesos(datos.reconciliacionCaja.cobradoRealCentavos)}
                      </span>
                    </div>
                  </div>

                  <div className="rounded-xl bg-[var(--color-adp-papel-3)] p-4 space-y-2 text-[13px]">
                    <p className="op-micro text-[var(--color-adp-tinta-2)]">
                      Por qué el reporte viejo de producción mostraba más
                    </p>
                    <p className="text-[var(--color-adp-tinta-2)] leading-relaxed">
                      El P&amp;L anterior sumaba todos los pagos{" "}
                      <code className="text-[12px] font-mono">COMPLETED</code> incluyendo los
                      cargos <strong className="text-[var(--color-adp-tinta)]">a cuenta</strong>{" "}
                      (deuda, no efectivo) y en zona horaria UTC en lugar de CDMX.
                    </p>
                    <div className="pt-1 space-y-1">
                      <div className="flex justify-between gap-2">
                        <span className="text-[var(--color-adp-tinta-2)]">
                          Cobrado real (dinero)
                        </span>
                        <span className="cifra font-semibold text-[var(--color-adp-tinta)]">
                          {formatPesos(datos.reconciliacionCaja.cobradoRealCentavos)}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-[var(--color-adp-tinta-2)]">
                          + Cargado a cuenta (ON_ACCOUNT)
                        </span>
                        <span className="cifra font-semibold text-[var(--color-adp-tinta)]">
                          {formatPesos(datos.reconciliacionCaja.aCuentaCentavos)}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2 pt-1 border-t border-[var(--color-adp-borde)]">
                        <span className="text-[var(--color-adp-tinta-2)]">
                          Suma total de registros Payment (CDMX)
                        </span>
                        <span className="cifra font-bold text-[var(--color-adp-tinta)]">
                          {formatPesos(
                            datos.reconciliacionCaja.totalPagosIncluyendoACuentaCentavos
                          )}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {verDetalleAbonos && datos.reconciliacionCaja.detalleAbonosSinOrden.length > 0 && (
                  <div className="overflow-x-auto border-t border-[var(--color-adp-borde)] pt-3">
                    <table className="w-full text-left border-collapse text-[13px]">
                      <thead>
                        <tr className="text-[11px] uppercase tracking-wider text-[var(--color-adp-tinta-2)] border-b border-[var(--color-adp-borde)]">
                          <th className="py-2 pr-3">Fecha</th>
                          <th className="py-2 px-3">Cliente</th>
                          <th className="py-2 px-3">Método</th>
                          <th className="py-2 px-3 hidden sm:table-cell">Nota</th>
                          <th className="py-2 pl-3 text-right">Monto</th>
                        </tr>
                      </thead>
                      <tbody>
                        {datos.reconciliacionCaja.detalleAbonosSinOrden.map((ab) => (
                          <tr
                            key={ab.id}
                            className="border-b border-[var(--color-adp-borde)] last:border-b-0"
                          >
                            <td className="py-2 pr-3 whitespace-nowrap text-[var(--color-adp-tinta-2)]">
                              {fechaMx(ab.fechaMx, { corto: true })}
                            </td>
                            <td className="py-2 px-3 font-semibold text-[var(--color-adp-tinta)]">
                              {ab.cliente}
                            </td>
                            <td className="py-2 px-3 text-[var(--color-adp-tinta-2)]">
                              {ab.metodo}
                            </td>
                            <td className="py-2 px-3 text-[var(--color-adp-tenue)] hidden sm:table-cell">
                              {ab.nota ?? "—"}
                            </td>
                            <td className="py-2 pl-3 text-right cifra font-bold text-[var(--color-adp-tinta)]">
                              {formatPesos(ab.montoCentavos)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </section>

            {/* Aviso honesto cuando el periodo anterior rebasa el inicio del histórico */}
            {!datos.rangoAnterior.tieneHistoricoCompleto && datos.primerDiaHistorico && (
              <div className="adp-tarjeta rounded-xl px-4 py-3 flex items-center gap-2.5 text-[var(--color-adp-tinta-2)]">
                <IconoInfo className="w-4 h-4 text-[var(--color-adp-pino)] shrink-0" />
                <p className="op-small">
                  El histórico en producción inicia el{" "}
                  <strong className="text-[var(--color-adp-tinta)]">
                    {fechaMx(datos.primerDiaHistorico, { corto: true })}
                  </strong>
                  . El periodo anterior ({datos.rangoAnterior.etiqueta}) cubre menos días con
                  operación.
                </p>
              </div>
            )}

            {/* ── A) TOP 10 DEUDORES (cartera por cobrar) ── */}
            <section
              aria-label="Top 10 deudores"
              className="adp-tarjeta rounded-2xl overflow-hidden"
            >
              <div className="p-5 border-b border-[var(--color-adp-borde)] flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <IconoUsuarios className="w-5 h-5 text-[var(--color-adp-pino)] shrink-0 mt-0.5" />
                  <div>
                    <h2 className="op-lead text-[var(--color-adp-tinta)]">
                      Top 10 deudores (cartera por cobrar)
                    </h2>
                    <p className="op-small text-[var(--color-adp-tinta-2)] mt-0.5">
                      Cartera total al corte del{" "}
                      <strong className="text-[var(--color-adp-tinta)]">
                        {fechaMx(datos.deudores.fechaCorteMx, { corto: true })}
                      </strong>
                      :{" "}
                      <strong className="cifra text-[var(--color-adp-tinta)]">
                        {formatPesos(datos.deudores.totalCarteraCentavos)}
                      </strong>{" "}
                      en {formatEntero(datos.deudores.clientesConSaldo)}{" "}
                      {datos.deudores.clientesConSaldo === 1 ? "cliente" : "clientes"}.
                      {datos.deudores.clientesPara80Pct > 0 && (
                        <>
                          {" "}
                          El{" "}
                          <strong className="cifra text-[var(--color-adp-pino)]">
                            {datos.deudores.porcentajeClientes80Pct.toFixed(1)}%
                          </strong>{" "}
                          se concentra en{" "}
                          <strong className="cifra text-[var(--color-adp-tinta)]">
                            {datos.deudores.clientesPara80Pct}
                          </strong>{" "}
                          {datos.deudores.clientesPara80Pct === 1 ? "cliente" : "clientes"} (
                          {formatPesos(datos.deudores.montoClientes80PctCentavos)}).
                        </>
                      )}
                    </p>
                  </div>
                </div>
                <span className="op-micro text-[var(--color-adp-tenue)] shrink-0">
                  SUM(amount) simple · incluye cargos de alojamiento
                </span>
              </div>

              {datos.deudores.top10.length === 0 ? (
                <p className="op-small text-[var(--color-adp-tinta-2)] p-5">
                  No hay clientes con saldo pendiente al corte seleccionado.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[var(--color-adp-papel-3)] border-b border-[var(--color-adp-borde)] text-[11px] font-semibold uppercase tracking-wider text-[var(--color-adp-tinta-2)]">
                        <th className="py-3 pl-5 pr-3">Cliente</th>
                        <th className="py-3 px-3 text-right">Saldo</th>
                        <th className="py-3 px-3 text-right">% cartera</th>
                        <th className="py-3 px-3 text-right">% acumulado</th>
                        <th className="py-3 px-3 text-right">Último mov.</th>
                        <th className="py-3 pl-3 pr-5 text-right">¿Alguna vez abonó?</th>
                      </tr>
                    </thead>
                    <tbody>
                      {datos.deudores.top10.map((d, idx) => (
                        <tr
                          key={d.customerId}
                          className="border-b border-[var(--color-adp-borde)] last:border-b-0 hover:bg-[var(--color-adp-papel)]/70"
                        >
                          <td className="py-3 pl-5 pr-3">
                            <div className="flex items-baseline gap-2">
                              <span className="cifra text-[11px] font-semibold text-[var(--color-adp-tenue)] w-5 shrink-0">
                                {idx + 1}.
                              </span>
                              <div>
                                <p className="text-[14px] font-semibold text-[var(--color-adp-tinta)]">
                                  {d.nombre}
                                </p>
                                <p className="text-[11px] text-[var(--color-adp-tenue)] cifra">
                                  {d.movimientosCount}{" "}
                                  {d.movimientosCount === 1 ? "movimiento" : "movimientos"}
                                </p>
                              </div>
                            </div>
                          </td>
                          <td className="py-3 px-3 text-right whitespace-nowrap cifra text-[14px] font-bold text-[var(--color-adp-tinta)]">
                            {formatPesos(d.saldoCentavos)}
                          </td>
                          <td className="py-3 px-3 text-right whitespace-nowrap cifra text-[13px] text-[var(--color-adp-tinta-2)]">
                            {d.porcentajeCartera.toFixed(1)}%
                          </td>
                          <td className="py-3 px-3 text-right whitespace-nowrap">
                            <span
                              className={`cifra inline-block text-[12px] font-bold px-2 py-0.5 rounded-md ${
                                d.porcentajeAcumulado <= 82
                                  ? "bg-[var(--color-adp-pino-suave)] text-[var(--color-adp-pino)]"
                                  : "bg-[var(--color-adp-papel-3)] text-[var(--color-adp-tinta-2)]"
                              }`}
                            >
                              {d.porcentajeAcumulado.toFixed(1)}%
                            </span>
                          </td>
                          <td className="py-3 px-3 text-right whitespace-nowrap">
                            <span className="cifra text-[13px] font-semibold text-[var(--color-adp-tinta)]">
                              {d.diasDesdeUltimoMovimiento === 0
                                ? "Hoy"
                                : d.diasDesdeUltimoMovimiento === 1
                                  ? "Hace 1 día"
                                  : `Hace ${d.diasDesdeUltimoMovimiento} días`}
                            </span>
                            <span className="block text-[11px] text-[var(--color-adp-tenue)]">
                              {fechaMx(d.ultimoMovimientoMx, { corto: true })}
                            </span>
                          </td>
                          <td className="py-3 pl-3 pr-5 text-right whitespace-nowrap">
                            {d.algunaVezAbono ? (
                              <span className="inline-block text-[12px] font-bold px-2.5 py-0.5 rounded-md bg-[var(--color-adp-pino-suave)] text-[var(--color-adp-pino)]">
                                Sí ({d.abonosCount})
                              </span>
                            ) : (
                              <span className="inline-block text-[12px] font-semibold px-2.5 py-0.5 rounded-md bg-[#FBEAE8] text-[var(--color-adp-urgente)]">
                                Nunca
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="bg-[var(--color-adp-papel-3)] border-t border-[var(--color-adp-borde-2)] font-bold text-[var(--color-adp-tinta)]">
                        <td className="py-3 pl-5 pr-3 text-[13px] uppercase tracking-wider">
                          Suma Top {datos.deudores.top10.length} (de {datos.deudores.clientesConSaldo})
                        </td>
                        <td className="py-3 px-3 text-right cifra text-[14px]">
                          {formatPesos(
                            datos.deudores.top10.reduce((s, d) => s + d.saldoCentavos, 0)
                          )}
                        </td>
                        <td className="py-3 px-3 text-right cifra text-[13px]">
                          {datos.deudores.top10.length > 0
                            ? `${datos.deudores.top10[datos.deudores.top10.length - 1].porcentajeAcumulado.toFixed(1)}%`
                            : "0.0%"}
                        </td>
                        <td
                          colSpan={3}
                          className="py-3 pl-3 pr-5 text-right text-[12px] font-medium text-[var(--color-adp-tinta-2)]"
                        >
                          Total cartera: {formatPesos(datos.deudores.totalCarteraCentavos)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </section>

            {/* ── B) ALOJAMIENTO + C) ACTIVIDADES ── */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* B) Bloque de Alojamiento */}
              <section
                aria-label="Alojamiento del periodo"
                className="adp-tarjeta rounded-2xl overflow-hidden flex flex-col"
              >
                <div className="p-5 border-b border-[var(--color-adp-borde)] flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <IconoCasa className="w-5 h-5 text-[var(--color-adp-pino)] shrink-0 mt-0.5" />
                    <div>
                      <h2 className="op-lead text-[var(--color-adp-tinta)]">
                        Alojamiento (ServicioCuenta)
                      </h2>
                      <p className="op-small text-[var(--color-adp-tinta-2)] mt-0.5">
                        Cargos a cuenta unidos con <code className="text-[12px] font-mono">Item</code>
                        {" · "}
                        {datos.alojamiento.bookingsCountHistorico === 0
                          ? "Tabla Booking vacía (0 reservas)"
                          : `${datos.alojamiento.bookingsCountHistorico} reservas en Booking`}
                      </p>
                    </div>
                  </div>
                  <DeltaBadge porcentaje={datos.alojamiento.comparativoMonto.porcentajeCambio} />
                </div>

                <div className="p-5 space-y-5 flex-1">
                  {/* Resumen rápido */}
                  <div className="grid grid-cols-3 gap-3">
                    <div className="rounded-xl bg-[var(--color-adp-papel-3)] p-3">
                      <span className="op-micro text-[var(--color-adp-tinta-2)] block">Monto</span>
                      <p className="cifra text-[20px] font-extrabold text-[var(--color-adp-pino)] mt-0.5">
                        {formatPesos(datos.alojamiento.montoTotalCentavos)}
                      </p>
                      <span className="text-[11px] text-[var(--color-adp-tenue)] cifra">
                        Ant. {formatPesos(datos.alojamiento.anteriorMontoTotalCentavos)}
                      </span>
                    </div>
                    <div className="rounded-xl bg-[var(--color-adp-papel-3)] p-3">
                      <span className="op-micro text-[var(--color-adp-tinta-2)] block">Noches</span>
                      <p className="cifra text-[20px] font-extrabold text-[var(--color-adp-tinta)] mt-0.5">
                        {formatEntero(datos.alojamiento.nochesTotal)}
                      </p>
                      <span className="text-[11px] text-[var(--color-adp-tenue)] cifra">
                        Ant. {formatEntero(datos.alojamiento.anteriorNochesTotal)}
                      </span>
                    </div>
                    <div className="rounded-xl bg-[var(--color-adp-papel-3)] p-3">
                      <span className="op-micro text-[var(--color-adp-tinta-2)] block">Cargos</span>
                      <p className="cifra text-[20px] font-extrabold text-[var(--color-adp-tinta)] mt-0.5">
                        {formatEntero(datos.alojamiento.cargosTotal)}
                      </p>
                      <span className="text-[11px] text-[var(--color-adp-tenue)] cifra">
                        {datos.alojamiento.descuentoTotalCentavos > 0
                          ? `Desc. ${formatPesos(datos.alojamiento.descuentoTotalCentavos)}`
                          : `Ant. ${formatEntero(datos.alojamiento.anteriorCargosTotal)}`}
                      </span>
                    </div>
                  </div>

                  {/* Por tipo: cabaña / glamping / camping-motorvan */}
                  <div className="space-y-2.5">
                    <p className="op-micro text-[var(--color-adp-tenue)]">Por tipo de alojamiento</p>
                    <div className="overflow-x-auto rounded-xl border border-[var(--color-adp-borde)]">
                      <table className="w-full text-left border-collapse text-[13px]">
                        <thead>
                          <tr className="bg-[var(--color-adp-papel-3)] border-b border-[var(--color-adp-borde)] text-[11px] uppercase tracking-wider text-[var(--color-adp-tinta-2)]">
                            <th className="py-2 pl-3 pr-2">Tipo</th>
                            <th className="py-2 px-2 text-right">Noches</th>
                            <th className="py-2 px-2 text-right">Cargos</th>
                            <th className="py-2 px-2 text-right">Monto</th>
                            <th className="py-2 pl-2 pr-3 text-right">Antes</th>
                          </tr>
                        </thead>
                        <tbody>
                          {datos.alojamiento.porTipo.map((t) => (
                            <tr
                              key={t.clave}
                              className="border-b border-[var(--color-adp-borde)] last:border-b-0"
                            >
                              <td className="py-2 pl-3 pr-2 font-semibold text-[var(--color-adp-tinta)]">
                                {t.nombre}
                                {t.descuentoCentavos > 0 && (
                                  <span className="block text-[11px] font-normal text-[var(--color-adp-tenue)]">
                                    Incluye desc. de {formatPesos(t.descuentoCentavos)}
                                  </span>
                                )}
                              </td>
                              <td className="py-2 px-2 text-right cifra text-[var(--color-adp-tinta)]">
                                {formatEntero(t.noches)}
                              </td>
                              <td className="py-2 px-2 text-right cifra text-[var(--color-adp-tinta-2)]">
                                {formatEntero(t.cargos)}
                              </td>
                              <td className="py-2 px-2 text-right cifra font-bold text-[var(--color-adp-tinta)]">
                                {formatPesos(t.montoCentavos)}
                              </td>
                              <td className="py-2 pl-2 pr-3 text-right cifra text-[var(--color-adp-tenue)]">
                                {formatPesos(t.anteriorMontoCentavos)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Top estancias */}
                  <div className="space-y-2.5">
                    <p className="op-micro text-[var(--color-adp-tenue)]">
                      Top estancias del periodo (ordenadas por noches)
                    </p>
                    {datos.alojamiento.estancias.length === 0 ? (
                      <p className="op-small text-[var(--color-adp-tinta-2)]">
                        Sin cargos de alojamiento en este periodo ({datos.rango.etiqueta}).
                      </p>
                    ) : (
                      <ul className="space-y-2">
                        {datos.alojamiento.estancias.map((est) => {
                          const destacada = est.noches >= 5;
                          return (
                            <li
                              key={est.id}
                              className={`rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-3 border ${
                                destacada
                                  ? "bg-[var(--color-adp-pino-suave)]/70 border-[var(--color-adp-pino)]/35"
                                  : "bg-[var(--color-adp-papel)] border-[var(--color-adp-borde)]"
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="text-[13px] font-bold text-[var(--color-adp-tinta)]">
                                    {est.descripcion} ×{est.noches}{" "}
                                    {est.noches === 1 ? "noche" : "noches"}
                                  </span>
                                  {destacada && (
                                    <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-[var(--color-adp-pino)] text-white">
                                      Estancia larga
                                    </span>
                                  )}
                                </div>
                                <p className="text-[12px] text-[var(--color-adp-tinta-2)] truncate">
                                  {est.cliente} · {fechaMx(est.fechaMx, { corto: true })}
                                  {est.descuentoCentavos > 0 &&
                                    ` · desc. ${formatPesos(est.descuentoCentavos)}`}
                                </p>
                              </div>
                              <span className="cifra text-[14px] font-extrabold text-[var(--color-adp-tinta)] shrink-0">
                                {formatPesos(est.totalCentavos)}
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                </div>
              </section>

              {/* C) Bloque de Actividades */}
              <section
                aria-label="Actividades del periodo"
                className="adp-tarjeta rounded-2xl overflow-hidden flex flex-col"
              >
                <div className="p-5 border-b border-[var(--color-adp-borde)] flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <IconoBrujula className="w-5 h-5 text-[var(--color-adp-pino)] shrink-0 mt-0.5" />
                    <div>
                      <h2 className="op-lead text-[var(--color-adp-tinta)]">
                        Actividades (parapente, ala delta, moto, bici, hike, fogata)
                      </h2>
                      <p className="op-small text-[var(--color-adp-tinta-2)] mt-0.5">
                        {datos.actividades.totalActivasEnCatalogo} actividades configuradas en{" "}
                        <code className="text-[12px] font-mono">Item</code> ·{" "}
                        {formatEntero(datos.actividades.ventasPeriodoCount)} vendidas en el periodo
                      </p>
                    </div>
                  </div>
                  <span className="cifra text-[16px] font-extrabold text-[var(--color-adp-tinta)]">
                    {formatPesos(datos.actividades.montoPeriodoCentavos)}
                  </span>
                </div>

                <div className="p-5 space-y-4 flex-1">
                  {datos.actividades.ventasPeriodoCount === 0 ? (
                    <div
                      role="status"
                      className="rounded-xl border border-[var(--color-adp-atencion)]/40 bg-[#FEF6EB] p-4 flex items-start gap-2.5"
                    >
                      <IconoAlerta className="w-4 h-4 text-[var(--color-adp-atencion)] shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <p className="text-[13px] font-bold text-[var(--color-adp-tinta)]">
                          No hay ventas de actividades registradas en el período. Las actividades se
                          cobran fuera del sistema o no se está capturando.
                        </p>
                        <p className="text-[12px] text-[var(--color-adp-tinta-2)]">
                          Catálogo activo con {datos.actividades.totalActivasEnCatalogo} productos
                          disponibles en <code className="font-mono">Item</code> (periodo anterior:{" "}
                          {formatEntero(datos.actividades.anteriorVentasCount)} cargos /{" "}
                          {formatPesos(datos.actividades.anteriorMontoCentavos)}).
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <p className="op-micro text-[var(--color-adp-pino)]">
                        Ventas registradas en el periodo
                      </p>
                      <ul className="space-y-2">
                        {datos.actividades.ventasDetalle.map((v) => (
                          <li
                            key={v.id}
                            className="rounded-xl border border-[var(--color-adp-borde)] bg-[var(--color-adp-papel)] px-3.5 py-2.5 flex items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <p className="text-[13px] font-bold text-[var(--color-adp-tinta)] truncate">
                                {v.descripcion} ×{v.cantidad}
                              </p>
                              <p className="text-[12px] text-[var(--color-adp-tinta-2)]">
                                {v.cliente} · {v.tipoEtiqueta} · {fechaMx(v.fechaMx, { corto: true })}
                              </p>
                            </div>
                            <span className="cifra text-[14px] font-bold text-[var(--color-adp-tinta)] shrink-0">
                              {formatPesos(v.totalCentavos)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Lista completa de productos de actividad configurados en Item */}
                  <div className="space-y-2">
                    <p className="op-micro text-[var(--color-adp-tenue)]">
                      Catálogo de actividades configuradas ({datos.actividades.catalogo.length})
                    </p>
                    <div className="overflow-x-auto rounded-xl border border-[var(--color-adp-borde)]">
                      <table className="w-full text-left border-collapse text-[13px]">
                        <thead>
                          <tr className="bg-[var(--color-adp-papel-3)] border-b border-[var(--color-adp-borde)] text-[11px] uppercase tracking-wider text-[var(--color-adp-tinta-2)]">
                            <th className="py-2 pl-3 pr-2">Actividad</th>
                            <th className="py-2 px-2">Tipo</th>
                            <th className="py-2 pl-2 pr-3 text-right">Precio</th>
                          </tr>
                        </thead>
                        <tbody>
                          {datos.actividades.catalogo.map((act) => (
                            <tr
                              key={act.id}
                              className="border-b border-[var(--color-adp-borde)] last:border-b-0"
                            >
                              <td className="py-2 pl-3 pr-2 font-semibold text-[var(--color-adp-tinta)]">
                                {act.nombre}
                              </td>
                              <td className="py-2 px-2 text-[var(--color-adp-tinta-2)]">
                                {act.tipoEtiqueta}
                              </td>
                              <td className="py-2 pl-2 pr-3 text-right cifra font-bold text-[var(--color-adp-tinta)] whitespace-nowrap">
                                {formatPesos(act.precioCentavos)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              </section>
            </div>

            {/* ── 2) UTILIDAD Y RESULTADO (sin doble conteo) ── */}
            <section
              aria-label="Utilidad y gastos del periodo"
              className="adp-tarjeta rounded-2xl overflow-hidden"
            >
              <div className="p-5 border-b border-[var(--color-adp-borde)] flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="op-lead text-[var(--color-adp-tinta)]">
                    Utilidad del periodo (sin contar insumos dos veces)
                  </h2>
                  <p className="op-small text-[var(--color-adp-tinta-2)] mt-0.5">
                    Criterio honesto: el resultado operativo resta el{" "}
                    <strong className="text-[var(--color-adp-tinta)]">costo de recetas</strong>{" "}
                    (no compras), mientras el flujo de caja usa{" "}
                    <strong className="text-[var(--color-adp-tinta)]">compras</strong> (no recetas).
                    Restar ambos duplicaría el mismo dinero.
                  </p>
                </div>
                <span className="op-micro text-[var(--color-adp-pino)]">
                  Cobertura recetas: {datos.coberturaCosteo.porcentajeVentasConCosto.toFixed(1)}%
                </span>
              </div>

              <div className="p-5 grid grid-cols-1 lg:grid-cols-2 gap-5">
                {/* Columna 1: Resultado operativo por recetas */}
                <div className="rounded-xl border border-[var(--color-adp-borde)] bg-[var(--color-adp-papel)]/50 p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--color-adp-borde)]">
                    <div>
                      <p className="op-micro text-[var(--color-adp-pino)]">
                        Vista principal · Rentabilidad
                      </p>
                      <h3 className="text-[16px] font-bold text-[var(--color-adp-tinta)]">
                        Resultado operativo (base recetas)
                      </h3>
                    </div>
                    {datos.utilidad.utilidadOperativaRecetasPct !== null && (
                      <span className="cifra text-[13px] font-bold px-2.5 py-1 rounded-lg bg-[var(--color-adp-pino-suave)] text-[var(--color-adp-pino)]">
                        {datos.utilidad.utilidadOperativaRecetasPct.toFixed(1)}%
                      </span>
                    )}
                  </div>

                  <div className="space-y-1.5 text-[14px]">
                    <div className="flex justify-between gap-2">
                      <span className="text-[var(--color-adp-tinta-2)]">
                        Ventas con receta ({datos.coberturaCosteo.porcentajeVentasConCosto.toFixed(1)}%)
                      </span>
                      <span className="cifra font-semibold text-[var(--color-adp-tinta)]">
                        {formatPesos(datos.utilidad.ventasConCostoCentavos)}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-[var(--color-adp-tinta-2)]">
                        − Costo de recetas vendidas
                      </span>
                      <span className="cifra font-semibold text-[var(--color-adp-tinta)]">
                        −{formatPesos(datos.utilidad.costoRecetasCentavos)}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2 pt-1.5 border-t border-[var(--color-adp-borde)]">
                      <span className="font-semibold text-[var(--color-adp-tinta)]">
                        = Margen bruto conocido{" "}
                        {datos.utilidad.margenBrutoPct !== null && (
                          <span className="text-[12px] font-normal text-[var(--color-adp-tinta-2)]">
                            ({datos.utilidad.margenBrutoPct.toFixed(1)}%)
                          </span>
                        )}
                      </span>
                      <span className="cifra font-bold text-[var(--color-adp-tinta)]">
                        {formatPesos(datos.utilidad.margenBrutoConocidoCentavos)}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-[var(--color-adp-tinta-2)]">
                        − Nómina devengada{" "}
                        {datos.gastos.nomina.sinDatos && (
                          <span className="text-[11px] text-[var(--color-adp-atencion)]">
                            (sin días en rango)
                          </span>
                        )}
                      </span>
                      <span className="cifra text-[var(--color-adp-tinta)]">
                        {datos.gastos.nomina.sinDatos
                          ? "Sin capturar"
                          : `−${formatPesos(datos.utilidad.nominaCentavos)}`}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-[var(--color-adp-tinta-2)]">
                        − Gastos fijos prorrateados ({datos.rango.dias}d)
                      </span>
                      <span className="cifra text-[var(--color-adp-tinta)]">
                        {datos.gastos.fijos.sinDatos
                          ? "Sin capturar"
                          : `−${formatPesos(datos.utilidad.gastosFijosProrrateadosCentavos)}`}
                      </span>
                    </div>
                    <div className="flex justify-between items-baseline gap-2 pt-2 border-t border-[var(--color-adp-borde-2)]">
                      <span className="font-bold text-[var(--color-adp-tinta)]">
                        = Utilidad operativa conocida
                      </span>
                      <span className="cifra text-[18px] font-extrabold text-[var(--color-adp-pino)]">
                        {formatPesos(datos.utilidad.utilidadOperativaRecetasCentavos)}
                      </span>
                    </div>
                  </div>

                  <p className="text-[12px] text-[var(--color-adp-tenue)] pt-1">
                    Antes ({datos.rangoAnterior.etiqueta}):{" "}
                    <strong className="cifra text-[var(--color-adp-tinta-2)]">
                      {formatPesos(datos.utilidad.anterior.utilidadOperativaRecetasCentavos)}
                    </strong>
                    {datos.coberturaCosteo.ventasSinCostoCentavos > 0 && (
                      <>
                        {" "}
                        · Quedan fuera{" "}
                        {formatPesos(datos.coberturaCosteo.ventasSinCostoCentavos)} en productos sin
                        receta.
                      </>
                    )}
                  </p>
                </div>

                {/* Columna 2: Flujo de caja (entradas reales menos salidas reales) */}
                <div className="rounded-xl border border-[var(--color-adp-borde)] bg-[var(--color-adp-papel)]/50 p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--color-adp-borde)]">
                    <div>
                      <p className="op-micro text-[var(--color-adp-tinta-2)]">
                        Vista alternativa · Liquidez
                      </p>
                      <h3 className="text-[16px] font-bold text-[var(--color-adp-tinta)]">
                        Flujo de caja del periodo (base compras)
                      </h3>
                    </div>
                  </div>

                  <div className="space-y-1.5 text-[14px]">
                    <div className="flex justify-between gap-2">
                      <span className="text-[var(--color-adp-tinta-2)]">
                        Cobrado real (efectivo + tarjeta + transf.)
                      </span>
                      <span className="cifra font-semibold text-[var(--color-adp-tinta)]">
                        {formatPesos(datos.utilidad.flujoCaja.cobradoRealCentavos)}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-[var(--color-adp-tinta-2)]">
                        − Compras registradas ({datos.gastos.compras.cantidad})
                      </span>
                      <span className="cifra font-semibold text-[var(--color-adp-tinta)]">
                        {datos.gastos.compras.sinDatos
                          ? "Sin compras"
                          : `−${formatPesos(datos.utilidad.flujoCaja.comprasCentavos)}`}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-[var(--color-adp-tinta-2)]">
                        − Nómina devengada
                      </span>
                      <span className="cifra text-[var(--color-adp-tinta)]">
                        {datos.gastos.nomina.sinDatos
                          ? "Sin capturar"
                          : `−${formatPesos(datos.utilidad.flujoCaja.nominaCentavos)}`}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-[var(--color-adp-tinta-2)]">
                        − Gastos fijos prorrateados
                      </span>
                      <span className="cifra text-[var(--color-adp-tinta)]">
                        {datos.gastos.fijos.sinDatos
                          ? "Sin capturar"
                          : `−${formatPesos(datos.utilidad.flujoCaja.gastosFijosProrrateadosCentavos)}`}
                      </span>
                    </div>
                    <div className="flex justify-between items-baseline gap-2 pt-2 border-t border-[var(--color-adp-borde-2)]">
                      <span className="font-bold text-[var(--color-adp-tinta)]">
                        = Saldo neto de caja
                      </span>
                      <span className="cifra text-[18px] font-extrabold text-[var(--color-adp-tinta)]">
                        {formatPesos(datos.utilidad.flujoCaja.netoCajaCentavos)}
                      </span>
                    </div>
                  </div>

                  <p className="text-[12px] text-[var(--color-adp-tenue)] pt-1">
                    Antes ({datos.rangoAnterior.etiqueta}):{" "}
                    <strong className="cifra text-[var(--color-adp-tinta-2)]">
                      {formatPesos(datos.utilidad.flujoCaja.anteriorNetoCajaCentavos)}
                    </strong>
                    . Las compras incluyen stock que aún no se vende y excluyen stock comprado antes.
                  </p>
                </div>
              </div>
            </section>

            {/* ── 3) MARGEN POR CATEGORÍA (ordenable) ── */}
            <section
              aria-label="Márgenes por categoría de reporte"
              className="adp-tarjeta rounded-2xl overflow-hidden"
            >
              <div className="p-5 border-b border-[var(--color-adp-borde)] flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="op-lead text-[var(--color-adp-tinta)]">
                    Márgenes por categoría
                  </h2>
                  <p className="op-small text-[var(--color-adp-tinta-2)] mt-0.5">
                    Cada área con su margen (nómina y gastos fijos aparte) · incluye modificadores
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="op-micro text-[var(--color-adp-tenue)] mr-1">Ordenar:</span>
                  {(
                    [
                      { id: "ingreso", label: "Ingreso" },
                      { id: "margenPesos", label: "Margen $" },
                      { id: "margenPct", label: "Margen %" },
                    ] as const
                  ).map((op) => (
                    <button
                      key={op.id}
                      type="button"
                      onClick={() => setOrdenCategoria(op.id)}
                      className={`op-btn op-btn-sm ${
                        ordenCategoria === op.id ? "op-btn-primary" : "op-btn-ghost"
                      }`}
                    >
                      {op.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-[var(--color-adp-papel-3)] border-b border-[var(--color-adp-borde)] text-[11px] font-semibold uppercase tracking-wider text-[var(--color-adp-tinta-2)]">
                      <th className="py-3 pl-5 pr-3">Categoría</th>
                      <th className="py-3 px-3 text-right">Unid.</th>
                      <th className="py-3 px-3 text-right">Ingreso</th>
                      <th className="py-3 px-3 text-right hidden sm:table-cell">Costo est.</th>
                      <th className="py-3 px-3 text-right">Margen $</th>
                      <th className="py-3 px-3 text-right">Margen %</th>
                      <th className="py-3 pl-3 pr-5 text-right hidden md:table-cell">
                        vs Anterior
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {categoriasOrdenadas.map((cat) => (
                      <tr
                        key={cat.clave}
                        className="border-b border-[var(--color-adp-borde)] last:border-b-0 hover:bg-[var(--color-adp-papel)]/70"
                      >
                        <td className="py-3 pl-5 pr-3">
                          <p className="text-[14px] font-semibold text-[var(--color-adp-tinta)]">
                            {cat.nombre}
                          </p>
                          <p className="text-[11px] text-[var(--color-adp-tenue)] cifra">
                            {cat.porcentajeDelTotal.toFixed(1)}% de ventas
                            {cat.coberturaPct < 100 && (
                              <span className="text-[var(--color-adp-atencion)] font-semibold">
                                {" "}
                                · {cat.coberturaPct.toFixed(0)}% con receta
                              </span>
                            )}
                          </p>
                        </td>

                        <td className="py-3 px-3 text-right cifra text-[14px] text-[var(--color-adp-tinta)]">
                          {formatEntero(cat.unidades)}
                        </td>

                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          <span className="cifra text-[14px] font-bold text-[var(--color-adp-tinta)]">
                            {formatPesos(cat.ventasCentavos)}
                          </span>
                          <span className="block text-[11px] text-[var(--color-adp-tenue)] cifra">
                            ant. {formatPesos(cat.ventasAnteriorCentavos)}
                          </span>
                        </td>

                        <td className="py-3 px-3 text-right whitespace-nowrap hidden sm:table-cell">
                          <span className="cifra text-[13px] text-[var(--color-adp-tinta-2)]">
                            {formatPesos(cat.costoCentavos)}
                          </span>
                          {cat.ventasSinCostoCentavos > 0 && (
                            <span className="block text-[11px] text-[var(--color-adp-atencion)] cifra">
                              {formatPesos(cat.ventasSinCostoCentavos)} s/receta
                            </span>
                          )}
                        </td>

                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          <span className="cifra text-[14px] font-bold text-[var(--color-adp-pino)]">
                            {formatPesos(cat.margenCentavos)}
                          </span>
                        </td>

                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          {cat.margenPct !== null ? (
                            <span className="cifra text-[14px] font-bold text-[var(--color-adp-tinta)]">
                              {cat.margenPct.toFixed(1)}%
                            </span>
                          ) : (
                            <span className="text-[12px] text-[var(--color-adp-tenue)]">—</span>
                          )}
                          {cat.cambioMargenPuntos !== null && (
                            <span className="block text-[11px] cifra text-[var(--color-adp-tenue)]">
                              {cat.cambioMargenPuntos > 0 ? "+" : ""}
                              {cat.cambioMargenPuntos.toFixed(1)} pp
                            </span>
                          )}
                        </td>

                        <td className="py-3 pl-3 pr-5 text-right whitespace-nowrap hidden md:table-cell">
                          <DeltaBadge porcentaje={cat.cambioVentasPct} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="bg-[var(--color-adp-papel-3)] border-t border-[var(--color-adp-borde-2)] font-bold text-[var(--color-adp-tinta)]">
                      <td className="py-3 pl-5 pr-3 text-[13px] uppercase tracking-wider">
                        Total categorías
                      </td>
                      <td className="py-3 px-3 text-right cifra text-[14px]">
                        {formatEntero(
                          datos.ventasPorCategoria.reduce((s, c) => s + c.unidades, 0)
                        )}
                      </td>
                      <td className="py-3 px-3 text-right cifra text-[14px]">
                        {formatPesos(datos.coberturaCosteo.ventasTotalesCentavos)}
                      </td>
                      <td className="py-3 px-3 text-right cifra text-[13px] hidden sm:table-cell">
                        {formatPesos(datos.utilidad.costoRecetasCentavos)}
                      </td>
                      <td className="py-3 px-3 text-right cifra text-[14px] text-[var(--color-adp-pino)]">
                        {formatPesos(datos.utilidad.margenBrutoConocidoCentavos)}
                      </td>
                      <td className="py-3 px-3 text-right cifra text-[14px]">
                        {datos.utilidad.margenBrutoPct !== null
                          ? `${datos.utilidad.margenBrutoPct.toFixed(1)}%`
                          : "—"}
                      </td>
                      <td className="py-3 pl-3 pr-5 text-right hidden md:table-cell">
                        <DeltaBadge porcentaje={datos.kpis.ventasCentavos.porcentajeCambio} />
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </section>

            {/* ── 4) PRODUCTOS — CUATRO LISTAS + SIN COSTO ── */}
            <section
              aria-label="Desempeño por producto"
              className="adp-tarjeta rounded-2xl overflow-hidden"
            >
              <div className="p-5 border-b border-[var(--color-adp-borde)] space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="op-lead text-[var(--color-adp-tinta)]">
                      Productos: taquilleros, rezagados y márgenes
                    </h2>
                    <p className="op-small text-[var(--color-adp-tinta-2)] mt-0.5">
                      Los productos sin receta no entran en las listas de margen para no distorsionar
                      el ranking; se muestran en su pestaña aparte.
                    </p>
                  </div>

                  {(tabProducto === "mejorMargen" || tabProducto === "peorMargen") && (
                    <div className="flex items-center gap-1.5">
                      <span className="op-micro text-[var(--color-adp-tenue)] mr-1">Criterio:</span>
                      <button
                        type="button"
                        onClick={() => setCriterioMargen("pct")}
                        className={`op-btn op-btn-sm ${
                          criterioMargen === "pct" ? "op-btn-primary" : "op-btn-ghost"
                        }`}
                      >
                        Por margen %
                      </button>
                      <button
                        type="button"
                        onClick={() => setCriterioMargen("pesos")}
                        className={`op-btn op-btn-sm ${
                          criterioMargen === "pesos" ? "op-btn-primary" : "op-btn-ghost"
                        }`}
                      >
                        Por margen $
                      </button>
                    </div>
                  )}
                </div>

                {/* Pestañas de las 4 listas + sin costo */}
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      { id: "masVendidos", label: "Más vendidos (taquilleros)" },
                      {
                        id: "menosVendidos",
                        label: `Menos vendidos (${datos.productos.activosSinVentasCount} en cero)`,
                      },
                      { id: "mejorMargen", label: "Mejor margen" },
                      { id: "peorMargen", label: "Peor margen" },
                      {
                        id: "sinCosto",
                        label: `Sin costo (${datos.productos.sinCostoVendidos.length})`,
                      },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTabProducto(t.id)}
                      className={`op-btn op-btn-sm ${
                        tabProducto === t.id ? "op-btn-primary" : "op-btn-ghost"
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>

              {tabProducto === "masVendidos" && (
                <TablaProductos
                  items={datos.productos.masVendidos}
                  vacioTexto="Sin productos vendidos en este rango."
                />
              )}

              {tabProducto === "menosVendidos" && (
                <>
                  <div className="px-5 py-2.5 bg-[var(--color-adp-papel)] border-b border-[var(--color-adp-borde)] text-[12px] text-[var(--color-adp-tinta-2)]">
                    Solo productos activos en la carta. Incluye los{" "}
                    <strong className="text-[var(--color-adp-tinta)]">
                      {datos.productos.activosSinVentasCount} activos con 0 unidades vendidas
                    </strong>{" "}
                    en este periodo.
                  </div>
                  <TablaProductos
                    items={datos.productos.menosVendidosActivos}
                    vacioTexto="Todos los productos activos tuvieron ventas."
                    mostrarBasePrecioCuandoCero
                  />
                </>
              )}

              {tabProducto === "mejorMargen" && (
                <>
                  <div className="px-5 py-2.5 bg-[var(--color-adp-papel)] border-b border-[var(--color-adp-borde)] text-[12px] text-[var(--color-adp-tinta-2)]">
                    {criterioMargen === "pct"
                      ? "Ordenado por margen % (rentabilidad por cada peso vendido). Cambia a «Por margen $» para ver los que más pesos dejan en total."
                      : "Ordenado por margen total en pesos (rentabilidad × volumen). Muestra lo que de verdad paga las cuentas."}
                  </div>
                  <TablaProductos
                    items={
                      criterioMargen === "pct"
                        ? datos.productos.mejorMargenPct
                        : datos.productos.mejorMargenPesos
                    }
                    vacioTexto="No hay productos con receta vendidos en este rango."
                  />
                </>
              )}

              {tabProducto === "peorMargen" && (
                <>
                  <div className="px-5 py-2.5 bg-[var(--color-adp-papel)] border-b border-[var(--color-adp-borde)] text-[12px] text-[var(--color-adp-tinta-2)]">
                    {criterioMargen === "pct"
                      ? "Productos con menor margen % (candidatos a revisar precio, porción o costo de insumo). Solo incluye productos con receta."
                      : "Productos con menor aporte total en pesos al margen bruto. Solo incluye productos con receta."}
                  </div>
                  <TablaProductos
                    items={
                      criterioMargen === "pct"
                        ? datos.productos.peorMargenPct
                        : datos.productos.peorMargenPesos
                    }
                    vacioTexto="No hay productos con receta vendidos en este rango."
                  />
                </>
              )}

              {tabProducto === "sinCosto" && (
                <>
                  <div className="px-5 py-2.5 bg-[#FBEAE8]/60 border-b border-[var(--color-adp-borde)] text-[12px] text-[var(--color-adp-tinta)]">
                    Estos productos se vendieron en el periodo pero{" "}
                    <strong>no tienen receta capturada</strong> (margen desconocido). No entran en
                    las listas de mejor/peor margen.
                  </div>
                  <TablaProductos
                    items={datos.productos.sinCostoVendidos}
                    vacioTexto="Todos los productos vendidos en este rango tienen receta con costo."
                  />
                </>
              )}
            </section>

            {/* ── 5) GASTOS DEL PERIODO (Compras, Nómina devengada, Gastos fijos) ── */}
            <section aria-label="Gastos del periodo" className="space-y-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <h2 className="op-lead text-[var(--color-adp-tinta)]">
                    Gastos del periodo
                  </h2>
                  <p className="op-small text-[var(--color-adp-tinta-2)]">
                    Compras, nómina devengada por fecha trabajada y gastos fijos prorrateados
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                {/* Compras */}
                <article className="adp-tarjeta rounded-2xl p-5 flex flex-col justify-between gap-4">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="op-micro text-[var(--color-adp-tinta-2)]">
                        Compras de insumos
                      </span>
                      <DeltaBadge
                        porcentaje={datos.gastos.compras.porcentajeCambio}
                        inverso
                      />
                    </div>
                    {datos.gastos.compras.sinDatos ? (
                      <p className="op-body font-bold text-[var(--color-adp-atencion)]">
                        Sin compras registradas en este rango
                      </p>
                    ) : (
                      <>
                        <p className="cifra text-[26px] font-extrabold text-[var(--color-adp-tinta)] leading-none">
                          {formatPesos(datos.gastos.compras.totalCentavos)}
                        </p>
                        <p className="op-small text-[var(--color-adp-tinta-2)]">
                          {datos.gastos.compras.cantidad}{" "}
                          {datos.gastos.compras.cantidad === 1 ? "compra" : "compras"} · Antes:{" "}
                          <span className="cifra font-semibold text-[var(--color-adp-tinta)]">
                            {formatPesos(datos.gastos.compras.anteriorCentavos)}
                          </span>{" "}
                          ({datos.gastos.compras.anteriorCantidad})
                        </p>
                      </>
                    )}
                  </div>

                  {datos.gastos.compras.topInsumos.length > 0 && (
                    <div className="pt-3 border-t border-[var(--color-adp-borde)] space-y-2">
                      <p className="op-micro text-[var(--color-adp-tenue)]">
                        Insumos que más pesaron
                      </p>
                      <ul className="space-y-1.5 text-[13px]">
                        {datos.gastos.compras.topInsumos.map((ins) => (
                          <li
                            key={`${ins.descripcion}-${ins.unidad}`}
                            className="flex items-baseline justify-between gap-2"
                          >
                            <span className="text-[var(--color-adp-tinta)] truncate">
                              {ins.descripcion}{" "}
                              <span className="text-[11px] text-[var(--color-adp-tenue)]">
                                ({formatCantidad(ins.cantidad)} {ins.unidad})
                              </span>
                            </span>
                            <span className="cifra font-semibold text-[var(--color-adp-tinta)] shrink-0">
                              {formatPesos(ins.totalCentavos)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </article>

                {/* Nómina devengada */}
                <article className="adp-tarjeta rounded-2xl p-5 flex flex-col justify-between gap-4">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="op-micro text-[var(--color-adp-tinta-2)]">
                        Nómina devengada
                      </span>
                      <DeltaBadge
                        porcentaje={datos.gastos.nomina.porcentajeCambio}
                        inverso
                      />
                    </div>
                    {datos.gastos.nomina.sinDatos ? (
                      <div className="space-y-1.5">
                        <p className="op-body font-bold text-[var(--color-adp-atencion)]">
                          Sin nómina capturada en este rango
                        </p>
                        <p className="op-small text-[var(--color-adp-tinta-2)]">
                          Se cuentan los días marcados en{" "}
                          <strong className="text-[var(--color-adp-tinta)]">DiaTrabajado</strong>{" "}
                          por fecha trabajada (no por fecha de pago).
                          {datos.gastos.nomina.anteriorDiasCount > 0 && (
                            <>
                              {" "}
                              En el periodo anterior hubo {datos.gastos.nomina.anteriorDiasCount}{" "}
                              {datos.gastos.nomina.anteriorDiasCount === 1 ? "día" : "días"} (
                              {formatPesos(datos.gastos.nomina.anteriorCentavos)}).
                            </>
                          )}
                          {datos.gastos.nomina.totalHistoricoDias <= 1 && (
                            <>
                              {" "}
                              En todo el histórico solo hay{" "}
                              {datos.gastos.nomina.totalHistoricoDias}{" "}
                              {datos.gastos.nomina.totalHistoricoDias === 1 ? "día" : "días"}{" "}
                              capturado.
                            </>
                          )}
                        </p>
                      </div>
                    ) : (
                      <>
                        <p className="cifra text-[26px] font-extrabold text-[var(--color-adp-tinta)] leading-none">
                          {formatPesos(datos.gastos.nomina.totalCentavos)}
                        </p>
                        <p className="op-small text-[var(--color-adp-tinta-2)]">
                          {datos.gastos.nomina.diasCount}{" "}
                          {datos.gastos.nomina.diasCount === 1 ? "día trabajado" : "días trabajados"}{" "}
                          · Pagado: {formatPesos(datos.gastos.nomina.pagadoCentavos)} · Pendiente:{" "}
                          {formatPesos(datos.gastos.nomina.pendienteCentavos)}
                        </p>
                      </>
                    )}
                  </div>

                  {datos.gastos.nomina.detallePorPersona.length > 0 && (
                    <div className="pt-3 border-t border-[var(--color-adp-borde)] space-y-2">
                      <p className="op-micro text-[var(--color-adp-tenue)]">Por persona</p>
                      <ul className="space-y-1.5 text-[13px]">
                        {datos.gastos.nomina.detallePorPersona.map((per) => (
                          <li
                            key={per.nombre}
                            className="flex items-baseline justify-between gap-2"
                          >
                            <span className="text-[var(--color-adp-tinta)] truncate">
                              {per.nombre}{" "}
                              <span className="text-[11px] text-[var(--color-adp-tenue)]">
                                ({per.dias}d)
                              </span>
                            </span>
                            <span className="cifra font-semibold text-[var(--color-adp-tinta)] shrink-0">
                              {formatPesos(per.totalCentavos)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </article>

                {/* Gastos fijos */}
                <article className="adp-tarjeta rounded-2xl p-5 flex flex-col justify-between gap-4">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="op-micro text-[var(--color-adp-tinta-2)]">
                        Gastos fijos (prorrateados)
                      </span>
                      <span className="text-[11px] text-[var(--color-adp-tenue)] cifra">
                        {datos.gastos.fijos.diasProrrateo}/30 días
                      </span>
                    </div>
                    {datos.gastos.fijos.sinDatos ? (
                      <div className="space-y-1.5">
                        <p className="op-body font-bold text-[var(--color-adp-atencion)]">
                          Sin gastos fijos capturados
                        </p>
                        <p className="op-small text-[var(--color-adp-tinta-2)]">
                          No hay gastos fijos activos (renta, luz, gas, internet, etc.) en la base.
                          Al capturarlos en Admin → Gastos fijos, se prorratearán automáticamente a
                          los días del rango.
                        </p>
                      </div>
                    ) : (
                      <>
                        <p className="cifra text-[26px] font-extrabold text-[var(--color-adp-tinta)] leading-none">
                          {formatPesos(datos.gastos.fijos.prorrateadoCentavos)}
                        </p>
                        <p className="op-small text-[var(--color-adp-tinta-2)]">
                          Base mensual: {formatPesos(datos.gastos.fijos.totalMensualCentavos)} ·{" "}
                          {datos.gastos.fijos.itemsActivos} conceptos activos
                        </p>
                      </>
                    )}
                  </div>

                  {datos.gastos.fijos.detalle.length > 0 && (
                    <div className="pt-3 border-t border-[var(--color-adp-borde)] space-y-2">
                      <p className="op-micro text-[var(--color-adp-tenue)]">Conceptos</p>
                      <ul className="space-y-1.5 text-[13px]">
                        {datos.gastos.fijos.detalle.slice(0, 6).map((fe) => (
                          <li
                            key={fe.id}
                            className="flex items-baseline justify-between gap-2"
                          >
                            <span className="text-[var(--color-adp-tinta)] truncate">
                              {fe.descripcion}
                            </span>
                            <span className="cifra font-semibold text-[var(--color-adp-tinta)] shrink-0">
                              {formatPesos(fe.prorrateadoCentavos)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </article>
              </div>
            </section>

            {/* ── 6) MÉTODOS DE PAGO + MEJORES Y PEORES DÍAS ── */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Métodos de pago */}
              <section
                aria-label="Cobrado por método de pago"
                className="adp-tarjeta rounded-2xl overflow-hidden"
              >
                <div className="p-5 border-b border-[var(--color-adp-borde)] flex items-baseline justify-between gap-2">
                  <div>
                    <h2 className="op-lead text-[var(--color-adp-tinta)]">
                      Cobrado por método de pago
                    </h2>
                    <p className="op-small text-[var(--color-adp-tinta-2)] mt-0.5">
                      Dinero real que entró en el periodo (incluye abonos)
                    </p>
                  </div>
                  <DeltaBadge
                    porcentaje={datos.kpis.cobradoRealCentavos.porcentajeCambio}
                  />
                </div>

                <div className="p-5 space-y-4">
                  {datos.metodosPago.items.map((m) => (
                    <div key={m.clave} className="space-y-1.5">
                      <div className="flex items-baseline justify-between gap-2">
                        <div className="flex items-baseline gap-2">
                          <span className="text-[14px] font-semibold text-[var(--color-adp-tinta)]">
                            {m.nombre}
                          </span>
                          <span className="text-[12px] text-[var(--color-adp-tenue)] cifra">
                            {m.pagos} {m.pagos === 1 ? "pago" : "pagos"}
                          </span>
                        </div>
                        <div className="flex items-baseline gap-3">
                          <DeltaBadge porcentaje={m.porcentajeCambio} />
                          <span className="cifra text-[14px] font-bold text-[var(--color-adp-tinta)] w-24 text-right">
                            {formatPesos(m.montoCentavos)}
                          </span>
                        </div>
                      </div>
                      <div className="h-2 w-full rounded-full bg-[var(--color-adp-papel-3)] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[var(--color-adp-pino)]"
                          style={{ width: `${Math.min(100, m.porcentajeDelCobrado)}%` }}
                        />
                      </div>
                      <div className="flex justify-between text-[11px] text-[var(--color-adp-tenue)] cifra">
                        <span>{m.porcentajeDelCobrado.toFixed(1)}% del cobrado real</span>
                        <span>Antes: {formatPesos(m.anteriorCentavos)}</span>
                      </div>
                    </div>
                  ))}

                  <div className="pt-3 border-t border-[var(--color-adp-borde)] flex items-baseline justify-between text-[13px]">
                    <div>
                      <span className="font-semibold text-[var(--color-adp-atencion)]">
                        Aparte · Cargado a cuenta (ON_ACCOUNT)
                      </span>
                      <span className="block text-[11px] text-[var(--color-adp-tenue)]">
                        {datos.metodosPago.aCuentaPagos} cargos · Antes:{" "}
                        {formatPesos(datos.metodosPago.aCuentaAnteriorCentavos)}
                      </span>
                    </div>
                    <span className="cifra font-bold text-[var(--color-adp-atencion)]">
                      {formatPesos(datos.metodosPago.aCuentaCentavos)}
                    </span>
                  </div>
                </div>
              </section>

              {/* Mejores y peores días */}
              <section
                aria-label="Mejores y peores días del rango"
                className="adp-tarjeta rounded-2xl overflow-hidden flex flex-col"
              >
                <div className="p-5 border-b border-[var(--color-adp-borde)] flex items-baseline justify-between gap-2">
                  <div>
                    <h2 className="op-lead text-[var(--color-adp-tinta)]">
                      Mejores y peores días del rango
                    </h2>
                    <p className="op-small text-[var(--color-adp-tinta-2)] mt-0.5">
                      Promedio en días con venta:{" "}
                      <strong className="cifra text-[var(--color-adp-tinta)]">
                        {formatPesos(datos.mejoresPeoresDias.promedioPorDiaConVentaCentavos)}
                      </strong>{" "}
                      ({datos.mejoresPeoresDias.diasConVenta} con venta
                      {datos.mejoresPeoresDias.diasSinVenta > 0
                        ? `, ${datos.mejoresPeoresDias.diasSinVenta} en $0`
                        : ""}
                      )
                    </p>
                  </div>
                </div>

                <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-5 flex-1">
                  <div className="space-y-2.5">
                    <p className="op-micro text-[var(--color-adp-pino)]">Días más fuertes</p>
                    {datos.mejoresPeoresDias.mejores.length === 0 ? (
                      <p className="op-small text-[var(--color-adp-tinta-2)]">Sin días con venta.</p>
                    ) : (
                      <ul className="space-y-2">
                        {datos.mejoresPeoresDias.mejores.map((d) => {
                          const { diaSem, diaCorto } = formatearFechaFila(d.fecha);
                          return (
                            <li
                              key={d.fecha}
                              className="rounded-xl bg-[var(--color-adp-pino-suave)]/70 px-3 py-2.5 flex items-baseline justify-between gap-2"
                            >
                              <div>
                                <p className="text-[13px] font-bold text-[var(--color-adp-tinta)] capitalize">
                                  {diaSem} {diaCorto}
                                </p>
                                <p className="text-[11px] text-[var(--color-adp-tinta-2)] cifra">
                                  {d.ordenes} órd. · ticket {formatPesos(d.ticketPromedioCentavos)}
                                </p>
                              </div>
                              <span className="cifra text-[14px] font-extrabold text-[var(--color-adp-pino)]">
                                {formatPesos(d.totalCentavos)}
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>

                  <div className="space-y-2.5">
                    <p className="op-micro text-[var(--color-adp-atencion)]">
                      Días más flojos (con venta)
                    </p>
                    {datos.mejoresPeoresDias.peores.length === 0 ? (
                      <p className="op-small text-[var(--color-adp-tinta-2)]">Sin días con venta.</p>
                    ) : (
                      <ul className="space-y-2">
                        {datos.mejoresPeoresDias.peores.map((d) => {
                          const { diaSem, diaCorto } = formatearFechaFila(d.fecha);
                          return (
                            <li
                              key={d.fecha}
                              className="rounded-xl bg-[var(--color-adp-papel-3)] px-3 py-2.5 flex items-baseline justify-between gap-2"
                            >
                              <div>
                                <p className="text-[13px] font-bold text-[var(--color-adp-tinta)] capitalize">
                                  {diaSem} {diaCorto}
                                </p>
                                <p className="text-[11px] text-[var(--color-adp-tinta-2)] cifra">
                                  {d.ordenes} órd. · ticket {formatPesos(d.ticketPromedioCentavos)}
                                </p>
                              </div>
                              <span className="cifra text-[14px] font-bold text-[var(--color-adp-tinta)]">
                                {formatPesos(d.totalCentavos)}
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                </div>
              </section>
            </div>

            {/* ── 7) VENTAS POR HORA DEL DÍA (hora CDMX) ── */}
            <section
              aria-label="Ventas por hora del día"
              className="adp-tarjeta rounded-2xl overflow-hidden"
            >
              <div className="p-5 border-b border-[var(--color-adp-borde)] flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-start gap-2.5">
                  <IconoRelojHora className="w-5 h-5 text-[var(--color-adp-pino)] shrink-0 mt-0.5" />
                  <div>
                    <h2 className="op-lead text-[var(--color-adp-tinta)]">
                      Ventas por hora del día (hora CDMX)
                    </h2>
                    <p className="op-small text-[var(--color-adp-tinta-2)] mt-0.5">
                      Cuándo se llena el Hangar · barra gris = periodo anterior equivalente
                    </p>
                  </div>
                </div>
              </div>

              <div className="p-5 space-y-2.5">
                {datos.ventasPorHora.length === 0 ? (
                  <p className="op-small text-[var(--color-adp-tinta-2)]">
                    Sin ventas en este rango.
                  </p>
                ) : (
                  datos.ventasPorHora.map((h) => {
                    const pctAct = Math.max(
                      h.ventasCentavos > 0 ? 2 : 0,
                      (h.ventasCentavos / maxHoraCentavos) * 100
                    );
                    const pctAnt = Math.min(
                      100,
                      (h.ventasAnteriorCentavos / maxHoraCentavos) * 100
                    );
                    return (
                      <div
                        key={h.hora}
                        className="grid grid-cols-[54px_1fr_140px] sm:grid-cols-[54px_1fr_210px] items-center gap-3"
                      >
                        <span className="cifra text-[13px] font-semibold text-[var(--color-adp-tinta)]">
                          {h.etiqueta}
                        </span>
                        <div className="space-y-1">
                          <div className="h-2.5 w-full rounded bg-[var(--color-adp-papel-3)] overflow-hidden">
                            <div
                              className="h-full rounded bg-[var(--color-adp-pino)]"
                              style={{ width: `${pctAct}%` }}
                            />
                          </div>
                          {h.ventasAnteriorCentavos > 0 && (
                            <div className="h-1.5 w-full rounded bg-transparent overflow-hidden">
                              <div
                                className="h-full rounded bg-[var(--color-adp-borde-2)]"
                                style={{ width: `${pctAnt}%` }}
                              />
                            </div>
                          )}
                        </div>
                        <div className="text-right whitespace-nowrap">
                          <span className="cifra text-[13px] font-bold text-[var(--color-adp-tinta)]">
                            {formatPesos(h.ventasCentavos)}
                          </span>
                          <span className="text-[11px] text-[var(--color-adp-tenue)] cifra ml-1.5">
                            {h.ordenes} órd.
                          </span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </section>

            {/* ── 8) VENTAS POR DÍA POR UBICACIÓN (Restaurante vs Café del Despegue) ── */}
            <section
              aria-label="Ventas por día por ubicación"
              className="adp-tarjeta rounded-2xl overflow-hidden"
            >
              <div className="p-5 border-b border-[var(--color-adp-borde)] flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="op-lead text-[var(--color-adp-tinta)]">
                    Ventas por día por ubicación
                  </h2>
                  <p className="op-small text-[var(--color-adp-tinta-2)] mt-0.5">
                    Restaurante y Café del Despegue · todos los días del rango seleccionado
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-4 text-[13px]">
                  <div className="flex items-center gap-2">
                    <span className="inline-block w-3 h-3 rounded-sm bg-[var(--color-adp-pino)]" />
                    <span className="text-[var(--color-adp-tinta-2)]">Restaurante:</span>
                    <span className="cifra font-bold text-[var(--color-adp-tinta)]">
                      {formatPesos(datos.totalesUbicacion.restauranteCentavos)}
                    </span>
                    <span className="text-[11px] text-[var(--color-adp-tenue)] cifra">
                      (ant. {formatPesos(datos.totalesUbicacion.restauranteAnteriorCentavos)})
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="inline-block w-3 h-3 rounded-sm bg-[#8FA895]" />
                    <span className="text-[var(--color-adp-tinta-2)]">Café del Despegue:</span>
                    <span className="cifra font-bold text-[var(--color-adp-tinta)]">
                      {formatPesos(datos.totalesUbicacion.cafeCentavos)}
                    </span>
                    <span className="text-[11px] text-[var(--color-adp-tenue)] cifra">
                      (ant. {formatPesos(datos.totalesUbicacion.cafeAnteriorCentavos)})
                    </span>
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-[var(--color-adp-papel-3)] border-b border-[var(--color-adp-borde)] text-[11px] font-semibold uppercase tracking-wider text-[var(--color-adp-tinta-2)]">
                      <th className="py-3 pl-5 pr-3">Día</th>
                      <th className="py-3 px-3 text-right">Restaurante</th>
                      <th className="py-3 px-3 text-right">Café del Despegue</th>
                      <th className="py-3 px-3 text-right">Total día</th>
                      <th className="py-3 px-3 text-right hidden sm:table-cell">Ticket prom.</th>
                      <th className="py-3 pl-3 pr-5 w-44 hidden md:table-cell">Proporción</th>
                    </tr>
                  </thead>
                  <tbody>
                    {datos.ventasPorDia.map((fila) => {
                      const { diaSem, diaCorto } = formatearFechaFila(fila.fecha);
                      const anchoTotalPct =
                        fila.totalCentavos > 0
                          ? Math.max(2, (fila.totalCentavos / maxDiaCentavos) * 100)
                          : 0;
                      const pctRestDentro =
                        fila.totalCentavos > 0
                          ? (fila.restauranteCentavos / fila.totalCentavos) * 100
                          : 0;
                      const pctCafeDentro =
                        fila.totalCentavos > 0
                          ? (fila.cafeCentavos / fila.totalCentavos) * 100
                          : 0;
                      const sinVentas = fila.totalCentavos === 0;

                      return (
                        <tr
                          key={fila.fecha}
                          className={`border-b border-[var(--color-adp-borde)] last:border-b-0 ${
                            sinVentas ? "opacity-60" : "hover:bg-[var(--color-adp-papel)]/70"
                          }`}
                        >
                          <td className="py-3 pl-5 pr-3 whitespace-nowrap">
                            <span className="inline-block w-9 text-[12px] uppercase font-semibold text-[var(--color-adp-tenue)]">
                              {diaSem}
                            </span>
                            <span className="text-[14px] font-semibold text-[var(--color-adp-tinta)]">
                              {diaCorto}
                            </span>
                          </td>

                          <td className="py-3 px-3 text-right whitespace-nowrap">
                            <span className="cifra text-[14px] font-semibold text-[var(--color-adp-tinta)]">
                              {formatPesos(fila.restauranteCentavos)}
                            </span>
                            <span className="block text-[11px] text-[var(--color-adp-tenue)] cifra">
                              {fila.restauranteOrdenes}{" "}
                              {fila.restauranteOrdenes === 1 ? "orden" : "órdenes"}
                            </span>
                          </td>

                          <td className="py-3 px-3 text-right whitespace-nowrap">
                            <span className="cifra text-[14px] font-semibold text-[var(--color-adp-tinta)]">
                              {formatPesos(fila.cafeCentavos)}
                            </span>
                            <span className="block text-[11px] text-[var(--color-adp-tenue)] cifra">
                              {fila.cafeOrdenes} {fila.cafeOrdenes === 1 ? "orden" : "órdenes"}
                            </span>
                          </td>

                          <td className="py-3 px-3 text-right whitespace-nowrap">
                            <span className="cifra text-[14px] font-bold text-[var(--color-adp-tinta)]">
                              {formatPesos(fila.totalCentavos)}
                            </span>
                            <span className="block text-[11px] text-[var(--color-adp-tenue)] cifra">
                              {fila.totalOrdenes} {fila.totalOrdenes === 1 ? "orden" : "órdenes"}
                            </span>
                          </td>

                          <td className="py-3 px-3 text-right whitespace-nowrap hidden sm:table-cell">
                            <span className="cifra text-[13px] text-[var(--color-adp-tinta-2)]">
                              {fila.totalOrdenes > 0
                                ? formatPesos(fila.ticketPromedioCentavos)
                                : "—"}
                            </span>
                          </td>

                          <td className="py-3 pl-3 pr-5 hidden md:table-cell">
                            <div className="h-3 w-full rounded bg-[var(--color-adp-papel-3)] overflow-hidden">
                              {anchoTotalPct > 0 && (
                                <div
                                  className="h-full flex rounded overflow-hidden"
                                  style={{ width: `${anchoTotalPct}%` }}
                                >
                                  {pctRestDentro > 0 && (
                                    <div
                                      className="h-full bg-[var(--color-adp-pino)]"
                                      style={{ width: `${pctRestDentro}%` }}
                                    />
                                  )}
                                  {pctCafeDentro > 0 && (
                                    <div
                                      className="h-full bg-[#8FA895]"
                                      style={{ width: `${pctCafeDentro}%` }}
                                    />
                                  )}
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="bg-[var(--color-adp-papel-3)] border-t border-[var(--color-adp-borde-2)] font-bold text-[var(--color-adp-tinta)]">
                      <td className="py-3.5 pl-5 pr-3 text-[13px] uppercase tracking-wider">
                        Total ({datos.rango.dias} {datos.rango.dias === 1 ? "día" : "días"})
                      </td>
                      <td className="py-3.5 px-3 text-right whitespace-nowrap">
                        <span className="cifra text-[14px]">
                          {formatPesos(datos.totalesUbicacion.restauranteCentavos)}
                        </span>
                        <span className="block text-[11px] font-medium text-[var(--color-adp-tinta-2)] cifra">
                          {datos.totalesUbicacion.restauranteOrdenes} órdenes
                        </span>
                      </td>
                      <td className="py-3.5 px-3 text-right whitespace-nowrap">
                        <span className="cifra text-[14px]">
                          {formatPesos(datos.totalesUbicacion.cafeCentavos)}
                        </span>
                        <span className="block text-[11px] font-medium text-[var(--color-adp-tinta-2)] cifra">
                          {datos.totalesUbicacion.cafeOrdenes} órdenes
                        </span>
                      </td>
                      <td className="py-3.5 px-3 text-right whitespace-nowrap">
                        <span className="cifra text-[15px] text-[var(--color-adp-pino)]">
                          {formatPesos(datos.totalesUbicacion.totalCentavos)}
                        </span>
                        <span className="block text-[11px] font-medium text-[var(--color-adp-tinta-2)] cifra">
                          {datos.totalesUbicacion.totalOrdenes} órdenes
                        </span>
                      </td>
                      <td className="py-3.5 px-3 text-right whitespace-nowrap hidden sm:table-cell cifra text-[13px]">
                        {formatPesos(datos.kpis.ticketPromedioCentavos.actual)}
                      </td>
                      <td className="py-3.5 pl-3 pr-5 hidden md:table-cell text-right text-[12px] cifra text-[var(--color-adp-tinta-2)]">
                        {formatPesosConSigno(datos.kpis.ventasCentavos.diferencia)} vs ant.
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
