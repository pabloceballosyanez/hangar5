import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getStaffSession } from "@/lib/auth";
import { autorizarSupervisor } from "@/lib/autorizacion";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ sessionId: string }> };

function serialize(s: Record<string, unknown>) {
  const r = { ...s };
  if (r.orders && Array.isArray(r.orders)) {
    r.orders = (r.orders as Record<string, unknown>[]).map(o => ({
      ...o, total: (o.total as number) / 100, subtotal: (o.subtotal as number) / 100, tax: (o.tax as number) / 100,
    }));
  }
  if (r.payments && Array.isArray(r.payments)) {
    r.payments = (r.payments as Record<string, unknown>[]).map(p => ({
      ...p, amount: (p.amount as number) / 100,
    }));
  }
  return r;
}

// ─── GET: session detail ─────────────────────────────────────────────────────
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { sessionId } = await params;
    const session = await prisma.serviceSession.findUnique({
      where: { id: sessionId },
      include: {
        table: true,
        customer: true,
        orders: {
          include: {
            orderItems: {
              include: {
                menuItem: { select: { name: true } },
                variant: { select: { name: true } },
                modifiers: { select: { modifierName: true, priceDelta: true } },
              },
            },
          },
        },
        payments: true,
        _count: { select: { orders: true } },
      },
    });
    if (!session) return NextResponse.json({ error: "Sesión no encontrada" }, { status: 404 });
    return NextResponse.json(serialize(session as unknown as Record<string, unknown>));
  } catch (err) {
    console.error("[GET /api/admin/restaurant/sessions/[sessionId]]", err);
    return NextResponse.json({ error: "Error" }, { status: 500 });
  }
}

// ─── PUT: asignar cliente a sesión abierta O cerrar sesión con pago ─────────
const assignCustomerSchema = z.object({
  /** Asignar un cliente existente a esta sesión abierta (B3). */
  customerId: z.string().min(1, "customerId requerido"),
  /** Opcional: actualizar la etiqueta de la sesión. */
  label: z.string().min(1).max(120).optional(),
  /** PIN de supervisor: requerido si la sesión YA tenía otro cliente asignado. */
  supervisorPin: z.string().optional().nullable(),
});

const closeSessionSchema = z.object({
  payments: z.array(z.object({
    /* ON_ACCOUNT incluido: el Modo Solo lo ofrece para clientes con
       crédito. Sin esto, cobrar a cuenta devolvía 400 aunque los otros
       dos métodos funcionaran. */
    method: z.enum(["CASH", "CARD", "TRANSFER", "ON_ACCOUNT"]),
    amount: z.number().min(0),
  })).optional().default([]),
  /** Cobrar también el alojamiento vinculado, si queda saldo. */
  cobrarAlojamiento: z.boolean().optional().default(false),
});

export async function PUT(req: NextRequest, { params }: Params) {
  try {
    const { sessionId } = await params;

    /* Quién cierra o asigna la cuenta. Antes no se guardaba en ningún lado: los
       eventos de estado quedaban con actorName null y después no había
       forma de saber si fue la cocinera, el mesero o el admin. */
    const sesion = getStaffSession(req);
    const quien = sesion?.name ?? "Admin";

    const body = await req.json();

    // ── Rama B3: asignar cliente a una sesión abierta (sin cerrarla) ────────
    if (body && typeof body === "object" && "customerId" in body && !("payments" in body)) {
      const parsedAssign = assignCustomerSchema.safeParse(body);
      if (!parsedAssign.success) {
        return NextResponse.json({ error: parsedAssign.error.flatten() }, { status: 400 });
      }

      const { customerId, label, supervisorPin } = parsedAssign.data;

      const assignResult = await prisma.$transaction(async (tx) => {
        const current = await tx.serviceSession.findUnique({
          where: { id: sessionId },
          include: {
            customer: { select: { id: true, name: true } },
            orders: {
              where: { status: { not: "CANCELLED" } },
              select: { id: true, total: true, paidAt: true, status: true },
            },
            servicios: {
              select: { id: true, total: true, customerId: true },
            },
            ledgerEntries: {
              where: { type: "CHARGE" },
              select: { id: true, customerId: true, amount: true },
            },
          },
        });

        if (!current) throw new Error("NOT_FOUND");
        if (current.status === "CLOSED") throw new Error("ALREADY_CLOSED");

        const nuevoCliente = await tx.customer.findUnique({
          where: { id: customerId },
          select: { id: true, name: true, phone: true, email: true, hasCredit: true, isActive: true },
        });
        if (!nuevoCliente) throw new Error("CUSTOMER_NOT_FOUND");

        // Si ya es el mismo cliente, idempotente sin duplicar cargos ni pedir PIN
        if (current.customerId === nuevoCliente.id) {
          return {
            ok: true,
            yaAsignado: true,
            cargoDuplicadoEvitado: current.ledgerEntries.length > 0,
            session: await tx.serviceSession.findUnique({
              where: { id: sessionId },
              include: { table: true, customer: true },
            }),
          };
        }

        // Si la sesión ya tenía OTRO cliente asignado, exigir PIN de supervisor
        let autorizadoPor: string | null = null;
        if (current.customerId && current.customerId !== nuevoCliente.id) {
          const auth = await autorizarSupervisor(supervisorPin || "");
          if (!auth.ok) {
            throw new Error(`PIN_REQUERIDO:${auth.motivo || "PIN de supervisor inválido"}`);
          }
          autorizadoPor = auth.nombre ?? null;
        }

        const etiquetaFinal =
          label?.trim() ||
          (current.type === "TAB" && (!current.label || current.label.toLowerCase().includes("sin cliente"))
            ? nuevoCliente.name
            : current.label);

        // 1. Asignar el cliente a la sesión (y convertir WALKIN sin mesa en TAB si aplica,
        //    conservando TABLE si está atada a una mesa).
        const updatedSession = await tx.serviceSession.update({
          where: { id: sessionId },
          data: {
            customerId: nuevoCliente.id,
            label: etiquetaFinal,
          },
          include: {
            table: true,
            customer: true,
            orders: { select: { id: true, total: true, status: true, paidAt: true } },
            payments: true,
          },
        });

        // 2. Enlazar servicios de esta sesión que no tenían customerId (o apuntaban al anterior)
        if (current.servicios.length > 0) {
          await tx.servicioCuenta.updateMany({
            where: { serviceSessionId: sessionId },
            data: { customerId: nuevoCliente.id },
          });
        }

        // 3. Enlazar pagos ya existentes de esta sesión que no tenían customerId
        await tx.payment.updateMany({
          where: { serviceSessionId: sessionId, customerId: null },
          data: { customerId: nuevoCliente.id },
        });

        // 4. Si la sesión YA tenía cargos (CHARGE) en el libro del cliente anterior,
        //    reversarlos con ADJUSTMENT negativo y moverlos al nuevo cliente (sin duplicar).
        //    Si no tenía cargos todavía (lo normal en una sesión abierta sin cliente),
        //    NO creamos CHARGE todavía: el cierre/cobro de la sesión lo hará una sola vez
        //    con todo el consumo acumulado (órdenes + servicios).
        let montoReasignadoEnLibro = 0;
        if (current.customerId && current.ledgerEntries.length > 0) {
          const totalCargadoPrevio = current.ledgerEntries
            .filter((e) => e.customerId === current.customerId)
            .reduce((s, e) => s + e.amount, 0);

          if (totalCargadoPrevio > 0) {
            const notaReasig = `Sesión "${current.label}" reasignada de ${current.customer?.name ?? "anterior"} a ${nuevoCliente.name}${autorizadoPor ? ` · autorizó ${autorizadoPor}` : ""}`;
            await tx.customerLedgerEntry.create({
              data: {
                customerId: current.customerId,
                amount: -totalCargadoPrevio,
                type: "ADJUSTMENT",
                serviceSessionId: sessionId,
                note: notaReasig,
              },
            });
            await tx.customerLedgerEntry.create({
              data: {
                customerId: nuevoCliente.id,
                amount: totalCargadoPrevio,
                type: "CHARGE",
                serviceSessionId: sessionId,
                note: notaReasig,
              },
            });
            montoReasignadoEnLibro = totalCargadoPrevio;
          }
        }

        const totalConsumoPendiente =
          current.orders
            .filter((o) => !o.paidAt && o.status !== "PAID")
            .reduce((s, o) => s + o.total, 0) +
          current.servicios.reduce((s, sv) => s + sv.total, 0);

        return {
          ok: true,
          yaAsignado: false,
          asignadoPor: quien,
          autorizadoPor,
          montoReasignadoEnLibro: montoReasignadoEnLibro / 100,
          consumoEnSesion: totalConsumoPendiente / 100,
          session: serialize(updatedSession as unknown as Record<string, unknown>),
        };
      });

      return NextResponse.json(assignResult);
    }

    const parsed = closeSessionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
    }

    const paymentInputs = parsed.data.payments;
    const cobrarAlojamiento = parsed.data.cobrarAlojamiento;
    /* Lo que entra a la caja de verdad. "A su cuenta" NO es dinero que
       entra: es deuda que se anota en el libro del cliente.
       Antes esta suma incluía el ON_ACCOUNT, así que al cobrar a cuenta
       el balance daba cero, no se escribía el cargo en el libro y las
       órdenes quedaban sin cobrar: el producto se regalaba. */
    const totalPaid = paymentInputs
      .filter((p) => p.method !== "ON_ACCOUNT")
      .reduce((sum, p) => sum + Math.round(p.amount * 100), 0);

    /* Lo que se va a la cuenta del cliente. */
    const totalAlaCuenta = paymentInputs
      .filter((p) => p.method === "ON_ACCOUNT")
      .reduce((sum, p) => sum + Math.round(p.amount * 100), 0);

    // Run entire close operation inside a transaction to prevent race conditions.
    // Session read + status check + close happen atomically.
    const result = await prisma.$transaction(async (tx) => {
      const session = await tx.serviceSession.findUnique({
        where: { id: sessionId },
        include: {
          orders: {
            include: {
              payments: {
                where: { status: "COMPLETED" },
                select: { id: true, amount: true, method: true },
              },
            },
          },
          customer: true,
          booking: true,
        },
      });

      if (!session) throw new Error("NOT_FOUND");
      if (session.status === "CLOSED") throw new Error("ALREADY_CLOSED");

      /* ── Reclamar la sesión ANTES de cobrar ─────────────────────────
         Leer y comprobar `status === CLOSED` no basta: dos peticiones
         simultáneas (doble toque en el botón, o un reintento porque la
         respuesta tardó) leen las dos OPEN y las dos escriben el cargo
         en el libro del cliente.

         Eso pasó con la cuenta de $30 de Miguel y Sonia el 26/11: dos
         cargos idénticos en el mismo,minuto para la misma sesión.

         updateMany con status OPEN en el filtro es atómico: solo UNA
         petición puede ganarlo (count === 1). La segunda ve count === 0
         y se va con ALREADY_CLOSED sin tocar dinero. */
      const reclamo = await tx.serviceSession.updateMany({
        where: { id: sessionId, status: "OPEN" },
        data: { status: "CLOSING" },
      });
      if (reclamo.count === 0) throw new Error("ALREADY_CLOSED");

      /* ── El cobro NO se detiene por falta de entrega ─────────────────
         Pablo: "si pagan antes de entregar el producto está perfecto. No
         hay que detenerse."

         El dinero y la entrega son carriles distintos. Se cobra siempre
         que se pida cobrar: el cliente puede pagar y esperar su producto.
         Lo que no puede pasar es CERRAR la cuenta con algo sin entregar.
         Ese bloqueo va más abajo, justo antes de cerrar.

         Antes estaba aquí arriba y mataba la llamada completa, así que
         cobrar una coca cola sin entregarla devolvía un error que ni
         siquiera explicaba qué pasaba. */
      const sinEntregar = session.orders.filter(
        (o) =>
          o.status !== "CANCELLED" &&
          !o.entregadoAt &&
          o.status !== "SERVED" &&
          o.status !== "PAID"
      );

      /* Órdenes con dinero pendiente. Ahora la verdad del pago vive en
         paidAt Y en sus Payment COMPLETED: si una orden ya tiene pagos
         COMPLETED cubriendo su total (por ejemplo, cobros previos o antes
         del backfill de paidAt), NO se vuelve a cobrar aunque siga sin
         entregar. */
      const ordersNoCanceladas = session.orders.filter(
        (o) => o.status !== "CANCELLED"
      );
      const yaCubiertaPorPagos = (o: (typeof ordersNoCanceladas)[number]) => {
        const pagado = o.payments.reduce((s, p) => s + p.amount, 0);
        return o.total > 0 && pagado >= o.total;
      };
      const unpaidOrders = ordersNoCanceladas.filter(
        (o) => !o.paidAt && o.status !== "PAID" && !yaCubiertaPorPagos(o)
      );
      const consumo = unpaidOrders.reduce((sum, o) => sum + o.total, 0);

      /* Si hay órdenes con paidAt = null que YA tenían Payment COMPLETED
         cubriendo su total, se normaliza su paidAt para cerrar la grieta. */
      const ordenesParaNormalizarPaidAt = ordersNoCanceladas.filter(
        (o) => !o.paidAt && yaCubiertaPorPagos(o)
      );

      /* Servicios vendidos en la cuenta: motos, bicis, vuelos. Se cobran
         junto con la comida, en el mismo ticket. Antes no existían y la
         renta no tenía dónde cobrarse. */
      const serviciosDeLaCuenta = await tx.servicioCuenta.findMany({
        where: { serviceSessionId: sessionId },
      });
      const totalServiciosBruto = serviciosDeLaCuenta.reduce((sum, s) => sum + s.total, 0);

      /* Lo que ya se cubrió previamente a nivel sesión (sin orden) o en el
         libro de cargos de esta sesión, para que re-invocar PUT sobre una
         sesión que siguió OPEN por falta de entrega sea 100% idempotente. */
      const pagosPreviosSesion = await tx.payment.aggregate({
        where: {
          serviceSessionId: sessionId,
          orderId: null,
          status: "COMPLETED",
          method: { not: "ON_ACCOUNT" },
        },
        _sum: { amount: true },
      });
      const yaPagadoNivelSesion = pagosPreviosSesion._sum.amount ?? 0;

      const cargosPreviosLibro = session.customerId
        ? await tx.customerLedgerEntry.aggregate({
            where: {
              serviceSessionId: sessionId,
              customerId: session.customerId,
              type: "CHARGE",
            },
            _sum: { amount: true },
          })
        : { _sum: { amount: 0 } };
      const yaCargadoEnLibro = cargosPreviosLibro._sum.amount ?? 0;

      const consumoYaCubierto = ordersNoCanceladas
        .filter((o) => o.paidAt || o.status === "PAID" || yaCubiertaPorPagos(o))
        .reduce((s, o) => s + o.total, 0);
      /* Crédito previo en libro que exceda órdenes ya marcadas a cuenta,
         más pagos de sesión sin orden: cubre servicios ya cobrados antes. */
      const totalServicios = Math.max(
        0,
        totalServiciosBruto - yaPagadoNivelSesion - Math.max(0, yaCargadoEnLibro - consumoYaCubierto)
      );

      /* Cuenta unificada: si esta cuenta está vinculada a una reserva y
         se pidió cobrar el alojamiento, se suma lo que falte pagar de la
         reserva. Si la reserva ya está pagada, su saldo es 0 y no se
         vuelve a cobrar — eso es justo lo que hay que evitar. */
      let saldoAlojamiento = 0;
      if (session.booking && cobrarAlojamiento) {
        const b = session.booking;
        saldoAlojamiento = b.paymentStatus === "paid"
          ? 0
          : Math.max(0, b.totalPrice - b.amountPaid);

        if (saldoAlojamiento > 0) {
          const pagadoAhora = b.amountPaid + saldoAlojamiento;
          await tx.booking.update({
            where: { id: b.id },
            data: {
              amountPaid: pagadoAhora,
              paymentStatus: pagadoAhora >= b.totalPrice ? "paid" : "unpaid",
              status: b.status === "pending" ? "confirmed" : b.status,
            },
          });
        }
      }

      const totalOwed = consumo + totalServicios + saldoAlojamiento;

      const isCustomer = Boolean(session.customerId);
      if (!isCustomer && totalPaid < totalOwed) {
        throw new Error("UNPAID_ORDERS");
      }

      /* ── UN SOLO Payment por cobro (con idempotencia por orden) ───────
         Antes se creaba uno a nivel sesión Y otro por cada orden con el
         mismo dinero, y además al cobrar en efectivo/tarjeta sin entregar
         nunca se escribía Order.paidAt, así que volver a pulsar "Cobrar"
         creaba otro Payment COMPLETED por las mismas órdenes (hasta 8×).

         Ahora:
           1. Solo se cobran órdenes en unpaidOrders (que ya excluye
              órdenes con paidAt o con Payment COMPLETED cubriendo total).
           2. Se verifica dentro de la transacción que cada orden no tenga
              ya pagos COMPLETED cubriendo order.total.
           3. TODA orden cubierta por el cobro (contado, tarjeta,
              transferencia o a cuenta) recibe paidAt = now.
           4. Cuando totalOwed === 0 (sesión ya cobrada que solo esperaba
              entrega), no se crean pagos sobrantes ni cargos extra. */
      const pagosCreados: Array<{ id: string; amount: number; method: string }> = [];
      const metodoPagoPrincipal = paymentInputs[0]?.method ?? "CASH";
      const metodoPagoReal =
        paymentInputs.find((p) => p.method !== "ON_ACCOUNT")?.method ?? metodoPagoPrincipal;
      const ahora = new Date();

      /* Normalizar paidAt en órdenes que ya tenían Payment COMPLETED */
      for (const order of ordenesParaNormalizarPaidAt) {
        await tx.order.update({
          where: { id: order.id },
          data: { paidAt: ahora },
        });
      }

      /* 1. Un pago por orden, cubriendo con dinero real primero (si lo hay)
            y el resto a cuenta (ON_ACCOUNT) cuando hay pago mixto.
            Si una orden de $200 se paga $100 CASH + $100 ON_ACCOUNT, se
            crean 2 Payment: $100 CASH (entra a caja) y $100 ON_ACCOUNT
            (deuda), para que la caja no infle $100 inexistentes y el libro
            sí registre los $100 de CHARGE. */
      const pagosRealesCola = paymentInputs
        .filter((p) => p.method !== "ON_ACCOUNT" && p.amount > 0)
        .map((p) => ({ method: p.method, restante: Math.round(p.amount * 100) }));
      // Capar el dinero real total al totalOwed para no crear sobrantes fantasma
      let restanteRealAplicable = Math.min(totalPaid, totalOwed);
      const ordenesCobradasAhora: Array<(typeof unpaidOrders)[number]> = [];

      for (const order of unpaidOrders) {
        const montoOrden = order.total;
        if (montoOrden <= 0) {
          ordenesCobradasAhora.push(order);
          continue;
        }

        // Doble candado de idempotencia dentro de la transacción
        const pagosOrdenExistentes = await tx.payment.aggregate({
          where: { orderId: order.id, status: "COMPLETED" },
          _sum: { amount: true },
        });
        if ((pagosOrdenExistentes._sum.amount ?? 0) >= montoOrden) {
          await tx.order.update({
            where: { id: order.id },
            data: { paidAt: ahora },
          });
          continue;
        }

        let faltaOrden = montoOrden;

        // Consumir primero pagos reales (CASH / CARD / TRANSFER)
        for (const pr of pagosRealesCola) {
          if (faltaOrden <= 0 || restanteRealAplicable <= 0) break;
          if (pr.restante <= 0) continue;
          const asignar = Math.min(faltaOrden, pr.restante, restanteRealAplicable);
          if (asignar <= 0) continue;

          const creado = await tx.payment.create({
            data: {
              orderId: order.id,
              serviceSessionId: sessionId,
              customerId: session.customerId,
              amount: asignar,
              method: pr.method,
              status: "COMPLETED",
              paidAt: ahora,
            },
          });
          pagosCreados.push({ id: creado.id, amount: asignar, method: creado.method });
          pr.restante -= asignar;
          restanteRealAplicable -= asignar;
          faltaOrden -= asignar;
        }

        // Lo que no se cubrió con dinero real se registra ON_ACCOUNT
        if (faltaOrden > 0) {
          const creado = await tx.payment.create({
            data: {
              orderId: order.id,
              serviceSessionId: sessionId,
              customerId: session.customerId,
              amount: faltaOrden,
              method: "ON_ACCOUNT",
              status: "COMPLETED",
              paidAt: ahora,
            },
          });
          pagosCreados.push({ id: creado.id, amount: faltaOrden, method: creado.method });
        }

        ordenesCobradasAhora.push(order);
      }

      /* 2. Lo que sobró del pago REAL (ej. cubriendo servicios o alojamiento)
            va como pago de la cuenta, sin orden — pero NUNCA excediendo
            lo realmente pendiente (totalOwed), para evitar crear pagos
            fantasma cuando el frontend reenvía el total en una sesión ya
            cobrada que seguía abierta esperando entrega. */
      const marcadoPorOrdenes = pagosCreados
        .filter((p) => p.method !== "ON_ACCOUNT")
        .reduce((s, p) => s + p.amount, 0);
      const pagoRealAplicable = Math.min(totalPaid, totalOwed);
      const sobrante = pagoRealAplicable - marcadoPorOrdenes;
      if (sobrante > 0) {
        const creado = await tx.payment.create({
          data: {
            serviceSessionId: sessionId,
            customerId: session.customerId,
            amount: sobrante,
            method: metodoPagoReal,
            status: "COMPLETED",
            paidAt: ahora,
          },
        });
        pagosCreados.push({ id: creado.id, amount: sobrante, method: creado.method });
      }

      /* 3. Marcar paidAt en TODA orden cubierta por este cobro — FUERA del
            if de ON_ACCOUNT. Antes estaba dentro de `if (customerId && deuda > 0)`,
            así que las órdenes cobradas en efectivo/tarjeta quedaban con
            paidAt = NULL y se volvían a cobrar si la sesión seguía OPEN. */
      for (const order of ordenesCobradasAhora) {
        await tx.order.update({
          where: { id: order.id },
          data: { paidAt: ahora },
        });
        await tx.orderStatusEvent.create({
          data: {
            orderId: order.id,
            fromStatus: order.status,
            toStatus: order.status, // la cocina no se mueve
            actorName: quien,
            reason: "Cobro registrado",
          },
        });
      }

      /* 4. Cargo al libro del cliente: calcular la deuda SIEMPRE contra
            las órdenes/servicios REALES sin pagar (totalOwed), nunca
            confiar en `totalAlaCuenta` del body cuando `totalOwed === 0`.
            Además verificar dentro de la transacción que el total de
            CHARGE para esta sesión no exceda su consumo real a crédito. */
      const aCuentaEfectivo =
        totalOwed > 0
          ? Math.min(totalAlaCuenta, Math.max(0, totalOwed - pagoRealAplicable))
          : 0;
      const balance = Math.max(0, totalOwed - pagoRealAplicable - aCuentaEfectivo);
      const deudaCalculada = aCuentaEfectivo + balance;

      let deuda = 0;
      if (session.customerId && deudaCalculada > 0 && totalOwed > 0) {
        /* Techo absoluto de cargos a cuenta para esta sesión:
           consumo total no cancelado + servicios + alojamiento cobrado ahora
           menos lo efectivamente cobrado con dinero real en esta sesión. */
        const consumoTotalSesion = ordersNoCanceladas.reduce((s, o) => s + o.total, 0);
        const pagadoRealOrdenes = ordersNoCanceladas.reduce(
          (s, o) =>
            s +
            o.payments
              .filter((p) => p.method !== "ON_ACCOUNT")
              .reduce((ps, p) => ps + p.amount, 0),
          0
        );
        const pagadoRealAhora = pagosCreados
          .filter((p) => p.method !== "ON_ACCOUNT")
          .reduce((s, p) => s + p.amount, 0);
        const maximoCargableSesion = Math.max(
          0,
          consumoTotalSesion +
            totalServiciosBruto +
            saldoAlojamiento -
            (pagadoRealOrdenes + yaPagadoNivelSesion + pagadoRealAhora)
        );
        const faltantePorCargar = Math.max(0, maximoCargableSesion - yaCargadoEnLibro);
        deuda = Math.min(deudaCalculada, faltantePorCargar);
      }

      if (session.customerId && deuda > 0) {
        await tx.customerLedgerEntry.create({
          data: {
            customerId: session.customerId,
            amount: deuda,
            type: "CHARGE",
            serviceSessionId: sessionId,
            note: `Saldo de sesión: ${session.label}`,
          },
        });
      }

      /* ── Si falta entregar: se cobra, pero la cuenta NO se cierra ────
         Pablo: "si pagan antes de entregar el producto está perfecto. No
         hay que detenerse. La orden se cierra cuando está pagado y
         entregado; si no, está bien que esté incompleto."

         Antes se lanzaba un error aquí y, como todo va en una transacción,
         se revertía también el cobro: el dinero entraba en la mano del
         cajero pero no quedaba registrado. Ahora la transacción vuelve
         con una marca de "cobrada, sigue abierta" y la sesión se queda
         OPEN con su pago anotado. */
      const faltan = sinEntregar.length;

      const closed =
        faltan === 0
          ? await tx.serviceSession.update({
              where: { id: sessionId },
              data: { status: "CLOSED", closedAt: new Date() },
              include: { customer: true },
            })
          /* ── Soltar el candado si la cuenta sigue abierta ──────────
             Cuando falta entregar, Pablo decidió que se cobra igual pero
             la cuenta NO se cierra. En ese caso hay que devolver el
             status a OPEN, si no la sesión queda atorada en CLOSING y
             nadie puede volver a cobrarla ni cerrarla.

             El candado SOLO debe durar lo que dura esta transacción. */
          : await tx.serviceSession.update({
              where: { id: sessionId },
              data: { status: "OPEN" },
              include: { customer: true },
            });

      return {
        session: closed,
        totalOwed,
        totalPaid,
        balance,
        /* true = se cobró pero la cuenta sigue abierta esperando entrega */
        sigueAbierta: faltan > 0,
        faltanPorEntregar: faltan,
        desglose: {
          consumoRestaurante: consumo / 100,
          servicios: totalServicios / 100,
          alojamiento: saldoAlojamiento / 100,
        },
      };
    });


      return NextResponse.json(result);
  } catch (err) {
    const message = (err as Error).message;
    if (message === "NOT_FOUND") {
      return NextResponse.json({ error: "Sesión no encontrada" }, { status: 404 });
    }
    if (message === "CUSTOMER_NOT_FOUND") {
      return NextResponse.json({ error: "Cliente no encontrado" }, { status: 404 });
    }
    if (message.startsWith("PIN_REQUERIDO:")) {
      return NextResponse.json(
        { error: message.replace("PIN_REQUERIDO:", "") },
        { status: 403 }
      );
    }
    if (message === "ALREADY_CLOSED") {
      return NextResponse.json({ error: "Sesión ya cerrada" }, { status: 409 });
    }
    if (message === "UNPAID_ORDERS") {
      return NextResponse.json(
        { error: "Hay órdenes sin pagar. Usa 'Pagar' antes de cerrar la sesión." },
        { status: 409 }
      );
    }

    /* La cuenta solo cierra cuando todo está pagado Y entregado. Si falta
       entregar, se dice CUÁNTAS y QUÉ hacer, no un "error al cerrar" que no
       explica nada. Pablo lo vivió: cobró una coca cola sin entregarla y
       solo vio un mensaje genérico. */
    if (message.startsWith("FALTA_ENTREGAR:")) {
      const cuantas = Number(message.split(":")[1] ?? 0);
      return NextResponse.json(
        {
          error:
            cuantas === 1
              ? "Falta entregar 1 orden. Entrégala antes de cobrar: la cuenta cierra cuando todo está pagado y entregado."
              : `Faltan entregar ${cuantas} órdenes. Entrégalas antes de cobrar: la cuenta cierra cuando todo está pagado y entregado.`,
          faltanPorEntregar: cuantas,
          codigo: "FALTA_ENTREGAR",
        },
        { status: 409 }
      );
    }

    console.error("[PUT /api/admin/restaurant/sessions/[sessionId]]", err);
    return NextResponse.json({ error: "Error al cerrar sesión" }, { status: 500 });
  }
}
