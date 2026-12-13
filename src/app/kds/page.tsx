'use client';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { SalirOPanel } from '@/components/SalirOPanel';
import { MarkReadyButton } from './MarkReadyButton';
import {
  IconoAlerta,
  IconoBolsa,
  IconoCheck,
  IconoPin,
  IconoReloj,
  IconoTarjeta,
  IconoUsuario,
} from '@/components/pedir/IconosPedir';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function getUrgency(elapsedMinutes: number): 'low' | 'medium' | 'high' {
  if (elapsedMinutes >= 30) return 'high';
  if (elapsedMinutes >= 15) return 'medium';
  return 'low';
}

const stationLabel: Record<string, string> = {
  KITCHEN: 'Cocina',
  BAR: 'Bar',
  COLD_STATION: 'Estación Fría',
};

const sourceLabel: Record<string, string> = {
  WAITER: 'Mesero',
  QR: 'Mesa QR',
  ADMIN: 'Admin',
  MOSTRADOR: 'Despegue',
  ONLINE: 'Pedido en línea',
};

// ─── Types ────────────────────────────────────────────────────────────────────

interface KDSItem {
  id: string;
  menuItemName: string;
  variantName: string | null;
  quantity: number;
  specialInstructions: string | null;
  modifiers: { modifierName: string; priceDelta: number }[];
  status: string;
  prepStation: string;
}

interface KDSOrder {
  id: string;
  tableNumber: string | number | null;
  tableName: string | null;
  source: string;
  status: string;
  customerName: string | null;
  codigoRecogida: string | null;
  recogidaTipo: string | null;
  recogidaHoraMX: string | null;
  minutosParaRecogida: number | null;
  paymentMethod: string | null;
  paymentStatus: string | null;
  elapsed: number;
  urgency: 'low' | 'medium' | 'high';
  items: KDSItem[];
}

// ─── Component ────────────────────────────────────────────────────────────────

export default function KDSPage() {
  const [orders, setOrders] = useState<KDSOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [lastRefresh, setLastRefresh] = useState<Date>(new Date());
  const [puedeAdmin, setPuedeAdmin] = useState(true);

  const fetchOrders = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/restaurant/kds', { cache: 'no-store' });
      if (!res.ok) return;
      const grouped = await res.json();

      const now = Date.now();
      const allOrders: KDSOrder[] = [];

      for (const [stationKey, stationOrders] of Object.entries(grouped) as [string, unknown[]][]) {
        for (const raw of stationOrders) {
          const o = raw as Record<string, unknown>;
          const items = (o.items as Array<Record<string, unknown>>) || [];
          const elapsedMs = now - new Date(o.createdAt as string).getTime();
          const elapsedMinutes = Math.max(0, Math.floor(elapsedMs / 60000));
          const tableObj = o.table as Record<string, unknown> | null;

          allOrders.push({
            id: o.orderId as string,
            tableNumber: (tableObj?.number as string | number) ?? null,
            tableName: (tableObj?.name as string) || null,
            source: o.source as string,
            status: o.orderStatus as string,
            customerName: (o.customerName as string) || null,
            codigoRecogida: (o.codigoRecogida as string) || null,
            recogidaTipo: (o.recogidaTipo as string) || null,
            recogidaHoraMX: (o.recogidaHoraMX as string) || null,
            minutosParaRecogida:
              typeof o.minutosParaRecogida === 'number' ? o.minutosParaRecogida : null,
            paymentMethod: (o.paymentMethod as string) || null,
            paymentStatus: (o.paymentStatus as string) || null,
            elapsed: elapsedMinutes,
            urgency: getUrgency(elapsedMinutes),
            items: items.map((item) => ({
              id: item.id as string,
              menuItemName: item.menuItem as string,
              variantName: (item.variant as string) || null,
              quantity: item.quantity as number,
              specialInstructions: (item.specialInstructions as string) || null,
              modifiers:
                (item.modifiers as string[])?.map((m: string) => ({
                  modifierName: m,
                  priceDelta: 0,
                })) || [],
              status: item.status as string,
              prepStation: stationKey,
            })),
          });
        }
      }

      setOrders(allOrders);
      setLastRefresh(new Date());
    } catch {
      // keep old data on error
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchOrders();
    const interval = setInterval(fetchOrders, 15000);

    fetch('/api/auth/login')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        const rol = d?.staff?.role;
        setPuedeAdmin(rol === 'SUPER_ADMIN' || rol === 'GERENTE' || rol === 'CAJA');
      })
      .catch(() => {});

    return () => clearInterval(interval);
  }, [fetchOrders]);

  const stationSet = new Set<string>();
  for (const order of orders) {
    for (const item of order.items) {
      stationSet.add(item.prepStation);
    }
  }
  const stations = Array.from(stationSet);

  const stationOrderMap: Record<string, KDSOrder[]> = {};
  for (const station of stations) {
    stationOrderMap[station] = orders.filter((o) =>
      o.items.some((item) => item.prepStation === station)
    );
  }

  const totalOnline = orders.filter((o) => o.source === 'ONLINE').length;

  if (loading) {
    return (
      <div className="min-h-screen bg-ink text-snow flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-brass mx-auto mb-4" />
          <p className="text-ash">Cargando órdenes…</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-ink text-snow">
      <header className="op-header">
        <div className="min-w-0">
          <h1 className="op-title text-snow">Cocina</h1>
          <p className="op-small text-smoke flex flex-wrap items-center gap-x-2">
            <span>
              {orders.length} {orders.length === 1 ? 'orden en curso' : 'órdenes en curso'}
            </span>
            {totalOnline > 0 && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#3A5A44] text-white text-[11px] font-bold">
                <IconoBolsa size={11} />
                {totalOnline} en línea
              </span>
            )}
            <span className="text-brass font-semibold">en vivo</span>
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="hidden sm:inline op-micro text-smoke tabular-nums">
            {lastRefresh.toLocaleTimeString('es-MX', {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
              timeZone: 'America/Mexico_City',
            })}
          </span>
          <button onClick={fetchOrders} className="op-btn op-btn-ghost op-btn-sm">
            Actualizar
          </button>
          <Link href="/solo" className="op-btn op-btn-ghost op-btn-sm">
            ← Modo Solo
          </Link>
          <SalirOPanel puedeAdmin={puedeAdmin} />
        </div>
      </header>

      {orders.length === 0 ? (
        <div className="p-6">
          <div className="op-surface rounded-xl p-16 text-center">
            <p className="op-lead font-medium text-ash">No hay órdenes activas</p>
            <p className="op-body text-smoke mt-1">Todo está al día en cocina.</p>
          </div>
        </div>
      ) : (
        <div className="p-4 sm:p-6 grid grid-cols-1 xl:grid-cols-3 gap-4">
          {stations.map((station) => {
            const stationOrders = stationOrderMap[station] || [];
            if (stationOrders.length === 0) return null;

            return (
              <div key={station} className="space-y-3">
                <h2 className="op-lead font-bold px-1 text-snow">
                  {stationLabel[station] || station}
                  <span className="op-small font-normal text-smoke ml-2">
                    ({stationOrders.length})
                  </span>
                </h2>

                {stationOrders.map((order) => {
                  const esOnline = order.source === 'ONLINE';
                  const urgenciaBorde =
                    order.urgency === 'high'
                      ? 'border-[#B3261E]'
                      : order.urgency === 'medium'
                      ? 'border-[#A35C00]'
                      : esOnline
                      ? 'border-[#3A5A44]'
                      : 'border-[#E7DED2]';

                  const badgeUrgenciaRecogida =
                    order.recogidaTipo === 'PROGRAMADA' &&
                    typeof order.minutosParaRecogida === 'number'
                      ? order.minutosParaRecogida <= 0
                        ? 'bg-[#B3261E] text-white'
                        : order.minutosParaRecogida <= 15
                        ? 'bg-[#A35C00] text-white'
                        : 'bg-[#F4EFE8] text-[#2A2622] border border-[#D9CFC0]'
                      : 'bg-[#ECF1ED] text-[#2F4A38] border border-[#C6D8CB]';

                  return (
                    <article
                      key={`${station}-${order.id}`}
                      className={`bg-[#FFFEFB] rounded-2xl p-4 border shadow-xs ${urgenciaBorde} ${
                        esOnline ? 'border-l-[5px] border-l-[#3A5A44]' : 'border-l-[5px]'
                      }`}
                    >
                      {/* Cabecera de la tarjeta */}
                      {esOnline ? (
                        <div className="pb-3 mb-3 border-b border-[#E7DED2] space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#3A5A44] text-white text-[11px] font-extrabold uppercase tracking-wider">
                              <IconoBolsa size={12} />
                              <span>PEDIDO EN LÍNEA</span>
                            </span>

                            {order.codigoRecogida && (
                              <span className="px-2.5 py-1 rounded-lg bg-[#F4EFE8] border-2 border-[#3A5A44] font-mono text-[19px] font-extrabold tracking-[0.14em] text-[#1C1917] leading-none">
                                {order.codigoRecogida}
                              </span>
                            )}
                          </div>

                          <div className="flex items-baseline justify-between gap-2">
                            <p className="text-[24px] font-extrabold text-[#1C1917] leading-tight truncate">
                              {order.customerName || 'Cliente en línea'}
                            </p>
                            <span
                              className={`op-pill shrink-0 ${
                                order.urgency === 'high'
                                  ? 'op-bad'
                                  : order.urgency === 'medium'
                                  ? 'op-warn'
                                  : 'op-good'
                              }`}
                            >
                              {order.elapsed < 60
                                ? `${order.elapsed} min`
                                : `${Math.floor(order.elapsed / 60)}h ${order.elapsed % 60}m`}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            {order.recogidaHoraMX && (
                              <span
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[12px] font-extrabold ${badgeUrgenciaRecogida}`}
                              >
                                <IconoReloj size={13} />
                                <span>
                                  {order.recogidaTipo === 'PROGRAMADA'
                                    ? `Recoger a las ${order.recogidaHoraMX}`
                                    : `Recoger ahora · aprox. ${order.recogidaHoraMX}`}
                                </span>
                              </span>
                            )}
                            <span className="inline-flex items-center gap-1 text-[12px] font-bold text-[#167D2E]">
                              <IconoCheck size={13} />
                              <span>Pagado</span>
                            </span>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-start justify-between gap-2 pb-3 mb-3 border-b border-[#E7DED2]">
                          <div className="min-w-0">
                            {order.source === 'QR' && order.customerName ? (
                              <>
                                <div className="flex items-center gap-2">
                                  <span className="op-lead text-[#1C1917] truncate">
                                    {order.customerName}
                                  </span>
                                  <span className="op-pill op-neutral">Mesa QR</span>
                                </div>
                                <p className="op-small text-[#57534E] mt-1 inline-flex items-center gap-1">
                                  <IconoPin size={13} />
                                  <span>
                                    Mesa {order.tableNumber ?? '—'}
                                    {order.tableName ? ` · ${order.tableName}` : ''}
                                  </span>
                                </p>
                              </>
                            ) : (
                              <>
                                <div className="flex items-baseline gap-2">
                                  <span className="op-title text-[#1C1917]">
                                    Mesa {order.tableNumber ?? '—'}
                                  </span>
                                  {order.tableName && (
                                    <span className="op-small text-[#57534E]">
                                      {order.tableName}
                                    </span>
                                  )}
                                </div>
                                {order.customerName && (
                                  <p className="op-small text-[#57534E] mt-1 inline-flex items-center gap-1">
                                    <IconoUsuario size={13} />
                                    <span>{order.customerName}</span>
                                  </p>
                                )}
                              </>
                            )}

                            {order.paymentMethod && (
                              <p className="op-micro text-[#706964] mt-1.5 inline-flex items-center gap-1">
                                <IconoTarjeta size={12} />
                                <span>
                                  {order.paymentMethod === 'CASH'
                                    ? 'Efectivo'
                                    : order.paymentMethod === 'MP'
                                    ? 'MercadoPago'
                                    : order.paymentMethod}
                                  {order.paymentStatus === 'COMPLETED' ? ' · Pagado' : ''}
                                </span>
                              </p>
                            )}
                          </div>

                          <span
                            className={`op-pill shrink-0 ${
                              order.urgency === 'high'
                                ? 'op-bad'
                                : order.urgency === 'medium'
                                ? 'op-warn'
                                : 'op-good'
                            }`}
                          >
                            {order.elapsed < 60
                              ? `${order.elapsed} min`
                              : `${Math.floor(order.elapsed / 60)}h ${order.elapsed % 60}m`}
                          </span>
                        </div>
                      )}

                      {/* Platillos */}
                      <div className="space-y-2">
                        {order.items.map((item) => (
                          <div
                            key={item.id}
                            className="bg-[#F8F2EA] border border-[#E7DED2] rounded-xl p-3"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex-1 min-w-0">
                                <p className="op-body font-extrabold text-[#1C1917]">
                                  {item.quantity}× {item.menuItemName}
                                </p>
                                {item.variantName && (
                                  <p className="op-small text-[#57534E]">
                                    Presentación: {item.variantName}
                                  </p>
                                )}
                                {item.modifiers.length > 0 && (
                                  <div className="flex flex-wrap gap-1.5 mt-1.5">
                                    {item.modifiers.map((mod, mi) => (
                                      <span
                                        key={mi}
                                        className="text-[12px] font-bold bg-[#ECF1ED] text-[#2F4A38] border border-[#C6D8CB] px-2 py-0.5 rounded-md"
                                      >
                                        {mod.modifierName}
                                      </span>
                                    ))}
                                  </div>
                                )}
                                {item.specialInstructions && (
                                  <p className="op-small text-[#8A5A14] font-bold mt-1.5 inline-flex items-center gap-1">
                                    <IconoAlerta size={14} className="shrink-0" />
                                    <span>{item.specialInstructions}</span>
                                  </p>
                                )}
                              </div>
                              <MarkReadyButton
                                orderId={order.id}
                                itemId={item.id}
                                itemName={item.menuItemName}
                              />
                            </div>
                          </div>
                        ))}
                      </div>

                      <div className="mt-2.5 flex items-center justify-between text-[11px] font-semibold text-[#706964]">
                        <span>
                          {esOnline ? 'Recoger en cocina' : sourceLabel[order.source] || order.source}
                        </span>
                        <span className="font-mono">#{order.id.slice(-5).toUpperCase()}</span>
                      </div>
                    </article>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
