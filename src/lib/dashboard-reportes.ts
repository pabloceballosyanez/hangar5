import type { PrismaClient } from "@prisma/client";
import { diaClaveMx } from "@/lib/fechas-mx";
import {
  obtenerClienteProduccion,
  type EstadoSnapshotProduccion,
} from "@/lib/produccion";
import {
  CATEGORIAS_REPORTE,
  CATEGORIA_REPORTE_OTROS,
  resolverCategoriaReporte,
  type ClaveCategoriaReporte,
} from "@/lib/categorias-reporte";

/**
 * Consultas y agregaciones del Dashboard financiero completo (Hangar 5).
 *
 * Convenciones inquebrantables de Hangar 5:
 *   · TODOS los montos aquí se calculan y devuelven en CENTAVOS (enteros).
 *     Solo la capa visual formatea a pesos con `formatPesos(centavos)` (que
 *     divide entre 100 una sola vez).
 *   · Fechas SIEMPRE en `America/Mexico_City` (UTC-6 fijo en México central).
 *   · Sin separar IVA: lo que el cliente paga ("como entra a la caja") es lo
 *     que se reporta.
 *   · Órdenes CANCELLED, DRAFT y PENDING_PAYMENT no cuentan como venta.
 *   · Renglones OrderItem CANCELLED no cuentan.
 *   · Precio real de un renglón:
 *       (unitPrice + suma de Modifier.priceDelta) × quantity en órdenes WAITER
 *       donde unitPrice guarda el base; en MOSTRADOR/ONLINE `calcularCarrito()`
 *       ya incluyó priceDelta en unitPrice. Validamos por orden contra
 *       `Order.total` para que la suma de renglones cuadre al centavo y nunca
 *       se cobren doble los modificadores.
 *   · Separación estricta VENTAS vs COBRADO:
 *       - VENTAS DEL PERÍODO = suma de `Order.total` válidas (lo consumido).
 *       - COBRADO EN EL PERÍODO = suma de `Payment.amount` con
 *         `status = COMPLETED` y `method != ON_ACCOUNT` (dinero real que entró
 *         a caja/banco, incluyendo abonos sin orden a cuentas anteriores).
 *       - Los pagos `ON_ACCOUNT` NO son dinero cobrado (son consumo a crédito
 *         que se convierte en deuda por cobrar hasta que el cliente abone).
 *   · Insumos con costo $0 NO son un error (varios vienen de la huerta propia).
 *     Solo se informa cuántos insumos activos están sin costo y cuántos
 *     productos vendidos los usan, sin excluirlos del margen.
 *   · Productos SIN receta (o con receta sin ingredientes): NO entran en las
 *     listas de mejor/peor margen; se listan aparte como "sin costo, margen
 *     desconocido" y se reflejan en el indicador de cobertura del cálculo.
 *   · Utilidad: NUNCA se restan compras y costo de recetas al mismo tiempo
 *     (sería contar los mismos insumos dos veces). El criterio principal es
 *     `Resultado operativo (por recetas)` = Margen bruto conocido − Nómina
 *     devengada − Gastos fijos prorrateados; y aparte se muestra el `Flujo de
 *     caja del periodo` = Cobrado − Compras − Nómina devengada − Gastos fijos.
 */

export type PresetFecha = "hoy" | "semana" | "mes" | "personalizado";

export const ESTADOS_ORDEN_EXCLUIDOS = [
  "CANCELLED",
  "DRAFT",
  "PENDING_PAYMENT",
] as const;

export interface RangoFechasMx {
  preset: PresetFecha;
  desde: string; // YYYY-MM-DD (America/Mexico_City)
  hasta: string; // YYYY-MM-DD (America/Mexico_City)
  dias: number;
  inicioUtc: Date;
  finUtc: Date;
  etiqueta: string;
}

export interface ComparativoKpi {
  actual: number;
  anterior: number;
  diferencia: number;
  porcentajeCambio: number | null; // null cuando anterior === 0
}

export interface ReconciliacionCaja {
  /** Order.total de órdenes válidas en el periodo (lo consumido). */
  ventasCentavos: number;
  /** Pagos COMPLETED con method != ON_ACCOUNT en el periodo (dinero real). */
  cobradoRealCentavos: number;
  cobradoRealPagos: number;
  /** Pagos reales ligados a una orden (consumo pagado directo). */
  cobradoConOrdenCentavos: number;
  cobradoConOrdenPagos: number;
  /** De los cobrados con orden, cuántos corresponden a órdenes creadas ANTES del periodo. */
  cobradoOrdenesAnterioresCentavos: number;
  cobradoOrdenesAnterioresPagos: number;
  /** Pagos reales con orderId = NULL (abonos manuales desde admin a cuentas/servicios). */
  abonosSinOrdenCentavos: number;
  abonosSinOrdenPagos: number;
  /** Consumos de este periodo cargados a cuenta (ON_ACCOUNT) — NO son dinero cobrado. */
  aCuentaCentavos: number;
  aCuentaPagos: number;
  /** Órdenes válidas del periodo aún sin ningún pago COMPLETED registrado. */
  ordenesSinPagoCentavos: number;
  ordenesSinPagoCount: number;
  /**
   * Órdenes del periodo donde la suma de pagos COMPLETED excede Order.total
   * (ej. doble clic al cobrar en tablet). Se informa con transparencia para que
   * la reconciliación cuadre al centavo.
   */
  excedentePagosDuplicadosCentavos: number;
  ordenesConPagoDuplicado: number;
  /** Diferencia directa: cobradoRealCentavos - ventasCentavos. */
  diferenciaCobradoVsVentasCentavos: number;
  /**
   * Lo que habría reportado el viejo P&L si sumaba ON_ACCOUNT como ingreso:
   * cobradoRealCentavos + aCuentaCentavos (útil para explicar el descuadre histórico).
   */
  totalPagosIncluyendoACuentaCentavos: number;
  /** Detalle de abonos sin orden (top más grandes primero). */
  detalleAbonosSinOrden: Array<{
    id: string;
    fechaMx: string;
    cliente: string;
    metodo: string;
    montoCentavos: number;
    nota: string | null;
  }>;
}

export interface VentaDiaUbicacion {
  fecha: string; // YYYY-MM-DD en America/Mexico_City
  restauranteCentavos: number;
  restauranteOrdenes: number;
  cafeCentavos: number;
  cafeOrdenes: number;
  totalCentavos: number;
  totalOrdenes: number;
  ticketPromedioCentavos: number;
}

export interface ResumenMejoresPeoresDias {
  diasConVenta: number;
  diasSinVenta: number;
  promedioPorDiaConVentaCentavos: number;
  mejores: Array<{
    fecha: string;
    totalCentavos: number;
    ordenes: number;
    ticketPromedioCentavos: number;
  }>;
  peores: Array<{
    fecha: string;
    totalCentavos: number;
    ordenes: number;
    ticketPromedioCentavos: number;
  }>;
}

export interface VentaPorHora {
  hora: number; // 0..23 en America/Mexico_City
  etiqueta: string; // "09:00"
  ventasCentavos: number;
  ordenes: number;
  ventasAnteriorCentavos: number;
  ordenesAnterior: number;
  porcentajeDelTotal: number;
}

export interface MetodoPagoResumen {
  clave: "CASH" | "CARD" | "TRANSFER" | "MP" | "OTRO";
  nombre: string;
  montoCentavos: number;
  pagos: number;
  porcentajeDelCobrado: number;
  anteriorCentavos: number;
  anteriorPagos: number;
  porcentajeCambio: number | null;
}

export interface VentaPorCategoriaReporte {
  clave: ClaveCategoriaReporte;
  nombre: string;
  orden: number;
  unidades: number;
  ventasCentavos: number;
  /** Ventas de renglones dentro de la categoría que SÍ tienen receta/costo. */
  ventasConCostoCentavos: number;
  /** Costo estimado de recetas + modificadores con inventario (solo renglones con costo). */
  costoCentavos: number;
  /** Margen en pesos (en centavos) calculado sobre ventasConCostoCentavos. */
  margenCentavos: number;
  /** Margen % sobre ventasConCostoCentavos (null si no hay ventas con costo). */
  margenPct: number | null;
  /** % de las ventas de esta categoría cubierto por recetas con costo. */
  coberturaPct: number;
  unidadesSinCosto: number;
  ventasSinCostoCentavos: number;
  porcentajeDelTotal: number;
  /** Comparativo contra periodo anterior equivalente. */
  ventasAnteriorCentavos: number;
  margenAnteriorCentavos: number;
  margenAnteriorPct: number | null;
  cambioVentasPct: number | null;
  cambioMargenPuntos: number | null;
}

export interface ProductoMetricas {
  menuItemId: string;
  nombre: string;
  categoriaCarta: string;
  categoriaReporte: string;
  activo: boolean;
  unidades: number;
  ingresoCentavos: number;
  costoCentavos: number | null; // null cuando no tiene receta
  margenCentavos: number | null;
  margenPct: number | null;
  tieneReceta: boolean;
  usaInsumoHuertaCero: boolean;
  precioBaseCentavos: number;
  unidadesAnterior: number;
  ingresoAnteriorCentavos: number;
  cambioIngresoPct: number | null;
}

export interface ListasProductos {
  /** Top productos por unidades vendidas (incluye los sin costo, marcados). */
  masVendidos: ProductoMetricas[];
  /** Productos activos con menos unidades vendidas (incluye 0 ventas). */
  menosVendidosActivos: ProductoMetricas[];
  /** Top productos por margen % (solo con receta conocida). */
  mejorMargenPct: ProductoMetricas[];
  /** Top productos por margen en $ (solo con receta conocida). */
  mejorMargenPesos: ProductoMetricas[];
  /** Peor margen % (solo con receta conocida). */
  peorMargenPct: ProductoMetricas[];
  /** Peor margen en $ (solo con receta conocida). */
  peorMargenPesos: ProductoMetricas[];
  /** Productos vendidos en el periodo que NO tienen receta → margen desconocido. */
  sinCostoVendidos: ProductoMetricas[];
  /** Total de productos activos en catálogo que tuvieron 0 ventas en el periodo. */
  activosSinVentasCount: number;
}

export interface CoberturaCosteo {
  ventasTotalesCentavos: number;
  ventasConCostoCentavos: number;
  ventasSinCostoCentavos: number;
  porcentajeVentasConCosto: number; // 0..100 (1 decimal)
  productosVendidosTotal: number;
  productosVendidosConReceta: number;
  productosVendidosSinReceta: number;
  nombresProductosSinReceta: string[];
  insumosActivosSinCosto: number;
  nombresInsumosSinCosto: string[];
  productosVendidosConInsumoSinCosto: number;
  ventasConInsumoHuertaCentavos: number;
}

export interface GastosPeriodo {
  compras: {
    totalCentavos: number;
    cantidad: number;
    anteriorCentavos: number;
    anteriorCantidad: number;
    porcentajeCambio: number | null;
    sinDatos: boolean;
    topInsumos: Array<{
      descripcion: string;
      unidad: string;
      cantidad: number;
      totalCentavos: number;
      comprasCount: number;
    }>;
    topCompras: Array<{
      folio: string;
      fechaMx: string;
      proveedor: string;
      totalCentavos: number;
      renglones: number;
    }>;
  };
  nomina: {
    totalCentavos: number;
    pagadoCentavos: number;
    pendienteCentavos: number;
    diasCount: number;
    anteriorCentavos: number;
    anteriorDiasCount: number;
    porcentajeCambio: number | null;
    sinDatos: boolean;
    totalHistoricoDias: number;
    detallePorPersona: Array<{
      nombre: string;
      dias: number;
      totalCentavos: number;
      pendienteCentavos: number;
    }>;
  };
  fijos: {
    totalMensualCentavos: number;
    prorrateadoCentavos: number;
    anteriorProrrateadoCentavos: number;
    diasProrrateo: number;
    itemsActivos: number;
    sinDatos: boolean;
    detalle: Array<{
      id: string;
      descripcion: string;
      categoria: string;
      mensualCentavos: number;
      prorrateadoCentavos: number;
    }>;
  };
  /** Gastos fijos prorrateados + nómina devengada (NO incluye compras ni recetas). */
  gastosOperativosSinInsumosCentavos: number;
  gastosOperativosSinInsumosAnteriorCentavos: number;
}

export interface ResumenUtilidad {
  /**
   * Criterio principal (sin doble conteo):
   *   Ventas con costo conocido − Costo de recetas − Nómina devengada − Gastos fijos prorrateados.
   *   Nota: NO resta Compras porque las compras ya están representadas (en la
   *   parte consumida) por el costo de recetas.
   */
  ventasTotalesCentavos: number;
  ventasConCostoCentavos: number;
  costoRecetasCentavos: number;
  margenBrutoConocidoCentavos: number;
  margenBrutoPct: number | null;
  nominaCentavos: number;
  gastosFijosProrrateadosCentavos: number;
  utilidadOperativaRecetasCentavos: number;
  utilidadOperativaRecetasPct: number | null;
  /** Comparativo contra periodo anterior. */
  anterior: {
    ventasConCostoCentavos: number;
    costoRecetasCentavos: number;
    margenBrutoConocidoCentavos: number;
    margenBrutoPct: number | null;
    utilidadOperativaRecetasCentavos: number;
  };
  /**
   * Vista alternativa de flujo de caja (sin usar recetas):
   *   Cobrado real − Compras del periodo − Nómina devengada − Gastos fijos prorrateados.
   *   Útil como termómetro de liquidez mientras el inventario/recetas llegan al 100%.
   */
  flujoCaja: {
    cobradoRealCentavos: number;
    comprasCentavos: number;
    nominaCentavos: number;
    gastosFijosProrrateadosCentavos: number;
    netoCajaCentavos: number;
    anteriorNetoCajaCentavos: number;
  };
}

export interface AvisoInsumosSinCosto {
  insumosActivosSinCosto: number;
  nombresInsumosSinCosto: string[];
  productosVendidosConInsumoSinCosto: number;
}

export interface DeudorResumen {
  customerId: string;
  nombre: string;
  /** Saldo acumulado = SUM(CustomerLedgerEntry.amount) simple, sin CASE WHEN. En centavos. */
  saldoCentavos: number;
  porcentajeCartera: number;
  porcentajeAcumulado: number;
  ultimoMovimientoMx: string; // YYYY-MM-DD (America/Mexico_City)
  diasDesdeUltimoMovimiento: number;
  algunaVezAbono: boolean;
  abonosCount: number;
  movimientosCount: number;
}

export interface ResumenDeudores {
  fechaCorteMx: string; // YYYY-MM-DD (America/Mexico_City)
  totalCarteraCentavos: number;
  clientesConSaldo: number;
  clientesPara80Pct: number;
  montoClientes80PctCentavos: number;
  porcentajeClientes80Pct: number;
  top10: DeudorResumen[];
}

export type ClaveTipoAlojamiento = "cabana" | "glamping" | "camping-motorvan";

export interface AlojamientoPorTipo {
  clave: ClaveTipoAlojamiento;
  nombre: string;
  noches: number;
  cargos: number;
  montoCentavos: number;
  descuentoCentavos: number;
  porcentajeDelTotal: number;
  anteriorNoches: number;
  anteriorCargos: number;
  anteriorMontoCentavos: number;
  cambioMontoPct: number | null;
}

export interface EstanciaAlojamiento {
  id: string;
  fechaMx: string; // YYYY-MM-DD (America/Mexico_City)
  cliente: string;
  descripcion: string;
  tipoClave: ClaveTipoAlojamiento;
  tipoNombre: string;
  noches: number;
  precioUnitarioCentavos: number;
  descuentoCentavos: number;
  totalCentavos: number;
}

export interface ResumenAlojamiento {
  nochesTotal: number;
  cargosTotal: number;
  montoTotalCentavos: number;
  descuentoTotalCentavos: number;
  anteriorNochesTotal: number;
  anteriorCargosTotal: number;
  anteriorMontoTotalCentavos: number;
  comparativoMonto: ComparativoKpi;
  comparativoNoches: ComparativoKpi;
  bookingsCountHistorico: number;
  porTipo: AlojamientoPorTipo[];
  estancias: EstanciaAlojamiento[];
}

export interface ProductoActividadCatalogo {
  id: string;
  nombre: string;
  slug: string;
  tipo: string;
  tipoEtiqueta: string;
  precioCentavos: number;
  capacidad: string | null;
}

export interface VentaActividadItem {
  id: string;
  fechaMx: string;
  cliente: string;
  descripcion: string;
  tipo: string;
  tipoEtiqueta: string;
  cantidad: number;
  totalCentavos: number;
}

export interface ResumenActividades {
  totalActivasEnCatalogo: number;
  ventasPeriodoCount: number;
  unidadesPeriodo: number;
  montoPeriodoCentavos: number;
  anteriorMontoCentavos: number;
  anteriorVentasCount: number;
  comparativoMonto: ComparativoKpi;
  catalogo: ProductoActividadCatalogo[];
  ventasDetalle: VentaActividadItem[];
}

export interface VentasPorAreaResumen {
  restauranteCentavos: number;
  restauranteOrdenes: number;
  restauranteAnteriorCentavos: number;
  cafeCentavos: number;
  cafeOrdenes: number;
  cafeAnteriorCentavos: number;
  alojamientoCentavos: number;
  alojamientoCargos: number;
  alojamientoNoches: number;
  alojamientoAnteriorCentavos: number;
  actividadesCentavos: number;
  actividadesCargos: number;
  actividadesAnteriorCentavos: number;
  totalHangarCentavos: number;
  totalHangarAnteriorCentavos: number;
  comparativoTotalHangar: ComparativoKpi;
  /** Diferencia = totalHangar - (rest + cafe + aloj + act). Debe ser 0; si no, se explica. */
  diferenciaCuadreCentavos: number;
  motivoDescuadre: string | null;
}

export interface DatosDashboardCorte1 {
  snapshot: EstadoSnapshotProduccion;
  rango: {
    preset: PresetFecha;
    desde: string;
    hasta: string;
    dias: number;
    etiqueta: string;
  };
  rangoAnterior: {
    desde: string;
    hasta: string;
    dias: number;
    etiqueta: string;
    tieneHistoricoCompleto: boolean;
  };
  primerDiaHistorico: string | null;
  kpis: {
    ventasCentavos: ComparativoKpi;
    cobradoRealCentavos: ComparativoKpi & {
      abonosSinOrdenCentavos: number;
      abonosSinOrdenPagos: number;
    };
    margenBrutoCentavos: ComparativoKpi & {
      margenPctActual: number | null;
      margenPctAnterior: number | null;
      coberturaPctActual: number;
    };
    ordenes: ComparativoKpi;
    ticketPromedioCentavos: ComparativoKpi;
    porCobrarCentavos: ComparativoKpi & {
      clientesConSaldoActual: number;
      clientesConSaldoAnterior: number;
    };
  };
  reconciliacionCaja: ReconciliacionCaja;
  coberturaCosteo: CoberturaCosteo;
  utilidad: ResumenUtilidad;
  gastos: GastosPeriodo;
  ventasPorDia: VentaDiaUbicacion[];
  mejoresPeoresDias: ResumenMejoresPeoresDias;
  totalesUbicacion: {
    restauranteCentavos: number;
    restauranteOrdenes: number;
    restauranteAnteriorCentavos: number;
    cafeCentavos: number;
    cafeOrdenes: number;
    cafeAnteriorCentavos: number;
    totalCentavos: number;
    totalOrdenes: number;
  };
  ventasPorCategoria: VentaPorCategoriaReporte[];
  productos: ListasProductos;
  metodosPago: {
    totalCobradoRealCentavos: number;
    totalCobradoRealAnteriorCentavos: number;
    aCuentaCentavos: number;
    aCuentaPagos: number;
    aCuentaAnteriorCentavos: number;
    items: MetodoPagoResumen[];
  };
  ventasPorHora: VentaPorHora[];
  avisoInsumosSinCosto: AvisoInsumosSinCosto;
  ventasPorArea: VentasPorAreaResumen;
  deudores: ResumenDeudores;
  alojamiento: ResumenAlojamiento;
  actividades: ResumenActividades;
}

export type ResultadoDashboardCorte1 =
  | { ok: true; datos: DatosDashboardCorte1 }
  | {
      ok: false;
      codigo:
        | "SIN_CONFIGURACION"
        | "AUTH_FALLIDA"
        | "DESCARGA_FALLIDA"
        | "ARCHIVO_INVALIDO"
        | "ERROR_CONSULTA";
      mensaje: string;
      detalle?: string;
    };

// ─── Utilidades de fecha en America/Mexico_City (UTC-6 fijo) ────────────────

const REGEX_FECHA = /^\d{4}-\d{2}-\d{2}$/;

/** "YYYY-MM-DD" de hoy en America/Mexico_City. */
export function hoyClaveMx(ahora: Date = new Date()): string {
  return diaClaveMx(ahora);
}

/** Valida que una cadena sea una fecha calendario real YYYY-MM-DD. */
export function esFechaValida(valor: string | null | undefined): valor is string {
  if (!valor || !REGEX_FECHA.test(valor)) return false;
  const [y, m, d] = valor.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

/** Suma o resta N días calendario a una clave YYYY-MM-DD sin desfases de zona. */
export function sumarDiasClave(clave: string, deltaDias: number): string {
  const [y, m, d] = clave.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDias));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

/** Diferencia inclusiva en días entre dos claves YYYY-MM-DD (`hasta >= desde`). */
export function diasInclusivos(desde: string, hasta: string): number {
  const [y1, m1, d1] = desde.split("-").map(Number);
  const [y2, m2, d2] = hasta.split("-").map(Number);
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.max(1, Math.round((t2 - t1) / 86_400_000) + 1);
}

/** Inicio (00:00:00.000) y fin (23:59:59.999) de un rango en CDMX (UTC-6). */
export function limitesUtcDeRangoMx(
  desde: string,
  hasta: string
): { inicioUtc: Date; finUtc: Date } {
  return {
    inicioUtc: new Date(`${desde}T00:00:00.000-06:00`),
    finUtc: new Date(`${hasta}T23:59:59.999-06:00`),
  };
}

/** Hora entera (0..23) en America/Mexico_City. */
function horaEnteraMx(fecha: Date): number {
  const str = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    hour12: false,
    timeZone: "America/Mexico_City",
  }).format(fecha);
  const n = Number(str);
  return Number.isFinite(n) ? n % 24 : 0;
}

/** Lunes de la semana calendario (lun–dom) que contiene `clave`. */
function lunesDeSemana(clave: string): string {
  const [y, m, d] = clave.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=dom, 1=lun, ..., 6=sab
  const retroceso = dow === 0 ? 6 : dow - 1;
  return sumarDiasClave(clave, -retroceso);
}

/** Primer día del mes de `clave` (YYYY-MM-01). */
function inicioDeMes(clave: string): string {
  return `${clave.slice(0, 7)}-01`;
}

/** Lista ordenada de todas las claves YYYY-MM-DD desde `desde` hasta `hasta` (inclusive). */
export function listarDiasRango(desde: string, hasta: string): string[] {
  const total = diasInclusivos(desde, hasta);
  const dias: string[] = [];
  for (let i = 0; i < total; i++) {
    dias.push(sumarDiasClave(desde, i));
  }
  return dias;
}

function formatearRangoCorto(desde: string, hasta: string): string {
  const fmt = (clave: string) => {
    const [y, m, d] = clave.split("-").map(Number);
    return new Intl.DateTimeFormat("es-MX", {
      day: "numeric",
      month: "short",
      timeZone: "UTC",
    }).format(new Date(Date.UTC(y, m - 1, d, 12, 0, 0)));
  };
  if (desde === hasta) return fmt(desde);
  const mismoAnio = desde.slice(0, 4) === hasta.slice(0, 4);
  if (mismoAnio) {
    return `${fmt(desde)} – ${fmt(hasta)} ${hasta.slice(0, 4)}`;
  }
  return `${fmt(desde)} ${desde.slice(0, 4)} – ${fmt(hasta)} ${hasta.slice(0, 4)}`;
}

/**
 * Resuelve el rango activo y el rango anterior equivalente (exactamente el mismo
 * número de días inmediatamente antes).
 *
 * Por defecto: `mes` (del día 1 del mes en curso hasta hoy en America/Mexico_City).
 */
export function resolverRangosFechas(params: {
  preset?: string | null;
  desde?: string | null;
  hasta?: string | null;
  ahora?: Date;
}): { actual: RangoFechasMx; anterior: Omit<RangoFechasMx, "preset"> } {
  const hoy = hoyClaveMx(params.ahora ?? new Date());
  const rawPreset = (params.preset ?? "").toLowerCase();

  let preset: PresetFecha = "mes";
  let desde: string;
  let hasta: string;

  if (rawPreset === "hoy") {
    preset = "hoy";
    desde = hoy;
    hasta = hoy;
  } else if (rawPreset === "semana") {
    preset = "semana";
    desde = lunesDeSemana(hoy);
    hasta = hoy;
  } else if (
    rawPreset === "personalizado" &&
    esFechaValida(params.desde) &&
    esFechaValida(params.hasta)
  ) {
    preset = "personalizado";
    if (params.desde <= params.hasta) {
      desde = params.desde;
      hasta = params.hasta;
    } else {
      desde = params.hasta;
      hasta = params.desde;
    }
  } else {
    preset = "mes";
    desde = inicioDeMes(hoy);
    hasta = hoy;
  }

  const dias = diasInclusivos(desde, hasta);
  const { inicioUtc, finUtc } = limitesUtcDeRangoMx(desde, hasta);

  // Periodo anterior equivalente: exactamente el mismo número de días justo antes.
  const prevHasta = sumarDiasClave(desde, -1);
  const prevDesde = sumarDiasClave(prevHasta, -(dias - 1));
  const prevLimites = limitesUtcDeRangoMx(prevDesde, prevHasta);

  const etiquetaActual =
    preset === "hoy"
      ? `Hoy (${formatearRangoCorto(desde, hasta)})`
      : preset === "semana"
        ? `Esta semana (${formatearRangoCorto(desde, hasta)})`
        : preset === "mes"
          ? `Mes en curso (${formatearRangoCorto(desde, hasta)})`
          : formatearRangoCorto(desde, hasta);

  const etiquetaAnterior =
    dias === 1
      ? `Ayer (${formatearRangoCorto(prevDesde, prevHasta)})`
      : formatearRangoCorto(prevDesde, prevHasta);

  return {
    actual: {
      preset,
      desde,
      hasta,
      dias,
      inicioUtc,
      finUtc,
      etiqueta: etiquetaActual,
    },
    anterior: {
      desde: prevDesde,
      hasta: prevHasta,
      dias,
      inicioUtc: prevLimites.inicioUtc,
      finUtc: prevLimites.finUtc,
      etiqueta: etiquetaAnterior,
    },
  };
}

function construirComparativo(actual: number, anterior: number): ComparativoKpi {
  const diferencia = actual - anterior;
  const porcentajeCambio =
    anterior > 0
      ? Math.round(((actual - anterior) / anterior) * 1000) / 10
      : null;
  return { actual, anterior, diferencia, porcentajeCambio };
}

function porcentajeCambioSimple(actual: number, anterior: number): number | null {
  if (anterior <= 0) return null;
  return Math.round(((actual - anterior) / anterior) * 1000) / 10;
}

function redondear1(n: number): number {
  return Math.round(n * 10) / 10;
}

/**
 * Calcula el precio real de cada renglón de una orden en CENTAVOS.
 *
 * Regla del proyecto:
 *   · Renglones CANCELLED no cuentan.
 *   · OrderItem.unitPrice guarda el precio BASE en órdenes WAITER, por lo que el
 *     real es `(unitPrice + suma de Modifier.priceDelta) × quantity`.
 *   · En órdenes MOSTRADOR/ONLINE (`calcularCarrito()`), `unitPrice` ya viene con
 *     los modificadores sumados. Para evitar cobrar doble (y garantizar que la suma
 *     de renglones cuadre al centavo con `Order.total`), si la suma de
 *     `unitPrice × quantity` de la orden ya es igual a `Order.total`, no se vuelve
 *     a sumar `priceDelta`.
 */
export function calcularTotalesRenglonesOrden(orden: {
  total: number;
  orderItems: Array<{
    status: string;
    quantity: number;
    unitPrice: number;
    modifiers: Array<{ priceDelta: number }>;
  }>;
}): Array<{ indice: number; totalCentavos: number; cantidad: number }> {
  const activos = orden.orderItems
    .map((item, indice) => ({ item, indice }))
    .filter(({ item }) => item.status !== "CANCELLED");

  const sumaSoloBase = activos.reduce(
    (acc, { item }) => acc + item.unitPrice * item.quantity,
    0
  );
  const sumaConMods = activos.reduce((acc, { item }) => {
    const deltaMods = item.modifiers.reduce((s, m) => s + m.priceDelta, 0);
    return acc + (item.unitPrice + deltaMods) * item.quantity;
  }, 0);

  const unitPriceYaIncluyeMods =
    sumaSoloBase === orden.total && sumaSoloBase !== sumaConMods;

  return activos.map(({ item, indice }) => {
    const deltaMods = unitPriceYaIncluyeMods
      ? 0
      : item.modifiers.reduce((s, m) => s + m.priceDelta, 0);
    return {
      indice,
      totalCentavos: (item.unitPrice + deltaMods) * item.quantity,
      cantidad: item.quantity,
    };
  });
}

// ─── Cálculo de costo unitario por receta ───────────────────────────────────

interface RecetaCruda {
  yieldQuantity: number;
  recipeItems: Array<{
    ingredientId: string;
    quantity: number;
    ingredient: { cost: number };
  }>;
  parentRecipe: {
    yieldQuantity: number;
    recipeItems: Array<{
      ingredientId: string;
      quantity: number;
      ingredient: { cost: number };
    }>;
  } | null;
}

interface CostoRecetaResuelto {
  tieneReceta: boolean;
  costoUnitarioCentavos: number; // float en centavos antes de multiplicar por quantity
  usaInsumoCero: boolean;
}

function resolverCostoReceta(
  receta: RecetaCruda | null | undefined,
  idsInsumosSinCosto: ReadonlySet<string>
): CostoRecetaResuelto {
  if (!receta || receta.yieldQuantity <= 0) {
    return { tieneReceta: false, costoUnitarioCentavos: 0, usaInsumoCero: false };
  }

  if (receta.recipeItems.length > 0) {
    let costoPorRendimiento = 0;
    let usaInsumoCero = false;
    for (const ri of receta.recipeItems) {
      costoPorRendimiento += ri.quantity * ri.ingredient.cost;
      if (ri.ingredient.cost === 0 || idsInsumosSinCosto.has(ri.ingredientId)) {
        usaInsumoCero = true;
      }
    }
    return {
      tieneReceta: true,
      costoUnitarioCentavos: costoPorRendimiento / receta.yieldQuantity,
      usaInsumoCero,
    };
  }

  if (
    receta.parentRecipe &&
    receta.parentRecipe.yieldQuantity > 0 &&
    receta.parentRecipe.recipeItems.length > 0
  ) {
    let costoPadre = 0;
    let usaInsumoCero = false;
    for (const ri of receta.parentRecipe.recipeItems) {
      costoPadre += ri.quantity * ri.ingredient.cost;
      if (ri.ingredient.cost === 0 || idsInsumosSinCosto.has(ri.ingredientId)) {
        usaInsumoCero = true;
      }
    }
    return {
      tieneReceta: true,
      costoUnitarioCentavos: costoPadre / receta.parentRecipe.yieldQuantity,
      usaInsumoCero,
    };
  }

  return { tieneReceta: false, costoUnitarioCentavos: 0, usaInsumoCero: false };
}

// ─── Auxiliar de consultas ──────────────────────────────────────────────────

async function calcularPorCobrarHasta(
  prisma: PrismaClient,
  corteUtc: Date
): Promise<{ totalCentavos: number; clientesConSaldo: number }> {
  const agrupado = await prisma.customerLedgerEntry.groupBy({
    by: ["customerId"],
    where: {
      createdAt: { lte: corteUtc },
    },
    _sum: { amount: true },
  });

  let totalCentavos = 0;
  let clientesConSaldo = 0;
  for (const fila of agrupado) {
    const saldo = fila._sum.amount ?? 0;
    if (saldo > 0) {
      totalCentavos += saldo;
      clientesConSaldo += 1;
    }
  }
  return { totalCentavos, clientesConSaldo };
}

/**
 * Calcula los deudores reales al corte `corteUtc` sumando `CustomerLedgerEntry.amount`
 * de forma SIMPLE (sin CASE WHEN, porque los pagos ya están en negativo).
 * También verifica por cliente la fecha del último movimiento y si alguna vez abonó
 * (`type === "PAYMENT"`).
 */
async function consultarResumenDeudoresHasta(
  prisma: PrismaClient,
  corteUtc: Date,
  fechaCorteMx: string
): Promise<ResumenDeudores> {
  const movimientos = await prisma.customerLedgerEntry.findMany({
    where: { createdAt: { lte: corteUtc } },
    select: {
      customerId: true,
      amount: true,
      type: true,
      createdAt: true,
      customer: { select: { name: true } },
    },
  });

  const porCliente = new Map<
    string,
    {
      customerId: string;
      nombre: string;
      saldoCentavos: number;
      ultimoMovimientoAt: Date;
      abonosCount: number;
      movimientosCount: number;
    }
  >();

  for (const mov of movimientos) {
    const existente = porCliente.get(mov.customerId);
    if (!existente) {
      porCliente.set(mov.customerId, {
        customerId: mov.customerId,
        nombre: mov.customer.name.replace(/\s+/g, " ").trim(),
        saldoCentavos: mov.amount,
        ultimoMovimientoAt: mov.createdAt,
        abonosCount: mov.type === "PAYMENT" ? 1 : 0,
        movimientosCount: 1,
      });
    } else {
      // Suma simple SIN CASE WHEN: los pagos ya vienen en negativo en la base.
      existente.saldoCentavos += mov.amount;
      existente.movimientosCount += 1;
      if (mov.type === "PAYMENT") {
        existente.abonosCount += 1;
      }
      if (mov.createdAt > existente.ultimoMovimientoAt) {
        existente.ultimoMovimientoAt = mov.createdAt;
      }
    }
  }

  const deudoresActivos = [...porCliente.values()]
    .filter((c) => c.saldoCentavos > 0)
    .sort(
      (a, b) =>
        b.saldoCentavos - a.saldoCentavos ||
        a.nombre.localeCompare(b.nombre, "es")
    );

  const totalCarteraCentavos = deudoresActivos.reduce(
    (s, c) => s + c.saldoCentavos,
    0
  );

  // Calcular cuántos clientes concentran el 80% de la cartera
  let acum80 = 0;
  let clientesPara80Pct = 0;
  for (const d of deudoresActivos) {
    acum80 += d.saldoCentavos;
    clientesPara80Pct += 1;
    if (totalCarteraCentavos > 0 && acum80 / totalCarteraCentavos >= 0.8) {
      break;
    }
  }
  const porcentajeClientes80Pct =
    totalCarteraCentavos > 0
      ? redondear1((acum80 / totalCarteraCentavos) * 100)
      : 0;

  let saldoAcumulado = 0;
  const top10: DeudorResumen[] = deudoresActivos.slice(0, 10).map((d) => {
    saldoAcumulado += d.saldoCentavos;
    const ultimoMovimientoMx = diaClaveMx(d.ultimoMovimientoAt);
    const diasDesdeUltimoMovimiento = Math.max(
      0,
      diasInclusivos(ultimoMovimientoMx, fechaCorteMx) - 1
    );
    return {
      customerId: d.customerId,
      nombre: d.nombre,
      saldoCentavos: d.saldoCentavos,
      porcentajeCartera:
        totalCarteraCentavos > 0
          ? redondear1((d.saldoCentavos / totalCarteraCentavos) * 100)
          : 0,
      porcentajeAcumulado:
        totalCarteraCentavos > 0
          ? redondear1((saldoAcumulado / totalCarteraCentavos) * 100)
          : 0,
      ultimoMovimientoMx,
      diasDesdeUltimoMovimiento,
      algunaVezAbono: d.abonosCount > 0,
      abonosCount: d.abonosCount,
      movimientosCount: d.movimientosCount,
    };
  });

  return {
    fechaCorteMx,
    totalCarteraCentavos,
    clientesConSaldo: deudoresActivos.length,
    clientesPara80Pct,
    montoClientes80PctCentavos: acum80,
    porcentajeClientes80Pct,
    top10,
  };
}

// ─── Clasificación de servicios (Alojamiento vs Actividades) ────────────────

const TIPOS_ITEM_ACTIVIDADES = ["parapente", "aladelta", "moto", "bici", "hike", "fogata"] as const;
const SET_TIPOS_ACTIVIDADES = new Set<string>(TIPOS_ITEM_ACTIVIDADES);

const ETIQUETA_TIPO_ALOJAMIENTO: Record<ClaveTipoAlojamiento, string> = {
  cabana: "Cabañas",
  glamping: "Glamping",
  "camping-motorvan": "Camping / Motorvan",
};

const ETIQUETA_TIPO_ACTIVIDAD: Record<string, string> = {
  parapente: "Parapente",
  aladelta: "Ala delta",
  moto: "Motos enduro",
  bici: "Bicicletas MTB",
  hike: "Hike guiado",
  fogata: "Fogata",
};

function clasificarTipoAlojamiento(item: {
  type: string;
  slug: string;
}): ClaveTipoAlojamiento | null {
  if (item.slug === "camping-motorvan" || item.type === "camping-motorvan") {
    return "camping-motorvan";
  }
  if (item.type === "cabana") return "cabana";
  if (item.type === "glamping") return "glamping";
  return null;
}

async function consultarServiciosPeriodo(
  prisma: PrismaClient,
  inicioUtc: Date,
  finUtc: Date
) {
  return prisma.servicioCuenta.findMany({
    where: {
      createdAt: { gte: inicioUtc, lte: finUtc },
    },
    select: {
      id: true,
      descripcion: true,
      cantidad: true,
      precioUnitario: true,
      descuentoMonto: true,
      total: true,
      createdAt: true,
      item: {
        select: {
          id: true,
          name: true,
          slug: true,
          type: true,
        },
      },
      customer: {
        select: { name: true },
      },
      serviceSession: {
        select: {
          label: true,
          customer: { select: { name: true } },
        },
      },
    },
    orderBy: { createdAt: "desc" },
  });
}

const SELECT_ORDEN_PERIODO = {
  id: true,
  total: true,
  createdAt: true,
  ubicacion: { select: { clave: true } },
  payments: {
    where: { status: "COMPLETED" },
    select: { amount: true, method: true },
  },
  orderItems: {
    // NO filtrar con `where: { status: { not: "CANCELLED" } }` dentro del
    // select anidado: en Prisma 7 + SQLite, un filtro `not` dentro de una
    // relación 1:N desactiva el chunking interno del `IN (...)` y revienta el
    // límite de 999 parámetros de SQLite cuando el periodo supera ~997 órdenes.
    // Los renglones CANCELLED se filtran en memoria al devolver la consulta.
    select: {
      status: true,
      quantity: true,
      unitPrice: true,
      menuItemId: true,
      menuItem: {
        select: {
          name: true,
          isActive: true,
          basePrice: true,
          category: { select: { name: true } },
        },
      },
      modifiers: {
        select: {
          priceDelta: true,
          modifier: {
            select: {
              deductsInventory: true,
              inventoryIngredientId: true,
              inventoryQuantity: true,
              inventoryIngredient: { select: { cost: true } },
            },
          },
        },
      },
    },
  },
} as const;

type OrdenPeriodo = Awaited<
  ReturnType<typeof consultarOrdenesPeriodo>
>[number];

async function consultarOrdenesPeriodo(
  prisma: PrismaClient,
  inicioUtc: Date,
  finUtc: Date
) {
  const ordenes = await prisma.order.findMany({
    where: {
      status: { notIn: [...ESTADOS_ORDEN_EXCLUIDOS] },
      createdAt: { gte: inicioUtc, lte: finUtc },
    },
    select: SELECT_ORDEN_PERIODO,
    orderBy: { createdAt: "asc" },
  });

  // Excluir renglones CANCELLED en memoria (equivalente exacto al where
  // anterior, pero sin romper el chunking de SQLite en Prisma 7).
  return ordenes.map((orden) => ({
    ...orden,
    orderItems: orden.orderItems.filter((oi) => oi.status !== "CANCELLED"),
  }));
}

/**
 * Consulta las recetas (con sus ingredientes y receta padre) SOLO para los
 * `menuItemId` distintos presentes en las órdenes del período (< 100 items).
 * Se resuelve aparte de `consultarOrdenesPeriodo` para evitar anidar 8 niveles
 * de relaciones sobre miles de renglones y rebasar el límite de parámetros de
 * SQLite.
 */
async function consultarRecetasPorItems(
  prisma: PrismaClient,
  menuItemIds: string[]
): Promise<Map<string, RecetaCruda>> {
  const mapa = new Map<string, RecetaCruda>();
  const idsUnicos = [...new Set(menuItemIds)];
  if (idsUnicos.length === 0) return mapa;

  const CHUNK_SIZE = 400;
  for (let i = 0; i < idsUnicos.length; i += CHUNK_SIZE) {
    const chunk = idsUnicos.slice(i, i + CHUNK_SIZE);
    const recetas = await prisma.recipe.findMany({
      where: { menuItemId: { in: chunk } },
      select: {
        menuItemId: true,
        yieldQuantity: true,
        recipeItems: {
          select: {
            ingredientId: true,
            quantity: true,
            ingredient: { select: { cost: true } },
          },
        },
        parentRecipe: {
          select: {
            yieldQuantity: true,
            recipeItems: {
              select: {
                ingredientId: true,
                quantity: true,
                ingredient: { select: { cost: true } },
              },
            },
          },
        },
      },
    });

    for (const r of recetas) {
      if (!r.menuItemId) continue;
      mapa.set(r.menuItemId, {
        yieldQuantity: r.yieldQuantity,
        recipeItems: r.recipeItems,
        parentRecipe: r.parentRecipe,
      });
    }
  }

  return mapa;
}

async function consultarPagosPeriodo(
  prisma: PrismaClient,
  inicioUtc: Date,
  finUtc: Date
) {
  return prisma.payment.findMany({
    where: {
      status: "COMPLETED",
      OR: [
        { paidAt: { gte: inicioUtc, lte: finUtc } },
        { paidAt: null, createdAt: { gte: inicioUtc, lte: finUtc } },
      ],
    },
    select: {
      id: true,
      orderId: true,
      amount: true,
      method: true,
      note: true,
      paidAt: true,
      createdAt: true,
      customer: { select: { name: true } },
      order: { select: { createdAt: true } },
    },
    orderBy: { paidAt: "desc" },
  });
}

interface AcumuladoCategoria {
  clave: ClaveCategoriaReporte;
  nombre: string;
  orden: number;
  unidades: number;
  ventasCentavos: number;
  ventasConCostoCentavos: number;
  costoCentavosFloat: number;
  unidadesSinCosto: number;
  ventasSinCostoCentavos: number;
}

interface AcumuladoProducto {
  menuItemId: string;
  nombre: string;
  categoriaCarta: string;
  categoriaReporte: string;
  activo: boolean;
  precioBaseCentavos: number;
  unidades: number;
  ingresoCentavos: number;
  costoCentavosFloat: number;
  tieneReceta: boolean;
  usaInsumoHuertaCero: boolean;
}

interface AgregacionOrdenes {
  ventasTotalesCentavos: number;
  numOrdenes: number;
  ventasConCostoCentavos: number;
  ventasSinCostoCentavos: number;
  costoRecetasCentavosFloat: number;
  ventasConInsumoHuertaCentavos: number;
  restauranteCentavos: number;
  restauranteOrdenes: number;
  cafeCentavos: number;
  cafeOrdenes: number;
  mapaCategorias: Map<ClaveCategoriaReporte, AcumuladoCategoria>;
  mapaProductos: Map<string, AcumuladoProducto>;
  porHora: Array<{ ventasCentavos: number; ordenes: number }>;
  productosConInsumoSinCosto: Set<string>;
}

function agregarOrdenes(
  ordenes: OrdenPeriodo[],
  mapaRecetas: ReadonlyMap<string, RecetaCruda>,
  idsInsumosSinCosto: ReadonlySet<string>
): AgregacionOrdenes {
  const mapaCategorias = new Map<ClaveCategoriaReporte, AcumuladoCategoria>();
  for (const def of CATEGORIAS_REPORTE) {
    mapaCategorias.set(def.clave, {
      clave: def.clave,
      nombre: def.nombre,
      orden: def.orden,
      unidades: 0,
      ventasCentavos: 0,
      ventasConCostoCentavos: 0,
      costoCentavosFloat: 0,
      unidadesSinCosto: 0,
      ventasSinCostoCentavos: 0,
    });
  }

  const mapaProductos = new Map<string, AcumuladoProducto>();
  const porHora = Array.from({ length: 24 }, () => ({
    ventasCentavos: 0,
    ordenes: 0,
  }));
  const productosConInsumoSinCosto = new Set<string>();

  let ventasTotalesCentavos = 0;
  let ventasConCostoCentavos = 0;
  let ventasSinCostoCentavos = 0;
  let costoRecetasCentavosFloat = 0;
  let ventasConInsumoHuertaCentavos = 0;
  let restauranteCentavos = 0;
  let restauranteOrdenes = 0;
  let cafeCentavos = 0;
  let cafeOrdenes = 0;

  for (const orden of ordenes) {
    ventasTotalesCentavos += orden.total;
    const esCafe = orden.ubicacion?.clave === "cafe";
    if (esCafe) {
      cafeCentavos += orden.total;
      cafeOrdenes += 1;
    } else {
      restauranteCentavos += orden.total;
      restauranteOrdenes += 1;
    }

    const hr = horaEnteraMx(orden.createdAt);
    porHora[hr].ventasCentavos += orden.total;
    porHora[hr].ordenes += 1;

    const renglonesCalculados = calcularTotalesRenglonesOrden(orden);
    for (const r of renglonesCalculados) {
      const oi = orden.orderItems[r.indice];
      const catCarta = oi.menuItem.category?.name ?? "Sin categoría";
      const catReporte = resolverCategoriaReporte(catCarta);

      let catEntry = mapaCategorias.get(catReporte.clave);
      if (!catEntry) {
        catEntry = {
          clave: catReporte.clave,
          nombre: catReporte.nombre,
          orden: catReporte.orden,
          unidades: 0,
          ventasCentavos: 0,
          ventasConCostoCentavos: 0,
          costoCentavosFloat: 0,
          unidadesSinCosto: 0,
          ventasSinCostoCentavos: 0,
        };
        mapaCategorias.set(catReporte.clave, catEntry);
      }

      const recetaInfo = resolverCostoReceta(
        mapaRecetas.get(oi.menuItemId),
        idsInsumosSinCosto
      );

      let costoModsUnitFloat = 0;
      let modUsaCero = false;
      for (const m of oi.modifiers) {
        if (
          m.modifier.deductsInventory &&
          m.modifier.inventoryIngredientId &&
          m.modifier.inventoryQuantity > 0
        ) {
          const costoIng = m.modifier.inventoryIngredient?.cost ?? 0;
          costoModsUnitFloat += m.modifier.inventoryQuantity * costoIng;
          if (
            costoIng === 0 ||
            idsInsumosSinCosto.has(m.modifier.inventoryIngredientId)
          ) {
            modUsaCero = true;
          }
        }
      }

      const usaInsumoCero = recetaInfo.usaInsumoCero || modUsaCero;
      if (usaInsumoCero) {
        productosConInsumoSinCosto.add(oi.menuItemId);
        ventasConInsumoHuertaCentavos += r.totalCentavos;
      }

      const costoRenglonFloat = recetaInfo.tieneReceta
        ? (recetaInfo.costoUnitarioCentavos + costoModsUnitFloat) * r.cantidad
        : 0;

      catEntry.unidades += r.cantidad;
      catEntry.ventasCentavos += r.totalCentavos;
      if (recetaInfo.tieneReceta) {
        catEntry.ventasConCostoCentavos += r.totalCentavos;
        catEntry.costoCentavosFloat += costoRenglonFloat;
        ventasConCostoCentavos += r.totalCentavos;
        costoRecetasCentavosFloat += costoRenglonFloat;
      } else {
        catEntry.unidadesSinCosto += r.cantidad;
        catEntry.ventasSinCostoCentavos += r.totalCentavos;
        ventasSinCostoCentavos += r.totalCentavos;
      }

      let prodEntry = mapaProductos.get(oi.menuItemId);
      if (!prodEntry) {
        prodEntry = {
          menuItemId: oi.menuItemId,
          nombre: oi.menuItem.name,
          categoriaCarta: catCarta,
          categoriaReporte: catReporte.nombre,
          activo: oi.menuItem.isActive,
          precioBaseCentavos: oi.menuItem.basePrice,
          unidades: 0,
          ingresoCentavos: 0,
          costoCentavosFloat: 0,
          tieneReceta: recetaInfo.tieneReceta,
          usaInsumoHuertaCero: usaInsumoCero,
        };
        mapaProductos.set(oi.menuItemId, prodEntry);
      }
      prodEntry.unidades += r.cantidad;
      prodEntry.ingresoCentavos += r.totalCentavos;
      if (recetaInfo.tieneReceta) {
        prodEntry.costoCentavosFloat += costoRenglonFloat;
      }
      if (usaInsumoCero) {
        prodEntry.usaInsumoHuertaCero = true;
      }
    }
  }

  return {
    ventasTotalesCentavos,
    numOrdenes: ordenes.length,
    ventasConCostoCentavos,
    ventasSinCostoCentavos,
    costoRecetasCentavosFloat,
    ventasConInsumoHuertaCentavos,
    restauranteCentavos,
    restauranteOrdenes,
    cafeCentavos,
    cafeOrdenes,
    mapaCategorias,
    mapaProductos,
    porHora,
    productosConInsumoSinCosto,
  };
}

function normalizarMetodoPago(
  metodo: string
): "CASH" | "CARD" | "TRANSFER" | "MP" | "OTRO" {
  switch (metodo) {
    case "CASH":
      return "CASH";
    case "CARD":
      return "CARD";
    case "TRANSFER":
      return "TRANSFER";
    case "MP":
      return "MP";
    default:
      return "OTRO";
  }
}

const ETIQUETA_METODO_PAGO: Record<
  "CASH" | "CARD" | "TRANSFER" | "MP" | "OTRO",
  string
> = {
  CASH: "Efectivo",
  CARD: "Tarjeta",
  TRANSFER: "Transferencia",
  MP: "MercadoPago",
  OTRO: "Otro",
};

/**
 * Ejecuta todas las consultas del Dashboard financiero completo sobre un
 * PrismaClient en SOLO LECTURA.
 * Exportada aparte para poder probarla directamente en scripts de verificación.
 */
export async function consultarDashboardCorte1(
  prisma: PrismaClient,
  snapshot: EstadoSnapshotProduccion,
  params: {
    preset?: string | null;
    desde?: string | null;
    hasta?: string | null;
    ahora?: Date;
  }
): Promise<DatosDashboardCorte1> {
  const { actual, anterior } = resolverRangosFechas(params);

  const [
    ordenesActuales,
    ordenesAnteriores,
    pagosActuales,
    pagosAnteriores,
    porCobrarActual,
    porCobrarAnterior,
    primeraOrden,
    insumosSinCosto,
    catalogoActivo,
    comprasActuales,
    comprasAnteriores,
    nominaActual,
    nominaAnterior,
    totalHistoricoNomina,
    gastosFijosActivos,
    deudores,
    serviciosActuales,
    serviciosAnteriores,
    catalogoActividadesCrudo,
    bookingsCountHistorico,
  ] = await Promise.all([
    consultarOrdenesPeriodo(prisma, actual.inicioUtc, actual.finUtc),
    consultarOrdenesPeriodo(prisma, anterior.inicioUtc, anterior.finUtc),
    consultarPagosPeriodo(prisma, actual.inicioUtc, actual.finUtc),
    consultarPagosPeriodo(prisma, anterior.inicioUtc, anterior.finUtc),
    calcularPorCobrarHasta(prisma, actual.finUtc),
    calcularPorCobrarHasta(prisma, anterior.finUtc),
    prisma.order.findFirst({
      where: { status: { notIn: [...ESTADOS_ORDEN_EXCLUIDOS] } },
      orderBy: { createdAt: "asc" },
      select: { createdAt: true },
    }),
    prisma.ingredient.findMany({
      where: { isActive: true, cost: 0 },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.menuItem.findMany({
      where: { isActive: true },
      select: {
        id: true,
        name: true,
        basePrice: true,
        category: { select: { name: true } },
        recipe: {
          select: {
            yieldQuantity: true,
            recipeItems: {
              select: {
                ingredientId: true,
                quantity: true,
                ingredient: { select: { cost: true } },
              },
            },
            parentRecipe: {
              select: {
                yieldQuantity: true,
                recipeItems: {
                  select: {
                    ingredientId: true,
                    quantity: true,
                    ingredient: { select: { cost: true } },
                  },
                },
              },
            },
          },
        },
      },
      orderBy: { name: "asc" },
    }),
    prisma.compra.findMany({
      where: { fecha: { gte: actual.inicioUtc, lte: actual.finUtc } },
      select: {
        id: true,
        folio: true,
        fecha: true,
        total: true,
        proveedorNombre: true,
        proveedor: { select: { nombre: true } },
        renglones: {
          select: {
            ingredientId: true,
            descripcion: true,
            cantidad: true,
            unidad: true,
            total: true,
          },
        },
      },
      orderBy: { total: "desc" },
    }),
    prisma.compra.aggregate({
      where: { fecha: { gte: anterior.inicioUtc, lte: anterior.finUtc } },
      _sum: { total: true },
      _count: { _all: true },
    }),
    prisma.diaTrabajado.findMany({
      where: { fecha: { gte: actual.desde, lte: actual.hasta } },
      select: {
        monto: true,
        pagoId: true,
        staff: { select: { id: true, name: true } },
      },
    }),
    prisma.diaTrabajado.aggregate({
      where: { fecha: { gte: anterior.desde, lte: anterior.hasta } },
      _sum: { monto: true },
      _count: { _all: true },
    }),
    prisma.diaTrabajado.count(),
    prisma.fixedExpense.findMany({
      where: { isActive: true },
      select: {
        id: true,
        description: true,
        amount: true,
        category: true,
      },
      orderBy: { amount: "desc" },
    }),
    consultarResumenDeudoresHasta(prisma, actual.finUtc, actual.hasta),
    consultarServiciosPeriodo(prisma, actual.inicioUtc, actual.finUtc),
    consultarServiciosPeriodo(prisma, anterior.inicioUtc, anterior.finUtc),
    prisma.item.findMany({
      where: {
        active: true,
        type: { in: [...TIPOS_ITEM_ACTIVIDADES] },
      },
      select: {
        id: true,
        name: true,
        slug: true,
        type: true,
        price: true,
        capacity: true,
      },
      orderBy: [{ type: "asc" }, { price: "asc" }, { name: "asc" }],
    }),
    prisma.booking.count(),
  ]);

  const idsInsumosSinCosto = new Set(insumosSinCosto.map((i) => i.id));

  // Resolver recetas aparte solo para los menuItemId distintos vendidos en
  // ambos períodos (normalmente < 100 items) y combinarlas en memoria.
  const menuItemIdsVendidos = new Set<string>();
  for (const o of ordenesActuales) {
    for (const oi of o.orderItems) {
      menuItemIdsVendidos.add(oi.menuItemId);
    }
  }
  for (const o of ordenesAnteriores) {
    for (const oi of o.orderItems) {
      menuItemIdsVendidos.add(oi.menuItemId);
    }
  }
  const mapaRecetas = await consultarRecetasPorItems(prisma, [
    ...menuItemIdsVendidos,
  ]);

  // ── 1) Agregación de órdenes (actual y anterior) ────────────────────────
  const aggAct = agregarOrdenes(ordenesActuales, mapaRecetas, idsInsumosSinCosto);
  const aggAnt = agregarOrdenes(ordenesAnteriores, mapaRecetas, idsInsumosSinCosto);

  const ventasActuales = aggAct.ventasTotalesCentavos;
  const numOrdenesActuales = aggAct.numOrdenes;
  const ticketActual =
    numOrdenesActuales > 0 ? Math.round(ventasActuales / numOrdenesActuales) : 0;

  const ventasAnteriores = aggAnt.ventasTotalesCentavos;
  const numOrdenesAnteriores = aggAnt.numOrdenes;
  const ticketAnterior =
    numOrdenesAnteriores > 0
      ? Math.round(ventasAnteriores / numOrdenesAnteriores)
      : 0;

  // ── 2) Pagos reales vs a cuenta (reconciliación de caja) ────────────────
  let cobradoRealActual = 0;
  let cobradoRealPagos = 0;
  let cobradoConOrdenCentavos = 0;
  let cobradoConOrdenPagos = 0;
  let cobradoOrdenesAnterioresCentavos = 0;
  let cobradoOrdenesAnterioresPagos = 0;
  let abonosSinOrdenCentavos = 0;
  let abonosSinOrdenPagos = 0;
  let aCuentaActual = 0;
  let aCuentaPagos = 0;

  const detalleAbonosSinOrden: ReconciliacionCaja["detalleAbonosSinOrden"] = [];
  const mapaMetodosAct = new Map<
    "CASH" | "CARD" | "TRANSFER" | "MP" | "OTRO",
    { montoCentavos: number; pagos: number }
  >();

  for (const p of pagosActuales) {
    if (p.method === "ON_ACCOUNT") {
      aCuentaActual += p.amount;
      aCuentaPagos += 1;
      continue;
    }

    cobradoRealActual += p.amount;
    cobradoRealPagos += 1;

    const claveMetodo = normalizarMetodoPago(p.method);
    const prevM = mapaMetodosAct.get(claveMetodo) ?? {
      montoCentavos: 0,
      pagos: 0,
    };
    prevM.montoCentavos += p.amount;
    prevM.pagos += 1;
    mapaMetodosAct.set(claveMetodo, prevM);

    if (p.orderId === null) {
      abonosSinOrdenCentavos += p.amount;
      abonosSinOrdenPagos += 1;
      detalleAbonosSinOrden.push({
        id: p.id,
        fechaMx: diaClaveMx(p.paidAt ?? p.createdAt),
        cliente: p.customer?.name ?? "Cliente sin nombre",
        metodo: ETIQUETA_METODO_PAGO[claveMetodo],
        montoCentavos: p.amount,
        nota: p.note ?? null,
      });
    } else {
      cobradoConOrdenCentavos += p.amount;
      cobradoConOrdenPagos += 1;
      if (p.order && p.order.createdAt < actual.inicioUtc) {
        cobradoOrdenesAnterioresCentavos += p.amount;
        cobradoOrdenesAnterioresPagos += 1;
      }
    }
  }

  detalleAbonosSinOrden.sort((a, b) => b.montoCentavos - a.montoCentavos);

  let cobradoRealAnterior = 0;
  let aCuentaAnterior = 0;
  const mapaMetodosAnt = new Map<
    "CASH" | "CARD" | "TRANSFER" | "MP" | "OTRO",
    { montoCentavos: number; pagos: number }
  >();
  for (const p of pagosAnteriores) {
    if (p.method === "ON_ACCOUNT") {
      aCuentaAnterior += p.amount;
      continue;
    }
    cobradoRealAnterior += p.amount;
    const claveMetodo = normalizarMetodoPago(p.method);
    const prevM = mapaMetodosAnt.get(claveMetodo) ?? {
      montoCentavos: 0,
      pagos: 0,
    };
    prevM.montoCentavos += p.amount;
    prevM.pagos += 1;
    mapaMetodosAnt.set(claveMetodo, prevM);
  }

  // Órdenes del periodo sin pago registrado y órdenes con pagos duplicados
  let ordenesSinPagoCentavos = 0;
  let ordenesSinPagoCount = 0;
  let excedentePagosDuplicadosCentavos = 0;
  let ordenesConPagoDuplicado = 0;

  for (const o of ordenesActuales) {
    if (o.payments.length === 0) {
      ordenesSinPagoCentavos += o.total;
      ordenesSinPagoCount += 1;
    } else {
      const sumaPagosOrden = o.payments.reduce((s, p) => s + p.amount, 0);
      if (sumaPagosOrden > o.total) {
        excedentePagosDuplicadosCentavos += sumaPagosOrden - o.total;
        ordenesConPagoDuplicado += 1;
      }
    }
  }

  const reconciliacionCaja: ReconciliacionCaja = {
    ventasCentavos: ventasActuales,
    cobradoRealCentavos: cobradoRealActual,
    cobradoRealPagos,
    cobradoConOrdenCentavos,
    cobradoConOrdenPagos,
    cobradoOrdenesAnterioresCentavos,
    cobradoOrdenesAnterioresPagos,
    abonosSinOrdenCentavos,
    abonosSinOrdenPagos,
    aCuentaCentavos: aCuentaActual,
    aCuentaPagos,
    ordenesSinPagoCentavos,
    ordenesSinPagoCount,
    excedentePagosDuplicadosCentavos,
    ordenesConPagoDuplicado,
    diferenciaCobradoVsVentasCentavos: cobradoRealActual - ventasActuales,
    totalPagosIncluyendoACuentaCentavos: cobradoRealActual + aCuentaActual,
    detalleAbonosSinOrden,
  };

  // ── 3) Ventas por día por ubicación + mejores y peores días ─────────────
  const diasDelRango = listarDiasRango(actual.desde, actual.hasta);
  const mapaDias = new Map<string, VentaDiaUbicacion>();
  for (const fecha of diasDelRango) {
    mapaDias.set(fecha, {
      fecha,
      restauranteCentavos: 0,
      restauranteOrdenes: 0,
      cafeCentavos: 0,
      cafeOrdenes: 0,
      totalCentavos: 0,
      totalOrdenes: 0,
      ticketPromedioCentavos: 0,
    });
  }

  for (const orden of ordenesActuales) {
    const claveDia = diaClaveMx(orden.createdAt);
    const filaDia = mapaDias.get(claveDia);
    if (!filaDia) continue;
    const esCafe = orden.ubicacion?.clave === "cafe";
    if (esCafe) {
      filaDia.cafeCentavos += orden.total;
      filaDia.cafeOrdenes += 1;
    } else {
      filaDia.restauranteCentavos += orden.total;
      filaDia.restauranteOrdenes += 1;
    }
    filaDia.totalCentavos += orden.total;
    filaDia.totalOrdenes += 1;
  }

  const ventasPorDia = [...mapaDias.values()].map((d) => ({
    ...d,
    ticketPromedioCentavos:
      d.totalOrdenes > 0 ? Math.round(d.totalCentavos / d.totalOrdenes) : 0,
  }));

  const diasConOperacion = ventasPorDia.filter((d) => d.totalCentavos > 0);
  const diasSinVenta = ventasPorDia.length - diasConOperacion.length;
  const promedioPorDiaConVentaCentavos =
    diasConOperacion.length > 0
      ? Math.round(ventasActuales / diasConOperacion.length)
      : 0;

  const ordenadosDesc = [...diasConOperacion].sort(
    (a, b) => b.totalCentavos - a.totalCentavos || a.fecha.localeCompare(b.fecha)
  );
  const ordenadosAsc = [...diasConOperacion].sort(
    (a, b) => a.totalCentavos - b.totalCentavos || a.fecha.localeCompare(b.fecha)
  );

  const mejoresPeoresDias: ResumenMejoresPeoresDias = {
    diasConVenta: diasConOperacion.length,
    diasSinVenta,
    promedioPorDiaConVentaCentavos,
    mejores: ordenadosDesc.slice(0, 3).map((d) => ({
      fecha: d.fecha,
      totalCentavos: d.totalCentavos,
      ordenes: d.totalOrdenes,
      ticketPromedioCentavos: d.ticketPromedioCentavos,
    })),
    peores: ordenadosAsc.slice(0, 3).map((d) => ({
      fecha: d.fecha,
      totalCentavos: d.totalCentavos,
      ordenes: d.totalOrdenes,
      ticketPromedioCentavos: d.ticketPromedioCentavos,
    })),
  };

  // ── 4) Ventas y márgenes por categoría de reporte ───────────────────────
  const totalCategoriasCentavos = [...aggAct.mapaCategorias.values()].reduce(
    (s, c) => s + c.ventasCentavos,
    0
  );

  const ventasPorCategoria: VentaPorCategoriaReporte[] = [
    ...aggAct.mapaCategorias.values(),
  ]
    .filter(
      (c) => c.clave !== CATEGORIA_REPORTE_OTROS.clave || c.ventasCentavos > 0
    )
    .map((c) => {
      const costoCentavos = Math.round(c.costoCentavosFloat);
      const margenCentavos = c.ventasConCostoCentavos - costoCentavos;
      const margenPct =
        c.ventasConCostoCentavos > 0
          ? redondear1((margenCentavos / c.ventasConCostoCentavos) * 100)
          : null;
      const coberturaPct =
        c.ventasCentavos > 0
          ? redondear1((c.ventasConCostoCentavos / c.ventasCentavos) * 100)
          : 100;

      const prevCat = aggAnt.mapaCategorias.get(c.clave);
      const ventasAnteriorCentavos = prevCat?.ventasCentavos ?? 0;
      const costoAnteriorCentavos = Math.round(prevCat?.costoCentavosFloat ?? 0);
      const ventasConCostoAnterior = prevCat?.ventasConCostoCentavos ?? 0;
      const margenAnteriorCentavos =
        ventasConCostoAnterior - costoAnteriorCentavos;
      const margenAnteriorPct =
        ventasConCostoAnterior > 0
          ? redondear1((margenAnteriorCentavos / ventasConCostoAnterior) * 100)
          : null;

      return {
        clave: c.clave,
        nombre: c.nombre,
        orden: c.orden,
        unidades: c.unidades,
        ventasCentavos: c.ventasCentavos,
        ventasConCostoCentavos: c.ventasConCostoCentavos,
        costoCentavos,
        margenCentavos,
        margenPct,
        coberturaPct,
        unidadesSinCosto: c.unidadesSinCosto,
        ventasSinCostoCentavos: c.ventasSinCostoCentavos,
        porcentajeDelTotal:
          totalCategoriasCentavos > 0
            ? redondear1((c.ventasCentavos / totalCategoriasCentavos) * 100)
            : 0,
        ventasAnteriorCentavos,
        margenAnteriorCentavos,
        margenAnteriorPct,
        cambioVentasPct: porcentajeCambioSimple(
          c.ventasCentavos,
          ventasAnteriorCentavos
        ),
        cambioMargenPuntos:
          margenPct !== null && margenAnteriorPct !== null
            ? redondear1(margenPct - margenAnteriorPct)
            : null,
      };
    })
    .sort((a, b) => b.ventasCentavos - a.ventasCentavos || a.orden - b.orden);

  // ── 5) Productos: 4 listas + sin costo ──────────────────────────────────
  const todosVendidos: ProductoMetricas[] = [
    ...aggAct.mapaProductos.values(),
  ].map((p) => {
    const prev = aggAnt.mapaProductos.get(p.menuItemId);
    const costo = p.tieneReceta ? Math.round(p.costoCentavosFloat) : null;
    const margen = costo !== null ? p.ingresoCentavos - costo : null;
    const margenPct =
      margen !== null && p.ingresoCentavos > 0
        ? redondear1((margen / p.ingresoCentavos) * 100)
        : null;
    return {
      menuItemId: p.menuItemId,
      nombre: p.nombre,
      categoriaCarta: p.categoriaCarta,
      categoriaReporte: p.categoriaReporte,
      activo: p.activo,
      unidades: p.unidades,
      ingresoCentavos: p.ingresoCentavos,
      costoCentavos: costo,
      margenCentavos: margen,
      margenPct,
      tieneReceta: p.tieneReceta,
      usaInsumoHuertaCero: p.usaInsumoHuertaCero,
      precioBaseCentavos: p.precioBaseCentavos,
      unidadesAnterior: prev?.unidades ?? 0,
      ingresoAnteriorCentavos: prev?.ingresoCentavos ?? 0,
      cambioIngresoPct: porcentajeCambioSimple(
        p.ingresoCentavos,
        prev?.ingresoCentavos ?? 0
      ),
    };
  });

  // Incluir productos activos que tuvieron 0 ventas en el periodo para "Menos vendidos"
  const vendidosSet = new Set(todosVendidos.map((p) => p.menuItemId));
  const activosConCeroVentas: ProductoMetricas[] = [];
  for (const item of catalogoActivo) {
    if (vendidosSet.has(item.id)) continue;
    const catCarta = item.category?.name ?? "Sin categoría";
    const catReporte = resolverCategoriaReporte(catCarta);
    const recInfo = resolverCostoReceta(item.recipe, idsInsumosSinCosto);
    const prev = aggAnt.mapaProductos.get(item.id);
    activosConCeroVentas.push({
      menuItemId: item.id,
      nombre: item.name,
      categoriaCarta: catCarta,
      categoriaReporte: catReporte.nombre,
      activo: true,
      unidades: 0,
      ingresoCentavos: 0,
      costoCentavos: recInfo.tieneReceta ? 0 : null,
      margenCentavos: recInfo.tieneReceta ? 0 : null,
      margenPct: null,
      tieneReceta: recInfo.tieneReceta,
      usaInsumoHuertaCero: recInfo.usaInsumoCero,
      precioBaseCentavos: item.basePrice,
      unidadesAnterior: prev?.unidades ?? 0,
      ingresoAnteriorCentavos: prev?.ingresoCentavos ?? 0,
      cambioIngresoPct: prev && prev.ingresoCentavos > 0 ? -100 : null,
    });
  }

  const conCostoVendidos = todosVendidos.filter(
    (p) => p.tieneReceta && p.margenPct !== null && p.margenCentavos !== null
  );
  const sinCostoVendidos = todosVendidos
    .filter((p) => !p.tieneReceta)
    .sort((a, b) => b.ingresoCentavos - a.ingresoCentavos || b.unidades - a.unidades);

  const masVendidos = [...todosVendidos]
    .sort((a, b) => b.unidades - a.unidades || b.ingresoCentavos - a.ingresoCentavos)
    .slice(0, 10);

  const activosParaMenosVendidos = [
    ...todosVendidos.filter((p) => p.activo),
    ...activosConCeroVentas,
  ].sort(
    (a, b) =>
      a.unidades - b.unidades ||
      a.ingresoCentavos - b.ingresoCentavos ||
      a.nombre.localeCompare(b.nombre, "es")
  );

  const mejorMargenPct = [...conCostoVendidos]
    .sort(
      (a, b) =>
        (b.margenPct ?? -999) - (a.margenPct ?? -999) ||
        (b.margenCentavos ?? 0) - (a.margenCentavos ?? 0)
    )
    .slice(0, 10);

  const mejorMargenPesos = [...conCostoVendidos]
    .sort(
      (a, b) =>
        (b.margenCentavos ?? -999999999) - (a.margenCentavos ?? -999999999) ||
        (b.margenPct ?? -999) - (a.margenPct ?? -999)
    )
    .slice(0, 10);

  const peorMargenPct = [...conCostoVendidos]
    .sort(
      (a, b) =>
        (a.margenPct ?? 999) - (b.margenPct ?? 999) ||
        (a.margenCentavos ?? 0) - (b.margenCentavos ?? 0)
    )
    .slice(0, 10);

  const peorMargenPesos = [...conCostoVendidos]
    .sort(
      (a, b) =>
        (a.margenCentavos ?? 999999999) - (b.margenCentavos ?? 999999999) ||
        (a.margenPct ?? 999) - (b.margenPct ?? 999)
    )
    .slice(0, 10);

  const productos: ListasProductos = {
    masVendidos,
    menosVendidosActivos: activosParaMenosVendidos.slice(0, 12),
    mejorMargenPct,
    mejorMargenPesos,
    peorMargenPct,
    peorMargenPesos,
    sinCostoVendidos,
    activosSinVentasCount: activosConCeroVentas.length,
  };

  // ── 6) Cobertura del cálculo de costos ──────────────────────────────────
  const costoRecetasActual = Math.round(aggAct.costoRecetasCentavosFloat);
  const costoRecetasAnterior = Math.round(aggAnt.costoRecetasCentavosFloat);
  const margenBrutoActual = aggAct.ventasConCostoCentavos - costoRecetasActual;
  const margenBrutoAnterior =
    aggAnt.ventasConCostoCentavos - costoRecetasAnterior;
  const margenBrutoPctActual =
    aggAct.ventasConCostoCentavos > 0
      ? redondear1((margenBrutoActual / aggAct.ventasConCostoCentavos) * 100)
      : null;
  const margenBrutoPctAnterior =
    aggAnt.ventasConCostoCentavos > 0
      ? redondear1((margenBrutoAnterior / aggAnt.ventasConCostoCentavos) * 100)
      : null;

  const porcentajeVentasConCosto =
    ventasActuales > 0
      ? redondear1((aggAct.ventasConCostoCentavos / ventasActuales) * 100)
      : 100;

  const coberturaCosteo: CoberturaCosteo = {
    ventasTotalesCentavos: ventasActuales,
    ventasConCostoCentavos: aggAct.ventasConCostoCentavos,
    ventasSinCostoCentavos: aggAct.ventasSinCostoCentavos,
    porcentajeVentasConCosto,
    productosVendidosTotal: todosVendidos.length,
    productosVendidosConReceta: conCostoVendidos.length,
    productosVendidosSinReceta: sinCostoVendidos.length,
    nombresProductosSinReceta: sinCostoVendidos.map((p) => p.nombre),
    insumosActivosSinCosto: insumosSinCosto.length,
    nombresInsumosSinCosto: insumosSinCosto.map((i) => i.name),
    productosVendidosConInsumoSinCosto: aggAct.productosConInsumoSinCosto.size,
    ventasConInsumoHuertaCentavos: aggAct.ventasConInsumoHuertaCentavos,
  };

  // ── 7) Gastos del periodo (Compras, Nómina devengada, Gastos fijos) ─────
  const comprasTotalActual = comprasActuales.reduce((s, c) => s + c.total, 0);
  const comprasTotalAnterior = comprasAnteriores._sum.total ?? 0;
  const comprasCantidadAnterior = comprasAnteriores._count._all;

  const mapaInsumosComprados = new Map<
    string,
    {
      descripcion: string;
      unidad: string;
      cantidad: number;
      totalCentavos: number;
      comprasCount: number;
    }
  >();
  for (const comp of comprasActuales) {
    for (const r of comp.renglones) {
      const clave = `${r.ingredientId}|${r.descripcion}`;
      const entry = mapaInsumosComprados.get(clave) ?? {
        descripcion: r.descripcion,
        unidad: r.unidad,
        cantidad: 0,
        totalCentavos: 0,
        comprasCount: 0,
      };
      entry.cantidad += r.cantidad;
      entry.totalCentavos += r.total;
      entry.comprasCount += 1;
      mapaInsumosComprados.set(clave, entry);
    }
  }
  const topInsumosComprados = [...mapaInsumosComprados.values()]
    .sort((a, b) => b.totalCentavos - a.totalCentavos)
    .slice(0, 6);

  const topCompras = comprasActuales.slice(0, 5).map((c) => ({
    folio: c.folio,
    fechaMx: diaClaveMx(c.fecha),
    proveedor: c.proveedor?.nombre ?? c.proveedorNombre ?? "Sin proveedor",
    totalCentavos: c.total,
    renglones: c.renglones.length,
  }));

  // Nómina devengada (por DiaTrabajado.fecha)
  let nominaTotalActual = 0;
  let nominaPagadoActual = 0;
  let nominaPendienteActual = 0;
  const mapaNominaPersona = new Map<
    string,
    { nombre: string; dias: number; totalCentavos: number; pendienteCentavos: number }
  >();
  for (const d of nominaActual) {
    nominaTotalActual += d.monto;
    if (d.pagoId) {
      nominaPagadoActual += d.monto;
    } else {
      nominaPendienteActual += d.monto;
    }
    const entry = mapaNominaPersona.get(d.staff.id) ?? {
      nombre: d.staff.name,
      dias: 0,
      totalCentavos: 0,
      pendienteCentavos: 0,
    };
    entry.dias += 1;
    entry.totalCentavos += d.monto;
    if (!d.pagoId) entry.pendienteCentavos += d.monto;
    mapaNominaPersona.set(d.staff.id, entry);
  }
  const nominaTotalAnterior = nominaAnterior._sum.monto ?? 0;
  const nominaDiasAnterior = nominaAnterior._count._all;

  // Gastos fijos (mensuales → prorrateados a actual.dias / 30)
  const fijosMensualCentavos = gastosFijosActivos.reduce(
    (s, f) => s + f.amount,
    0
  );
  const fijosDetalle = gastosFijosActivos.map((f) => ({
    id: f.id,
    descripcion: f.description,
    categoria: f.category,
    mensualCentavos: f.amount,
    prorrateadoCentavos: Math.round((f.amount * actual.dias) / 30),
  }));
  const fijosProrrateadoCentavos = fijosDetalle.reduce(
    (s, f) => s + f.prorrateadoCentavos,
    0
  );
  // El rango anterior siempre tiene el mismo número de días
  const fijosAnteriorProrrateadoCentavos = fijosProrrateadoCentavos;

  const gastos: GastosPeriodo = {
    compras: {
      totalCentavos: comprasTotalActual,
      cantidad: comprasActuales.length,
      anteriorCentavos: comprasTotalAnterior,
      anteriorCantidad: comprasCantidadAnterior,
      porcentajeCambio: porcentajeCambioSimple(
        comprasTotalActual,
        comprasTotalAnterior
      ),
      sinDatos: comprasActuales.length === 0,
      topInsumos: topInsumosComprados,
      topCompras,
    },
    nomina: {
      totalCentavos: nominaTotalActual,
      pagadoCentavos: nominaPagadoActual,
      pendienteCentavos: nominaPendienteActual,
      diasCount: nominaActual.length,
      anteriorCentavos: nominaTotalAnterior,
      anteriorDiasCount: nominaDiasAnterior,
      porcentajeCambio: porcentajeCambioSimple(
        nominaTotalActual,
        nominaTotalAnterior
      ),
      sinDatos: nominaActual.length === 0,
      totalHistoricoDias: totalHistoricoNomina,
      detallePorPersona: [...mapaNominaPersona.values()].sort(
        (a, b) => b.totalCentavos - a.totalCentavos
      ),
    },
    fijos: {
      totalMensualCentavos: fijosMensualCentavos,
      prorrateadoCentavos: fijosProrrateadoCentavos,
      anteriorProrrateadoCentavos: fijosAnteriorProrrateadoCentavos,
      diasProrrateo: actual.dias,
      itemsActivos: gastosFijosActivos.length,
      sinDatos: gastosFijosActivos.length === 0,
      detalle: fijosDetalle,
    },
    gastosOperativosSinInsumosCentavos:
      nominaTotalActual + fijosProrrateadoCentavos,
    gastosOperativosSinInsumosAnteriorCentavos:
      nominaTotalAnterior + fijosAnteriorProrrateadoCentavos,
  };

  // ── 8) Utilidad (criterio sin doble conteo + flujo de caja aparte) ──────
  const utilidadOperativaRecetasActual =
    margenBrutoActual - nominaTotalActual - fijosProrrateadoCentavos;
  const utilidadOperativaRecetasAnterior =
    margenBrutoAnterior - nominaTotalAnterior - fijosAnteriorProrrateadoCentavos;
  const utilidadOperativaRecetasPct =
    aggAct.ventasConCostoCentavos > 0
      ? redondear1(
          (utilidadOperativaRecetasActual / aggAct.ventasConCostoCentavos) *
            100
        )
      : null;

  const netoCajaActual =
    cobradoRealActual -
    comprasTotalActual -
    nominaTotalActual -
    fijosProrrateadoCentavos;
  const netoCajaAnterior =
    cobradoRealAnterior -
    comprasTotalAnterior -
    nominaTotalAnterior -
    fijosAnteriorProrrateadoCentavos;

  const utilidad: ResumenUtilidad = {
    ventasTotalesCentavos: ventasActuales,
    ventasConCostoCentavos: aggAct.ventasConCostoCentavos,
    costoRecetasCentavos: costoRecetasActual,
    margenBrutoConocidoCentavos: margenBrutoActual,
    margenBrutoPct: margenBrutoPctActual,
    nominaCentavos: nominaTotalActual,
    gastosFijosProrrateadosCentavos: fijosProrrateadoCentavos,
    utilidadOperativaRecetasCentavos: utilidadOperativaRecetasActual,
    utilidadOperativaRecetasPct,
    anterior: {
      ventasConCostoCentavos: aggAnt.ventasConCostoCentavos,
      costoRecetasCentavos: costoRecetasAnterior,
      margenBrutoConocidoCentavos: margenBrutoAnterior,
      margenBrutoPct: margenBrutoPctAnterior,
      utilidadOperativaRecetasCentavos: utilidadOperativaRecetasAnterior,
    },
    flujoCaja: {
      cobradoRealCentavos: cobradoRealActual,
      comprasCentavos: comprasTotalActual,
      nominaCentavos: nominaTotalActual,
      gastosFijosProrrateadosCentavos: fijosProrrateadoCentavos,
      netoCajaCentavos: netoCajaActual,
      anteriorNetoCajaCentavos: netoCajaAnterior,
    },
  };

  // ── 9) Métodos de pago (solo dinero real) ───────────────────────────────
  const ordenMetodos: Array<"CASH" | "CARD" | "TRANSFER" | "MP" | "OTRO"> = [
    "CASH",
    "CARD",
    "TRANSFER",
    "MP",
    "OTRO",
  ];
  const metodosItems: MetodoPagoResumen[] = [];
  for (const clave of ordenMetodos) {
    const actM = mapaMetodosAct.get(clave) ?? { montoCentavos: 0, pagos: 0 };
    const antM = mapaMetodosAnt.get(clave) ?? { montoCentavos: 0, pagos: 0 };
    if (
      (clave === "MP" || clave === "OTRO") &&
      actM.montoCentavos === 0 &&
      antM.montoCentavos === 0
    ) {
      continue;
    }
    metodosItems.push({
      clave,
      nombre: ETIQUETA_METODO_PAGO[clave],
      montoCentavos: actM.montoCentavos,
      pagos: actM.pagos,
      porcentajeDelCobrado:
        cobradoRealActual > 0
          ? redondear1((actM.montoCentavos / cobradoRealActual) * 100)
          : 0,
      anteriorCentavos: antM.montoCentavos,
      anteriorPagos: antM.pagos,
      porcentajeCambio: porcentajeCambioSimple(
        actM.montoCentavos,
        antM.montoCentavos
      ),
    });
  }

  // ── 10) Ventas por hora del día (solo horas con actividad en actual o anterior) ─
  const ventasPorHora: VentaPorHora[] = [];
  for (let h = 0; h < 24; h++) {
    const actH = aggAct.porHora[h];
    const antH = aggAnt.porHora[h];
    if (actH.ordenes === 0 && antH.ordenes === 0) continue;
    ventasPorHora.push({
      hora: h,
      etiqueta: `${String(h).padStart(2, "0")}:00`,
      ventasCentavos: actH.ventasCentavos,
      ordenes: actH.ordenes,
      ventasAnteriorCentavos: antH.ventasCentavos,
      ordenesAnterior: antH.ordenes,
      porcentajeDelTotal:
        ventasActuales > 0
          ? redondear1((actH.ventasCentavos / ventasActuales) * 100)
          : 0,
    });
  }

  const primerDiaHistorico = primeraOrden
    ? diaClaveMx(primeraOrden.createdAt)
    : null;
  const tieneHistoricoCompleto = primerDiaHistorico
    ? anterior.desde >= primerDiaHistorico
    : false;

  // ── 11) Alojamiento y Actividades (desde ServicioCuenta + Item) ─────────
  const clavesAlojOrden: ClaveTipoAlojamiento[] = [
    "cabana",
    "glamping",
    "camping-motorvan",
  ];
  const mapaAlojAct = new Map<
    ClaveTipoAlojamiento,
    { noches: number; cargos: number; montoCentavos: number; descuentoCentavos: number }
  >();
  const mapaAlojAnt = new Map<
    ClaveTipoAlojamiento,
    { noches: number; cargos: number; montoCentavos: number }
  >();
  for (const k of clavesAlojOrden) {
    mapaAlojAct.set(k, { noches: 0, cargos: 0, montoCentavos: 0, descuentoCentavos: 0 });
    mapaAlojAnt.set(k, { noches: 0, cargos: 0, montoCentavos: 0 });
  }

  const estanciasAlojamiento: EstanciaAlojamiento[] = [];
  const ventasActividadesDetalle: VentaActividadItem[] = [];
  let alojNochesAct = 0;
  let alojCargosAct = 0;
  let alojMontoAct = 0;
  let alojDescuentoAct = 0;
  let actVentasCountAct = 0;
  let actUnidadesAct = 0;
  let actMontoAct = 0;
  let serviciosNoClasificadosAct = 0;
  let serviciosNoClasificadosCountAct = 0;

  for (const s of serviciosActuales) {
    const cliente =
      (
        s.customer?.name ??
        s.serviceSession?.customer?.name ??
        s.serviceSession?.label ??
        "Sin cliente"
      )
        .replace(/\s+/g, " ")
        .trim();
    const tipoAloj = s.item ? clasificarTipoAlojamiento(s.item) : null;
    if (tipoAloj) {
      const bucket = mapaAlojAct.get(tipoAloj)!;
      const desc = s.descuentoMonto ?? 0;
      // Regla del proyecto: el monto real de ServicioCuenta es `total` (ya descuenta descuentos)
      bucket.noches += s.cantidad;
      bucket.cargos += 1;
      bucket.montoCentavos += s.total;
      bucket.descuentoCentavos += desc;
      alojNochesAct += s.cantidad;
      alojCargosAct += 1;
      alojMontoAct += s.total;
      alojDescuentoAct += desc;

      estanciasAlojamiento.push({
        id: s.id,
        fechaMx: diaClaveMx(s.createdAt),
        cliente,
        descripcion: s.descripcion,
        tipoClave: tipoAloj,
        tipoNombre: ETIQUETA_TIPO_ALOJAMIENTO[tipoAloj],
        noches: s.cantidad,
        precioUnitarioCentavos: s.precioUnitario,
        descuentoCentavos: desc,
        totalCentavos: s.total,
      });
    } else if (s.item && SET_TIPOS_ACTIVIDADES.has(s.item.type)) {
      actVentasCountAct += 1;
      actUnidadesAct += s.cantidad;
      actMontoAct += s.total;
      ventasActividadesDetalle.push({
        id: s.id,
        fechaMx: diaClaveMx(s.createdAt),
        cliente,
        descripcion: s.descripcion,
        tipo: s.item.type,
        tipoEtiqueta: ETIQUETA_TIPO_ACTIVIDAD[s.item.type] ?? s.item.type,
        cantidad: s.cantidad,
        totalCentavos: s.total,
      });
    } else {
      serviciosNoClasificadosAct += s.total;
      serviciosNoClasificadosCountAct += 1;
    }
  }

  let alojNochesAnt = 0;
  let alojCargosAnt = 0;
  let alojMontoAnt = 0;
  let actVentasCountAnt = 0;
  let actMontoAnt = 0;
  let serviciosNoClasificadosAnt = 0;

  for (const s of serviciosAnteriores) {
    const tipoAloj = s.item ? clasificarTipoAlojamiento(s.item) : null;
    if (tipoAloj) {
      const bucket = mapaAlojAnt.get(tipoAloj)!;
      bucket.noches += s.cantidad;
      bucket.cargos += 1;
      bucket.montoCentavos += s.total;
      alojNochesAnt += s.cantidad;
      alojCargosAnt += 1;
      alojMontoAnt += s.total;
    } else if (s.item && SET_TIPOS_ACTIVIDADES.has(s.item.type)) {
      actVentasCountAnt += 1;
      actMontoAnt += s.total;
    } else {
      serviciosNoClasificadosAnt += s.total;
    }
  }

  // Top estancias: mayor número de noches primero, luego mayor monto
  estanciasAlojamiento.sort(
    (a, b) =>
      b.noches - a.noches ||
      b.totalCentavos - a.totalCentavos ||
      b.fechaMx.localeCompare(a.fechaMx)
  );

  const alojamientoPorTipo: AlojamientoPorTipo[] = clavesAlojOrden.map((clave) => {
    const actB = mapaAlojAct.get(clave)!;
    const antB = mapaAlojAnt.get(clave)!;
    return {
      clave,
      nombre: ETIQUETA_TIPO_ALOJAMIENTO[clave],
      noches: actB.noches,
      cargos: actB.cargos,
      montoCentavos: actB.montoCentavos,
      descuentoCentavos: actB.descuentoCentavos,
      porcentajeDelTotal:
        alojMontoAct > 0
          ? redondear1((actB.montoCentavos / alojMontoAct) * 100)
          : 0,
      anteriorNoches: antB.noches,
      anteriorCargos: antB.cargos,
      anteriorMontoCentavos: antB.montoCentavos,
      cambioMontoPct: porcentajeCambioSimple(actB.montoCentavos, antB.montoCentavos),
    };
  });

  const alojamiento: ResumenAlojamiento = {
    nochesTotal: alojNochesAct,
    cargosTotal: alojCargosAct,
    montoTotalCentavos: alojMontoAct,
    descuentoTotalCentavos: alojDescuentoAct,
    anteriorNochesTotal: alojNochesAnt,
    anteriorCargosTotal: alojCargosAnt,
    anteriorMontoTotalCentavos: alojMontoAnt,
    comparativoMonto: construirComparativo(alojMontoAct, alojMontoAnt),
    comparativoNoches: construirComparativo(alojNochesAct, alojNochesAnt),
    bookingsCountHistorico,
    porTipo: alojamientoPorTipo,
    estancias: estanciasAlojamiento,
  };

  const actividades: ResumenActividades = {
    totalActivasEnCatalogo: catalogoActividadesCrudo.length,
    ventasPeriodoCount: actVentasCountAct,
    unidadesPeriodo: actUnidadesAct,
    montoPeriodoCentavos: actMontoAct,
    anteriorMontoCentavos: actMontoAnt,
    anteriorVentasCount: actVentasCountAnt,
    comparativoMonto: construirComparativo(actMontoAct, actMontoAnt),
    catalogo: catalogoActividadesCrudo.map((it) => ({
      id: it.id,
      nombre: it.name,
      slug: it.slug,
      tipo: it.type,
      tipoEtiqueta: ETIQUETA_TIPO_ACTIVIDAD[it.type] ?? it.type,
      precioCentavos: it.price,
      capacidad: it.capacity ?? null,
    })),
    ventasDetalle: ventasActividadesDetalle,
  };

  // ── 12) Ventas por área (Total Hangar 5: 4 fuentes) ─────────────────────
  const sumaCuatroFuentesActual =
    aggAct.restauranteCentavos +
    aggAct.cafeCentavos +
    alojMontoAct +
    actMontoAct;
  const totalHangarActual = sumaCuatroFuentesActual + serviciosNoClasificadosAct;
  const totalHangarAnterior =
    aggAnt.restauranteCentavos +
    aggAnt.cafeCentavos +
    alojMontoAnt +
    actMontoAnt +
    serviciosNoClasificadosAnt;
  const diferenciaCuadreCentavos = totalHangarActual - sumaCuatroFuentesActual;
  const motivoDescuadre =
    diferenciaCuadreCentavos !== 0
      ? `Hay ${serviciosNoClasificadosCountAct} cargo(s) en ServicioCuenta cuyo tipo de Item no es alojamiento ni actividad (${diferenciaCuadreCentavos} centavos).`
      : null;

  const ventasPorArea: VentasPorAreaResumen = {
    restauranteCentavos: aggAct.restauranteCentavos,
    restauranteOrdenes: aggAct.restauranteOrdenes,
    restauranteAnteriorCentavos: aggAnt.restauranteCentavos,
    cafeCentavos: aggAct.cafeCentavos,
    cafeOrdenes: aggAct.cafeOrdenes,
    cafeAnteriorCentavos: aggAnt.cafeCentavos,
    alojamientoCentavos: alojMontoAct,
    alojamientoCargos: alojCargosAct,
    alojamientoNoches: alojNochesAct,
    alojamientoAnteriorCentavos: alojMontoAnt,
    actividadesCentavos: actMontoAct,
    actividadesCargos: actVentasCountAct,
    actividadesAnteriorCentavos: actMontoAnt,
    totalHangarCentavos: totalHangarActual,
    totalHangarAnteriorCentavos: totalHangarAnterior,
    comparativoTotalHangar: construirComparativo(
      totalHangarActual,
      totalHangarAnterior
    ),
    diferenciaCuadreCentavos,
    motivoDescuadre,
  };

  return {
    snapshot,
    rango: {
      preset: actual.preset,
      desde: actual.desde,
      hasta: actual.hasta,
      dias: actual.dias,
      etiqueta: actual.etiqueta,
    },
    rangoAnterior: {
      desde: anterior.desde,
      hasta: anterior.hasta,
      dias: anterior.dias,
      etiqueta: anterior.etiqueta,
      tieneHistoricoCompleto,
    },
    primerDiaHistorico,
    kpis: {
      ventasCentavos: construirComparativo(ventasActuales, ventasAnteriores),
      cobradoRealCentavos: {
        ...construirComparativo(cobradoRealActual, cobradoRealAnterior),
        abonosSinOrdenCentavos,
        abonosSinOrdenPagos,
      },
      margenBrutoCentavos: {
        ...construirComparativo(margenBrutoActual, margenBrutoAnterior),
        margenPctActual: margenBrutoPctActual,
        margenPctAnterior: margenBrutoPctAnterior,
        coberturaPctActual: porcentajeVentasConCosto,
      },
      ordenes: construirComparativo(numOrdenesActuales, numOrdenesAnteriores),
      ticketPromedioCentavos: construirComparativo(ticketActual, ticketAnterior),
      porCobrarCentavos: {
        ...construirComparativo(
          porCobrarActual.totalCentavos,
          porCobrarAnterior.totalCentavos
        ),
        clientesConSaldoActual: porCobrarActual.clientesConSaldo,
        clientesConSaldoAnterior: porCobrarAnterior.clientesConSaldo,
      },
    },
    reconciliacionCaja,
    coberturaCosteo,
    utilidad,
    gastos,
    ventasPorDia,
    mejoresPeoresDias,
    totalesUbicacion: {
      restauranteCentavos: aggAct.restauranteCentavos,
      restauranteOrdenes: aggAct.restauranteOrdenes,
      restauranteAnteriorCentavos: aggAnt.restauranteCentavos,
      cafeCentavos: aggAct.cafeCentavos,
      cafeOrdenes: aggAct.cafeOrdenes,
      cafeAnteriorCentavos: aggAnt.cafeCentavos,
      totalCentavos: ventasActuales,
      totalOrdenes: numOrdenesActuales,
    },
    ventasPorCategoria,
    productos,
    metodosPago: {
      totalCobradoRealCentavos: cobradoRealActual,
      totalCobradoRealAnteriorCentavos: cobradoRealAnterior,
      aCuentaCentavos: aCuentaActual,
      aCuentaPagos,
      aCuentaAnteriorCentavos: aCuentaAnterior,
      items: metodosItems,
    },
    ventasPorHora,
    avisoInsumosSinCosto: {
      insumosActivosSinCosto: insumosSinCosto.length,
      nombresInsumosSinCosto: insumosSinCosto.map((i) => i.name),
      productosVendidosConInsumoSinCosto:
        aggAct.productosConInsumoSinCosto.size,
    },
    ventasPorArea,
    deudores,
    alojamiento,
    actividades,
  };
}

/**
 * Punto de entrada principal para el Server Component y la API del dashboard.
 * Conecta en modo solo lectura al respaldo de producción y ejecuta el reporte.
 */
export async function obtenerDashboardCorte1(params: {
  preset?: string | null;
  desde?: string | null;
  hasta?: string | null;
  forzarActualizacion?: boolean;
}): Promise<ResultadoDashboardCorte1> {
  const conexion = await obtenerClienteProduccion({
    forzarActualizacion: params.forzarActualizacion,
  });

  if (!conexion.ok) {
    return conexion;
  }

  try {
    const datos = await consultarDashboardCorte1(
      conexion.prisma,
      conexion.estado,
      {
        preset: params.preset,
        desde: params.desde,
        hasta: params.hasta,
      }
    );
    return { ok: true, datos };
  } catch (err) {
    return {
      ok: false,
      codigo: "ERROR_CONSULTA",
      mensaje: "Ocurrió un error al leer los datos de producción.",
      detalle: err instanceof Error ? err.message : String(err),
    };
  }
}
