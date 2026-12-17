import { prisma } from "@/lib/prisma";
import { diaClaveMx, diaLargoMx, horaMx } from "@/lib/fechas-mx";

/**
 * Estado de cuenta de un cliente: TODO lo que consumió, cómo lo pagó, y
 * a cuánto asciende su saldo.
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
 * consumo". El caso real: Juan Pablo Seeliger debía $255 y la ficha
 * mostraba $195.
 *
 * ── Cómo se lee (lo que pidió Pablo) ─────────────────────────────────
 * "que se pueda ver un poquito más como un ledger entry donde se pueda
 * identificar los pagos. Es decir, que cada orden diga si se pagó en
 * efectivo, tarjeta o a crédito y luego se registren los pagos también
 * como efectivo o tarjeta. Así el resumen contiene todo lo relevante para
 * que un cliente entienda su estatus".
 *
 * Así que NO es una lista de consumos: es un libro. Cada día lleva sus
 * movimientos en orden cronológico:
 *
 *   12:07  Cerveza Victoria          $45     Efectivo ✓
 *   20:35  Panqué de Mantequilla     $60     A su cuenta
 *   20:40  Abono                     −$60    Transferencia
 *   ─────────────────────────────────────────
 *   Subtotal del día  $105 · Pagado $105 · Saldo $0
 *
 * ── Lo que decidió Pablo ─────────────────────────────────────────────
 *  · Se muestra TODO lo consumido, incluido lo que ya pagó en efectivo.
 *  · Los servicios y el alojamiento también, con subtotal por área.
 */

const ETIQUETA_AREA: Record<string, string> = {
  restaurante: "Restaurante",
  cafe: "Café del Despegue",
  servicios: "Servicios",
  alojamiento: "Alojamiento",
};

/** Cómo se le dice al cliente que pagó. */
const ETIQUETA_PAGO: Record<string, string> = {
  CASH: "Efectivo",
  CARD: "Tarjeta",
  TRANSFER: "Transferencia",
  MP: "Tarjeta (en línea)",
  ON_ACCOUNT: "A su cuenta",
  OTHER: "Otro",
};

export type Movimiento = {
  tipo: "CARGO" | "ABONO";
  fecha: Date;
  hora: string;
  area: string;
  nombre: string;
  cantidad: number;
  variante: string | null;
  modificadores: string[];
  precioUnitario: number; // pesos
  /** Cómo se pagó este cargo, o con qué se abonó. */
  formaPago: string;
  metodo: string;
  pagado: boolean;
  total: number; // pesos; en los abonos viene en negativo
};

export type DiaEstado = {
  dia: string;
  etiqueta: string;
  movimientos: Movimiento[];
  cargos: number;
  abonos: number;
  pagado: number;
  saldo: number;
};

export type AreaEstado = {
  area: string;
  renglones: Array<{
    fecha: Date;
    nombre: string;
    cantidad: number;
    variante: string | null;
    modificadores: string[];
    precioUnitario: number;
    total: number;
    pagadoAparte?: boolean;
  }>;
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

/**
 * Determina si `OrderItem.unitPrice` ya trae sumado `priceDelta` en una orden.
 * En órdenes MOSTRADOR y ONLINE (creadas por `calcularCarrito()`), `unitPrice`
 * ya incluye modificadores; además validamos contra `Order.total` (igual que
 * `dashboard-reportes.ts`) para no cobrar doble los extras en el estado de cuenta.
 */
function unitPriceYaIncluyeMods(orden: {
  source?: string | null;
  total: number;
  orderItems: Array<{
    quantity: number;
    unitPrice: number;
    modifiers: { priceDelta: number }[];
  }>;
}): boolean {
  if (orden.source === "MOSTRADOR" || orden.source === "ONLINE") {
    return true;
  }
  const sumaSoloBase = orden.orderItems.reduce(
    (acc, it) => acc + it.unitPrice * it.quantity,
    0
  );
  const sumaConMods = orden.orderItems.reduce((acc, it) => {
    const extras = it.modifiers.reduce((s, m) => s + (m.priceDelta || 0), 0);
    return acc + (it.unitPrice + extras) * it.quantity;
  }, 0);
  return sumaSoloBase === orden.total && sumaSoloBase !== sumaConMods;
}

function precioUnitarioRenglon(
  it: {
    unitPrice: number;
    modifiers: { priceDelta: number }[];
  },
  yaIncluyeMods: boolean
): number {
  const extras = yaIncluyeMods
    ? 0
    : it.modifiers.reduce((s, m) => s + (m.priceDelta || 0), 0);
  return (it.unitPrice + extras) / 100;
}

function precioRenglon(
  it: {
    quantity: number;
    unitPrice: number;
    modifiers: { priceDelta: number }[];
  },
  yaIncluyeMods: boolean
): number {
  const extras = yaIncluyeMods
    ? 0
    : it.modifiers.reduce((s, m) => s + (m.priceDelta || 0), 0);
  return (it.quantity * (it.unitPrice + extras)) / 100;
}

export async function estadoCuentaCliente(customerId: string): Promise<EstadoCuenta> {
  const cliente = await prisma.customer.findUnique({
    where: { id: customerId },
    select: {
      id: true,
      name: true,
      ledgerEntries: {
        select: { amount: true, type: true, note: true, createdAt: true },
        orderBy: { createdAt: "asc" },
      },
      servicios: {
        where: { serviceSessionId: null },
        select: {
          id: true,
          descripcion: true,
          cantidad: true,
          precioUnitario: true,
          descuentoMonto: true,
          total: true,
          createdAt: true,
        },
      },
      sessions: {
        select: {
          id: true,
          label: true,
          openedAt: true,
          servicios: {
            select: {
              id: true,
              descripcion: true,
              cantidad: true,
              precioUnitario: true,
              descuentoMonto: true,
              total: true,
              createdAt: true,
            },
          },
          orders: {
            where: { status: { not: "CANCELLED" } },
            select: {
              id: true,
              source: true,
              total: true,
              createdAt: true,
              entregadoAt: true,
              statusEvents: {
                where: { toStatus: "SERVED" },
                select: { fromStatus: true, timestamp: true },
                orderBy: [{ timestamp: "asc" }, { id: "asc" }],
              },
              ubicacion: { select: { clave: true } },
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
                where: { status: "COMPLETED" },
                select: { method: true, amount: true, createdAt: true },
                orderBy: { createdAt: "asc" },
              },
            },
          },
          payments: {
            where: { status: "COMPLETED", orderId: null },
            select: { method: true, amount: true, createdAt: true },
            orderBy: { createdAt: "asc" },
          },
        },
      },
    },
  });

  if (!cliente) throw new Error("Cliente no encontrado");

  const cargos: Movimiento[] = [];
  const abonos: Movimiento[] = [];

  /** Agrega un cargo con la forma de pago que le corresponde. */
  function agregarCargo(base: {
    fecha: Date;
    area: string;
    nombre: string;
    cantidad: number;
    variante: string | null;
    modificadores: string[];
    precioUnitario: number;
    total: number;
    pagos: { method: string }[];
  }) {
    /* Un cargo puede tener varios pagos (mitad efectivo, mitad tarjeta).
       Si los hay, se dice cómo se cubrió; si no, quedó a cuenta. */
    const metodos = [...new Set(base.pagos.map((p) => p.method).filter((m) => m !== "ON_ACCOUNT"))];
    const metodo = metodos.length > 0 ? metodos[0] : "ON_ACCOUNT";
    const formaPago =
      metodos.length > 1
        ? metodos.map((m) => ETIQUETA_PAGO[m] ?? m).join(" + ")
        : ETIQUETA_PAGO[metodo] ?? metodo;

    cargos.push({
      tipo: "CARGO",
      fecha: base.fecha,
      hora: horaMx(base.fecha),
      area: base.area,
      nombre: base.nombre,
      cantidad: base.cantidad,
      variante: base.variante,
      modificadores: base.modificadores,
      precioUnitario: base.precioUnitario,
      formaPago,
      metodo,
      pagado: metodo !== "ON_ACCOUNT",
      total: base.total,
    });
  }

  /** Fecha de entrega real de la orden (entregadoAt → evento SERVED → createdAt).
   *  Pablo: mostrar la hora de entrega porque es cuando el cliente recuerda su consumo. */
  function fechaEntregaOrden(o: {
    entregadoAt: Date | null;
    createdAt: Date;
    statusEvents: Array<{ fromStatus: string; timestamp: Date }>;
  }): Date {
    if (o.entregadoAt) return o.entregadoAt;
    const ev =
      o.statusEvents.find((e) => e.fromStatus !== "SERVED") ?? o.statusEvents[0];
    return ev?.timestamp ?? o.createdAt;
  }

  /* ── 1. Comida de las cuentas (mesa, barra, walk-in) ──────────────── */
  for (const s of cliente.sessions) {
    for (const o of s.orders) {
      const area = ETIQUETA_AREA[o.ubicacion?.clave ?? "restaurante"] ?? "Restaurante";
      const incluyeMods = unitPriceYaIncluyeMods(o);
      const fechaConsumo = fechaEntregaOrden(o);
      for (const it of o.orderItems) {
        agregarCargo({
          fecha: fechaConsumo,
          area,
          nombre: it.menuItem?.name ?? "Platillo",
          cantidad: it.quantity,
          variante: it.variant?.name ?? null,
          modificadores: it.modifiers.map((m) => m.modifierName),
          precioUnitario: precioUnitarioRenglon(it, incluyeMods),
          total: precioRenglon(it, incluyeMods),
          pagos: o.payments,
        });
      }
    }

    /* Servicios que cuelgan de esta cuenta. */
    for (const sv of s.servicios) {
      agregarCargo({
        fecha: sv.createdAt,
        area: ETIQUETA_AREA.servicios,
        nombre: sv.descripcion,
        cantidad: sv.cantidad,
        variante: null,
        modificadores:
          sv.descuentoMonto && sv.descuentoMonto > 0
            ? [`Descuento $${(sv.descuentoMonto / 100).toFixed(0)}`]
            : [],
        precioUnitario: sv.precioUnitario / 100,
        total: sv.total / 100,
        pagos: [],
      });
    }
  }

  /* ── 2. Servicios cargados directo al cliente, sin cuenta ─────────── */
  for (const sv of cliente.servicios) {
    agregarCargo({
      fecha: sv.createdAt,
      area: ETIQUETA_AREA.servicios,
      nombre: sv.descripcion,
      cantidad: sv.cantidad,
      variante: null,
      modificadores:
        sv.descuentoMonto && sv.descuentoMonto > 0
          ? [`Descuento $${(sv.descuentoMonto / 100).toFixed(0)}`]
          : [],
      precioUnitario: sv.precioUnitario / 100,
      total: sv.total / 100,
      pagos: [],
    });
  }

  /* ── 3. Pedidos del café SIN cuenta, ligados por el pago ────────────
     Aquí vivía el hueco: los pedidos de mostrador tienen
     serviceSessionId = null y el vínculo con la persona solo está en
     Payment.customerId. */
  const idsContados = new Set(cliente.sessions.flatMap((s) => s.orders.map((o) => o.id)));

  const sueltas = await prisma.order.findMany({
    where: {
      serviceSessionId: null,
      status: { notIn: ["CANCELLED", "DRAFT", "PENDING_PAYMENT"] },
      payments: { some: { customerId } },
    },
    select: {
      id: true,
      source: true,
      total: true,
      createdAt: true,
      entregadoAt: true,
      statusEvents: {
        where: { toStatus: "SERVED" },
        select: { fromStatus: true, timestamp: true },
        orderBy: [{ timestamp: "asc" }, { id: "asc" }],
      },
      ubicacion: { select: { clave: true } },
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
        where: { customerId, status: "COMPLETED" },
        select: { method: true },
      },
    },
    orderBy: { createdAt: "asc" },
  });

  for (const o of sueltas) {
    if (idsContados.has(o.id)) continue;
    idsContados.add(o.id);

    const area = ETIQUETA_AREA[o.ubicacion?.clave ?? "restaurante"] ?? "Restaurante";
    const incluyeMods = unitPriceYaIncluyeMods(o);
    const fechaConsumo = fechaEntregaOrden(o);
    for (const it of o.orderItems) {
      agregarCargo({
        fecha: fechaConsumo,
        area,
        nombre: it.menuItem?.name ?? "Platillo",
        cantidad: it.quantity,
        variante: it.variant?.name ?? null,
        modificadores: it.modifiers.map((m) => m.modifierName),
        precioUnitario: precioUnitarioRenglon(it, incluyeMods),
        total: precioRenglon(it, incluyeMods),
        pagos: o.payments,
      });
    }
  }

  /* ── 4. Los abonos ────────────────────────────────────────────────
     Pagos que no cubren un renglón concreto: los que se registran a mano
     en la ficha, los de una sesión que se cobra completa, y los pagos de
     mostrador a cuenta. Se muestran como movimientos propios, con su
     método, para que el cliente vea cuándo y cómo abonó. */
  for (const s of cliente.sessions) {
    for (const p of s.payments) {
      /* Los ON_ACCOUNT no son dinero que entró: son la deuda misma. */
      if (p.method === "ON_ACCOUNT") continue;
      abonos.push({
        tipo: "ABONO",
        fecha: p.createdAt,
        hora: horaMx(p.createdAt),
        area: ETIQUETA_AREA.restaurante,
        nombre: `Abono · ${s.label}`,
        cantidad: 1,
        variante: null,
        modificadores: [],
        precioUnitario: p.amount / 100,
        formaPago: ETIQUETA_PAGO[p.method] ?? p.method,
        metodo: p.method,
        pagado: true,
        total: -(p.amount / 100),
      });
    }

    /* Los pagos hechos sobre una orden concreta NO se listan aparte: el
       cargo de arriba ya dice con qué se pagó. Listarlos otra vez los
       contaría doble y el cliente vería un "pagado" que no corresponde. */
  }

  /* Pagos registrados directo al cliente, sin sesión. */
  const pagosSueltos = await prisma.payment.findMany({
    where: {
      customerId,
      serviceSessionId: null,
      orderId: null,
      status: "COMPLETED",
      method: { not: "ON_ACCOUNT" },
    },
    select: { amount: true, method: true, createdAt: true, note: true },
    orderBy: { createdAt: "asc" },
  });

  for (const p of pagosSueltos) {
    abonos.push({
      tipo: "ABONO",
      fecha: p.createdAt,
      hora: horaMx(p.createdAt),
      area: ETIQUETA_AREA.restaurante,
      nombre: p.note ? `Abono · ${p.note}` : "Abono",
      cantidad: 1,
      variante: null,
      modificadores: [],
      precioUnitario: p.amount / 100,
      formaPago: ETIQUETA_PAGO[p.method] ?? p.method,
      metodo: p.method,
      pagado: true,
      total: -(p.amount / 100),
    });
  }

  /* ── 4b. Transferencias de saldo entre clientes ───────────────────────
     Las transferencias solo viven en CustomerLedgerEntry (no tienen Order ni
     Payment porque no entra dinero a caja). Si no se incluyen aquí, el estado
     de cuenta de A y B no explicaría por qué su saldo cambió. */
  for (const e of cliente.ledgerEntries) {
    if (!e.note || (!e.note.startsWith("Transferido de ") && !e.note.startsWith("Sesión "))) {
      continue;
    }
    if (e.type === "CHARGE" && e.amount > 0) {
      cargos.push({
        tipo: "CARGO",
        fecha: e.createdAt,
        hora: horaMx(e.createdAt),
        area: "Transferencia",
        nombre: e.note,
        cantidad: 1,
        variante: null,
        modificadores: [],
        precioUnitario: e.amount / 100,
        formaPago: "Transferencia de saldo",
        metodo: "ON_ACCOUNT",
        pagado: false,
        total: e.amount / 100,
      });
    } else if (e.type === "ADJUSTMENT" && e.amount < 0) {
      abonos.push({
        tipo: "ABONO",
        fecha: e.createdAt,
        hora: horaMx(e.createdAt),
        area: "Transferencia",
        nombre: e.note,
        cantidad: 1,
        variante: null,
        modificadores: [],
        precioUnitario: Math.abs(e.amount) / 100,
        formaPago: "Transferencia de saldo",
        metodo: "TRANSFER",
        pagado: true,
        total: e.amount / 100,
      });
    }
  }

  /* ── 5. Agrupar por día ───────────────────────────────────────────── */
  const todos = [...cargos, ...abonos].sort(
    (a, b) => a.fecha.getTime() - b.fecha.getTime()
  );

  const porDia = new Map<string, Movimiento[]>();
  for (const m of todos) {
    const clave = diaClaveMx(m.fecha);
    if (!porDia.has(clave)) porDia.set(clave, []);
    porDia.get(clave)!.push(m);
  }

  const dias: DiaEstado[] = [...porDia.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .map(([dia, ms]) => {
      const cargosDia = ms.filter((m) => m.tipo === "CARGO").reduce((s, m) => s + m.total, 0);
      const abonosDia = ms.filter((m) => m.tipo === "ABONO").reduce((s, m) => s + m.total, 0);
      const pagadoContadoDia = ms
        .filter((m) => m.tipo === "CARGO" && m.pagado)
        .reduce((s, m) => s + m.total, 0);
      const pagadoDia = pagadoContadoDia + Math.abs(abonosDia);

      return {
        dia,
        etiqueta: diaLargoMx(dia),
        movimientos: ms,
        cargos: Math.round(cargosDia * 100) / 100,
        abonos: Math.round(Math.abs(abonosDia) * 100) / 100,
        pagado: Math.round(pagadoDia * 100) / 100,
        saldo: Math.round((cargosDia - pagadoDia) * 100) / 100,
      };
    });

  /* ── 6. Resumen por área ─────────────────────────────────────────── */
  const porArea = new Map<string, AreaEstado["renglones"]>();
  for (const c of cargos) {
    if (!porArea.has(c.area)) porArea.set(c.area, []);
    porArea.get(c.area)!.push({
      fecha: c.fecha,
      nombre: c.nombre,
      cantidad: c.cantidad,
      variante: c.variante,
      modificadores: c.modificadores,
      precioUnitario: c.precioUnitario,
      total: c.total,
      pagadoAparte: c.pagado,
    });
  }

  const areas: AreaEstado[] = [...porArea.entries()].map(([area, rs]) => ({
    area,
    renglones: rs,
    subtotal: Math.round(rs.reduce((s, r) => s + r.total, 0) * 100) / 100,
  }));

  const totalConsumido = Math.round(cargos.reduce((s, m) => s + m.total, 0) * 100) / 100;
  const totalAbonos = Math.round(abonos.reduce((s, m) => s + Math.abs(m.total), 0) * 100) / 100;
  const pagadoEnCargos = Math.round(
    cargos.filter((c) => c.pagado).reduce((s, m) => s + m.total, 0) * 100
  ) / 100;

  /* El saldo sale del libro contable, que es la fuente de verdad de la
     deuda. */
  const saldo = Math.round(cliente.ledgerEntries.reduce((s, e) => s + e.amount, 0)) / 100;

  return {
    dias,
    areas,
    totalConsumido,
    totalPagado: Math.round((pagadoEnCargos + totalAbonos) * 100) / 100,
    saldo,
    visitas: cliente.sessions.length,
  };
}
