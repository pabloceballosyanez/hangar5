import { NextRequest, NextResponse } from "next/server";
import { MercadoPagoConfig, Preference } from "mercadopago";
import { prisma } from "@/lib/prisma";
import { getCustomerSession } from "@/lib/auth";
import { createOrderFromCart } from "@/lib/create-order";
import {
  calcularCarrito,
  aItemsMercadoPago,
  ErrorCarrito,
  type CartItemInput,
} from "@/lib/calcular-carrito";
import { generarCodigoUnico } from "@/lib/codigo-recogida";
import {
  estadoUbicacionOnline,
  validarHoraRecogida,
} from "@/lib/horario-ubicacion";

export const dynamic = "force-dynamic";

/**
 * POST /api/restaurant/checkout
 *
 * Soporta dos flujos:
 *   1. Pedidos en línea para recoger (`source = "ONLINE"`, `tableId = null`):
 *      - Valida horario + días + pausa en `America/Mexico_City`.
 *      - Valida hora de recogida (`recogidaTipo: "AHORA" | "PROGRAMADA"`, `recogidaHora?: "HH:MM"`).
 *      - Valida disponibilidad en ubicación, agotado manual y modificadores obligatorios.
 *      - Exige `customerName` (para cantar el pedido al entregar).
 *      - Crea la orden en `PENDING_PAYMENT` (INVISIBLE en `/kds` y `/cafe` hasta confirmar pago).
 *      - Requiere `MP_ACCESS_TOKEN` y redirige a MercadoPago con `back_urls` a `/pedir/confirmacion`.
 *        Sin `MP_ACCESS_TOKEN`, rechaza con 503 (en producción no existe pasarela simulada).
 *
 *   2. Pedidos por QR en mesa (`source = "QR"`, `tableId` requerido):
 *      - Mantiene compatibilidad total con `/menu/[qrToken]/checkout`.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      tableId,
      items,
      customerName,
      customerEmail,
      customerPhone,
      notes,
      paymentMethod = "card",
      ubicacion: claveUbicacion = "restaurante",
      source: sourceRaw,
      recogidaTipo = "AHORA",
      recogidaHora = null,
      simularAhora = null,
    } = body as {
      tableId?: string | null;
      items?: CartItemInput[];
      customerName?: string | null;
      customerEmail?: string | null;
      customerPhone?: string | null;
      notes?: string | null;
      paymentMethod?: string;
      ubicacion?: string;
      source?: string;
      recogidaTipo?: "AHORA" | "PROGRAMADA";
      recogidaHora?: string | null;
      simularAhora?: string | null;
    };

    const esOnline = sourceRaw === "ONLINE" || (!tableId && Boolean(claveUbicacion));
    const source = esOnline ? "ONLINE" : "QR";

    if (!items || !Array.isArray(items) || items.length === 0) {
      return NextResponse.json({ error: "El carrito está vacío." }, { status: 400 });
    }

    if (!esOnline && !tableId) {
      return NextResponse.json({ error: "tableId y items[] requeridos" }, { status: 400 });
    }

    const ubicacion = await prisma.ubicacion.findUnique({
      where: { clave: claveUbicacion.toLowerCase() },
    });

    if (!ubicacion || !ubicacion.activa) {
      return NextResponse.json(
        { error: `Punto de recogida "${claveUbicacion}" no disponible.` },
        { status: 404 }
      );
    }

    // Fecha de referencia (solo permite simularAhora en preview/dev para pruebas)
    let ahora = new Date();
    const permiteSimular =
      process.env.IS_PREVIEW === "true" || process.env.NODE_ENV !== "production";
    if (simularAhora && permiteSimular) {
      const parsed = new Date(simularAhora);
      if (!Number.isNaN(parsed.getTime())) ahora = parsed;
    }

    let recogidaAt: Date | null = null;
    let recogidaTipoFinal: "AHORA" | "PROGRAMADA" | null = null;

    // ── Validaciones exclusivas de pedidos en línea (`/pedir`) ────────────
    if (esOnline) {
      const nombreLimpio = (customerName || "").trim();
      if (!nombreLimpio) {
        return NextResponse.json(
          { code: "NOMBRE_REQUERIDO", error: "Escribe el nombre de quien recoge el pedido." },
          { status: 400 }
        );
      }

      // 1. Horario, días de apertura y pausa manual en America/Mexico_City
      const estado = estadoUbicacionOnline(ubicacion, ahora);
      if (!estado.abierto) {
        return NextResponse.json(
          {
            code: estado.motivo === "PAUSADO" ? "UBICACION_PAUSADA" : "CERRADO_HORARIO",
            motivo: estado.motivo,
            error: estado.mensaje,
            proximoAviso: estado.proximoAviso,
          },
          { status: 409 }
        );
      }

      // 2. Hora de recogida ("AHORA" o "PROGRAMADA" con HH:MM)
      const tipoNorm: "AHORA" | "PROGRAMADA" =
        recogidaTipo === "PROGRAMADA" ? "PROGRAMADA" : "AHORA";
      const validHora = validarHoraRecogida(ubicacion, tipoNorm, recogidaHora, ahora);
      if (!validHora.ok) {
        return NextResponse.json(
          {
            code: "HORA_INVALIDA",
            subcode: validHora.code,
            error: validHora.mensaje,
            sugeridaHHMM: validHora.sugeridaHHMM ?? null,
          },
          { status: 409 }
        );
      }

      recogidaTipoFinal = validHora.recogidaTipo;
      recogidaAt = validHora.recogidaAt;
    }

    // ── Validación de mesa solo para flujo QR ─────────────────────────────
    let table: { id: string; qrToken: string; name: string | null; number: string; location: string | null; isActive: boolean } | null = null;
    if (!esOnline && tableId) {
      table = await prisma.table.findUnique({ where: { id: tableId } });
      if (!table || !table.isActive) {
        return NextResponse.json({ error: "Mesa no encontrada" }, { status: 404 });
      }
    }

    // ── Cálculo y validación estricta de carrito (precios + agotados + obligatorios) ─
    let carrito;
    try {
      carrito = await calcularCarrito(items, {
        ubicacionId: esOnline ? ubicacion.id : null,
        validarModificadores: true,
        ahora,
      });
    } catch (e) {
      if (e instanceof ErrorCarrito) {
        return NextResponse.json(
          {
            code: e.code,
            error: e.message,
            afectados: e.afectados,
            detalle: e.detalle,
          },
          { status: e.status }
        );
      }
      const mensaje = e instanceof Error ? e.message : "No pudimos calcular tu pedido";
      return NextResponse.json({ error: mensaje }, { status: 400 });
    }

    // Resolver cliente si tiene sesión o correo
    let customerId: string | null = null;
    const custSession = getCustomerSession(req);
    if (custSession) {
      customerId = custSession.customerId;
    } else if (customerEmail) {
      const existing = await prisma.customer.findUnique({ where: { email: customerEmail } });
      if (existing) customerId = existing.id;
    }

    // ── Pago a cuenta (solo si el cliente tiene crédito activo) ───────────
    if (paymentMethod === "account" && customerId) {
      const customer = await prisma.customer.findUnique({ where: { id: customerId } });
      if (!customer?.hasCredit) {
        return NextResponse.json(
          { error: "No tienes crédito habilitado para pagar a cuenta" },
          { status: 403 }
        );
      }

      if (!esOnline && table) {
        const order = await createOrderFromCart({
          tableId: table.id,
          items,
          customerName: (customerName || customer.name) ?? null,
          customerEmail: (customerEmail || customer.email) ?? null,
          customerPhone: customerPhone ?? null,
          notes: notes ?? null,
          source: "QR",
          customerId,
          paymentMethod: "ON_ACCOUNT",
          ubicacionId: ubicacion.id,
        });

        return NextResponse.json({
          mode: "account",
          confirmed: true,
          orderId: order!.id,
          redirectUrl: `/menu/${table.qrToken}/confirmation?orderId=${order!.id}&status=approved`,
        });
      }
    }

    // ── Verificar MP_ACCESS_TOKEN antes de crear orden ONLINE ────────────
    // En producción NO existe simulador de pago (/pedir/pago-prueba fue retirado).
    if (esOnline && !process.env.MP_ACCESS_TOKEN) {
      return NextResponse.json(
        {
          code: "PASARELA_NO_CONFIGURADA",
          error:
            "El pago en línea con MercadoPago no está disponible temporalmente. Intenta más tarde o pasa directamente al restaurante.",
        },
        { status: 503 }
      );
    }

    // ── Crear orden PENDING_PAYMENT antes de ir a pasarela ────────────────
    // Regla dura de Pablo: la orden NO entra al KDS ni a /cafe hasta que el
    // pago quede confirmado por el webhook de MercadoPago.
    const ordenPendiente = await crearOrdenPendiente({
      tableId: table?.id ?? null,
      source,
      customerName: customerName?.trim() || null,
      customerEmail: customerEmail?.trim() || null,
      customerPhone: customerPhone?.trim() || null,
      notes: notes?.trim() || null,
      customerId,
      carrito,
      ubicacionId: ubicacion.id,
      recogidaTipo: recogidaTipoFinal,
      recogidaAt,
    });

    const requestOrigin = req.nextUrl.origin;
    const baseUrl = process.env.NEXT_PUBLIC_APP_URL || process.env.NEXT_PUBLIC_URL || requestOrigin || "http://localhost:3000";

    // ── Sin MP_ACCESS_TOKEN (solo flujo QR heredado en dev) ──────────────
    if (!process.env.MP_ACCESS_TOKEN) {

      // Flujo QR heredado
      const order = await createOrderFromCart({
        tableId: table!.id,
        items,
        customerName: customerName ?? null,
        customerEmail: customerEmail ?? null,
        customerPhone: customerPhone ?? null,
        notes: notes ?? null,
        source: "QR",
        customerId,
        paymentMethod: "MP",
        ubicacionId: ubicacion.id,
      });

      return NextResponse.json({
        preferenceId: "test_pref",
        initPoint: `${baseUrl}/menu/${table!.qrToken}/confirmation?orderId=${order!.id}&status=approved`,
        testMode: true,
        orderId: order!.id,
      });
    }

    // ── MercadoPago real ──────────────────────────────────────────────────
    const client = new MercadoPagoConfig({ accessToken: process.env.MP_ACCESS_TOKEN });
    const preferenceApi = new Preference(client);
    const mpItems = aItemsMercadoPago(carrito);

    const backUrls = esOnline
      ? {
          success: `${baseUrl}/pedir/confirmacion?orderId=${ordenPendiente.id}&status=approved`,
          failure: `${baseUrl}/pedir/confirmacion?orderId=${ordenPendiente.id}&status=rejected`,
          pending: `${baseUrl}/pedir/confirmacion?orderId=${ordenPendiente.id}&status=pending`,
        }
      : {
          success: `${baseUrl}/menu/${table!.qrToken}/confirmation?orderId=${ordenPendiente.id}&status=approved`,
          failure: `${baseUrl}/menu/${table!.qrToken}/confirmation?orderId=${ordenPendiente.id}&status=rejected`,
          pending: `${baseUrl}/menu/${table!.qrToken}/confirmation?orderId=${ordenPendiente.id}&status=pending`,
        };

    const result = await preferenceApi.create({
      body: {
        items: mpItems,
        payer: customerEmail ? { name: customerName || "", email: customerEmail } : undefined,
        back_urls: backUrls,
        auto_return: "approved",
        notification_url: `${baseUrl}/api/restaurant/webhook`,
        external_reference: ordenPendiente.id,
        metadata: {
          orderId: ordenPendiente.id,
          source,
          ubicacion: ubicacion.clave,
        },
      },
    });

    await prisma.payment.updateMany({
      where: { orderId: ordenPendiente.id, status: "PENDING" },
      data: { mpPreferenceId: result.id ?? null },
    });

    return NextResponse.json({
      preferenceId: result.id!,
      initPoint: result.init_point!,
      orderId: ordenPendiente.id,
      codigoRecogida: ordenPendiente.codigoRecogida,
      status: ordenPendiente.status,
    });
  } catch (err) {
    console.error("[POST /api/restaurant/checkout]", err);
    return NextResponse.json({ error: "Error al crear preferencia de pago" }, { status: 500 });
  }
}

async function crearOrdenPendiente(args: {
  tableId: string | null;
  source: "ONLINE" | "QR";
  customerName?: string | null;
  customerEmail?: string | null;
  customerPhone?: string | null;
  notes?: string | null;
  customerId: string | null;
  carrito: Awaited<ReturnType<typeof calcularCarrito>>;
  ubicacionId: string;
  recogidaTipo: "AHORA" | "PROGRAMADA" | null;
  recogidaAt: Date | null;
}) {
  const {
    tableId,
    source,
    customerName,
    customerEmail,
    customerPhone,
    notes,
    customerId,
    carrito,
    ubicacionId,
    recogidaTipo,
    recogidaAt,
  } = args;

  const codigoRecogida = await generarCodigoUnico().catch(() => null);

  let deliveryNote: string | null = null;
  if (tableId) {
    const tableInfo = await prisma.table.findUnique({ where: { id: tableId } });
    if (tableInfo) {
      deliveryNote = `Mesa ${tableInfo.name || tableInfo.number}${tableInfo.location ? " · " + tableInfo.location : ""}`;
    }
  }

  return prisma.$transaction(async (tx) => {
    const orden = await tx.order.create({
      data: {
        tableId,
        source,
        customerName: customerName || null,
        customerEmail: customerEmail || null,
        customerPhone: customerPhone || null,
        notes: deliveryNote ? (notes ? `${notes} | ${deliveryNote}` : deliveryNote) : notes || null,
        status: "PENDING_PAYMENT",
        ubicacionId,
        codigoRecogida,
        recogidaTipo,
        recogidaAt,
        subtotal: carrito.subtotal,
        tax: carrito.tax,
        total: carrito.total,
      },
    });

    for (const linea of carrito.lineas) {
      const orderItem = await tx.orderItem.create({
        data: {
          orderId: orden.id,
          menuItemId: linea.menuItem.id,
          variantId: linea.variant?.id ?? null,
          quantity: linea.item.quantity,
          unitPrice: linea.precioUnitario,
          specialInstructions: linea.item.specialInstructions ?? null,
        },
      });

      if (linea.modificadores.length) {
        await tx.orderItemModifier.createMany({
          data: linea.modificadores.map((m) => ({
            orderItemId: orderItem.id,
            modifierId: m.id,
            modifierName: m.name,
            priceDelta: m.priceDelta,
          })),
        });
      }
    }

    await tx.payment.create({
      data: {
        orderId: orden.id,
        amount: carrito.total,
        method: "MP",
        status: "PENDING",
        ...(customerId ? { customerId } : {}),
      },
    });

    await tx.orderStatusEvent.create({
      data: { orderId: orden.id, fromStatus: "DRAFT", toStatus: "PENDING_PAYMENT" },
    });

    return orden;
  });
}
