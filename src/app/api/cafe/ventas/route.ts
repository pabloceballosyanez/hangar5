import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const clave = url.searchParams.get("ubicacion") ?? "cafe";
  const fecha = url.searchParams.get("fecha");

  const ubicacion = await prisma.ubicacion.findUnique({
    where: { clave },
    select: { id: true, nombre: true },
  });
  if (!ubicacion) {
    return NextResponse.json({ error: "Ubicación no encontrada" }, { status: 404 });
  }

  const OFFSET_MX = -6 * 60;

  function rangoDelDia(fechaLocal?: string | null) {
    if (fechaLocal) {
      const inicio = new Date(`${fechaLocal}T00:00:00-06:00`);
      const fin = new Date(inicio);
      fin.setUTCDate(fin.getUTCDate() + 1);
      return { inicio, fin, ymd: fechaLocal };
    }
    const ahora = new Date();
    const local = new Date(ahora.getTime() + OFFSET_MX * 60_000);
    const ymd = local.toISOString().slice(0, 10);
    const inicio = new Date(`${ymd}T00:00:00-06:00`);
    const fin = new Date(inicio);
    fin.setUTCDate(fin.getUTCDate() + 1);
    return { inicio, fin, ymd };
  }

  const { inicio, fin, ymd } = rangoDelDia(fecha);

  // Excluir PENDING_PAYMENT para no contar pagos abandonados en MercadoPago como ventas.
  // Las órdenes del restaurante (mesero, QR, admin) históricamente tienen ubicacionId = NULL
  // o apuntando a la ubicación "restaurante". Para "restaurante" incluimos ambos; para
  // otras ubicaciones ("cafe", etc.) filtramos estricto por ubicacionId.
  const filtroUbicacion =
    clave === "restaurante"
      ? { OR: [{ ubicacionId: ubicacion.id }, { ubicacionId: null }] }
      : { ubicacionId: ubicacion.id };

  const pedidos = await prisma.order.findMany({
    where: {
      ...filtroUbicacion,
      createdAt: { gte: inicio, lt: fin },
      status: { notIn: ["CANCELLED", "DRAFT", "PENDING_PAYMENT"] },
    },
    orderBy: { createdAt: "desc" },
    include: {
      table: { select: { number: true, name: true } },
      serviceSession: {
        select: {
          label: true,
          table: { select: { number: true, name: true } },
          customer: { select: { name: true } },
        },
      },
      orderItems: {
        include: {
          menuItem: { select: { name: true } },
          modifiers: { select: { priceDelta: true } },
        },
      },
      payments: { select: { method: true, status: true } },
    },
  });

  let total = 0;
  const porProducto = new Map<string, { unidades: number; importe: number }>();
  const porOrigen = new Map<string, { total: number; pedidos: number }>();

  const porMetodo = {
    CASH: { total: 0, pedidos: 0 },
    CARD: { total: 0, pedidos: 0 },
    MP: { total: 0, pedidos: 0 },
    TRANSFER: { total: 0, pedidos: 0 },
    ON_ACCOUNT: { total: 0, pedidos: 0 },
    SIN_PAGO: { total: 0, pedidos: 0 },
  };

  const lista = pedidos.map((o) => {
    total += o.total;

    const accOrigen = porOrigen.get(o.source) ?? { total: 0, pedidos: 0 };
    accOrigen.total += o.total;
    accOrigen.pedidos += 1;
    porOrigen.set(o.source, accOrigen);

    // En órdenes WAITER unitPrice es base y los extras están en modifiers.priceDelta.
    // En MOSTRADOR/ONLINE unitPrice ya incluye los extras; validamos contra o.total para no duplicar.
    const itemsActivos = o.orderItems.filter((it) => it.status !== "CANCELLED");
    const sumaSinMods = itemsActivos.reduce((s, it) => s + it.unitPrice * it.quantity, 0);
    const sumaConMods = itemsActivos.reduce((s, it) => {
      const mods = it.modifiers.reduce((m, x) => m + (x.priceDelta || 0), 0);
      return s + (it.unitPrice + mods) * it.quantity;
    }, 0);
    const usarMods =
      sumaConMods !== sumaSinMods &&
      Math.abs(sumaConMods - o.total) < Math.abs(sumaSinMods - o.total);

    const itemsDetalle = itemsActivos.map((it) => {
      const mods = usarMods ? it.modifiers.reduce((m, x) => m + (x.priceDelta || 0), 0) : 0;
      const importe = (it.unitPrice + mods) * it.quantity;
      const nombre = it.menuItem?.name ?? "—";
      const acc = porProducto.get(nombre) ?? { unidades: 0, importe: 0 };
      acc.unidades += it.quantity;
      acc.importe += importe;
      porProducto.set(nombre, acc);
      return {
        nombre,
        cantidad: it.quantity,
        importe,
      };
    });

    const pago = o.payments?.find((p) => p.status === "COMPLETED");

    const claveMetodo =
      pago?.method === "CASH"
        ? "CASH"
        : pago?.method === "CARD"
        ? "CARD"
        : pago?.method === "MP"
        ? "MP"
        : pago?.method === "TRANSFER"
        ? "TRANSFER"
        : pago?.method === "ON_ACCOUNT"
        ? "ON_ACCOUNT"
        : "SIN_PAGO";
    porMetodo[claveMetodo].total += o.total;
    porMetodo[claveMetodo].pedidos += 1;

    const mesa = o.table ?? o.serviceSession?.table ?? null;
    const etiquetaCliente =
      o.customerName ||
      o.serviceSession?.customer?.name ||
      o.serviceSession?.label ||
      (mesa ? mesa.name || `Mesa ${mesa.number}` : "—");

    return {
      id: o.id,
      hora: o.createdAt.toISOString(),
      codigo: o.codigoRecogida,
      cliente: etiquetaCliente,
      mesa: mesa ? mesa.name || `Mesa ${mesa.number}` : null,
      source: o.source,
      estado: o.status,
      total: o.total,
      metodo: pago?.method ?? null,
      entregado: o.entregadoAt !== null || o.status === "SERVED" || o.status === "PAID",
      items: itemsDetalle,
    };
  });

  const ranking = [...porProducto.entries()]
    .map(([nombre, v]) => ({ nombre, ...v }))
    .sort((a, b) => b.importe - a.importe);

  const origenes = [...porOrigen.entries()]
    .map(([source, v]) => ({ source, ...v }))
    .sort((a, b) => b.total - a.total);

  return NextResponse.json({
    ubicacion: ubicacion.nombre,
    claveUbicacion: clave,
    fecha: ymd,
    resumen: {
      total,
      pedidos: lista.length,
      ticketPromedio: lista.length ? Math.round(total / lista.length) : 0,
      unidades: ranking.reduce((s, r) => s + r.unidades, 0),
      porMetodo,
      porOrigen: origenes,
    },
    ranking,
    pedidos: lista,
  });
}
