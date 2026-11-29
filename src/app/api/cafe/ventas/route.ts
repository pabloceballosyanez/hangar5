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

  // Excluir PENDING_PAYMENT para no contar pagos abandonados en MercadoPago como ventas
  const pedidos = await prisma.order.findMany({
    where: {
      ubicacionId: ubicacion.id,
      createdAt: { gte: inicio, lt: fin },
      status: { notIn: ["CANCELLED", "DRAFT", "PENDING_PAYMENT"] },
    },
    orderBy: { createdAt: "desc" },
    include: {
      orderItems: {
        include: { menuItem: { select: { name: true } } },
      },
      payments: { select: { method: true, status: true } },
    },
  });

  let total = 0;
  const porProducto = new Map<string, { unidades: number; importe: number }>();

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

    for (const it of o.orderItems) {
      if (it.status === "CANCELLED") continue;
      const nombre = it.menuItem?.name ?? "—";
      const acc = porProducto.get(nombre) ?? { unidades: 0, importe: 0 };
      acc.unidades += it.quantity;
      acc.importe += it.unitPrice * it.quantity;
      porProducto.set(nombre, acc);
    }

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

    return {
      id: o.id,
      hora: o.createdAt.toISOString(),
      codigo: o.codigoRecogida,
      cliente: o.customerName ?? "—",
      source: o.source,
      estado: o.status,
      total: o.total,
      metodo: pago?.method ?? null,
      entregado: o.entregadoAt !== null,
      items: o.orderItems
        .filter((it) => it.status !== "CANCELLED")
        .map((it) => ({
          nombre: it.menuItem?.name ?? "—",
          cantidad: it.quantity,
          importe: it.unitPrice * it.quantity,
        })),
    };
  });

  const ranking = [...porProducto.entries()]
    .map(([nombre, v]) => ({ nombre, ...v }))
    .sort((a, b) => b.importe - a.importe);

  return NextResponse.json({
    ubicacion: ubicacion.nombre,
    fecha: ymd,
    resumen: {
      total,
      pedidos: lista.length,
      ticketPromedio: lista.length ? Math.round(total / lista.length) : 0,
      unidades: ranking.reduce((s, r) => s + r.unidades, 0),
      porMetodo,
    },
    ranking,
    pedidos: lista,
  });
}
