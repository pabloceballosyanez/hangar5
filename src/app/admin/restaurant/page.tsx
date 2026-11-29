import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";
import { validateAdminSession, leerStaffDesdeToken, STAFF_COOKIE } from "@/lib/auth";
import { puede } from "@/lib/permisos";
import Link from "next/link";

export const dynamic = "force-dynamic";

function formatPesos(cents: number): string {
  return (cents / 100).toLocaleString("es-MX", {
    style: "currency",
    currency: "MXN",
    minimumFractionDigits: 2,
  });
}

function getTodayBounds() {
  // Use Mexico City timezone (CST = UTC-6), not server local time
  const dateStr = new Date().toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" });
  const start = new Date(dateStr + "T00:00:00.000-06:00");
  const end = new Date(dateStr + "T23:59:59.999-06:00");
  return { start, end };
}

export default async function RestaurantDashboardPage() {
  const cookieStore = await cookies();
  const session = cookieStore.get("hangar5_admin_session")?.value;

  /* Dos formas de estar aquí:
       · la contraseña maestra (llave de emergencia)
       · el PIN de alguien con rol que da acceso al panel (Cheny, caja)
     Antes solo valía la primera, así que el gerente entraba por el proxy
     y esta pantalla lo rebotaba al login. */
  const llaveMaestra = !!session && (session === "true" || validateAdminSession(session));

  let rolPersonal: string | null = null;
  if (!llaveMaestra) {
    const staff = leerStaffDesdeToken(cookieStore.get(STAFF_COOKIE)?.value);
    if (staff && puede(staff.role, "admin")) rolPersonal = staff.role;
  }

  if (!llaveMaestra && !rolPersonal) {
    redirect("/login?from=/admin/restaurant");
  }

  const { start: todayStart, end: todayEnd } = getTodayBounds();

  // ─── Stats ──────────────────────────────────────────────────────────────────
  const [activeOrdersCount, pagosPorMetodo, occupiedSessionsCount, staffPresentCount, totalMenuItems, lowStockIngredients] =
    await Promise.all([
      prisma.order.count({
        where: {
          status: { in: ["PLACED", "IN_KITCHEN", "READY", "SERVED"] },
          createdAt: { gte: todayStart, lt: todayEnd },
        },
      }),
      /* ── Ventas del día separadas por cómo entró el dinero ──────────
         Pablo: "en el reporte del día del dashboard me puedes separar
         las ventas del día en tres secciones? efectivo, tarjeta y a
         cuenta".

         Un solo monto no dice si la caja cuadra: no es lo mismo $500 en
         efectivo (que deben estar en el cajón) que $500 a cuenta (que es
         deuda del cliente). Se agrupa por método y se arma el desglose
         abajo, sumando lo que haya: efectivo, tarjeta, transferencia,
         MercadoPago y a cuenta. */
      prisma.payment.groupBy({
        by: ["method"],
        _sum: { amount: true },
        _count: { _all: true },
        where: {
          status: "COMPLETED",
          paidAt: { gte: todayStart, lt: todayEnd },
        },
      }),
      prisma.serviceSession.count({
        where: { status: "OPEN" },
      }),
      prisma.staffClock.groupBy({
        by: ["staffId"],
        where: {
          type: "IN",
          timestamp: { gte: todayStart, lt: todayEnd },
        },
      }).then(async (ins) => {
        const staffIds = ins.map((i) => i.staffId);
        if (staffIds.length === 0) return 0;
        const outs = await prisma.staffClock.findMany({
          where: {
            staffId: { in: staffIds },
            type: "OUT",
            timestamp: { gte: todayStart, lt: todayEnd },
          },
          select: { staffId: true },
        });
        const outStaffIds = new Set(outs.map((o) => o.staffId));
        return staffIds.filter((id) => !outStaffIds.has(id)).length;
      }),
      prisma.menuItem.count({
        where: { isActive: true },
      }),
      prisma.ingredient.findMany({
        where: { isActive: true, currentStock: { lte: prisma.ingredient.fields.minStock } },
        select: { id: true, name: true, currentStock: true, minStock: true, unit: true },
        take: 5,
      }),
    ]);

  /* ── El desglose del día ──────────────────────────────────────────────
     Se arman las tres secciones que pidió Pablo, más transferencia y
     MercadoPago por si algún día se usan. `porMetodo` es el mapa crudo
     por si hace falta otro método después. */
  const porMetodo = new Map<string, { total: number; count: number }>();
  for (const g of pagosPorMetodo) {
    porMetodo.set(g.method ?? "OTRO", {
      /* Los totales se guardan en CENTAVOS: formatPesos() divide entre 100
         al pintar. Dividir aquí también dejaba el dashboard en $6.95 en vez
         de $695. */
      total: g._sum.amount ?? 0,
      count: g._count._all,
    });
  }
  const leer = (m: string) => porMetodo.get(m) ?? { total: 0, count: 0 };

  const ventasEfectivo = leer("CASH");
  const ventasTarjeta = leer("CARD");
  const ventasCuenta = leer("ON_ACCOUNT");
  const ventasTransferencia = leer("TRANSFER");
  /* MercadoPago es cobro con tarjeta en línea: cuenta como tarjeta. */
  const ventasMP = leer("MP");

  const tarjetaTotal = ventasTarjeta.total + ventasMP.total;
  const tarjetaCount = ventasTarjeta.count + ventasMP.count;

  const dailySales =
    ventasEfectivo.total +
    tarjetaTotal +
    ventasCuenta.total +
    ventasTransferencia.total +
    /* Cualquier método que no sea de los conocidos no se pierde. */
    [...porMetodo.entries()]
      .filter(([m]) => !["CASH", "CARD", "ON_ACCOUNT", "TRANSFER", "MP"].includes(m))
      .reduce((s, [, v]) => s + v.total, 0);

  // ─── Recent orders ──────────────────────────────────────────────────────────
  const recentOrders = await prisma.order.findMany({
    where: {
      createdAt: { gte: todayStart, lt: todayEnd },
    },
    include: {
      serviceSession: {
        include: {
          table: { select: { number: true, name: true } },
        },
      },
      table: { select: { number: true, name: true } },
      orderItems: {
        include: {
          menuItem: { select: { name: true } },
        },
      },
    },
    orderBy: { createdAt: "desc" },
    take: 10,
  });

  // ─── Active tables ──────────────────────────────────────────────────────────
  const activeTables = await prisma.table.findMany({
    where: {
      sessions: { some: { status: "OPEN" } },
    },
    include: {
      sessions: {
        where: { status: "OPEN" },
        include: {
          orders: { select: { id: true, status: true, total: true } },
        },
      },
    },
    orderBy: { number: "asc" },
  });

  const totalTables = await prisma.table.count({ where: { isActive: true } });

  // ─── Colors for status badges ───────────────────────────────────────────────
  const orderStatusColors: Record<string, string> = {
    DRAFT: "bg-[var(--color-adp-papel-3)] text-[var(--color-adp-tinta)]",
    PLACED: "bg-[var(--color-adp-info)] text-white",
    IN_KITCHEN: "bg-[var(--color-adp-atencion)] text-white",
    READY: "bg-[var(--color-adp-listo)] text-white",
    SERVED: "bg-[var(--color-adp-listo)] text-white",
    PAID: "bg-[var(--color-adp-listo)] text-white",
    CANCELLED: "bg-[var(--color-adp-urgente)] text-white",
  };

  const statusLabel: Record<string, string> = {
    DRAFT: "Borrador",
    PLACED: "Recibida",
    IN_KITCHEN: "En cocina",
    READY: "Lista",
    SERVED: "Entregada",
    PAID: "Entregada",
    CANCELLED: "Cancelada",
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-[var(--color-adp-tinta)]">Dashboard</h1>
        <span className="text-sm text-[var(--color-adp-tinta-2)]">
          {new Date().toLocaleDateString("es-MX", {
            weekday: "long",
            year: "numeric",
            month: "long",
            day: "numeric",
          })}
        </span>
      </div>

      {/* ─── Stats Cards ─── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Active orders */}
        <Link
          href="/admin/restaurant/orders"
          className="block bg-white rounded-xl shadow-sm border border-[var(--color-adp-borde)] hover:shadow-md transition-shadow"
        >
          <div className="p-5">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium text-[var(--color-adp-tinta-2)]">Órdenes activas hoy</p>
              <span className="w-2 h-2 rounded-full bg-[var(--color-adp-info)] text-white" />
            </div>
            <p className="mt-2 text-3xl font-bold text-[var(--color-adp-tinta)]">{activeOrdersCount}</p>
            <p className="mt-1 text-xs text-[var(--color-adp-tinta-2)]">pendientes</p>
          </div>
        </Link>

        {/* Daily sales — desglosado por cómo entró el dinero */}
        <div className="bg-white rounded-xl shadow-sm border border-[var(--color-adp-borde)] p-5">
          <div className="flex items-center justify-between mb-3">
            <p className="text-sm font-medium text-[var(--color-adp-tinta-2)]">Ventas del día</p>
            <span className="w-2 h-2 rounded-full bg-[var(--color-adp-listo)] text-white" />
          </div>

          <p className="text-3xl font-bold text-[var(--color-adp-tinta)] mb-4">{formatPesos(dailySales)}</p>

          {/* Tres secciones: efectivo, tarjeta y a cuenta. Cada una dice
              cuántos cobros la componen, para poder cruzar contra la caja
              y contra la terminal. */}
          <div className="space-y-1.5 pt-3 border-t border-[var(--color-adp-borde)]">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-xs text-[var(--color-adp-tinta-2)]">
                Efectivo
                {ventasEfectivo.count > 0 && (
                  <span className="text-[10px] opacity-70"> · {ventasEfectivo.count}</span>
                )}
              </span>
              <span className="text-sm font-semibold text-[var(--color-adp-tinta)]">
                {formatPesos(ventasEfectivo.total)}
              </span>
            </div>

            <div className="flex items-baseline justify-between gap-2">
              <span className="text-xs text-[var(--color-adp-tinta-2)]">
                Tarjeta
                {tarjetaCount > 0 && (
                  <span className="text-[10px] opacity-70"> · {tarjetaCount}</span>
                )}
              </span>
              <span className="text-sm font-semibold text-[var(--color-adp-tinta)]">
                {formatPesos(tarjetaTotal)}
              </span>
            </div>

            <div className="flex items-baseline justify-between gap-2">
              <span className="text-xs text-[var(--color-adp-tinta-2)]">
                A cuenta
                {ventasCuenta.count > 0 && (
                  <span className="text-[10px] opacity-70"> · {ventasCuenta.count}</span>
                )}
              </span>
              <span className="text-sm font-semibold text-[var(--color-adp-atencion)]">
                {formatPesos(ventasCuenta.total)}
              </span>
            </div>

            {ventasTransferencia.total > 0 && (
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-xs text-[var(--color-adp-tinta-2)]">
                  Transferencia
                  <span className="text-[10px] opacity-70"> · {ventasTransferencia.count}</span>
                </span>
                <span className="text-sm font-semibold text-[var(--color-adp-tinta)]">
                  {formatPesos(ventasTransferencia.total)}
                </span>
              </div>
            )}
          </div>

          {/* Cuánto de todo eso es dinero físico, que es lo que tiene que
              estar en el cajón al cerrar. */}
          <p className="mt-3 pt-3 border-t border-[var(--color-adp-borde)] text-[10px] text-[var(--color-adp-tinta-2)]">
            En caja debería haber {formatPesos(ventasEfectivo.total)} en efectivo
          </p>
        </div>

        {/* Active sessions */}
        <Link
          href="/admin/restaurant/sessions"
          className="block bg-white rounded-xl shadow-sm border border-[var(--color-adp-borde)] hover:shadow-md transition-shadow"
        >
          <div className="p-5">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium text-[var(--color-adp-tinta-2)]">Tabs abiertos</p>
              <span className="w-2 h-2 rounded-full bg-[var(--color-adp-atencion)] text-white" />
            </div>
            <p className="mt-2 text-3xl font-bold text-[var(--color-adp-tinta)]">
              {occupiedSessionsCount}
            </p>
            <p className="mt-1 text-xs text-[var(--color-adp-tinta-2)]">activos ahora</p>
          </div>
        </Link>

        {/* Staff present */}
        <Link
          href="/admin/restaurant/staff"
          className="block bg-white rounded-xl shadow-sm border border-[var(--color-adp-borde)] hover:shadow-md transition-shadow"
        >
          <div className="p-5">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium text-[var(--color-adp-tinta-2)]">Staff presente</p>
              <span className="w-2 h-2 rounded-full bg-[var(--color-adp-info)] text-white" />
            </div>
            <p className="mt-2 text-3xl font-bold text-[var(--color-adp-tinta)]">{staffPresentCount}</p>
            <p className="mt-1 text-xs text-[var(--color-adp-tinta-2)]">en turno</p>
          </div>
        </Link>
        {/* Menu items */}
        <Link
          href="/admin/restaurant/menu-items"
          className="block bg-white rounded-xl shadow-sm border border-[var(--color-adp-borde)] hover:shadow-md transition-shadow"
        >
          <div className="p-5">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium text-[var(--color-adp-tinta-2)]">Items del menú</p>
              <span className="w-2 h-2 rounded-full bg-[var(--color-adp-listo)] text-white" />
            </div>
            <p className="mt-2 text-3xl font-bold text-[var(--color-adp-tinta)]">{totalMenuItems}</p>
            <p className="mt-1 text-xs text-[var(--color-adp-tinta-2)]">activos</p>
          </div>
        </Link>
      </div>

      {/* Low stock alert */}
      {lowStockIngredients.length > 0 && (
        <Link
          href="/admin/restaurant/ingredients"
          className="block adp-aviso rounded-xl p-4 transition-colors"
        >
          <div className="flex items-center gap-2">
            <span className="text-lg">⚠️</span>
            <p className="text-sm font-semibold text-[var(--color-adp-urgente)]">
              Stock bajo — {lowStockIngredients.length} ingrediente(s) necesitan reposición
            </p>
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {lowStockIngredients.map((ing) => (
              <span key={ing.id} className="text-xs px-2 py-1 bg-[var(--color-adp-urgente)] text-white rounded-full font-medium">
                {/* Los números salían con todos sus decimales
                    (-1.0600000000000005). Se redondean a dos. */}
                {ing.name}: {Number(ing.currentStock.toFixed(2))}/{Number(ing.minStock.toFixed(2))} {ing.unit}
              </span>
            ))}
          </div>
        </Link>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* ─── Recent orders ─── */}
        <div className="bg-white rounded-xl shadow-sm border border-[var(--color-adp-borde)]">
          <div className="p-5 border-b border-[var(--color-adp-borde)] flex items-center justify-between">
            <h2 className="text-lg font-semibold text-[var(--color-adp-tinta)]">Órdenes recientes</h2>
            <Link
              href="/admin/restaurant/orders"
              className="text-sm text-[var(--color-adp-pino)] hover:text-[var(--color-adp-info)]"
            >
              Ver todas →
            </Link>
          </div>
          <div className="p-5">
            {recentOrders.length === 0 ? (
              <p className="text-sm text-[var(--color-adp-tinta-2)] text-center py-8">No hay órdenes hoy</p>
            ) : (
              <div className="space-y-3">
                {recentOrders.map((order) => (
                  <div
                    key={order.id}
                    className="flex items-center justify-between py-2 border-b border-[var(--color-adp-borde)] last:border-0"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="font-bold text-lg text-[var(--color-adp-tinta-2)] shrink-0">
                        {order.table?.number || order.serviceSession?.table?.number}
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[var(--color-adp-tinta)] truncate">
                          {order.orderItems.map((i) => i.menuItem.name).join(", ")}
                        </p>
                        <p className="text-xs text-[var(--color-adp-tinta-2)]">
                          {order.createdAt.toLocaleTimeString("es-MX", {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`px-2 py-0.5 text-xs font-medium rounded-full ${
                          orderStatusColors[order.status] || "bg-[var(--color-adp-papel-3)] text-[var(--color-adp-tinta)]"
                        }`}
                      >
                        {statusLabel[order.status] || order.status}
                      </span>
                      <span className="text-sm font-semibold text-[var(--color-adp-tinta)]">
                        {formatPesos(order.total)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* ─── Active tables ─── */}
        <div className="bg-white rounded-xl shadow-sm border border-[var(--color-adp-borde)]">
          <div className="p-5 border-b border-[var(--color-adp-borde)] flex items-center justify-between">
            <h2 className="text-lg font-semibold text-[var(--color-adp-tinta)]">Mesas activas</h2>
            <Link
              href="/admin/restaurant/tables"
              className="text-sm text-[var(--color-adp-pino)] hover:text-[var(--color-adp-info)]"
            >
              Ver todas →
            </Link>
          </div>
          <div className="p-5">
            {activeTables.length === 0 ? (
              <p className="text-sm text-[var(--color-adp-tinta-2)] text-center py-8">
                No hay mesas ocupadas
              </p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {activeTables.map((table) => {
                  const session = table.sessions[0];
                  const orderCount = session?.orders.length ?? 0;
                  return (
                    <Link
                      key={table.id}
                      href={`/admin/restaurant/orders?table=${table.number}`}
                      className="block bg-[var(--color-adp-atencion)] border border-[var(--color-adp-atencion)] rounded-lg p-3 hover:bg-[var(--color-adp-atencion)]/85 transition-colors text-white"
                    >
                      <p className="text-lg font-bold text-white">{table.number}</p>
                      {table.name && (
                        <p className="text-xs text-white truncate">{table.name}</p>
                      )}
                      <div className="mt-2 flex items-center gap-3 text-xs text-white">
                        <span>{orderCount} orden{orderCount !== 1 ? "es" : ""}</span>
                        {session && (
                          <span>
                            {Math.floor(
                              (Date.now() - new Date(session.openedAt).getTime()) / 60000
                            )}
                            min
                          </span>
                        )}
                      </div>
                    </Link>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
