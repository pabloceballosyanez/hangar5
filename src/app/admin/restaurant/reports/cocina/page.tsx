'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { diaClaveMx, fechaLargaMx, horaMx } from '@/lib/fechas-mx';

interface FilaPedido {
  id: string;
  hora: string;
  codigo: string | null;
  cliente: string;
  mesa: string | null;
  source: string;
  estado: string;
  total: number;
  metodo: string | null;
  entregado: boolean;
  items: { nombre: string; cantidad: number; importe: number }[];
}

interface DatosVentas {
  ubicacion: string;
  fecha: string;
  resumen: {
    total: number;
    pedidos: number;
    ticketPromedio: number;
    unidades: number;
    porMetodo: Record<string, { total: number; pedidos: number }>;
    porOrigen?: { source: string; total: number; pedidos: number }[];
  };
  ranking: { nombre: string; unidades: number; importe: number }[];
  pedidos: FilaPedido[];
}

const ETIQUETA_METODO: Record<string, string> = {
  CASH: 'Efectivo',
  CARD: 'Tarjeta',
  MP: 'MercadoPago',
  TRANSFER: 'Transferencia',
  ON_ACCOUNT: 'A su cuenta',
};

const ETIQUETA_ORIGEN: Record<string, string> = {
  WAITER: 'Mesero',
  QR: 'QR',
  ADMIN: 'Admin',
  MOSTRADOR: 'Mostrador',
  ONLINE: 'En línea',
};

const pesos = (centavos: number) =>
  new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(centavos / 100);

export default function ReporteCocinaPage() {
  const [fecha, setFecha] = useState<string>(() => diaClaveMx(new Date()));
  const [datos, setDatos] = useState<DatosVentas | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');

  const cargar = useCallback(async (fechaConsulta: string) => {
    setCargando(true);
    try {
      const r = await fetch(
        `/api/cafe/ventas?ubicacion=restaurante&fecha=${encodeURIComponent(fechaConsulta)}`
      );
      if (!r.ok) throw new Error('No se pudo cargar');
      setDatos(await r.json());
      setError('');
    } catch {
      setError('No se pudieron cargar las ventas de la cocina');
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    cargar(fecha);
    const esHoy = fecha === diaClaveMx(new Date());
    if (!esHoy) return;
    const t = setInterval(() => cargar(fecha), 60000);
    return () => clearInterval(t);
  }, [cargar, fecha]);

  const metodo = (m: string | null) => (m ? ETIQUETA_METODO[m] ?? m : 'sin pago');
  const origen = (s: string) => ETIQUETA_ORIGEN[s] ?? s;

  return (
    <div className="space-y-5">
      {/* Encabezado */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs text-[var(--color-adp-tinta-2)] mb-1">
            <Link
              href="/admin/restaurant/reports"
              className="hover:text-[var(--color-adp-pino)] transition-colors"
            >
              Reportes
            </Link>
            <span>/</span>
            <span className="text-[var(--color-adp-tinta)] font-medium">Cocina del día</span>
          </div>
          <h1 className="text-2xl font-bold text-[var(--color-adp-tinta)]">
            Ventas del día — Cocina del Hangar
          </h1>
          <p className="text-sm text-[var(--color-adp-tinta-2)] mt-0.5">
            {fechaLargaMx(fecha)} · Solo restaurante (sin Café del Despegue)
          </p>
        </div>

        <div className="flex items-center gap-2">
          <label className="sr-only" htmlFor="fecha-cocina">
            Fecha del reporte
          </label>
          <input
            id="fecha-cocina"
            type="date"
            value={fecha}
            onChange={(e) => {
              if (e.target.value) setFecha(e.target.value);
            }}
            className="px-3 py-2 bg-white border border-[var(--color-adp-borde-2)] rounded-lg text-sm text-[var(--color-adp-tinta)] focus:ring-2 focus:ring-[var(--color-adp-pino)]/40 outline-none"
          />
          <button
            type="button"
            onClick={() => cargar(fecha)}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-[var(--color-adp-borde-2)] hover:bg-[var(--color-adp-papel-3)] text-sm font-medium text-[var(--color-adp-tinta)] rounded-lg transition-colors"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
            Actualizar
          </button>
        </div>
      </div>

      {cargando ? (
        <div className="rounded-xl bg-white border border-[var(--color-adp-borde)] p-10 text-center text-sm text-[var(--color-adp-tinta-2)]">
          Cargando ventas…
        </div>
      ) : error ? (
        <div className="rounded-xl bg-white border border-[var(--color-adp-borde)] p-10 text-center">
          <p className="text-sm text-[var(--color-adp-urgente)]">{error}</p>
          <button
            type="button"
            onClick={() => cargar(fecha)}
            className="mt-3 px-4 py-2 text-sm font-medium rounded-lg border border-[var(--color-adp-borde-2)] hover:bg-[var(--color-adp-papel-3)]"
          >
            Reintentar
          </button>
        </div>
      ) : !datos || datos.resumen.pedidos === 0 ? (
        <div className="rounded-xl bg-white border border-[var(--color-adp-borde)] py-16 text-center">
          <p className="text-base font-medium text-[var(--color-adp-tinta)]">
            No hay ventas de cocina registradas en esta fecha
          </p>
          <p className="text-sm text-[var(--color-adp-tinta-2)] mt-1">
            {fechaLargaMx(fecha)}
          </p>
        </div>
      ) : (
        <>
          {/* 1) Formas de pago — mismo diseño de 4 tarjetas del Café */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {([
              { clave: 'CASH',       nombre: 'Efectivo',      color: 'text-[var(--color-adp-tinta)]', nota: 'en la caja' },
              { clave: 'CARD',       nombre: 'Tarjeta',       color: 'text-[var(--color-adp-tinta)]', nota: 'en el terminal' },
              { clave: 'TRANSFER',   nombre: 'Transferencia', color: 'text-[var(--color-adp-tinta)]', nota: 'al banco' },
              { clave: 'ON_ACCOUNT', nombre: 'A su cuenta',   color: 'text-[#A35C00]',                nota: 'queda a deber' },
            ] as const).map((m) => {
              const d = datos.resumen.porMetodo?.[m.clave] ?? { total: 0, pedidos: 0 };
              return (
                <div
                  key={m.clave}
                  className="bg-white border border-[var(--color-adp-borde)] rounded-xl p-4"
                >
                  <p className="text-xs font-medium uppercase tracking-wide text-[var(--color-adp-tinta-2)]">
                    {m.nombre}
                  </p>
                  <p className={`text-xl font-bold font-mono tabular-nums mt-1 ${m.color}`}>
                    {pesos(d.total)}
                  </p>
                  <p className="text-xs text-[var(--color-adp-tinta-2)] mt-0.5">
                    {d.pedidos} {d.pedidos === 1 ? 'orden' : 'órdenes'} · {m.nota}
                  </p>
                </div>
              );
            })}
          </div>

          {/* Sin pago / MercadoPago si existen en el día */}
          {((datos.resumen.porMetodo?.SIN_PAGO?.pedidos ?? 0) > 0 ||
            (datos.resumen.porMetodo?.MP?.pedidos ?? 0) > 0) && (
            <div className="grid grid-cols-2 gap-3">
              {(datos.resumen.porMetodo?.MP?.pedidos ?? 0) > 0 && (
                <div className="bg-white border border-[var(--color-adp-borde)] rounded-xl p-3.5">
                  <p className="text-xs font-medium uppercase tracking-wide text-[var(--color-adp-tinta-2)]">
                    MercadoPago
                  </p>
                  <p className="text-lg font-bold font-mono tabular-nums mt-0.5 text-[var(--color-adp-tinta)]">
                    {pesos(datos.resumen.porMetodo.MP.total)}
                  </p>
                  <p className="text-xs text-[var(--color-adp-tinta-2)]">
                    {datos.resumen.porMetodo.MP.pedidos}{' '}
                    {datos.resumen.porMetodo.MP.pedidos === 1 ? 'orden' : 'órdenes'}
                  </p>
                </div>
              )}
              {(datos.resumen.porMetodo?.SIN_PAGO?.pedidos ?? 0) > 0 && (
                <div className="bg-white border border-[var(--color-adp-borde)] rounded-xl p-3.5">
                  <p className="text-xs font-medium uppercase tracking-wide text-[var(--color-adp-tinta-2)]">
                    Sin cobro registrado
                  </p>
                  <p className="text-lg font-bold font-mono tabular-nums mt-0.5 text-[var(--color-adp-tinta)]">
                    {pesos(datos.resumen.porMetodo.SIN_PAGO.total)}
                  </p>
                  <p className="text-xs text-[var(--color-adp-tinta-2)]">
                    {datos.resumen.porMetodo.SIN_PAGO.pedidos}{' '}
                    {datos.resumen.porMetodo.SIN_PAGO.pedidos === 1 ? 'orden' : 'órdenes'} · cuenta abierta o pendiente
                  </p>
                </div>
              )}
            </div>
          )}

          {/* 2) Resumen general — 4 tarjetas iguales al Café */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="bg-white border border-[var(--color-adp-borde)] rounded-xl p-4">
              <p className="text-xs font-medium uppercase tracking-wide text-[var(--color-adp-tinta-2)]">
                Vendido
              </p>
              <p className="text-xl font-bold font-mono tabular-nums mt-1 text-[var(--color-adp-pino)]">
                {pesos(datos.resumen.total)}
              </p>
            </div>
            <div className="bg-white border border-[var(--color-adp-borde)] rounded-xl p-4">
              <p className="text-xs font-medium uppercase tracking-wide text-[var(--color-adp-tinta-2)]">
                Órdenes
              </p>
              <p className="text-xl font-bold tabular-nums mt-1 text-[var(--color-adp-tinta)]">
                {datos.resumen.pedidos}
              </p>
            </div>
            <div className="bg-white border border-[var(--color-adp-borde)] rounded-xl p-4">
              <p className="text-xs font-medium uppercase tracking-wide text-[var(--color-adp-tinta-2)]">
                Ticket promedio
              </p>
              <p className="text-xl font-bold font-mono tabular-nums mt-1 text-[var(--color-adp-tinta)]">
                {pesos(datos.resumen.ticketPromedio)}
              </p>
            </div>
            <div className="bg-white border border-[var(--color-adp-borde)] rounded-xl p-4">
              <p className="text-xs font-medium uppercase tracking-wide text-[var(--color-adp-tinta-2)]">
                Productos vendidos
              </p>
              <p className="text-xl font-bold tabular-nums mt-1 text-[var(--color-adp-tinta)]">
                {datos.resumen.unidades}
              </p>
            </div>
          </div>

          {/* 3) Desglose por origen (Mesero / QR / En línea / Admin) */}
          {datos.resumen.porOrigen && datos.resumen.porOrigen.length > 0 && (
            <section>
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--color-adp-pino)] mb-2">
                Por origen
              </h2>
              <div className="bg-white border border-[var(--color-adp-borde)] rounded-xl divide-y divide-[var(--color-adp-borde)]">
                {datos.resumen.porOrigen.map((o) => (
                  <div key={o.source} className="flex items-center gap-3 px-4 py-2.5">
                    <span className="text-sm font-medium text-[var(--color-adp-tinta)] flex-1">
                      {origen(o.source)}
                    </span>
                    <span className="text-xs text-[var(--color-adp-tinta-2)] shrink-0">
                      {o.pedidos} {o.pedidos === 1 ? 'orden' : 'órdenes'}
                    </span>
                    <span className="text-sm font-mono tabular-nums font-semibold text-[var(--color-adp-tinta)] shrink-0 w-24 text-right">
                      {pesos(o.total)}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* 4) Lo que más se vendió */}
          <section>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--color-adp-pino)] mb-2">
              Lo que más se vendió
            </h2>
            <div className="bg-white border border-[var(--color-adp-borde)] rounded-xl divide-y divide-[var(--color-adp-borde)]">
              {datos.ranking.slice(0, 10).map((prod, i) => (
                <div key={prod.nombre} className="flex items-center gap-3 px-4 py-2.5">
                  <span className="text-xs text-[var(--color-adp-tinta-2)] w-5 shrink-0 tabular-nums">
                    {i + 1}
                  </span>
                  <span className="text-sm text-[var(--color-adp-tinta)] flex-1 truncate">
                    {prod.nombre}
                  </span>
                  <span className="text-xs text-[var(--color-adp-tinta-2)] shrink-0 tabular-nums">
                    {prod.unidades} u
                  </span>
                  <span className="text-sm font-mono tabular-nums font-semibold text-[var(--color-adp-tinta)] shrink-0 w-24 text-right">
                    {pesos(prod.importe)}
                  </span>
                </div>
              ))}
            </div>
          </section>

          {/* 5) Órdenes del día */}
          <section>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--color-adp-pino)] mb-2">
              Órdenes del día ({datos.resumen.pedidos})
            </h2>
            <div className="bg-white border border-[var(--color-adp-borde)] rounded-xl divide-y divide-[var(--color-adp-borde)]">
              {datos.pedidos.map((o) => (
                <div key={o.id} className="px-4 py-3">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-semibold text-[var(--color-adp-tinta)] truncate">
                      {o.cliente}
                    </span>
                    {o.mesa && o.mesa !== o.cliente && (
                      <span className="text-xs text-[var(--color-adp-tinta-2)]">{o.mesa}</span>
                    )}
                    {o.codigo && (
                      <span className="text-xs font-mono text-[var(--color-adp-tinta-2)]">
                        {o.codigo}
                      </span>
                    )}
                    <span className="text-xs text-[var(--color-adp-tinta-2)] tabular-nums">
                      {horaMx(o.hora)}
                    </span>
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-[var(--color-adp-papel-3)] text-[var(--color-adp-tinta-2)]">
                      {origen(o.source)}
                    </span>
                    <span
                      className={`text-[11px] px-2 py-0.5 rounded-full ${
                        o.entregado
                          ? 'bg-[var(--color-adp-listo)] text-white'
                          : 'bg-[var(--color-adp-papel-3)] text-[var(--color-adp-tinta-2)]'
                      }`}
                    >
                      {o.entregado ? 'Entregado' : 'Pendiente'}
                    </span>
                    <span className="ml-auto text-sm font-mono tabular-nums font-bold text-[var(--color-adp-tinta)] shrink-0">
                      {pesos(o.total)}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--color-adp-tinta-2)] mt-1 truncate">
                    {o.items.map((i) => `${i.cantidad}× ${i.nombre}`).join(' · ')}
                    {' · '}
                    {metodo(o.metodo)}
                  </p>
                </div>
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
