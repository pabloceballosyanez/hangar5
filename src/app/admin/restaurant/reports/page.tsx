import { prisma } from "@/lib/prisma";
import Link from "next/link";

export const dynamic = "force-dynamic";

// ─── Types ──────────────────────────────────────────────────────────────────

interface DailyReport {
  date: string;
  totalOrders: number;
  ordersBySource: Record<string, number>;
  totalRevenue: number;
  revenueByMethod: Record<string, number>;
  avgTicket: number;
  topItems: TopItem[];
  cancelledOrders: number;
  taxCollected: number;
  laborCost: number;
  laborHours: number;
}

interface TopItem {
  menuItemId: string;
  name: string;
  quantity: number;
  revenue: number;
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function formatMXN(cents: number): string {
  const pesos = cents;
  return pesos.toLocaleString("es-MX", {
    style: "currency",
    currency: "MXN",
    minimumFractionDigits: 2,
  });
}

function methodLabel(method: string): string {
  const map: Record<string, string> = { CASH: "Efectivo", CARD: "Tarjeta", MP: "MercadoPago", TRANSFER: "Transferencia" };
  return map[method] || method;
}

function sourceLabel(source: string): string {
  const map: Record<string, string> = { WAITER: "Mesero", QR: "QR", ADMIN: "Admin" };
  return map[source] || source;
}

// ─── Server Component ───────────────────────────────────────────────────────

export default async function ReportsPage() {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" });

  const report: DailyReport = await computeDailyReport(today);

  // Estimate margins for the card
  const estimatedTax = report.totalRevenue > 0 ? Math.round(report.totalRevenue * 0.16 / 1.16) : 0;
  const netAfterLabor = report.totalRevenue - estimatedTax - report.laborCost;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold text-[var(--color-adp-tinta)]">📊 Reportes</h1>
        <div className="flex items-center gap-2">
          <Link
            href="/admin/restaurant/reports/cocina"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--color-adp-pino)] bg-white px-4 py-2 text-sm font-medium text-[var(--color-adp-pino)] hover:bg-[var(--color-adp-papel-3)] transition-colors"
          >
            Ventas del día (Cocina) →
          </Link>
          <Link
            href="/admin/restaurant/reports/pl"
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--color-adp-pino)] px-4 py-2 text-sm font-medium text-white hover:bg-[var(--color-adp-pino-hondo)] transition-colors"
          >
            Ver P&L Mensual →
          </Link>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <SummaryCard
          title="Ventas Hoy"
          value={formatMXN(report.totalRevenue)}
          subtitle={`${report.totalOrders} órdenes`}
          icon="💰"
          color="green"
        />
        <SummaryCard
          title="Ticket Promedio"
          value={formatMXN(report.avgTicket)}
          subtitle={report.totalOrders > 0 ? `${(report.totalRevenue / report.totalOrders).toFixed(0)} px` : "N/A"}
          icon="🧾"
          color="blue"
        />
        <SummaryCard
          title="IVA Cobrado"
          value={formatMXN(report.taxCollected)}
          subtitle="16% IVA"
          icon="📋"
          color="amber"
        />
        <SummaryCard
          title="Costo Laboral"
          value={formatMXN(report.laborCost)}
          subtitle={`${report.laborHours} hrs`}
          icon="👥"
          color="purple"
        />
      </div>

      {/* Second row: source/method breakdown + margin estimate */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Revenue by method */}
        <Card title="Ingresos por Método">
          <div className="space-y-2 mt-2">
            {Object.entries(report.revenueByMethod).length === 0 && (
              <p className="text-sm text-[var(--color-adp-tinta-2)]">Sin cobros hoy</p>
            )}
            {Object.entries(report.revenueByMethod).map(([method, amount]) => {
              const pct = report.totalRevenue > 0 ? ((amount / report.totalRevenue) * 100) : 0;
              return (
                <div key={method} className="flex items-center gap-2">
                  <span className="text-sm font-medium text-[var(--color-adp-tinta)] w-24 shrink-0">
                    {methodLabel(method)}
                  </span>
                  <Bar value={pct} color="bg-[var(--color-adp-info)]" />
                  <span className="text-sm text-[var(--color-adp-tinta-2)] w-24 text-right shrink-0">
                    {formatMXN(amount)}
                  </span>
                </div>
              );
            })}
          </div>
        </Card>

        {/* Orders by source */}
        <Card title="Órdenes por Origen">
          <div className="space-y-2 mt-2">
            {Object.entries(report.ordersBySource).length === 0 && (
              <p className="text-sm text-[var(--color-adp-tinta-2)]">Sin órdenes hoy</p>
            )}
            {Object.entries(report.ordersBySource).map(([source, count]) => {
              const pct = report.totalOrders > 0 ? ((count / report.totalOrders) * 100) : 0;
              return (
                <div key={source} className="flex items-center gap-2">
                  <span className="text-sm font-medium text-[var(--color-adp-tinta)] w-16 shrink-0">
                    {sourceLabel(source)}
                  </span>
                  <Bar value={pct} color="bg-[var(--color-adp-listo)]" />
                  <span className="text-sm text-[var(--color-adp-tinta-2)] w-16 text-right shrink-0">
                    {count}
                  </span>
                </div>
              );
            })}
          </div>
        </Card>

        {/* Margin estimate */}
        <Card title="Margen Estimado">
          <div className="mt-2 space-y-3">
            <div className="flex justify-between text-sm">
              <span className="text-[var(--color-adp-tinta-2)]">Ingresos</span>
              <span className="font-medium text-[var(--color-adp-tinta)]">{formatMXN(report.totalRevenue)}</span>
            </div>
            <div className="flex justify-between text-sm">
              <span className="text-[var(--color-adp-tinta-2)]">IVA</span>
              <span className="font-medium text-[var(--color-adp-atencion)]">-{formatMXN(estimatedTax)}</span>
            </div>
            <div className="flex justify-between text-sm">
              <span className="text-[var(--color-adp-tinta-2)]">Laboral</span>
              <span className="font-medium text-[var(--color-adp-info)]">-{formatMXN(report.laborCost)}</span>
            </div>
            <hr className="border-[var(--color-adp-borde)]" />
            <div className="flex justify-between text-sm font-bold">
              <span className="text-[var(--color-adp-tinta)]">Neto (est.)</span>
              <span className={netAfterLabor >= 0 ? "text-[var(--color-adp-pino)]" : "text-[var(--color-adp-urgente)]"}>
                {formatMXN(netAfterLabor)}
              </span>
            </div>
          </div>
        </Card>
      </div>

      {/* Top 10 Items */}
      <Card title="Top 10 Items Vendidos">
        {report.topItems.length === 0 ? (
          <p className="text-sm text-[var(--color-adp-tinta-2)] mt-2">Sin ventas hoy</p>
        ) : (
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[var(--color-adp-borde)] text-left text-[var(--color-adp-tinta-2)]">
                  <th className="pb-2 font-medium">#</th>
                  <th className="pb-2 font-medium">Item</th>
                  <th className="pb-2 font-medium text-right">Cantidad</th>
                  <th className="pb-2 font-medium text-right">Ingreso</th>
                </tr>
              </thead>
              <tbody>
                {report.topItems.map((item, idx) => (
                  <tr key={item.menuItemId} className="border-b border-[var(--color-adp-borde)]">
                    <td className="py-2 text-[var(--color-adp-tinta-2)]">{idx + 1}</td>
                    <td className="py-2 font-medium text-[var(--color-adp-tinta)]">{item.name}</td>
                    <td className="py-2 text-right text-[var(--color-adp-tinta-2)]">{item.quantity}</td>
                    <td className="py-2 text-right font-medium text-[var(--color-adp-tinta)]">
                      {formatMXN(item.revenue)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Cancelled */}
      <div className="text-sm text-[var(--color-adp-tinta-2)]">
        {report.cancelledOrders > 0 && (
          <p>⚠️ {report.cancelledOrders} órdenes canceladas hoy</p>
        )}
      </div>
    </div>
  );
}

// ─── Pure CSS Bar Component ─────────────────────────────────────────────────

function Bar({ value, color }: { value: number; color: string }) {
  return (
    <div className="flex-1 h-4 bg-[var(--color-adp-papel-3)] rounded-full overflow-hidden">
      <div
        className={`h-full rounded-full transition-all ${color}`}
        style={{ width: `${Math.min(value, 100)}%` }}
      />
    </div>
  );
}

// ─── Summary Card Component ─────────────────────────────────────────────────

function SummaryCard({
  title,
  value,
  subtitle,
  icon,
  color,
}: {
  title: string;
  value: string;
  subtitle: string;
  icon: string;
  color: "green" | "blue" | "amber" | "purple";
}) {
  const borderMap: Record<string, string> = {
    green: "border-l-green-500",
    blue: "border-l-blue-500",
    amber: "border-l-amber-500",
    purple: "border-l-purple-500",
  };
  const bgMap: Record<string, string> = {
    green: "bg-[var(--color-adp-listo)]",
    blue: "bg-[var(--color-adp-info)]",
    amber: "bg-[var(--color-adp-atencion)]",
    purple: "bg-[var(--color-adp-info)]",
  };

  return (
    <div className={`rounded-xl bg-white border border-[var(--color-adp-borde)] border-l-4 ${borderMap[color]} p-4 shadow-sm`}>
      <div className="flex items-center gap-2">
        <span className={`w-8 h-8 rounded-lg ${bgMap[color]} flex items-center justify-center text-lg`}>
          {icon}
        </span>
        <span className="text-xs font-medium text-[var(--color-adp-tinta-2)] uppercase tracking-wide">{title}</span>
      </div>
      <p className="mt-2 text-2xl font-bold text-[var(--color-adp-tinta)]">{value}</p>
      <p className="text-xs text-[var(--color-adp-tinta-2)] mt-1">{subtitle}</p>
    </div>
  );
}

// ─── Generic Card ────────────────────────────────────────────────────────────

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl bg-white border border-[var(--color-adp-borde)] p-4 shadow-sm">
      <h3 className="text-sm font-semibold text-[var(--color-adp-tinta)]">{title}</h3>
      {children}
    </div>
  );
}

// ─── Fallback: compute report inline if API fails ──────────────────────────

async function computeDailyReport(date: string): Promise<DailyReport> {
  const start = new Date(date + "T00:00:00.000-06:00");
  const end = new Date(date + "T23:59:59.999-06:00");

  const ordersRaw = await prisma.order.findMany({
    where: {
      createdAt: { gte: start, lte: end },
      status: { notIn: ["CANCELLED", "DRAFT", "PENDING_PAYMENT"] },
    },
    select: { source: true, total: true },
  });
  const totalOrders = ordersRaw.length;
  const ordersBySource: Record<string, number> = {};
  for (const o of ordersRaw) {
    ordersBySource[o.source] = (ordersBySource[o.source] || 0) + 1;
  }

  const payments = await prisma.payment.findMany({
    where: {
      status: "COMPLETED",
      OR: [
        { paidAt: { gte: start, lte: end } },
        { paidAt: null, createdAt: { gte: start, lte: end } },
      ],
    },
    select: { amount: true, method: true },
  });
  const totalRevenue = ordersRaw.reduce((sum, o) => sum + o.total, 0);
  const revenueByMethod: Record<string, number> = {};
  for (const p of payments) {
    revenueByMethod[p.method] = (revenueByMethod[p.method] || 0) + p.amount;
  }

  const avgTicket = ordersRaw.length > 0 ? Math.round(totalRevenue / ordersRaw.length) : 0;

  const orderItemsToday = await prisma.orderItem.findMany({
    where: {
      order: {
        createdAt: { gte: start, lte: end },
        status: { notIn: ["CANCELLED", "DRAFT", "PENDING_PAYMENT"] },
      },
      status: { not: "CANCELLED" },
    },
    include: {
      menuItem: { select: { id: true, name: true } },
      modifiers: { select: { priceDelta: true } },
    },
  });

  const itemMap = new Map<string, TopItem>();
  for (const oi of orderItemsToday) {
    const key = oi.menuItemId;
    const existing = itemMap.get(key);
    const modsDelta = oi.modifiers.reduce((s, m) => s + (m.priceDelta || 0), 0);
    const lineRev = oi.quantity * (oi.unitPrice + modsDelta);
    if (existing) {
      existing.quantity += oi.quantity;
      existing.revenue += lineRev;
    } else {
      itemMap.set(key, {
        menuItemId: key,
        name: oi.menuItem.name,
        quantity: oi.quantity,
        revenue: lineRev,
      });
    }
  }

  const topItems = [...itemMap.values()]
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 10)
    .map((i) => ({ ...i, revenue: Math.round(i.revenue / 100) }));

  const cancelledOrders = await prisma.order.count({
    where: { status: "CANCELLED", createdAt: { gte: start, lte: end } },
  });

  const taxAgg = await prisma.order.aggregate({
    where: { createdAt: { gte: start, lte: end }, payments: { some: { status: "COMPLETED" } } },
    _sum: { tax: true },
  });

  const shifts = await prisma.staffShift.findMany({
    where: { date: { gte: start, lte: end } },
    include: { staff: { select: { hourlyRate: true } } },
  });

  let laborCost = 0;
  let laborHours = 0;
  for (const s of shifts) {
    const hours = (new Date(s.endTime).getTime() - new Date(s.startTime).getTime()) / (1000 * 60 * 60);
    laborHours += hours;
    laborCost += hours * s.staff.hourlyRate;
  }

  return {
    date,
    totalOrders,
    ordersBySource,
    totalRevenue: Math.round(totalRevenue / 100),
    revenueByMethod: Object.fromEntries(
      Object.entries(revenueByMethod).map(([k, v]) => [k, Math.round(v / 100)])
    ),
    avgTicket: Math.round(avgTicket / 100),
    topItems,
    cancelledOrders,
    taxCollected: Math.round((taxAgg._sum.tax ?? 0) / 100),
    laborCost: Math.round(laborCost / 100),
    laborHours: Math.round(laborHours * 10) / 10,
  };
}
