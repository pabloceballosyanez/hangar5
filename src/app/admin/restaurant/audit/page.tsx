'use client';

import { useState, useEffect, useCallback } from 'react';

type AuditEntry = {
  id: string;
  kind: string;
  date: string;
  title: string;
  detail: string;
  reason: string | null;
  actor: string | null;
  notes: string | null;
  total?: number;
};

const TABS = [
  { key: 'stock', label: '📦 Inventario' },
  { key: 'orders', label: '🧾 Órdenes' },
  { key: 'payments', label: '💳 Pagos' },
  { key: 'ledger', label: '📒 Cuentas' },
  { key: 'staff', label: '👤 Personal' },
  { key: 'customers', label: '👥 Clientes' },
];

function fmtMXN(cents: number) {
  return (cents / 100).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });
}

function fmtDate(iso: string) {
  const d = new Date(iso);
  return d.toLocaleString('es-MX', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'America/Mexico_City',
  });
}

const reasonLabel: Record<string, string> = {
  PURCHASE: 'Compra',
  ADJUSTMENT: 'Ajuste manual',
  CANCELLED: 'Cancelación',
  CHARGE: 'Cargo',
  PAYMENT: 'Pago',
  REFUND: 'Reembolso',
  IN: 'Entrada',
  OUT: 'Salida',
  CREATED: 'Creado',
};

export default function AuditPage() {
  const [tab, setTab] = useState('stock');
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (type: string) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/restaurant/audit?type=${type}`);
      if (res.ok) setEntries(await res.json());
      else setEntries([]);
    } catch {
      setEntries([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(tab);
  }, [tab, load]);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-[var(--color-adp-tinta)]">Auditoría</h1>
          <p className="text-sm text-[var(--color-adp-tinta-2)] mt-1">
            Registro de todos los movimientos del restaurante
          </p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-2 flex-wrap">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`px-4 py-2 text-sm font-medium rounded-lg border transition-colors ${
              tab === t.key
                ? 'bg-[var(--color-adp-pino)] text-white border-[var(--color-adp-info)]'
                : 'bg-white text-[var(--color-adp-tinta-2)] border-[var(--color-adp-borde-2)] hover:bg-[var(--color-adp-papel-3)]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Table */}
      <div className="bg-white rounded-xl shadow-sm border border-[var(--color-adp-borde)] overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center py-16">
            <div className="w-6 h-6 border-2 border-[var(--color-adp-borde-2)] border-t-blue-600 rounded-full animate-spin" />
          </div>
        ) : entries.length === 0 ? (
          <div className="text-center py-16">
            <div className="text-3xl mb-2">🗂️</div>
            <p className="text-sm text-[var(--color-adp-tinta-2)]">No hay registros en esta vista.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr className="border-b border-[var(--color-adp-borde)] text-xs text-[var(--color-adp-tinta-2)] uppercase tracking-wider">
                  <th className="py-3 px-4 font-medium">Fecha</th>
                  <th className="py-3 px-4 font-medium">Concepto</th>
                  <th className="py-3 px-4 font-medium">Detalle</th>
                  <th className="py-3 px-4 font-medium">Actor</th>
                  <th className="py-3 px-4 text-right font-medium">Monto</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-adp-borde)]">
                {entries.map((e) => (
                  <tr key={e.id} className="hover:bg-[var(--color-adp-papel-3)] transition-colors">
                    <td className="py-3 px-4 text-xs text-[var(--color-adp-tinta-2)] whitespace-nowrap">
                      {fmtDate(e.date)}
                    </td>
                    <td className="py-3 px-4">
                      <span className="text-sm font-medium text-[var(--color-adp-tinta)]">{e.title}</span>
                    </td>
                    <td className="py-3 px-4">
                      <span className="text-xs text-[var(--color-adp-tinta-2)]">{e.detail}</span>
                      {e.reason && (
                        <span className="ml-2 inline-block px-2 py-0.5 text-[10px] font-medium rounded-full bg-[var(--color-adp-papel-3)] text-[var(--color-adp-tinta-2)]">
                          {reasonLabel[e.reason] || e.reason}
                        </span>
                      )}
                      {e.notes && (
                        <span className="block text-xs text-[var(--color-adp-tinta-2)] mt-0.5">{e.notes}</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-[var(--color-adp-tinta-2)]">
                      {e.actor || '—'}
                    </td>
                    <td className="py-3 px-4 text-right text-sm font-medium text-[var(--color-adp-tinta)] whitespace-nowrap">
                      {e.total !== undefined ? fmtMXN(e.total) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
