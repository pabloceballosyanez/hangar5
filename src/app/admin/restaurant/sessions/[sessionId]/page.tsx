'use client';

import { useState, useEffect, useCallback } from 'react';
import { useRouter, useParams } from 'next/navigation';
import Link from 'next/link';
import PanelAlojamiento from '@/components/PanelAlojamiento';
import PanelServicios from '@/components/PanelServicios';
import { fechaMx } from '@/lib/fechas-mx';

interface CuentaUnificada {
  sessionId: string;
  folio: string;
  etiqueta: string;
  consumoRestaurante: number;
  reserva: {
    id: string;
    nombre: string;
    tipo: string;
    inicio: string;
    fin: string;
    huespedes: number;
    total: number;
    estado: string;
    estadoPago: string;
    montoPagado: number;
    saldoAlojamiento: number;
  } | null;
  servicios: Array<{
    id: string;
    descripcion: string;
    cantidad: number;
    total: number;
    fechaServicio: string | null;
  }>;
  totalServicios: number;
  totalAlojamiento: number;
  totalGeneral: number;
}

interface OrderItem {
  id: string;
  quantity: number;
  menuItem: { name: string };
  variant: { name: string } | null;
  modifiers: { modifierName: string; priceDelta: number }[];
}

interface Order {
  id: string;
  status: string;
  total: number;
  subtotal: number;
  tax: number;
  orderItems: OrderItem[];
}

interface Session {
  id: string;
  type: string;
  label: string;
  status: string;
  openedAt: string;
  table: { number: string; name: string | null } | null;
  customer: { id: string; name: string; phone: string | null } | null;
  orders: Order[];
  payments: { amount: number; method: string }[];
  _count: { orders: number };
}

function formatPrice(p: number) { return `$${p.toFixed(2)}`; }

const METHODS = [
  { value: 'CASH', label: '💵 Efectivo' },
  { value: 'CARD', label: '💳 Tarjeta' },
  { value: 'TRANSFER', label: '🏦 Transferencia' },
];

export default function CloseSessionPage() {
  const router = useRouter();
  const params = useParams();
  const sessionId = params.sessionId as string;

  const [session, setSession] = useState<Session | null>(null);
  const [cuenta, setCuenta] = useState<CuentaUnificada | null>(null);
  const [loading, setLoading] = useState(true);
  const [closing, setClosing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cobrarAlojamiento, setCobrarAlojamiento] = useState(true);

  // Payment inputs
  const [payments, setPayments] = useState<{ method: string; amount: string }[]>([
    { method: 'CASH', amount: '' },
  ]);

  // Asignar cliente a la sesión abierta (B3)
  const [clientesLista, setClientesLista] = useState<Array<{ id: string; name: string; phone: string | null }>>([]);
  const [clienteElegido, setClienteElegido] = useState('');
  const [asignandoCliente, setAsignandoCliente] = useState(false);
  const [asignarPin, setAsignarPin] = useState('');
  const [mostrarReasignar, setMostrarReasignar] = useState(false);
  const [avisoAsignar, setAvisoAsignar] = useState<{ ok: boolean; texto: string } | null>(null);

  const cargar = useCallback(async () => {
    const [rSesion, rCuenta] = await Promise.all([
      fetch(`/api/admin/restaurant/sessions/${sessionId}`),
      fetch(`/api/admin/restaurant/sessions/${sessionId}/cuenta`),
    ]);

    const data = await rSesion.json();
    setSession(data);

    const dataCuenta = await rCuenta.json();
    const c: CuentaUnificada | null = dataCuenta.cuenta ?? null;
    setCuenta(c);

    /* El monto inicial a cobrar incluye el alojamiento cuando hay
       saldo pendiente. Así el cajero no tiene que sumarlo a mano ni
       olvidarlo — que es justo el error que se quiere evitar. */
    /* OJO con las unidades: /api/.../sessions devuelve los totales ya
       en pesos (los divide entre 100 al serializar), mientras que
       /cuenta trabaja en centavos, igual que la base. Si se suman
       crudas, el monto sale cien veces más grande. Aquí se pasan las
       dos a pesos antes de sumar. */
    const totalComida = (data.orders || []).reduce(
      (sum: number, o: Order) => sum + o.total,
      0
    );
    const alojamientoPesos = (c?.totalAlojamiento ?? 0) / 100;
    const serviciosPesos = (c?.totalServicios ?? 0) / 100;
    const conAlojamiento = totalComida + serviciosPesos + alojamientoPesos;
    setPayments([
      { method: 'CASH', amount: conAlojamiento > 0 ? conAlojamiento.toString() : '' },
    ]);

    setLoading(false);
  }, [sessionId]);

  useEffect(() => {
    cargar().catch(() => setLoading(false));
    fetch('/api/admin/restaurant/customers')
      .then(r => (r.ok ? r.json() : []))
      .then((d: Array<{ id: string; name: string; phone: string | null }>) => {
        if (Array.isArray(d)) {
          setClientesLista([...d].sort((a, b) => a.name.localeCompare(b.name, 'es')));
        }
      })
      .catch(() => {});
  }, [cargar]);

  async function handleAsignarCliente() {
    if (!clienteElegido) return;
    setAsignandoCliente(true);
    setAvisoAsignar(null);
    try {
      const res = await fetch(`/api/admin/restaurant/sessions/${sessionId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerId: clienteElegido,
          ...(session?.customer ? { supervisorPin: asignarPin.trim() } : {}),
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'No se pudo asignar el cliente');
      setAvisoAsignar({
        ok: true,
        texto: `Cuenta asignada a ${d.session?.customer?.name ?? 'cliente'}. Todo el consumo de esta sesión pasa a su estado de cuenta.`,
      });
      setClienteElegido('');
      setAsignarPin('');
      setMostrarReasignar(false);
      await cargar();
    } catch (e) {
      setAvisoAsignar({ ok: false, texto: e instanceof Error ? e.message : 'Error al asignar' });
    } finally {
      setAsignandoCliente(false);
    }
  }

  function addPaymentMethod() {
    setPayments([...payments, { method: 'CASH', amount: '' }]);
  }

  function updatePayment(idx: number, field: 'method' | 'amount', value: string) {
    const updated = [...payments];
    updated[idx] = { ...updated[idx], [field]: value };
    setPayments(updated);
  }

  function removePayment(idx: number) {
    setPayments(payments.filter((_, i) => i !== idx));
  }

  async function handleClose() {
    const validPayments = payments.filter(p => p.amount && Number(p.amount) > 0);
    if (validPayments.length === 0) {
      setError('Agrega al menos un método de pago');
      return;
    }

    setClosing(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/restaurant/sessions/${sessionId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          payments: validPayments.map(p => ({
            method: p.method,
            amount: Number(p.amount),
          })),
          // Si la cuenta tiene alojamiento con saldo, se cobra junto.
          // Si ya estaba pagado, el servidor lo ignora y no lo re-cobra.
          cobrarAlojamiento,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al cerrar');
      router.push(`/admin/restaurant/sessions?status=CLOSED&closed=true`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error');
    } finally {
      setClosing(false);
    }
  }

  if (loading) {
    return (
      <div className="max-w-lg mx-auto text-center py-12">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-[var(--color-adp-info)] mx-auto mb-4" />
        <p className="text-[var(--color-adp-tinta-2)]">Cargando sesión...</p>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="max-w-lg mx-auto text-center py-12">
        <p className="text-[var(--color-adp-urgente)] mb-4">Sesión no encontrada</p>
        <Link href="/admin/restaurant/sessions" className="text-[var(--color-adp-pino)] hover:text-[var(--color-adp-info)] text-sm">← Volver</Link>
      </div>
    );
  }

  if (session.status === 'CLOSED') {
    return (
      <div className="max-w-lg mx-auto text-center py-12">
        <div className="text-4xl mb-4">✅</div>
        <p className="text-xl font-semibold text-[var(--color-adp-tinta)] mb-2">Sesión cerrada</p>
        <p className="text-[var(--color-adp-tinta-2)] mb-6">{session.label} — {fechaMx(session.openedAt)}</p>
        <Link href="/admin/restaurant/sessions" className="text-[var(--color-adp-pino)] hover:text-[var(--color-adp-info)] text-sm font-medium">← Volver a tabs</Link>
      </div>
    );
  }

  const ordersTotal = session.orders.reduce((sum, o) => sum + o.total, 0);
  /* El total a cobrar incluye el alojamiento cuando la cuenta tiene una
     reserva con saldo. Sin esto, el resumen diría "a favor" del monto
     del alojamiento, como si el cliente hubiera pagado de más. */
  const alojamientoTotal = (cuenta?.totalAlojamiento ?? 0) / 100;
  const serviciosTotal = (cuenta?.totalServicios ?? 0) / 100;
  const granTotal = ordersTotal + serviciosTotal + alojamientoTotal;
  const paidTotal = payments.reduce((sum, p) => sum + (p.amount ? Number(p.amount) : 0), 0);
  const balance = granTotal - paidTotal;

  return (
    <div className="max-w-2xl mx-auto">
      <div className="mb-6">
        <Link href="/admin/restaurant/sessions" className="text-sm text-[var(--color-adp-tinta-2)] hover:text-[var(--color-adp-tinta)]">← Volver</Link>
        <h1 className="text-2xl font-bold text-[var(--color-adp-tinta)] mt-2">Cerrar: {session.label}</h1>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Orders summary */}
        <div className="lg:col-span-2 space-y-4">
          {/* Asignar cliente a esta sesión abierta (B3) */}
          <div className="bg-white rounded-xl shadow-sm border border-[var(--color-adp-borde)] p-5">
            <div className="flex items-center justify-between gap-2 mb-2">
              <div className="flex items-center gap-2">
                <svg className="w-4 h-4 text-[var(--color-adp-pino)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                </svg>
                <h2 className="text-base font-semibold text-[var(--color-adp-tinta)]">Cliente de esta cuenta</h2>
              </div>
              {session.customer && (
                <button
                  type="button"
                  onClick={() => {
                    setMostrarReasignar(v => !v);
                    setAvisoAsignar(null);
                  }}
                  className="text-xs font-medium text-[var(--color-adp-pino)] hover:underline"
                >
                  {mostrarReasignar ? 'Cancelar' : 'Cambiar cliente'}
                </button>
              )}
            </div>

            {session.customer ? (
              <div className="flex items-center justify-between text-sm">
                <Link
                  href={`/admin/restaurant/customers/${session.customer.id}`}
                  className="font-semibold text-[var(--color-adp-pino)] hover:underline"
                >
                  {session.customer.name}
                </Link>
                {session.customer.phone && (
                  <span className="text-xs text-[var(--color-adp-tinta-2)]">{session.customer.phone}</span>
                )}
              </div>
            ) : (
              <p className="text-xs text-[var(--color-adp-tinta-2)] mb-3">
                Esta cuenta no tiene cliente asignado. Asigna uno para pasar todo lo consumido a su estado de cuenta o permitir cobrar a crédito.
              </p>
            )}

            {(!session.customer || mostrarReasignar) && (
              <div className="mt-3 space-y-2">
                <div className="flex flex-col sm:flex-row gap-2">
                  <select
                    value={clienteElegido}
                    onChange={e => setClienteElegido(e.target.value)}
                    className="flex-1 px-3 py-2 border border-[var(--color-adp-borde-2)] rounded-lg text-sm bg-white focus:ring-2 focus:ring-[var(--color-adp-pino)]/40 outline-none"
                  >
                    <option value="">Selecciona un cliente…</option>
                    {clientesLista
                      .filter(c => c.id !== session.customer?.id)
                      .map(c => (
                        <option key={c.id} value={c.id}>
                          {c.name}{c.phone ? ` · ${c.phone}` : ''}
                        </option>
                      ))}
                  </select>
                  {session.customer && (
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={12}
                      value={asignarPin}
                      onChange={e => setAsignarPin(e.target.value)}
                      placeholder="PIN supervisor"
                      className="sm:w-36 px-3 py-2 border border-[var(--color-adp-borde-2)] rounded-lg text-sm bg-white"
                    />
                  )}
                  <button
                    type="button"
                    onClick={handleAsignarCliente}
                    disabled={!clienteElegido || asignandoCliente}
                    className="px-4 py-2 bg-[var(--color-adp-pino)] hover:bg-[var(--color-adp-pino-hondo)] disabled:opacity-40 text-white text-sm font-medium rounded-lg transition-colors"
                  >
                    {asignandoCliente ? 'Asignando…' : 'Asignar cliente'}
                  </button>
                </div>
              </div>
            )}

            {avisoAsignar && (
              <p
                className={`mt-2 text-xs ${
                  avisoAsignar.ok ? 'text-[var(--color-adp-pino)]' : 'text-[var(--color-adp-urgente)]'
                }`}
              >
                {avisoAsignar.texto}
              </p>
            )}
          </div>

          {/* Alojamiento vinculado — cuenta unificada */}
          <PanelAlojamiento
            sessionId={sessionId}
            cuenta={cuenta}
            onCambio={cargar}
          />

          <PanelServicios sessionId={sessionId} onCambio={cargar} />

          <div className="bg-white rounded-xl shadow-sm border border-[var(--color-adp-borde)] p-5">
            <h2 className="text-lg font-semibold text-[var(--color-adp-tinta)] mb-3">Órdenes ({session.orders.length})</h2>
            {session.orders.length === 0 ? (
              <p className="text-[var(--color-adp-tinta-2)] text-sm">Sin órdenes en esta sesión</p>
            ) : (
              <div className="space-y-2">
                {session.orders.map(o => (
                  <div key={o.id} className="flex justify-between items-center py-2 border-b border-[var(--color-adp-borde)] last:border-0">
                    <div className="min-w-0">
                      {o.orderItems.slice(0, 3).map((item, i) => (
                        <p key={i} className="text-sm text-[var(--color-adp-tinta)] truncate">
                          {item.quantity}x {item.menuItem.name}
                          {item.variant && <span className="text-[var(--color-adp-tinta-2)]"> ({item.variant.name})</span>}
                        </p>
                      ))}
                      {o.orderItems.length > 3 && (
                        <p className="text-xs text-[var(--color-adp-tinta-2)]">+{o.orderItems.length - 3} items más</p>
                      )}
                    </div>
                    <span className="font-medium text-[var(--color-adp-tinta)] shrink-0 ml-4">{formatPrice(o.total)}</span>
                  </div>
                ))}
                <div className="flex justify-between pt-2 border-t border-[var(--color-adp-borde)]">
                  <span className="font-semibold text-[var(--color-adp-tinta)]">Total</span>
                  <span className="font-bold text-lg text-[var(--color-adp-tinta)]">{formatPrice(ordersTotal)}</span>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Payment */}
        <div className="bg-white rounded-xl shadow-sm border border-[var(--color-adp-borde)] p-5">
          <h2 className="text-lg font-semibold text-[var(--color-adp-tinta)] mb-3">Cobrar</h2>

          {payments.map((p, idx) => (
            <div key={idx} className="mb-3 p-3 bg-[var(--color-adp-papel-3)] rounded-lg">
              <div className="flex items-center gap-2 mb-2">
                <select
                  value={p.method}
                  onChange={e => updatePayment(idx, 'method', e.target.value)}
                  className="flex-1 px-2 py-1.5 border border-[var(--color-adp-borde-2)] rounded text-sm bg-white"
                >
                  {METHODS.map(m => (
                    <option key={m.value} value={m.value}>{m.label}</option>
                  ))}
                  {session.customer && (
                    <option value="ON_ACCOUNT">A su cuenta ({session.customer.name})</option>
                  )}
                </select>
                {payments.length > 1 && (
                  <button type="button" onClick={() => removePayment(idx)} className="text-[var(--color-adp-urgente)] hover:text-[var(--color-adp-urgente)] text-xs">✕</button>
                )}
              </div>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--color-adp-tinta-2)]">$</span>
                <input
                  type="number"
                  value={p.amount}
                  onChange={e => updatePayment(idx, 'amount', e.target.value)}
                  placeholder="0.00"
                  min={0}
                  step={0.01}
                  className="w-full pl-7 pr-3 py-2 border border-[var(--color-adp-borde-2)] rounded-lg text-sm focus:ring-2 focus:ring-[var(--color-adp-pino)]/40 outline-none"
                />
              </div>
            </div>
          ))}

          <button
            type="button"
            onClick={addPaymentMethod}
            className="w-full text-sm text-[var(--color-adp-pino)] hover:text-[var(--color-adp-info)] font-medium mb-4"
          >
            + Agregar método de pago
          </button>

          {/* Balance summary */}
          <div className="border-t border-[var(--color-adp-borde)] pt-3 space-y-1 text-sm">
            <div className="flex justify-between">
              <span className="text-[var(--color-adp-tinta-2)]">Consumo</span>
              <span className="font-medium">{formatPrice(ordersTotal)}</span>
            </div>
            {serviciosTotal > 0 && (
              <div className="flex justify-between">
                <span className="text-[var(--color-adp-tinta-2)]">Servicios</span>
                <span className="font-medium">{formatPrice(serviciosTotal)}</span>
              </div>
            )}
            {alojamientoTotal > 0 && (
              <div className="flex justify-between">
                <span className="text-[var(--color-adp-tinta-2)]">Alojamiento</span>
                <span className="font-medium">{formatPrice(alojamientoTotal)}</span>
              </div>
            )}
            <div className="flex justify-between pt-1 border-t border-[var(--color-adp-borde)]">
              <span className="font-semibold">Total</span>
              <span className="font-semibold">{formatPrice(granTotal)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--color-adp-tinta-2)]">Pagado</span>
              <span className="font-medium text-[var(--color-adp-pino)]">{formatPrice(paidTotal)}</span>
            </div>
            <div className="flex justify-between pt-1 border-t border-[var(--color-adp-borde)]">
              <span className="font-semibold">
                {balance > 0 ? 'Pendiente' : balance < 0 ? 'A favor' : 'Cuadrado'}
              </span>
              <span className={`font-bold ${balance > 0 ? 'text-[var(--color-adp-urgente)]' : balance < 0 ? 'text-[var(--color-adp-pino)]' : 'text-[var(--color-adp-tinta-2)]'}`}>
                {balance > 0 ? formatPrice(balance) : balance < 0 ? formatPrice(Math.abs(balance)) : '—'}
              </span>
            </div>
            {session.customer && balance !== 0 && (
              <p className="text-xs text-white bg-[var(--color-adp-atencion)] p-2 rounded mt-2">
                {balance > 0
                  ? `Queda pendiente $${balance.toFixed(2)} en la cuenta de ${session.customer.name}`
                  : `Queda crédito de $${Math.abs(balance).toFixed(2)} a favor de ${session.customer.name}`
                }
              </p>
            )}
          </div>

          {error && (
            <p className="text-sm text-white bg-[var(--color-adp-urgente)] p-3 rounded-lg mt-4">{error}</p>
          )}

          <button
            onClick={handleClose}
            disabled={closing}
            className="w-full mt-4 py-3 bg-[var(--color-adp-listo)] text-white font-semibold rounded-lg hover:bg-[var(--color-adp-listo)]/85 disabled:opacity-50 transition-colors"
          >
            {closing ? 'Cerrando...' : 'Cerrar sesión y cobrar'}
          </button>
        </div>
      </div>
    </div>
  );
}
