import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { autorizarSupervisor, calcularDescuento } from "@/lib/autorizacion";
import {
  construirClaveIdempotencia,
  ejecutarConIdempotencia,
} from "@/lib/idempotencia";

export const dynamic = "force-dynamic";

/**
 * POST /api/admin/restaurant/customers/[customerId]/servicios
 *
 * Carga un servicio (renta de moto, vuelo, bici) directo al CLIENTE, sin
 * necesitar una cuenta de restaurante abierta.
 *
 * Pablo: "en la parte de agregar servicios en la pestaña del cliente me
 * gustaría que no tenga que haber una cuenta abierta. Porque no tiene que
 * ver con que el cliente esté justo pidiendo un platillo para pedir
 * alojamiento. Puede coincidir pero no necesariamente".
 *
 * ── Cómo se cobra ────────────────────────────────────────────────────
 * El servicio cae al libro del cliente (CustomerLedgerEntry, tipo CHARGE),
 * igual que una reserva. Así aparece en su estado de cuenta y en su saldo,
 * sin inventar una sesión falsa que ensucie el conteo de mesas abiertas.
 *
 * ── El descuento ─────────────────────────────────────────────────────
 * Pablo: "una línea de descuentos sería importante... Eso lo debe aprobar
 * el administrador como Cheny o yo".
 *
 * Por eso un descuento exige el PIN de alguien con permiso de admin. Se
 * guarda quién lo autorizó, para poder revisarlo después.
 */

const schema = z.object({
  itemId: z.string().min(1),
  cantidad: z.number().int().min(1).max(99).default(1),
  fechaServicio: z.string().optional().nullable(),
  notas: z.string().max(300).optional().nullable(),

  /* Descuento: ambos campos son opcionales. Si viene descuento, viene
     también el PIN de quien lo autoriza. */
  descuentoTipo: z.enum(["PORCENTAJE", "MONTO"]).optional().nullable(),
  descuentoValor: z.number().int().min(0).optional().nullable(),
  descuentoMotivo: z.string().max(200).optional().nullable(),
  supervisorPin: z.string().optional().nullable(),
  /** Clave anti-doble-clic / reintento de red (opcional; también acepta header Idempotency-Key). */
  idempotencyKey: z.string().max(128).optional().nullable(),
  key: z.string().max(128).optional().nullable(),
});

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ customerId: string }> }
) {
  try {
    const { customerId } = await params;

    let cuerpo: unknown;
    try {
      cuerpo = await req.json();
    } catch {
      return NextResponse.json({ error: "Cuerpo inválido" }, { status: 400 });
    }

    const parseo = schema.safeParse(cuerpo);
    if (!parseo.success) {
      return NextResponse.json(
        { error: "Faltan datos", detalle: parseo.error.issues },
        { status: 400 }
      );
    }
    const d = parseo.data;

    const cliente = await prisma.customer.findUnique({ where: { id: customerId } });
    if (!cliente) {
      return NextResponse.json({ error: "Cliente no encontrado" }, { status: 404 });
    }

    const item = await prisma.item.findUnique({ where: { id: d.itemId } });
    if (!item) {
      return NextResponse.json({ error: "El servicio no existe" }, { status: 404 });
    }

    /* ── Descuento: quién lo autoriza ───────────────────────────────── */
    const hayDescuento =
      !!d.descuentoTipo && typeof d.descuentoValor === "number" && d.descuentoValor > 0;

    let autorizacion: { nombre?: string; staffId?: string } = {};

    if (hayDescuento) {
      const quien = await autorizarSupervisor(d.supervisorPin ?? "");
      if (!quien.ok) {
        return NextResponse.json(
          { error: quien.motivo ?? "Descuento no autorizado" },
          { status: 403 }
        );
      }
      autorizacion = { nombre: quien.nombre, staffId: quien.staffId };
    }

    const precioUnitario = item.price;
    const { subtotal, descuento, total } = calcularDescuento(
      precioUnitario,
      d.cantidad,
      hayDescuento ? d.descuentoTipo : null,
      hayDescuento ? d.descuentoValor : null
    );

    const claveExplicita =
      d.idempotencyKey || d.key || req.headers.get("idempotency-key") || null;

    const { clave, ttlMs } = construirClaveIdempotencia(
      `customer-servicio:${customerId}`,
      claveExplicita,
      {
        customerId,
        itemId: item.id,
        cantidad: d.cantidad,
        fechaServicio: d.fechaServicio ?? null,
        notas: d.notas?.trim() ?? null,
        descuentoTipo: hayDescuento ? d.descuentoTipo : null,
        descuentoValor: hayDescuento ? d.descuentoValor : null,
        descuentoMotivo: hayDescuento ? d.descuentoMotivo?.trim() ?? null : null,
      }
    );

    const { respuesta, repetida } = await ejecutarConIdempotencia(
      clave,
      ttlMs,
      async () => {
        /* Se crea en una transacción: el servicio y el cargo al libro van
           juntos o no va ninguno. Un servicio sin su cargo se cobraría de
           menos; un cargo sin servicio, se cobraría en el aire. */
        const creado = await prisma.$transaction(async (tx) => {
          const servicio = await tx.servicioCuenta.create({
            data: {
              customerId: cliente.id,
              serviceSessionId: null, // sin cuenta de restaurante
              itemId: item.id,
              descripcion: item.name,
              cantidad: d.cantidad,
              precioUnitario,
              descuentoTipo: hayDescuento ? d.descuentoTipo : null,
              descuentoValor: hayDescuento ? d.descuentoValor : null,
              descuentoMonto: descuento,
              descuentoMotivo: hayDescuento ? d.descuentoMotivo ?? null : null,
              descuentoAutorizadoPor: autorizacion.nombre ?? null,
              descuentoAutorizadoId: autorizacion.staffId ?? null,
              total,
              fechaServicio: d.fechaServicio ? new Date(d.fechaServicio) : null,
              notas: d.notas ?? null,
            },
          });

          await tx.customerLedgerEntry.create({
            data: {
              customerId: cliente.id,
              amount: total,
              type: "CHARGE",
              note: `${item.name}${d.cantidad > 1 ? ` ×${d.cantidad}` : ""}${
                descuento > 0 ? ` (descuento $${(descuento / 100).toFixed(0)})` : ""
              }`,
            },
          });

          return servicio;
        });

        return {
          status: 200,
          body: {
            ok: true,
            servicio: {
              id: creado.id,
              descripcion: creado.descripcion,
              cantidad: creado.cantidad,
              subtotal: subtotal / 100,
              descuento: descuento / 100,
              total: total / 100,
              autorizadoPor: autorizacion.nombre ?? null,
            },
          },
        };
      }
    );

    const headers: HeadersInit = repetida ? { "X-Idempotent-Replay": "1" } : {};
    return NextResponse.json(respuesta.body, { status: respuesta.status, headers });
  } catch (err) {
    console.error("[POST customer servicios]", err);
    return NextResponse.json({ error: "No se pudo cargar el servicio" }, { status: 500 });
  }
}

/**
 * GET /api/admin/restaurant/customers/[customerId]/servicios
 *
 * Los servicios cargados directo al cliente. Los que cuelgan de una
 * cuenta se ven en la sesión, no aquí.
 */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ customerId: string }> }
) {
  try {
    const { customerId } = await params;
    const servicios = await prisma.servicioCuenta.findMany({
      where: { customerId, serviceSessionId: null },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        descripcion: true,
        cantidad: true,
        precioUnitario: true,
        descuentoTipo: true,
        descuentoValor: true,
        descuentoMonto: true,
        descuentoMotivo: true,
        descuentoAutorizadoPor: true,
        total: true,
        fechaServicio: true,
        notas: true,
        createdAt: true,
      },
    });

    return NextResponse.json(
      servicios.map((s) => ({
        ...s,
        precioUnitario: s.precioUnitario / 100,
        descuentoMonto: (s.descuentoMonto ?? 0) / 100,
        total: s.total / 100,
      }))
    );
  } catch (err) {
    console.error("[GET customer servicios]", err);
    return NextResponse.json({ error: "No se pudieron leer los servicios" }, { status: 500 });
  }
}

/**
 * DELETE /api/admin/restaurant/customers/[customerId]/servicios
 *
 * Borra un servicio cargado por error y revierte su cargo en el libro.
 *
 * Pablo: "Cómo puedo hacer para eliminar una entrada en el cliente?? Puse
 * un servicio pero lo he puesto mal".
 *
 * Exige confirmación explícita y, si el servicio tenía descuento, el mismo
 * PIN que lo autorizó — porque borrar una venta con descuento es tan
 * delicado como darlo. El cargo del libro se reversa con una entrada
 * contraria en vez de borrarse: el historial no se altera, se corrige,
 * igual que en contabilidad.
 */
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ customerId: string }> }
) {
  try {
    const { customerId } = await params;
    const cuerpo = await req.json().catch(() => ({}));

    if (cuerpo?.confirmar !== "BORRAR") {
      return NextResponse.json(
        { error: 'Falta confirmar. Manda {"confirmar":"BORRAR"}' },
        { status: 400 }
      );
    }

    const servicioId = typeof cuerpo?.servicioId === "string" ? cuerpo.servicioId : "";
    if (!servicioId) {
      return NextResponse.json({ error: "Falta el id del servicio" }, { status: 400 });
    }

    const servicio = await prisma.servicioCuenta.findFirst({
      where: { id: servicioId, customerId, serviceSessionId: null },
    });

    if (!servicio) {
      return NextResponse.json(
        { error: "No encontré ese servicio en este cliente" },
        { status: 404 }
      );
    }

    /* Si se dio descuento, lo autoriza un administrador otra vez: borrar
       una venta rebajada es tan sensible como rebajarla. */
    if (servicio.descuentoMonto && servicio.descuentoMonto > 0) {
      const quien = await autorizarSupervisor(String(cuerpo?.supervisorPin ?? ""));
      if (!quien.ok) {
        return NextResponse.json(
          { error: quien.motivo ?? "Este servicio tuvo descuento: hace falta PIN de administrador para borrarlo" },
          { status: 403 }
        );
      }
    }

    await prisma.$transaction(async (tx) => {
      await tx.servicioCuenta.delete({ where: { id: servicio.id } });

      /* Reverso del cargo: una entrada en negativo en vez de borrar la
         original, para que el libro conserve la huella de lo que pasó. */
      await tx.customerLedgerEntry.create({
        data: {
          customerId,
          amount: -servicio.total,
          type: "REFUND",
          note: `Cancelación: ${servicio.descripcion}${
            cuerpo?.motivo ? ` · ${cuerpo.motivo}` : ""
          }`,
        },
      });
    });

    return NextResponse.json({
      ok: true,
      borrado: {
        descripcion: servicio.descripcion,
        cantidad: servicio.cantidad,
        total: servicio.total / 100,
      },
    });
  } catch (err) {
    console.error("[DELETE customer servicio]", err);
    return NextResponse.json({ error: "No se pudo borrar el servicio" }, { status: 500 });
  }
}
