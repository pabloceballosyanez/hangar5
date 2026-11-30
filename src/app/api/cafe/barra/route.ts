import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { crearVentaMostrador } from "@/lib/venta-mostrador";
import { formatearHoraMexico } from "@/lib/horario-ubicacion";
import {
  INCLUDE_MODIFICADORES_COMPLETOS,
  resolverGruposModificadores,
} from "@/lib/resolver-modificadores";

export const dynamic = "force-dynamic";

/**
 * GET /api/cafe/barra
 *
 * Productos del Café del Despegue (con grupos heredados + propios activos)
 * y colas de pedidos en curso.
 * Blinda contra pedidos `ONLINE` sin pago confirmado.
 */
export async function GET() {
  const ubicacion = await prisma.ubicacion.findUnique({ where: { clave: "cafe" } });
  if (!ubicacion) {
    return NextResponse.json({ error: "El café no está configurado" }, { status: 404 });
  }

  const marcas = await prisma.menuItemUbicacion.findMany({
    where: { ubicacionId: ubicacion.id, disponible: true },
    select: { menuItemId: true },
  });

  const items = marcas.length
    ? await prisma.menuItem.findMany({
        where: { id: { in: marcas.map((m) => m.menuItemId) }, isActive: true },
        select: {
          id: true,
          name: true,
          basePrice: true,
          category: { select: { name: true, sortOrder: true } },
          variants: { select: { id: true, name: true, priceDelta: true } },
          ...INCLUDE_MODIFICADORES_COMPLETOS,
        },
        orderBy: [{ category: { sortOrder: "asc" } }, { name: "asc" }],
      })
    : [];

  const pedidos = await prisma.order.findMany({
    where: {
      ubicacionId: ubicacion.id,
      status: { in: ["IN_KITCHEN", "PLACED", "READY"] },
      entregadoAt: null,
      NOT: {
        AND: [
          { source: "ONLINE" },
          { paidAt: null },
          { payments: { none: { status: "COMPLETED" } } },
        ],
      },
    },
    include: {
      orderItems: {
        include: { menuItem: true, variant: true, modifiers: true },
      },
      table: true,
      payments: true,
    },
    orderBy: { createdAt: "asc" },
    take: 60,
  });

  const now = Date.now();

  const serializarPedido = (p: (typeof pedidos)[number]) => {
    const pagado = Boolean(p.paidAt) || p.payments.some((x) => x.status === "COMPLETED");
    const aCuenta = p.payments.some((x) => x.method === "ON_ACCOUNT");
    const refTiempo = p.paidAt ?? p.createdAt;
    const minutosParaRecogida = p.recogidaAt
      ? Math.round((new Date(p.recogidaAt).getTime() - now) / 60000)
      : null;

    return {
      id: p.id,
      nombre: p.customerName || "Sin nombre",
      codigo: p.codigoRecogida,
      estado: p.status === "READY" ? "LISTO" : "PREPARANDO",
      minutos: Math.floor((now - new Date(refTiempo).getTime()) / 60000),
      total: p.total / 100,
      source: p.source,
      origen:
        p.source === "ONLINE"
          ? "En línea"
          : p.source === "MOSTRADOR"
          ? "Despegue"
          : p.table
          ? "QR"
          : "En línea",
      recogidaTipo: p.recogidaTipo,
      recogidaAt: p.recogidaAt,
      recogidaHoraMX: formatearHoraMexico(p.recogidaAt),
      minutosParaRecogida,
      notaLibre: p.notes,
      pagado: pagado || aCuenta,
      aCuenta,
      items: p.orderItems.map((i) => ({
        id: i.id,
        cantidad: i.quantity,
        nombre: i.menuItem.name,
        variante: i.variant?.name ?? null,
        extras: i.modifiers.map((m) => m.modifierName),
        notas: i.specialInstructions,
      })),
    };
  };

  return NextResponse.json({
    ubicacionId: ubicacion.id,
    productos: items.map((i) => {
      const grupos = resolverGruposModificadores(i);
      return {
        id: i.id,
        nombre: i.name,
        precio: i.basePrice,
        categoria: i.category?.name ?? "",
        variantes: i.variants.map((v) => ({ id: v.id, nombre: v.name, delta: v.priceDelta })),
        grupos: grupos.map((g) => ({
          id: g.id,
          nombre: g.name,
          min: g.minSelections,
          max: g.maxSelections,
          obligatorio: g.isRequired,
          opciones: g.modifiers.map((m) => ({
            id: m.id,
            nombre: m.name,
            delta: m.priceDelta,
          })),
        })),
      };
    }),
    preparando: pedidos.filter((p) => p.status !== "READY").map(serializarPedido),
    listos: pedidos.filter((p) => p.status === "READY").map(serializarPedido),
  });
}

const lineaSchema = z.object({
  menuItemId: z.string().min(1),
  cantidad: z.number().int().min(1),
  variantId: z.string().optional().nullable(),
  modifierIds: z.array(z.string()).optional(),
  notas: z.string().optional().nullable(),
});

const ventaSchema = z.object({
  items: z.array(lineaSchema).min(1, "Agrega al menos un producto"),
  metodoPago: z.enum(["CASH", "CARD", "TRANSFER", "CUENTA"]),
  clienteNombre: z.string().min(1, "Escribe el nombre de quien pide"),
  clienteEmail: z.string().optional().nullable(),
  clienteId: z.string().optional().nullable(),
  notas: z.string().optional().nullable(),
});

/** POST /api/cafe/barra — venta en mostrador. */
export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Cuerpo inválido" }, { status: 400 });
  }

  const parseo = ventaSchema.safeParse(body);
  if (!parseo.success) {
    const msg = parseo.error.issues[0]?.message ?? "Datos incompletos";
    return NextResponse.json({ error: msg }, { status: 400 });
  }

  const d = parseo.data;
  let nombre = d.clienteNombre.trim();
  let email = d.clienteEmail?.trim() || null;

  /* Ya tenemos el id del cliente elegido en el buscador: se pasa tal
     cual. Antes solo se usaba para sacar nombre y email, y
     crearVentaMostrador volvía a buscarlo por esos datos — lo que fallaba
     si el cliente no tenía email o había dos con el mismo nombre. */
  let clienteIdResuelto: string | null = d.clienteId ?? null;

  if (d.clienteId) {
    const cliente = await prisma.customer.findUnique({ where: { id: d.clienteId } });
    if (cliente) {
      nombre = cliente.name;
      email = cliente.email ?? email;
    }
  }

  const resultado = await crearVentaMostrador({
    items: d.items.map((i) => ({
      menuItemId: i.menuItemId,
      cantidad: i.cantidad,
      variantId: i.variantId ?? null,
      modifierIds: i.modifierIds ?? [],
      notas: i.notas ?? null,
    })),
    metodoPago: d.metodoPago,
    clienteNombre: nombre,
    clienteEmail: email,
    clienteId: clienteIdResuelto,
    notas: d.notas ?? null,
  });

  if (!resultado.ok) {
    return NextResponse.json({ error: resultado.error }, { status: 400 });
  }

  return NextResponse.json(resultado.venta);
}
