import { prisma } from "@/lib/prisma";
import { diaClaveMx, diaLargoMx, fechaMx, horaMx } from "@/lib/fechas-mx";

/**
 * Estado de cuenta de un cliente: TODO lo que consumió, de dónde vino,
 * cuánto pagó y cuánto debe.
 *
 * ── Por qué existe este archivo ──────────────────────────────────────
 * La ficha del cliente y el correo del estado de cuenta construían cada
 * uno su propia versión, recorriendo SOLO customer.sessions[].orders[].
 * Eso dejaba fuera todo el café: los pedidos de mostrador se crean con
 * serviceSessionId = null (src/lib/venta-mostrador.ts), y el vínculo con
 * la persona queda únicamente en Payment.customerId.
 *
 * Pablo: "el detalle de lo que se vende en el café no se ve detallado en
 * la cuenta del cliente. Se puede ver el cobro, pero no cuál fue el
 * consumo".
 *
 * El caso real: Juan Pablo Seeliger debía $255 y la ficha mostraba $195.
 * Los $60 del café estaban en el libro pero no en el detalle.
 *
 * Ahora los dos usan ESTE helper, así que la pantalla y el correo nunca
 * pueden decir cosas distintas.
 *
 * ── Lo que decidió Pablo ─────────────────────────────────────────────
 *  · Se muestra TODO lo consumido, incluido lo que ya pagó en efectivo
 *    en el café, con el pagado y el saldo a la vista.
 *  · Los servicios y el alojamiento también aparecen, pero separados por
 *    área, con subtotal cada una.
 */

export type RenglonEstado = {
  fecha: Date;
  area: string;          // "Restaurante" | "Café del Despegue" | "Servicios" | "Alojamiento"
  nombre: string;
  cantidad: number;
  variante: string | null;
  modificadores: string[];
  precioUnitario: number; // pesos
  total: number;          // pesos
  pagadoAparte?: boolean; // se cobró en el momento (efectivo del café)
};

export type DiaEstado = {
  dia: string;      // "YYYY-MM-DD" en CDMX
  etiqueta: string; // "domingo 29 de noviembre"
  renglones: RenglonEstado[];
  subtotal: number;
};

export type AreaEstado = {
  area: string;
  renglones: RenglonEstado[];
  subtotal: number;
};

export type EstadoCuenta = {
  dias: DiaEstado[];
  areas: AreaEstado[];
  totalConsumido: number;
  totalPagado: number;
  saldo: number;
  visitas: number;
};

/** Precio real de un renglón: el base MÁS los extras de cada modificador. */
function precioRenglon(it: {
  quantity: number;
  unitPrice: number;
  modifiers: { priceDelta: number }[];
}): number {
  const extras = it.modifiers.reduce((s, m) => s + (m.priceDelta || 0), 0);
  // unitPrice viene en centavos; el resultado se regresa en pesos.
  return (it.quantity * (it.unitPrice + extras)) / 100;
}

const ETIQUETA_AREA: Record<string, string> = {
  restaurante: "Restaurante",
  cafe: "Café del Despegue",
  servicios: "Servicios",
  alojamiento: "Alojamiento",
};

export async function estadoCuentaCliente(customerId: string): Promise<EstadoCuenta> {
  const cliente = await prisma.customer.findUnique({
    where: { id: customerId },
    select: {
      id: true,
      name: true,
      ledgerEntries: {
        select: { amount: true, type: true, createdAt: true },
        orderBy: { createdAt: "asc" },
      },
      /* Servicios cargados sin cuenta abierta (rentas, vuelos). Antes esto
         no existía: todo servicio tenía que colgar de una sesión. Pablo
         pidió poder cargarlos directo al cliente. */
      servicios: {
        where: { serviceSessionId: null },
        select: {
          id: true,
          descripcion: true,
          cantidad: true,
          precioUnitario: true,
          descuentoMonto: true,
          descuentoMotivo: true,
          descuentoAutorizadoPor: true,
          total: true,
          createdAt: true,
        },
      },
      sessions: {
        select: {
          id: true,
          label: true,
          status: true,
          openedAt: true,
          closedAt: true,
          booking: { select: { id: true, startDate: true } },
          servicios: {
            select: {
              id: true,
              descripcion: true,
              cantidad: true,
              precioUnitario: true,
              total: true,
              createdAt: true,
            },
          },
          orders: {
            where: { status: { not: "CANCELLED" } },
            select: {
              id: true,
              createdAt: true,
              ubicacion: { select: { clave: true, nombre: true } },
              orderItems: {
                where: { status: { not: "CANCELLED" } },
                select: {
                  quantity: true,
                  unitPrice: true,
                  menuItem: { select: { name: true } },
                  variant: { select: { name: true } },
                  /* modifierName es el nombre CONGELADO al vender. Antes se
                     leía modifier.name, que cambia si renombran el platillo
                     o si el modificador se borra. */
                  modifiers: { select: { modifierName: true, priceDelta: true } },
                },
              },
            },
          },
          payments: { select: { amount: true, method: true } },
        },
      },
    },
  });

  if (!cliente) throw new Error("Cliente no encontrado");

  const renglones: RenglonEstado[] = [];

  /* ── 1. Comida servida dentro de una cuenta (mesa, barra, walk-in) ─── */
  for (const s of cliente.sessions) {
    for (const o of s.orders) {
      const area = ETIQUETA_AREA[o.ubicacion?.clave ?? "restaurante"] ?? "Restaurante";
      for (const it of o.orderItems) {
        renglones.push({
          fecha: o.createdAt,
          area,
          nombre: it.menuItem?.name ?? "Platillo",
          cantidad: it.quantity,
          variante: it.variant?.name ?? null,
          modificadores: it.modifiers.map((m) => m.modifierName),
          precioUnitario: (it.unitPrice + it.modifiers.reduce((x, m) => x + (m.priceDelta || 0), 0)) / 100,
          total: precioRenglon(it),
        });
      }
    }
  }

  /* ── 2. Servicios cargados a la cuenta (rentas, vuelos) ────────────── */
  for (const s of cliente.sessions) {
    for (const sv of s.servicios) {
      renglones.push({
        fecha: sv.createdAt,
        area: ETIQUETA_AREA.servicios,
        nombre: sv.descripcion,
        cantidad: sv.cantidad,
        variante: null,
        modificadores: [],
        precioUnitario: sv.precioUnitario / 100,
        total: sv.total / 100,
      });
    }
  }

  /* ── 2b. Servicios cargados directo al cliente, sin cuenta ──────────
     Renta de moto, vuelo en parapente: cosas que no tienen nada que ver
     con que el cliente esté pidiendo de comer. */
  for (const sv of cliente.servicios) {
    renglones.push({
      fecha: sv.createdAt,
      area: ETIQUETA_AREA.servicios,
      nombre: sv.descripcion,
      cantidad: sv.cantidad,
      variante: null,
      modificadores: sv.descuentoMonto && sv.descuentoMonto > 0
        ? [`Descuento $${(sv.descuentoMonto / 100).toFixed(0)}`]
        : [],
      precioUnitario: sv.precioUnitario / 100,
      total: sv.total / 100,
    });
  }

  /* ── 3. Pedidos del café SIN cuenta, ligados por el pago ─────────────
     Aquí vivía el hueco: los 59 pedidos de mostrador del café tienen
     serviceSessionId = null y el vínculo con la persona solo está en
     Payment.customerId. Antes no se consultaban, así que su consumo no
     aparecía en la ficha — solo el cargo en el libro. */
  const idsYaContados = new Set(
    cliente.sessions.flatMap((s) => s.orders.map((o) => o.id))
  );

  const sueltas = await prisma.order.findMany({
    where: {
      serviceSessionId: null,
      status: { notIn: ["CANCELLED", "DRAFT", "PENDING_PAYMENT"] },
      payments: { some: { customerId } },
    },
    select: {
      id: true,
      createdAt: true,
      source: true,
      ubicacion: { select: { clave: true, nombre: true } },
      orderItems: {
        where: { status: { not: "CANCELLED" } },
        select: {
          quantity: true,
          unitPrice: true,
          menuItem: { select: { name: true } },
          variant: { select: { name: true } },
          modifiers: { select: { modifierName: true, priceDelta: true } },
        },
      },
      payments: {
        where: { customerId },
        select: { method: true },
      },
    },
    orderBy: { createdAt: "asc" },
  });

  for (const o of sueltas) {
    if (idsYaContados.has(o.id)) continue;
    idsYaContados.add(o.id);

    const area = ETIQUETA_AREA[o.ubicacion?.clave ?? "restaurante"] ?? "Restaurante";
    /* Si se cobró en el momento (efectivo/tarjeta), se marca el renglón:
       el cliente ve que ese consumo ya está saldado y no lo confunde con
       deuda. Lo cargado "a su cuenta" no lleva esta marca. */
    const pagadoAparte = o.payments.some((p) => p.method !== "ON_ACCOUNT");

    for (const it of o.orderItems) {
      renglones.push({
        fecha: o.createdAt,
        area,
        nombre: it.menuItem?.name ?? "Platillo",
        cantidad: it.quantity,
        variante: it.variant?.name ?? null,
        modificadores: it.modifiers.map((m) => m.modifierName),
        precioUnitario: (it.unitPrice + it.modifiers.reduce((x, m) => x + (m.priceDelta || 0), 0)) / 100,
        total: precioRenglon(it),
        pagadoAparte,
      });
    }
  }

  /* ── 4. Agrupar por día (hora de México) y por área ──────────────── */
  renglones.sort((a, b) => a.fecha.getTime() - b.fecha.getTime());

  const porDia = new Map<string, RenglonEstado[]>();
  for (const r of renglones) {
    const clave = diaClaveMx(r.fecha);
    (porDia.get(clave) ?? porDia.set(clave, []).get(clave)!).push(r);
  }

  const dias: DiaEstado[] = [...porDia.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : -1)) // más reciente primero
    .map(([dia, rs]) => ({
      dia,
      etiqueta: diaLargoMx(rs[0].fecha),
      renglones: rs,
      subtotal: Math.round(rs.reduce((s, r) => s + r.total, 0) * 100) / 100,
    }));

  const porArea = new Map<string, RenglonEstado[]>();
  for (const r of renglones) {
    (porArea.get(r.area) ?? porArea.set(r.area, []).get(r.area)!).push(r);
  }

  const areas: AreaEstado[] = [...porArea.entries()].map(([area, rs]) => ({
    area,
    renglones: rs,
    subtotal: Math.round(rs.reduce((s, r) => s + r.total, 0) * 100) / 100,
  }));

  const totalConsumido = Math.round(renglones.reduce((s, r) => s + r.total, 0) * 100) / 100;

  /* Lo pagado NO se calcula sumando payments: los pagos "A su cuenta"
     (ON_ACCOUNT) no son dinero que entró, son la deuda misma. Se cuenta lo
     que sí se cobró en el momento, más los abonos del libro. */
  const pagadoAparte = renglones
    .filter((r) => r.pagadoAparte)
    .reduce((s, r) => s + r.total, 0);

  const abonos = cliente.ledgerEntries
    .filter((e) => e.type === "PAYMENT")
    .reduce((s, e) => s + Math.abs(e.amount), 0) / 100;

  /* El saldo sale del libro contable, que es la fuente de verdad de la
     deuda. Igual que en la ficha. */
  const saldo = Math.round(cliente.ledgerEntries.reduce((s, e) => s + e.amount, 0)) / 100;

  return {
    dias,
    areas,
    totalConsumido,
    totalPagado: Math.round((pagadoAparte + abonos) * 100) / 100,
    saldo,
    visitas: cliente.sessions.length,
  };
}
