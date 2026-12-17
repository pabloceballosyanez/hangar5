'use client';

import { fechaMx, horaMx, diaClaveMx, diaLargoMx, fechaLargaMx } from "@/lib/fechas-mx";
import { useState, useEffect } from 'react';
import { useRouter, useParams } from 'next/navigation';
import Link from 'next/link';

interface LedgerEntry {
  id: string;
  amount: number;
  type: string;
  note: string | null;
  createdAt: string;
}

interface Session {
  id: string;
  label: string;
  type: string;
  status: string;
  openedAt: string;
  closedAt: string | null;
  /* Cada orden trae sus renglones: es el detalle que el cliente pide
     cuando pregunta qué consumió, no solo el total. */
  orders: {
    total: number;
    status: string;
    /* La fecha de la orden: es la que se muestra en el resumen del
       consumo, agrupado por día de la estadía. */
    createdAt: string;
    orderItems?: Array<{
      quantity: number;
      unitPrice: number;
      total: number;
      menuItem: { name: string } | null;
      variant: { name: string } | null;
      modificadores: string[];
    }>;
  }[];
  payments: { amount: number; method: string }[];
}

interface Booking {
  id: string;
  item: { name: string; type: string };
  startDate: string;
  endDate: string;
  totalPrice: number;
  status: string;
  guests: number;
}

interface Customer {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  notes: string | null;
  balance: number;
  isActive: boolean;
  hasCredit: boolean;
  recordatoriosPausados?: boolean;
  creditLimit: number | null;
  ledgerEntries: LedgerEntry[];
  sessions: Session[];
  /* El estado de cuenta consolidado que arma el servidor: restaurante +
     café + servicios + alojamiento, con pagado y saldo. */
  estadoCuenta?: {
    dias: Array<{
      dia: string;
      etiqueta: string;
      subtotal: number;
      cargos: number;
      abonos: number;
      pagado: number;
      saldo: number;
      movimientos: Array<{
        tipo: 'CARGO' | 'ABONO';
        fecha: string;
        hora: string;
        area: string;
        nombre: string;
        cantidad: number;
        variante: string | null;
        modificadores: string[];
        precioUnitario: number;
        formaPago: string;
        metodo: string;
        pagado: boolean;
        total: number;
      }>;
    }>;
    areas: Array<{ area: string; subtotal: number; renglones: unknown[] }>;
    totalConsumido: number;
    totalPagado: number;
    saldo: number;
    visitas: number;
  } | null;
  bookings: Booking[];
}

/* OJO: estas pantallas reciben los montos YA en PESOS.
   El API del cliente divide entre 100 antes de responder (balance,
   ledgerEntries, orders.total y payments.amount). Aquí no se vuelve a
   dividir: hacerlo mostraba $7.40 donde la deuda real era $740. */
function formatPrice(pesos: number) {
  return `$${pesos.toFixed(2)}`;
}
/* El campo de abono del formulario también trabaja en pesos. */
function aPesos(pesos: number) {
  return pesos.toFixed(2);
}
function fmtTime(iso: string) { return horaMx(iso); }

const typeLabels: Record<string, string> = { CHARGE: 'Cargo', PAYMENT: 'Pago', REFUND: 'Reembolso', ADJUSTMENT: 'Ajuste' };
const methodLabels: Record<string, string> = { CASH: '💵 Efectivo', CARD: '💳 Tarjeta', TRANSFER: '🏦 Transferencia', MP: '📱 Mercado Pago' };

export default function CustomerDetailPage() {
  const router = useRouter();
  const params = useParams();
  const customerId = params.customerId as string;

  const [customer, setCustomer] = useState<Customer | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Payment state
  const [showPayForm, setShowPayForm] = useState(false);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState('CASH');
  const [payNote, setPayNote] = useState('');
  const [paidByCustomerId, setPaidByCustomerId] = useState('');
  const [paidByName, setPaidByName] = useState('');
  const [paySupervisorPin, setPaySupervisorPin] = useState('');
  const [paying, setPaying] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);

  // Transferir / recibir saldo (B1) y lista de otros clientes (B1 / B2)
  const [otrosClientes, setOtrosClientes] = useState<Array<{ id: string; name: string; balance: number }>>([]);
  const [modoTransfer, setModoTransfer] = useState<null | 'enviar' | 'recibir'>(null);
  const [transferOtroId, setTransferOtroId] = useState('');
  const [transferMonto, setTransferMonto] = useState('');
  const [transferMotivo, setTransferMotivo] = useState('');
  const [transferPin, setTransferPin] = useState('');
  const [transfiriendo, setTransfiriendo] = useState(false);
  const [transferError, setTransferError] = useState<string | null>(null);
  const [transferOk, setTransferOk] = useState<string | null>(null);

  /* ── Cargar un servicio a la cuenta abierta ──────────────────────────
     Vuelos, motos, bicis. El precio se congela en la cuenta al momento de
     vender, igual que en ServicioCuenta. */
  const [itemsServicio, setItemsServicio] = useState<Array<{ id: string; name: string; price: number; type: string }>>([]);
  const [servicios, setServicios] = useState<Array<{ id: string; serviceSessionId: string; descripcion: string; cantidad: number; total: number }>>([]);
  const [cargarServicioEn, setCargarServicioEn] = useState<string | null>(null);
  const [servicioItemId, setServicioItemId] = useState('');
  const [servicioCantidad, setServicioCantidad] = useState(1);
  /* Lo que se está escribiendo en cantidad. Se mantiene como texto para
     poder borrar el "1" inicial; se convierte a número al salir del campo. */
  const [cantidadServicioTexto, setCantidadServicioTexto] = useState('1');
  const [servicioCargando, setServicioCargando] = useState(false);
  const [servicioError, setServicioError] = useState<string | null>(null);
  /* Quitar un servicio pide PIN de supervisor: igual que cancelar una
     orden o ajustar inventario, porque es dinero de una cuenta abierta. */
  const [quitarServicioId, setQuitarServicioId] = useState<string | null>(null);
  /* Qué sesión tiene el detalle de consumo abierto. Solo una a la vez:
     son cuentas para enseñar al cliente, no para comparar. */
  const [detalleAbierto, setDetalleAbierto] = useState<string | null>(null);
  /* Resumen de todo el consumo, no por sesión suelta. Pablo: "estar viendo
     por orden independiente es un poco tedioso en una estadía de varios
     días". Aquí se juntan todos los renglones de todas las sesiones. */
  const [resumenAbierto, setResumenAbierto] = useState(false);
  /* Envío de la cuenta por correo. A discreción: solo sale si alguien
     toca el botón. El aviso dice a qué correo fue o qué falló. */
  const [enviandoCuenta, setEnviandoCuenta] = useState<string | null>(null);
  const [avisoEnvio, setAvisoEnvio] = useState<{ sesion: string; ok: boolean; mensaje: string } | null>(null);
  /* Enviar el CONSOLIDADO completo (todas las visitas) por correo, no una
     sesión suelta. */
  const [enviandoEstado, setEnviandoEstado] = useState(false);
  /* ── Servicio directo al cliente, sin cuenta abierta ──────────────────
     Rentas, vuelos y bicis. Un descuento exige PIN de administrador. */
  const [servicioDirectoId, setServicioDirectoId] = useState('');
  const [cantidadDirecta, setCantidadDirecta] = useState(1);
  const [cantidadDirectaTexto, setCantidadDirectaTexto] = useState('1');
  const [descuentoTipo, setDescuentoTipo] = useState<'' | 'PORCENTAJE' | 'MONTO'>('');
  const [descuentoValorTexto, setDescuentoValorTexto] = useState('');
  const [descuentoPin, setDescuentoPin] = useState('');
  const [descuentoMotivo, setDescuentoMotivo] = useState('');
  const [servicioDirectoCargando, setServicioDirectoCargando] = useState(false);
  /* ── Cobrar y cerrar la cuenta desde la ficha ─────────────────────────
     Pablo: "Necesito que todos puedan ver los clientes para poder cerrar
     las cuentas. Porque sino no pueden ver más que una orden, pero no
     pueden cerrar la cuenta completa de un cliente".

     La ficha mostraba las cuentas abiertas pero no dejaba cobrarlas: había
     que irse a Órdenes, orden por orden. Para un mesero o cocina eso es
     imposible de seguir. */
  const [cobrando, setCobrando] = useState<string | null>(null);
  const [cobroMetodo, setCobroMetodo] = useState<'CASH' | 'CARD' | 'TRANSFER' | 'ON_ACCOUNT'>('CASH');
  const [cobrandoCargando, setCobrandoCargando] = useState(false);
  const [cobroError, setCobroError] = useState<string | null>(null);
  const [cobroOk, setCobroOk] = useState<string | null>(null);
  const [servicioDirectoError, setServicioDirectoError] = useState<string | null>(null);
  const [servicioDirectoOk, setServicioDirectoOk] = useState<string | null>(null);
  const [serviciosDirectos, setServiciosDirectos] = useState<Array<{
    id: string; descripcion: string; cantidad: number; total: number;
    descuentoMonto: number; descuentoAutorizadoPor: string | null;
  }>>([]);
  const [avisoEstadoCuenta, setAvisoEstadoCuenta] = useState<{ ok: boolean; mensaje: string } | null>(null);
  const [quitarPin, setQuitarPin] = useState('');
  const [paySuccess, setPaySuccess] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Edit state
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editCreditLimit, setEditCreditLimit] = useState('');

  /* Manda la cuenta al correo del cliente. Si el cliente no tiene correo,
     se le pregunta al usuario por uno antes de intentar. */
  /* Manda el estado de cuenta completo: todos los consumos agrupados por
     día, pagos y saldo. Si el cliente no tiene correo, se pregunta. */
  /* Carga el servicio al cliente y recarga el estado de cuenta. */
  const cargarServicioDirecto = async () => {
    if (!servicioDirectoId) return;
    setServicioDirectoCargando(true);
    setServicioDirectoError(null);
    setServicioDirectoOk(null);

    /* El MOTIVO del descuento va en pesos o por ciento según el tipo; el
       backend lo recibe en centavos cuando es monto. */
    const valor = parseInt(descuentoValorTexto, 10) || 0;
    const idempotencyKey =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `srv-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const cuerpo: Record<string, unknown> = {
      itemId: servicioDirectoId,
      cantidad: cantidadDirecta,
      idempotencyKey,
    };
    if (descuentoTipo !== '' && valor > 0) {
      cuerpo.descuentoTipo = descuentoTipo;
      cuerpo.descuentoValor = descuentoTipo === 'MONTO' ? valor * 100 : valor;
      cuerpo.descuentoMotivo = descuentoMotivo || null;
      cuerpo.supervisorPin = descuentoPin;
    }

    try {
      const res = await fetch(`/api/admin/restaurant/customers/${customerId}/servicios`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cuerpo),
      });
      const d = await res.json();
      if (res.ok) {
        setServicioDirectoOk(
          `Cargado: ${d.servicio.descripcion} ${formatPrice(d.servicio.total)}` +
          (d.servicio.descuento > 0 ? ` (descuento ${formatPrice(d.servicio.descuento)} autorizado por ${d.servicio.autorizadoPor})` : '')
        );
        setServicioDirectoId('');
        setDescuentoTipo('');
        setDescuentoValorTexto('');
        setDescuentoPin('');
        setDescuentoMotivo('');
        setCantidadDirecta(1);
        setCantidadDirectaTexto('1');
        loadCustomer();
      } else {
        setServicioDirectoError(d.error || 'No se pudo cargar');
      }
    } catch {
      setServicioDirectoError('Error de conexión');
    } finally {
      setServicioDirectoCargando(false);
    }
  };

  /* Borra un servicio cargado por error y revierte su cargo del libro. */
  /* Cobra una cuenta completa y la cierra. El monto es todo lo que tiene
     abierto: órdenes más servicios. */
  const cobrarCuenta = async (sessionId: string, monto: number) => {
    setCobrandoCargando(true);
    setCobroError(null);
    setCobroOk(null);
    try {
      const res = await fetch(`/api/admin/restaurant/sessions/${sessionId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          payments: [{ method: cobroMetodo, amount: monto }],
        }),
      });
      const d = await res.json();
      if (res.ok) {
        setCobroOk(
          d.sigueAbierta
            ? `Cobrado ${formatPrice(monto)}. La cuenta sigue abierta: faltan platillos por entregar.`
            : `Cobrado ${formatPrice(monto)} · cuenta cerrada`
        );
        setCobrando(null);
        loadCustomer();
      } else {
        setCobroError(d.error || 'No se pudo cobrar');
      }
    } catch {
      setCobroError('Error de conexión');
    } finally {
      setCobrandoCargando(false);
    }
  };

  const borrarServicioDirecto = async (id: string, descripcion: string) => {
    if (!window.confirm(`¿Borrar "${descripcion}"?\n\nEl cargo se revierte en el estado de cuenta.`)) return;
    const cuerpo: Record<string, unknown> = { servicioId: id, confirmar: 'BORRAR' };
    const conDescuento = serviciosDirectos.find(s => s.id === id)?.descuentoMonto;
    if (conDescuento && conDescuento > 0) {
      const pin = window.prompt('Este servicio tuvo descuento. PIN de administrador para borrarlo:');
      if (!pin) return;
      cuerpo.supervisorPin = pin;
    }
    try {
      const res = await fetch(`/api/admin/restaurant/customers/${customerId}/servicios`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cuerpo),
      });
      const d = await res.json();
      if (res.ok) {
        setServicioDirectoOk(`Borrado: ${d.borrado.descripcion} ${formatPrice(d.borrado.total)}`);
        setServiciosDirectos(prev => prev.filter(s => s.id !== id));
        loadCustomer();
      } else {
        setServicioDirectoError(d.error || 'No se pudo borrar');
      }
    } catch {
      setServicioDirectoError('Error de conexión');
    }
  };

  const enviarEstadoCuenta = async () => {
    let para: string | null = null;
    if (!customer?.email) {
      para = window.prompt('Este cliente no tiene correo registrado.\n¿A qué correo mando el estado de cuenta?');
      if (!para) return;
    }
    setEnviandoEstado(true);
    setAvisoEstadoCuenta(null);
    try {
      const res = await fetch(`/api/admin/restaurant/customers/${customerId}/enviar-estado-cuenta`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(para ? { para } : {}),
      });
      const data = await res.json();
      if (res.ok) {
        setAvisoEstadoCuenta({
          ok: true,
          mensaje: `Estado de cuenta enviado a ${data.enviadoA} · ${data.renglones} consumos en ${data.visitas} visitas`,
        });
      } else {
        setAvisoEstadoCuenta({ ok: false, mensaje: data.error || 'No se pudo enviar' });
      }
    } catch {
      setAvisoEstadoCuenta({ ok: false, mensaje: 'Error de conexión' });
    } finally {
      setEnviandoEstado(false);
    }
  };

  const enviarCuenta = async (sessionId: string, label: string) => {
    let para: string | null = null;
    if (!customer?.email) {
      para = window.prompt(`Esta cuenta no tiene correo registrado.\n¿A qué correo mando el detalle de "${label}"?`);
      if (!para) return;
    }
    setEnviandoCuenta(sessionId);
    setAvisoEnvio(null);
    try {
      const res = await fetch(`/api/admin/restaurant/sessions/${sessionId}/enviar-cuenta`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(para ? { para } : {}),
      });
      const data = await res.json();
      if (res.ok) {
        setAvisoEnvio({ sesion: sessionId, ok: true, mensaje: `Enviado a ${data.enviadoA}` });
      } else {
        setAvisoEnvio({ sesion: sessionId, ok: false, mensaje: data.error || "No se pudo enviar" });
      }
    } catch {
      setAvisoEnvio({ sesion: sessionId, ok: false, mensaje: "Error de conexión" });
    } finally {
      setEnviandoCuenta(null);
    }
  };

  const loadCustomer = async () => {
    const res = await fetch(`/api/admin/restaurant/customers/${customerId}`);
    const data = await res.json();
    setCustomer(data);
    setEditName(data.name || '');
    setEditPhone(data.phone || '');
    setEditEmail(data.email || '');
    setEditNotes(data.notes || '');
    setEditCreditLimit(data.creditLimit != null ? (data.creditLimit / 100).toString() : '');
    // Default payment amount to full balance
    setPayAmount(data.balance > 0 ? data.balance.toFixed(2) : '');
  };

  useEffect(() => {
    loadCustomer().then(() => setLoading(false)).catch(() => setLoading(false));
  }, [customerId]);

  /* Catálogo de servicios (vuelos, motos, bicis) una sola vez. */
  useEffect(() => {
    /* Todos los servicios vendibles, no solo los que se apartan por día:
       el parapente y el ala delta también se cobran en la cuenta. */
    fetch('/api/admin/restaurant/servicios')
      .then(r => r.ok ? r.json() : [])
      .then(d => setItemsServicio(Array.isArray(d) ? d : d.items ?? []))
      .catch(() => setItemsServicio([]));

    /* Servicios ya cargados directo al cliente (sin cuenta abierta). */
    fetch(`/api/admin/restaurant/customers/${customerId}/servicios`)
      .then(r => r.ok ? r.json() : [])
      .then(d => setServiciosDirectos(Array.isArray(d) ? d : []))
      .catch(() => setServiciosDirectos([]));

    /* Otros clientes activos para transferir saldo, recibir saldo o pagar por otro. */
    fetch('/api/admin/restaurant/customers')
      .then(r => r.ok ? r.json() : [])
      .then((d: Array<{ id: string; name: string; balance: number }>) => {
        if (!Array.isArray(d)) return;
        setOtrosClientes(
          d
            .filter(c => c.id !== customerId)
            .sort((a, b) => a.name.localeCompare(b.name, 'es'))
        );
      })
      .catch(() => setOtrosClientes([]));
  }, [customerId]);

  /* Servicios ya cargados en cada cuenta abierta del cliente. */
  async function cargarServicios(sesiones: string[]) {
    const todos: typeof servicios = [];
    for (const id of sesiones) {
      try {
        const r = await fetch(`/api/admin/restaurant/sessions/${id}/cuenta/servicio`);
        if (r.ok) {
          const d = await r.json();
          if (Array.isArray(d)) todos.push(...d);
        }
      } catch { /* sin servicios */ }
    }
    setServicios(todos);
  }

  useEffect(() => {
    if (!customer) return;
    const abiertas = customer.sessions.filter(s => s.status === 'OPEN').map(s => s.id);
    if (abiertas.length > 0) cargarServicios(abiertas);
  }, [customer]);

  /** Carga un servicio a la cuenta abierta y refresca el cliente. */
  async function cargarServicio(sessionId: string) {
    if (!servicioItemId) return;
    setServicioCargando(true);
    setServicioError(null);
    try {
      const r = await fetch(`/api/admin/restaurant/sessions/${sessionId}/cuenta/servicio`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemId: servicioItemId, cantidad: servicioCantidad }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'No se pudo cargar el servicio');

      /* Se limpia el formulario y se recarga: el total de la cuenta cambia
         y conviene verlo al instante. */
      setServicioItemId('');
      setServicioCantidad(1);
      setCantidadServicioTexto('1');
      setCargarServicioEn(null);
      const abiertas = customer?.sessions.filter(s => s.status === 'OPEN').map(s => s.id) ?? [];
      if (abiertas.length) await cargarServicios(abiertas);
      await loadCustomer();
    } catch (e) {
      setServicioError(e instanceof Error ? e.message : 'No se pudo cargar');
    } finally {
      setServicioCargando(false);
    }
  }

  /** Quita un servicio de la cuenta. Exige PIN de supervisor. */
  async function quitarServicio(sessionId: string, servicioId: string) {
    setServicioError(null);
    try {
      const r = await fetch(
        `/api/admin/restaurant/sessions/${sessionId}/cuenta/servicio/${servicioId}`,
        {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ supervisorPin: quitarPin, motivo: 'Quitado desde la ficha del cliente' }),
        }
      );
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'No se pudo quitar');

      setQuitarServicioId(null);
      setQuitarPin('');
      const abiertas = customer?.sessions.filter(s => s.status === 'OPEN').map(s => s.id) ?? [];
      if (abiertas.length) await cargarServicios(abiertas);
      await loadCustomer();
    } catch (e) {
      setServicioError(e instanceof Error ? e.message : 'No se pudo quitar');
    }
  }


  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/restaurant/customers/${customerId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: editName.trim(), phone: editPhone.trim() || null, email: editEmail.trim() || null, notes: editNotes.trim() || null, creditLimit: editCreditLimit.trim() ? parseFloat(editCreditLimit) : null }),
      });
      if (!res.ok) throw new Error('Error al guardar');
      router.push('/admin/restaurant/customers');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error');
    } finally {
      setSaving(false);
    }
  }

  async function handlePay(e: React.FormEvent) {
    e.preventDefault();
    const amount = parseFloat(payAmount);
    if (!amount || amount <= 0) {
      setPayError('Ingresa un monto válido');
      return;
    }
    if (!customer) {
      return;
    }
    const pagaOtro = Boolean(paidByCustomerId || paidByName.trim());
    if (pagaOtro && !paySupervisorPin.trim()) {
      setPayError('Ingresa el PIN de supervisor para registrar un pago hecho por otra persona');
      return;
    }

    const saldoActual = customer.balance ?? 0;
    let confirmarExcedente = false;
    if (saldoActual <= 0) {
      const ok = window.confirm(
        `Este cliente no tiene deuda pendiente (saldo actual: ${formatPrice(saldoActual)}).\n\n` +
        `¿Seguro que deseas registrar un abono de ${formatPrice(amount)}? Quedará como saldo a favor.`
      );
      if (!ok) return;
      confirmarExcedente = true;
    } else if (amount > saldoActual + 0.005) {
      const aFavor = amount - saldoActual;
      const ok = window.confirm(
        `El abono (${formatPrice(amount)}) excede el saldo pendiente (${formatPrice(saldoActual)}) ` +
        `y dejará ${formatPrice(aFavor)} a favor del cliente.\n\n¿Confirmar?`
      );
      if (!ok) return;
      confirmarExcedente = true;
    }

    const idempotencyKey =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `pay-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

    setPaying(true);
    setPayError(null);
    setPaySuccess(false);
    try {
      const enviarPago = (confirmado: boolean) =>
        fetch(`/api/admin/restaurant/customers/${customerId}/payments`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            amount,
            method: payMethod,
            note: payNote.trim() || null,
            idempotencyKey,
            ...(confirmado ? { confirmarExcedente: true } : {}),
            ...(paidByCustomerId ? { paidByCustomerId } : {}),
            ...(!paidByCustomerId && paidByName.trim() ? { paidByName: paidByName.trim() } : {}),
            ...(pagaOtro ? { supervisorPin: paySupervisorPin.trim() } : {}),
          }),
        });

      let res = await enviarPago(confirmarExcedente);
      if (res.status === 409) {
        const d = await res.json().catch(() => ({}));
        if (d?.requiereConfirmacionExcedente) {
          const ok = window.confirm(`${d.error}\n\n¿Deseas continuar de todos modos?`);
          if (!ok) return;
          res = await enviarPago(true);
        } else {
          throw new Error(d.error || 'Error al registrar pago');
        }
      }
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Error al registrar pago');
      }
      setPaySuccess(true);
      setShowPayForm(false);
      setPayNote('');
      setPaidByCustomerId('');
      setPaidByName('');
      setPaySupervisorPin('');
      await loadCustomer();
      setTimeout(() => setPaySuccess(false), 4000);
    } catch (e) {
      setPayError(e instanceof Error ? e.message : 'Error');
    } finally {
      setPaying(false);
    }
  }

  async function handleTransfer(e: React.FormEvent) {
    e.preventDefault();
    if (!customer || !modoTransfer) return;
    if (!transferOtroId) {
      setTransferError('Elige el otro cliente');
      return;
    }
    const montoNum = parseFloat(transferMonto);
    if (!Number.isFinite(montoNum) || montoNum <= 0) {
      setTransferError('Ingresa un monto válido mayor a cero');
      return;
    }
    if (!transferPin.trim()) {
      setTransferError('Ingresa el PIN de supervisor');
      return;
    }

    const fromId = modoTransfer === 'enviar' ? customerId : transferOtroId;
    const toId = modoTransfer === 'enviar' ? transferOtroId : customerId;

    setTransfiriendo(true);
    setTransferError(null);
    setTransferOk(null);
    try {
      const res = await fetch(`/api/admin/restaurant/customers/${fromId}/transferir`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          toCustomerId: toId,
          amount: montoNum,
          motivo: transferMotivo.trim() || null,
          supervisorPin: transferPin.trim(),
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(d.error || 'No se pudo transferir el saldo');
      }
      setTransferOk(
        `Transferidos ${formatPrice(d.monto)} de ${d.origen.name} a ${d.destino.name} (${d.referencia})`
      );
      setModoTransfer(null);
      setTransferOtroId('');
      setTransferMonto('');
      setTransferMotivo('');
      setTransferPin('');
      await loadCustomer();
      // Refrescar saldos de otros clientes en el selector
      fetch('/api/admin/restaurant/customers')
        .then(r => r.ok ? r.json() : [])
        .then((lista: Array<{ id: string; name: string; balance: number }>) => {
          if (Array.isArray(lista)) {
            setOtrosClientes(
              lista
                .filter(c => c.id !== customerId)
                .sort((a, b) => a.name.localeCompare(b.name, 'es'))
            );
          }
        })
        .catch(() => {});
    } catch (e) {
      setTransferError(e instanceof Error ? e.message : 'Error al transferir');
    } finally {
      setTransfiriendo(false);
    }
  }

  if (loading) {
    return (
      <div className="max-w-2xl mx-auto text-center py-12">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-[var(--color-adp-info)] mx-auto mb-4" />
        <p className="text-[var(--color-adp-tinta-2)]">Cargando...</p>
      </div>
    );
  }

  if (!customer) {
    return (
      <div className="max-w-2xl mx-auto text-center py-12">
        <p className="text-[var(--color-adp-urgente)] mb-4">Cliente no encontrado</p>
        <Link href="/admin/restaurant/customers" className="text-[var(--color-adp-pino)] hover:text-[var(--color-adp-info)] text-sm">← Volver</Link>
      </div>
    );
  }

  const openSessions = customer.sessions.filter(s => s.status === 'OPEN');
  const closedSessions = customer.sessions.filter(s => s.status !== 'OPEN');

  /* ── Todo lo consumido, en una sola lista ─────────────────────────
     Cada renglón lleva su fecha y hora reales en hora de México, ya
     agrupable por día. Se aplanan TODAS las sesiones (abiertas y
     cerradas) porque el adeudo es de la estadía completa. */
  /* ── El resumen ahora viene del servidor ────────────────────────────
     Antes se armaba aquí recorriendo customer.sessions[].orders[], así que
     las compras de mostrador del café (sin sesión, ligadas solo por el
     pago) nunca aparecían: se veía el cobro pero no el consumo. Pablo:
     "el detalle de lo que se vende en el café no se ve detallado".

     Ahora lo calcula src/lib/estado-cuenta-cliente.ts, el mismo helper que
     arma el correo, y trae restaurante + café + servicios + alojamiento. */
  const estado = customer?.estadoCuenta ?? null;

  const resumenConsumos = (estado?.dias ?? []).flatMap(d =>
    (d.movimientos ?? []).map(r => ({
      fecha: r.fecha,
      dia: d.dia,
      etiquetaDia: d.etiqueta,
      hora: horaMx(r.fecha),
      cantidad: r.cantidad,
      nombre: r.nombre,
      area: r.area,
      variante: r.variante,
      modificadores: r.modificadores ?? [],
      total: r.total,
      tipo: r.tipo,
      formaPago: r.formaPago,
      pagado: r.pagado,
      sesion: r.tipo === 'ABONO' ? null : r.area,
    }))
  );

  /* Días únicos, en el mismo orden cronológico que los consumos. */
  const diasResumen = [...new Set(resumenConsumos.map(c => c.dia))];

  const totalResumen = estado?.totalConsumido ?? resumenConsumos.reduce((s, c) => s + c.total, 0);

  /* ── Las visitas del café, como si fueran sesiones ────────────────────
     El café no crea cuentas (serviceSessionId = null), así que sus
     consumos salían en el resumen pero no tenían ficha propia en el
     historial. Pablo: "se añade el detalle del café en el resumen pero no
     está la fichita como la de la cocina. Sería bueno tenerlo para unificar
     todo".

     Se agrupa lo del café por día y se arma una sesión sintética: así el
     historial se lee igual sin importar de dónde vino el consumo. */
  type VisitaCafe = {
    id: string;
    dia: string;
    etiqueta: string;
    fecha: string;
    hora: string;
    movimientos: Array<{
      tipo: 'CARGO' | 'ABONO';
      fecha: string;
      hora: string;
      area: string;
      nombre: string;
      cantidad: number;
      variante: string | null;
      modificadores: string[];
      precioUnitario: number;
      formaPago: string;
      metodo: string;
      pagado: boolean;
      total: number;
    }>;
    total: number;
    pagado: number;
    todoACuenta: boolean;
  };

  const visitasCafe = (estado?.dias ?? [])
    .map(d => {
      const delCafe = (d.movimientos ?? []).filter(
        m => m.tipo === 'CARGO' && m.area === 'Café del Despegue'
      );
      if (delCafe.length === 0) return null;
      return {
        id: `cafe-${d.dia}`,
        dia: d.dia,
        etiqueta: d.etiqueta,
        fecha: delCafe[0].fecha,
        hora: delCafe[0].hora,
        movimientos: delCafe,
        total: delCafe.reduce((s, m) => s + m.total, 0),
        pagado: delCafe.filter(m => m.pagado).reduce((s, m) => s + m.total, 0),
        todoACuenta: delCafe.every(m => !m.pagado),
      };
    })
    .filter((v): v is VisitaCafe => v !== null);
  const areasResumen = estado?.areas ?? [];
  const totalPagadoResumen = estado?.totalPagado ?? 0;

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="mb-6">
        <Link href="/admin/restaurant/customers" className="text-sm text-[var(--color-adp-tinta-2)] hover:text-[var(--color-adp-tinta)]">← Volver a clientes</Link>
        <div className="flex items-center justify-between mt-2">
          <h1 className="text-2xl font-bold text-[var(--color-adp-tinta)]">{customer.name}</h1>
          <div className="flex gap-2">
            {/* Toggle credit */}
            <button
              onClick={async () => {
                if (!confirm(`¿${customer.hasCredit ? 'Quitar' : 'Dar'} crédito a ${customer.name}? ${customer.hasCredit ? 'Ya no podrá cargar a su cuenta.' : 'Podrá pagar con cargo a su cuenta en pedidos online.'}`)) return;
                setDeleting(true);
                try {
                  const res = await fetch(`/api/admin/restaurant/customers/${customerId}`, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ hasCredit: !customer.hasCredit }),
                  });
                  if (!res.ok) throw new Error('Error');
                  setCustomer({ ...customer, hasCredit: !customer.hasCredit });
                } catch {
                  alert('No se pudo completar');
                } finally {
                  setDeleting(false);
                }
              }}
              disabled={deleting}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg border disabled:opacity-50 transition-colors ${
                customer.hasCredit
                  ? 'bg-[var(--color-adp-atencion)] text-white border-[var(--color-adp-atencion)] hover:bg-[var(--color-adp-atencion)]/85'
                  : 'text-white border-[var(--color-adp-atencion)] hover:bg-[var(--color-adp-atencion)]/85'
              }`}
            >
              {deleting ? '⋯' : customer.hasCredit ? '📋 Con crédito' : '📋 Sin crédito'}
            </button>
            {/* Toggle pausar recordatorios de pago */}
            <button
              onClick={async () => {
                const pausar = !customer.recordatoriosPausados;
                setDeleting(true);
                try {
                  const res = await fetch(`/api/admin/restaurant/customers/${customerId}`, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ recordatoriosPausados: pausar }),
                  });
                  if (!res.ok) throw new Error('Error');
                  setCustomer({ ...customer, recordatoriosPausados: pausar });
                } catch {
                  alert('No se pudo actualizar los recordatorios');
                } finally {
                  setDeleting(false);
                }
              }}
              disabled={deleting}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg border disabled:opacity-50 transition-colors ${
                customer.recordatoriosPausados
                  ? 'bg-[var(--color-adp-papel-3)] text-[var(--color-adp-tinta)] border-[var(--color-adp-borde-2)]'
                  : 'bg-white text-[var(--color-adp-tinta-2)] border-[var(--color-adp-borde-2)] hover:text-[var(--color-adp-tinta)]'
              }`}
              title="Excluir o incluir a este cliente en los recordatorios semanales de pago"
            >
              {customer.recordatoriosPausados ? 'Recordatorios pausados' : 'Recordatorios activos'}
            </button>
            <button
            onClick={async () => {
              const action = customer.isActive ? 'desactivar' : 'reactivar';
              if (!confirm(`¿${action === 'desactivar' ? 'Desactivar' : 'Reactivar'} a ${customer.name}? ${customer.isActive ? 'No aparecerá en búsquedas pero su historial se conserva.' : 'Volverá a estar disponible.'}`)) return;
              setDeleting(true);
              try {
                const res = await fetch(`/api/admin/restaurant/customers/${customerId}`, {
                  method: 'PUT',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ isActive: !customer.isActive }),
                });
                if (!res.ok) throw new Error('Error');
                setCustomer({ ...customer, isActive: !customer.isActive });
              } catch {
                alert('No se pudo completar');
              } finally {
                setDeleting(false);
              }
            }}
            disabled={deleting}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg border disabled:opacity-50 transition-colors ${
              customer.isActive
                ? 'text-[var(--color-adp-urgente)] border-[var(--color-adp-urgente)] hover:bg-[var(--color-adp-urgente)]/10'
                : 'text-[var(--color-adp-pino)] border-[var(--color-adp-listo)] hover:bg-[var(--color-adp-listo)]/85'
            }`}
          >
            {deleting ? '⋯' : customer.isActive ? '✕ Desactivar' : '↻ Reactivar'}
          </button>
          </div>
        </div>
      </div>

      {/* ─── Cobrar / Registrar pago o saldo a favor ─── */}
      {/* Tarjeta de estado de cuenta y registro de pagos. Permite cobrar
          cualquier monto, incluso mayor al adeudo o con saldo en $0 / a favor:
          el excedente queda registrado como saldo a favor (balance negativo). */}
      <div
        className={`bg-[var(--color-adp-papel-2)] rounded-xl border border-[var(--color-adp-borde)] border-l-4 p-5 ${
          customer.balance > 0
            ? 'border-l-[var(--color-adp-urgente)]'
            : customer.balance < 0
              ? 'border-l-[var(--color-adp-listo)]'
              : 'border-l-[var(--color-adp-pino)]'
        }`}
      >
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h2 className="text-lg font-semibold text-[var(--color-adp-tinta)]">
              {customer.balance > 0
                ? 'Deuda pendiente'
                : customer.balance < 0
                  ? 'Saldo a favor'
                  : 'Cuenta al día'}
            </h2>
            <p className="text-sm text-[var(--color-adp-tinta-2)] mt-0.5">
              {customer.balance > 0 ? (
                <>
                  Este cliente debe{' '}
                  <span className="font-bold text-[var(--color-adp-urgente)]">
                    {formatPrice(customer.balance)}
                  </span>
                </>
              ) : customer.balance < 0 ? (
                <>
                  Saldo a favor{' '}
                  <span className="font-bold text-[var(--color-adp-pino)]">
                    {formatPrice(Math.abs(customer.balance))}
                  </span>
                </>
              ) : (
                <>Sin adeudo pendiente. Puedes registrar un anticipo o pago a favor.</>
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!showPayForm ? (
              <button
                onClick={() => {
                  setShowPayForm(true);
                  setModoTransfer(null);
                  setPayAmount(customer.balance > 0 ? aPesos(customer.balance) : '');
                  setPayError(null);
                }}
                className="px-4 py-2 bg-[var(--color-adp-pino)] hover:bg-[var(--color-adp-pino-hondo)] active:scale-95 text-white text-sm font-bold rounded-lg transition-all shadow-sm"
              >
                Registrar pago
              </button>
            ) : (
              <button
                onClick={() => setShowPayForm(false)}
                className="px-4 py-2 bg-[var(--color-adp-borde)] hover:bg-[var(--color-adp-borde-2)] text-[var(--color-adp-tinta)] text-sm font-medium rounded-lg transition-all"
              >
                Cancelar pago
              </button>
            )}

            {customer.balance > 0 && (
              <button
                type="button"
                onClick={() => {
                  const abrir = modoTransfer !== 'enviar';
                  setModoTransfer(abrir ? 'enviar' : null);
                  setShowPayForm(false);
                  setTransferOtroId('');
                  setTransferMonto(aPesos(customer.balance));
                  setTransferMotivo('');
                  setTransferPin('');
                  setTransferError(null);
                }}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg border transition-colors ${
                  modoTransfer === 'enviar'
                    ? 'bg-[var(--color-adp-tinta)] text-white border-[var(--color-adp-tinta)]'
                    : 'bg-white text-[var(--color-adp-tinta)] border-[var(--color-adp-borde-2)] hover:bg-[var(--color-adp-papel-3)]'
                }`}
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M17 8l4 4m0 0l-4 4m4-4H3" />
                </svg>
                Transferir saldo
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                const abrir = modoTransfer !== 'recibir';
                setModoTransfer(abrir ? 'recibir' : null);
                setShowPayForm(false);
                setTransferOtroId('');
                setTransferMonto('');
                setTransferMotivo('');
                setTransferPin('');
                setTransferError(null);
              }}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg border transition-colors ${
                modoTransfer === 'recibir'
                  ? 'bg-[var(--color-adp-tinta)] text-white border-[var(--color-adp-tinta)]'
                  : 'bg-white text-[var(--color-adp-tinta)] border-[var(--color-adp-borde-2)] hover:bg-[var(--color-adp-papel-3)]'
              }`}
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M7 16l-4-4m0 0l4-4m-4 4h18" />
              </svg>
              Recibir saldo de otro cliente
            </button>
          </div>
        </div>

        {/* Confirmación de transferencia */}
        {transferOk && (
          <div className="mt-3 p-3 rounded-lg bg-white border border-[var(--color-adp-pino)] text-sm text-[var(--color-adp-pino)] font-medium flex items-center justify-between gap-2">
            <span>{transferOk}</span>
            <button type="button" onClick={() => setTransferOk(null)} className="text-xs underline">
              Cerrar
            </button>
          </div>
        )}

        {/* Formulario de transferencia de saldo (B1) */}
        {modoTransfer && (
          <form onSubmit={handleTransfer} className="mt-4 bg-white rounded-lg border border-[var(--color-adp-borde-2)] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-sm font-semibold text-[var(--color-adp-tinta)]">
                {modoTransfer === 'enviar'
                  ? `Transferir deuda de ${customer.name} a otro cliente`
                  : `Recibir deuda de otro cliente en la cuenta de ${customer.name}`}
              </p>
              <button
                type="button"
                onClick={() => setModoTransfer(null)}
                className="text-xs text-[var(--color-adp-tinta-2)] hover:text-[var(--color-adp-tinta)]"
              >
                Cancelar
              </button>
            </div>
            <p className="text-xs text-[var(--color-adp-tinta-2)]">
              Traspaso entre libros contables (no entra ni sale efectivo de caja). Requiere PIN de supervisor.
            </p>
            {transferError && (
              <p className="text-sm text-white bg-[var(--color-adp-urgente)] p-3 rounded-lg">{transferError}</p>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-[var(--color-adp-tinta-2)] mb-1">
                  {modoTransfer === 'enviar' ? 'Cliente que asume la deuda' : 'Cliente con deuda a transferir'}
                </label>
                <select
                  value={transferOtroId}
                  onChange={e => {
                    const id = e.target.value;
                    setTransferOtroId(id);
                    if (modoTransfer === 'recibir') {
                      const elegido = otrosClientes.find(c => c.id === id);
                      if (elegido && elegido.balance > 0) {
                        setTransferMonto(aPesos(elegido.balance));
                      }
                    }
                  }}
                  className="w-full px-3 py-2 border border-[var(--color-adp-borde-2)] rounded-lg text-sm bg-white focus:ring-2 focus:ring-[var(--color-adp-pino)]/40 outline-none"
                  required
                >
                  <option value="">Elige un cliente…</option>
                  {(modoTransfer === 'recibir'
                    ? otrosClientes.filter(c => c.balance > 0)
                    : otrosClientes
                  ).map(c => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                      {c.balance > 0 ? ` (debe ${formatPrice(c.balance)})` : ''}
                    </option>
                  ))}
                </select>
                {modoTransfer === 'recibir' && otrosClientes.filter(c => c.balance > 0).length === 0 && (
                  <p className="text-[11px] text-[var(--color-adp-tinta-2)] mt-1">
                    Ningún otro cliente tiene saldo pendiente en este momento.
                  </p>
                )}
              </div>
              <div>
                <label className="block text-xs text-[var(--color-adp-tinta-2)] mb-1">Monto a transferir (MXN)</label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--color-adp-tinta-2)] font-medium">$</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={transferMonto}
                    onChange={e => setTransferMonto(e.target.value)}
                    className="w-full pl-7 pr-3 py-2 border border-[var(--color-adp-borde-2)] rounded-lg text-sm focus:ring-2 focus:ring-[var(--color-adp-pino)]/40 outline-none"
                    required
                  />
                </div>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs text-[var(--color-adp-tinta-2)] mb-1">Motivo (opcional)</label>
                <input
                  type="text"
                  value={transferMotivo}
                  onChange={e => setTransferMotivo(e.target.value)}
                  placeholder="Ej: paga la cuenta del grupo / se hospeda con él"
                  className="w-full px-3 py-2 border border-[var(--color-adp-borde-2)] rounded-lg text-sm focus:ring-2 focus:ring-[var(--color-adp-pino)]/40 outline-none"
                />
              </div>
              <div>
                <label className="block text-xs text-[var(--color-adp-tinta-2)] mb-1">PIN de supervisor</label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={12}
                  value={transferPin}
                  onChange={e => setTransferPin(e.target.value)}
                  placeholder="••••"
                  className="w-full px-3 py-2 border border-[var(--color-adp-borde-2)] rounded-lg text-sm focus:ring-2 focus:ring-[var(--color-adp-pino)]/40 outline-none"
                  required
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={transfiriendo}
              className="w-full py-2.5 bg-[var(--color-adp-pino)] hover:bg-[var(--color-adp-pino-hondo)] text-white text-sm font-bold rounded-lg transition-all disabled:opacity-50"
            >
              {transfiriendo
                ? 'Transfiriendo…'
                : `Confirmar transferencia de ${formatPrice(parseFloat(transferMonto) || 0)}`}
            </button>
          </form>
        )}

        {/* Payment form */}
        {showPayForm && (
          <form onSubmit={handlePay} className="mt-4 bg-white rounded-lg border border-[var(--color-adp-borde-2)] p-4 space-y-3">
            {payError && <p className="text-sm text-white bg-[var(--color-adp-urgente)] p-3 rounded-lg">{payError}</p>}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-[var(--color-adp-tinta-2)] mb-1">Monto a cobrar / abonar</label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--color-adp-tinta-2)] font-medium">$</span>
                  <input
                    type="number"
                    value={payAmount}
                    onChange={e => setPayAmount(e.target.value)}
                    step="0.01"
                    min="0.01"
                    className="w-full pl-7 pr-3 py-2 border border-[var(--color-adp-borde-2)] rounded-lg text-sm focus:ring-2 focus:ring-[var(--color-adp-pino)]/40 outline-none"
                    required
                    autoFocus
                  />
                </div>
                {customer.balance > 0 && (
                  <button
                    type="button"
                    onClick={() => setPayAmount(aPesos(customer.balance))}
                    className="text-xs text-[var(--color-adp-pino)] hover:underline mt-1"
                  >
                    Cobrar saldo exacto: {formatPrice(customer.balance)}
                  </button>
                )}
                {(() => {
                  const montoNum = parseFloat(payAmount);
                  if (!Number.isFinite(montoNum) || montoNum <= 0) return null;
                  const nuevoBalance = customer.balance - montoNum;
                  if (nuevoBalance < -0.005) {
                    return (
                      <p className="text-xs text-[var(--color-adp-pino)] mt-1">
                        Quedará con Saldo a favor {formatPrice(Math.abs(nuevoBalance))}
                      </p>
                    );
                  }
                  return null;
                })()}
              </div>
              <div>
                <label className="block text-xs text-[var(--color-adp-tinta-2)] mb-1">Método de pago</label>
                <select
                  value={payMethod}
                  onChange={e => setPayMethod(e.target.value)}
                  className="w-full px-3 py-2 border border-[var(--color-adp-borde-2)] rounded-lg text-sm focus:ring-2 focus:ring-[var(--color-adp-pino)]/40 outline-none bg-white"
                >
                  {Object.entries(methodLabels).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </select>
              </div>
            </div>

            {/* Pagar por otro (B2): campo opcional "Paga otro cliente" */}
            <div className="p-3 rounded-lg bg-[var(--color-adp-papel)] border border-[var(--color-adp-borde)] space-y-2">
              <label className="block text-xs font-medium text-[var(--color-adp-tinta)]">
                ¿Paga otra persona por {customer.name}? (opcional)
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <select
                  value={paidByCustomerId}
                  onChange={e => {
                    setPaidByCustomerId(e.target.value);
                    if (e.target.value) setPaidByName('');
                  }}
                  className="w-full px-3 py-2 border border-[var(--color-adp-borde-2)] rounded-lg text-sm bg-white focus:ring-2 focus:ring-[var(--color-adp-pino)]/40 outline-none"
                >
                  <option value="">Paga el mismo cliente ({customer.name})</option>
                  {otrosClientes.map(c => (
                    <option key={c.id} value={c.id}>Paga: {c.name}</option>
                  ))}
                </select>
                {!paidByCustomerId && (
                  <input
                    type="text"
                    value={paidByName}
                    onChange={e => setPaidByName(e.target.value)}
                    placeholder="O escribe nombre de quien paga"
                    className="w-full px-3 py-2 border border-[var(--color-adp-borde-2)] rounded-lg text-sm bg-white focus:ring-2 focus:ring-[var(--color-adp-pino)]/40 outline-none"
                  />
                )}
              </div>
              {(paidByCustomerId || paidByName.trim()) && (
                <div className="pt-1">
                  <label className="block text-xs text-[var(--color-adp-tinta-2)] mb-1">
                    PIN de supervisor (requerido cuando paga un tercero)
                  </label>
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={12}
                    value={paySupervisorPin}
                    onChange={e => setPaySupervisorPin(e.target.value)}
                    placeholder="••••"
                    className="w-full sm:w-44 px-3 py-2 border border-[var(--color-adp-borde-2)] rounded-lg text-sm bg-white focus:ring-2 focus:ring-[var(--color-adp-pino)]/40 outline-none"
                    required
                  />
                  <p className="text-[11px] text-[var(--color-adp-tinta-2)] mt-1">
                    El dinero entra a caja y reduce la deuda de {customer.name}; queda registro de quién pagó sin tocar el libro del pagador.
                  </p>
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs text-[var(--color-adp-tinta-2)] mb-1">Nota (opcional)</label>
              <input
                type="text"
                value={payNote}
                onChange={e => setPayNote(e.target.value)}
                placeholder="Ej: Pago en efectivo mesa 5 o anticipo"
                className="w-full px-3 py-2 border border-[var(--color-adp-borde-2)] rounded-lg text-sm focus:ring-2 focus:ring-[var(--color-adp-pino)]/40 outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={paying}
              className="w-full py-2.5 bg-[var(--color-adp-pino)] hover:bg-[var(--color-adp-pino-hondo)] active:scale-95 text-white text-sm font-bold rounded-lg transition-all disabled:opacity-50"
            >
              {paying ? 'Registrando...' : `Confirmar pago de ${formatPrice(parseFloat(payAmount) || 0)}`}
            </button>
          </form>
        )}
      </div>

      {/* ─── Success toast ─── */}
      {paySuccess && (
        <div className="bg-[var(--color-adp-listo)] rounded-xl border border-[var(--color-adp-listo)] p-4 flex items-center gap-3 text-white">
          <span className="text-xl">✅</span>
          <div>
            <p className="font-semibold text-[var(--color-adp-listo)]">¡Pago registrado!</p>
            <p className="text-sm text-[var(--color-adp-listo)]">El saldo del cliente se ha actualizado.</p>
          </div>
        </div>
      )}

      {/* ─── Open Sessions (info) ─── */}
      {/* ─── Sesiones abiertas: aquí se cargan los servicios ───
          Pablo: "alguien está comiendo, ve volar a otros y pide un vuelo;
          lo cómodo es agregarlo a la cuenta que ya tiene abierta".
          Antes esta caja solo mostraba el total. */}
      {openSessions.length > 0 && (
        <div className="bg-[var(--color-adp-papel-2)] rounded-xl border border-[var(--color-adp-borde)] border-l-4 border-l-[var(--color-adp-info)] p-5">
          <h2 className="text-lg font-semibold text-[var(--color-adp-tinta)] mb-3">
            Sesiones abiertas ({openSessions.length})
          </h2>
          <div className="space-y-2">
            {openSessions.map(s => {
              const ordersTotal = s.orders.reduce((sum, o) => sum + o.total, 0);
              const serviciosDeEsta = servicios.filter(x => x.serviceSessionId === s.id);
              const serviciosTotal = serviciosDeEsta.reduce((sum, x) => sum + x.total, 0);
              const abierta = cargarServicioEn === s.id;

              return (
                <div key={s.id} className="bg-white rounded-lg border border-[var(--color-adp-borde)]">
                  <div className="flex items-center justify-between p-3">
                    <div>
                      <p className="font-medium text-[var(--color-adp-tinta)] text-sm">{s.label}</p>
                      <p className="text-xs text-[var(--color-adp-tinta-2)]">
                        Abierta {fmtTime(s.openedAt)} · {s.orders.length} órdenes
                        {serviciosDeEsta.length > 0 && ` · ${serviciosDeEsta.length} servicios`}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="text-right">
                        <span className="text-sm font-bold text-[var(--color-adp-pino-hondo)]">
                          {formatPrice(ordersTotal + serviciosTotal)}
                        </span>
                        {serviciosTotal > 0 && (
                          <p className="text-[10px] text-[var(--color-adp-tinta-2)]">
                            incl. {formatPrice(serviciosTotal)} servicios
                          </p>
                        )}
                      </div>
                      <button
                        onClick={() => setCargarServicioEn(abierta ? null : s.id)}
                        className="px-3 py-1.5 bg-[var(--color-adp-pino)] hover:bg-[var(--color-adp-pino-hondo)] text-white text-xs font-medium rounded-lg transition-colors"
                      >
                        {abierta ? 'Cancelar' : '+ Servicio'}
                      </button>
                        {/* Cobrar la cuenta completa desde aquí, sin tener que
                            ir a Órdenes orden por orden. Pablo: "todos deben
                            poder cerrar la cuenta completa de un cliente". */}
                        <button
                          onClick={() => {
                            setCobrando(cobrando === s.id ? null : s.id);
                            setCobroError(null);
                            setCobroOk(null);
                          }}
                          className="px-3 py-1.5 bg-[var(--color-adp-tinta)] hover:bg-black text-white text-xs font-medium rounded-lg transition-colors"
                        >
                          {cobrando === s.id ? 'Cancelar' : 'Cobrar'}
                        </button>
                    </div>
                  </div>

                  {/* ── Cobro de la cuenta ──────────────────────────────── */}
                  {cobrando === s.id && (
                    <div className="px-3 pb-3 border-t border-[var(--color-adp-borde)] pt-2">
                      <div className="flex items-end gap-2">
                        <div className="flex-1">
                          <label className="block text-[10px] text-[var(--color-adp-tinta-2)] mb-0.5">
                            Forma de pago de {formatPrice(ordersTotal + serviciosTotal)}
                          </label>
                          <select
                            value={cobroMetodo}
                            onChange={(e) => setCobroMetodo(e.target.value as typeof cobroMetodo)}
                            className="w-full px-2 py-1.5 border border-[var(--color-adp-borde-2)] rounded-lg text-sm bg-white"
                          >
                            <option value="CASH">Efectivo</option>
                            <option value="CARD">Tarjeta</option>
                            <option value="TRANSFER">Transferencia</option>
                            <option value="ON_ACCOUNT">A su cuenta</option>
                          </select>
                        </div>
                        <button
                          onClick={() => cobrarCuenta(s.id, ordersTotal + serviciosTotal)}
                          disabled={cobrandoCargando || ordersTotal + serviciosTotal <= 0}
                          className="px-4 py-1.5 bg-[var(--color-adp-pino)] hover:bg-[var(--color-adp-pino-hondo)] disabled:opacity-40 text-white text-sm font-medium rounded-lg"
                        >
                          {cobrandoCargando ? 'Cobrando…' : 'Cobrar y cerrar'}
                        </button>
                      </div>
                      {cobroError && (
                        <p className="mt-1.5 text-[11px] text-[var(--color-adp-urgente)]">{cobroError}</p>
                      )}
                    </div>
                  )}
                  

                  {/* Servicios ya cargados */}
                  {serviciosDeEsta.length > 0 && (
                    <div className="px-3 pb-2 space-y-1">
                      {serviciosDeEsta.map(x => (
                        <div key={x.id} className="flex items-center justify-between text-xs text-[var(--color-adp-tinta-2)] border-t border-[var(--color-adp-borde)] pt-1">
                          <span>{x.cantidad > 1 && `${x.cantidad} × `}{x.descripcion}</span>
                          <div className="flex items-center gap-2">
                            <span className="font-medium">{formatPrice(x.total)}</span>
                            {/* Quitar exige PIN de supervisor: es dinero
                                que el cliente va a pagar. */}
                            {quitarServicioId === x.id ? (
                              <span className="flex items-center gap-1">
                                <input
                                  type="password"
                                  inputMode="numeric"
                                  value={quitarPin}
                                  onChange={e => setQuitarPin(e.target.value)}
                                  placeholder="PIN"
                                  className="w-16 px-1.5 py-0.5 border border-[var(--color-adp-borde-2)] rounded text-xs"
                                  autoFocus
                                />
                                <button
                                  onClick={() => quitarServicio(s.id, x.id)}
                                  disabled={quitarPin.length < 4}
                                  className="px-1.5 py-0.5 bg-[var(--color-adp-urgente)] disabled:opacity-40 text-white rounded text-[10px] font-medium"
                                >
                                  Quitar
                                </button>
                                <button
                                  onClick={() => { setQuitarServicioId(null); setQuitarPin(''); setServicioError(null); }}
                                  className="text-[10px] underline"
                                >
                                  no
                                </button>
                              </span>
                            ) : (
                              <button
                                onClick={() => { setQuitarServicioId(x.id); setQuitarPin(''); setServicioError(null); }}
                                className="text-[10px] text-[var(--color-adp-urgente)] hover:underline"
                              >
                                quitar
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                      {servicioError && quitarServicioId && (
                        <p className="text-[10px] text-[var(--color-adp-urgente)]">{servicioError}</p>
                      )}
                    </div>
                  )}

                  {/* Formulario para cargar uno */}
                  {abierta && (
                    <div className="p-3 border-t border-[var(--color-adp-borde)] bg-[var(--color-adp-papel-3)] rounded-b-lg space-y-2">
                      {servicioError && (
                        <p className="text-xs text-white bg-[var(--color-adp-urgente)] p-2 rounded">{servicioError}</p>
                      )}
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <select
                          value={servicioItemId}
                          onChange={e => setServicioItemId(e.target.value)}
                          className="sm:col-span-2 px-3 py-2 border border-[var(--color-adp-borde-2)] rounded-lg text-sm bg-white focus:ring-2 focus:ring-[var(--color-adp-pino)]/40 outline-none"
                        >
                          <option value="">Elige un servicio…</option>
                          {['cabana', 'glamping', 'moto', 'bici', 'parapente', 'aladelta', 'hike', 'fogata'].map(tipo => {
                            const delTipo = itemsServicio.filter(i => i.type === tipo);
                            if (delTipo.length === 0) return null;
                            const etiqueta: Record<string, string> = {
                              cabana: 'Cabañas', glamping: 'Glampings', moto: 'Motos',
                              bici: 'Bicis', parapente: 'Parapente', aladelta: 'Ala delta', hike: 'Caminatas', fogata: 'Fogata',
                            };
                            return (
                              <optgroup key={tipo} label={etiqueta[tipo] ?? tipo}>
                                {delTipo.map(i => (
                                  <option key={i.id} value={i.id}>
                                    {i.name} — {formatPrice(i.price)}
                                  </option>
                                ))}
                              </optgroup>
                            );
                          })}
                        </select>
                        <input
                          type="number"
                          min={1}
                          value={servicioCantidad}
                          onChange={e => setServicioCantidad(Math.max(1, Number(e.target.value)))}
                          className="px-3 py-2 border border-[var(--color-adp-borde-2)] rounded-lg text-sm bg-white focus:ring-2 focus:ring-[var(--color-adp-pino)]/40 outline-none"
                          placeholder="Cantidad"
                        />
                      </div>
                      <div className="flex gap-2">
                        <button
                          onClick={() => cargarServicio(s.id)}
                          disabled={!servicioItemId || servicioCargando}
                          className="px-4 py-2 bg-[var(--color-adp-pino)] hover:bg-[var(--color-adp-pino-hondo)] disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm font-medium rounded-lg transition-colors"
                        >
                          {servicioCargando ? 'Cargando…' : 'Cargar a la cuenta'}
                        </button>
                        <p className="text-[11px] text-[var(--color-adp-tinta-2)] self-center">
                          El precio se queda fijo en esta cuenta.
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ─── Reservas (hospedaje/actividades) ─── */}
      {customer.bookings && customer.bookings.length > 0 && (
        <div className="bg-[var(--color-adp-atencion)] rounded-xl border border-[var(--color-adp-atencion)] p-5 text-white">
          <h2 className="text-lg font-semibold text-[var(--color-adp-atencion)] mb-3">
            🏨 Reservas ({customer.bookings.length})
          </h2>
          <div className="space-y-2">
            {customer.bookings.map(b => (
              <div key={b.id} className="flex items-center justify-between bg-white rounded-lg p-3 border border-[var(--color-adp-atencion)]">
                <div>
                  <p className="font-medium text-[var(--color-adp-tinta)] text-sm">{b.item?.name || 'Reserva'}</p>
                  <p className="text-xs text-[var(--color-adp-tinta-2)]">
                    {fechaMx(b.startDate)} → {fechaMx(b.endDate)} · {b.guests} {b.guests === 1 ? 'persona' : 'personas'}
                  </p>
                </div>
                <div className="text-right">
                  <span className="text-sm font-bold text-[var(--color-adp-atencion)]">{formatPrice(b.totalPrice)}</span>
                  <p className={`text-xs ${b.status === 'confirmed' ? 'text-[var(--color-adp-pino)]' : b.status === 'cancelled' ? 'text-[var(--color-adp-urgente)]' : 'text-[var(--color-adp-tinta-2)]'}`}>
                    {b.status}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Edit form + Balance */}
        <div className="lg:col-span-1 space-y-4">
          <div className="bg-white rounded-xl shadow-sm border border-[var(--color-adp-borde)] p-5">
            <form onSubmit={handleSave} className="space-y-4">
              {error && <p className="text-sm text-white bg-[var(--color-adp-urgente)] p-3 rounded-lg">{error}</p>}
              <div>
                <label className="block text-xs text-[var(--color-adp-tinta-2)] mb-1">Nombre</label>
                <input type="text" value={editName} onChange={e => setEditName(e.target.value)} className="w-full px-3 py-2 border border-[var(--color-adp-borde-2)] rounded-lg text-sm focus:ring-2 focus:ring-[var(--color-adp-pino)]/40 outline-none" required />
              </div>
              <div>
                <label className="block text-xs text-[var(--color-adp-tinta-2)] mb-1">Teléfono</label>
                <input type="tel" value={editPhone} onChange={e => setEditPhone(e.target.value)} className="w-full px-3 py-2 border border-[var(--color-adp-borde-2)] rounded-lg text-sm focus:ring-2 focus:ring-[var(--color-adp-pino)]/40 outline-none" />
              </div>
              <div>
                <label className="block text-xs text-[var(--color-adp-tinta-2)] mb-1">Email</label>
                <input type="email" value={editEmail} onChange={e => setEditEmail(e.target.value)} className="w-full px-3 py-2 border border-[var(--color-adp-borde-2)] rounded-lg text-sm focus:ring-2 focus:ring-[var(--color-adp-pino)]/40 outline-none" />
              </div>
              <div>
                <label className="block text-xs text-[var(--color-adp-tinta-2)] mb-1">Notas</label>
                <textarea value={editNotes} onChange={e => setEditNotes(e.target.value)} rows={2} className="w-full px-3 py-2 border border-[var(--color-adp-borde-2)] rounded-lg text-sm focus:ring-2 focus:ring-[var(--color-adp-pino)]/40 outline-none resize-none" />
              </div>
              <div>
                <label className="block text-xs text-[var(--color-adp-tinta-2)] mb-1">Límite de crédito (MXN, vacío = sin límite)</label>
                <input type="number" min="0" step="1" value={editCreditLimit} onChange={e => setEditCreditLimit(e.target.value)} placeholder="Ej: 5000" className="w-full px-3 py-2 border border-[var(--color-adp-borde-2)] rounded-lg text-sm focus:ring-2 focus:ring-[var(--color-adp-pino)]/40 outline-none" />
              </div>
              <button type="submit" disabled={saving} className="w-full py-2 bg-[var(--color-adp-pino)] text-white text-sm font-medium rounded-lg hover:bg-[var(--color-adp-pino-hondo)] disabled:opacity-50 transition-colors">
                {saving ? 'Guardando...' : 'Guardar cambios'}
              </button>
            </form>
          </div>

          {/* Balance card */}
            <div
              className={`rounded-xl p-5 text-center border bg-[var(--color-adp-papel-2)] ${
                customer.balance > 0
                  ? 'border-[var(--color-adp-borde)] border-l-4 border-l-[var(--color-adp-urgente)]'
                  : customer.balance < 0
                    ? 'border-[var(--color-adp-borde)] border-l-4 border-l-[var(--color-adp-listo)]'
                    : 'bg-[var(--color-adp-papel-3)] border-[var(--color-adp-borde)]'
              }`}
            >
            <p className="text-sm text-[var(--color-adp-tinta-2)] mb-1">
              {customer.balance < 0 ? 'Saldo a favor' : 'Saldo actual'}
            </p>
            <p className={`text-3xl font-black ${customer.balance > 0 ? 'text-[var(--color-adp-urgente)]' : customer.balance < 0 ? 'text-[var(--color-adp-pino)]' : 'text-[var(--color-adp-tinta-2)]'}`}>
              {customer.balance > 0 ? formatPrice(customer.balance) : customer.balance < 0 ? formatPrice(Math.abs(customer.balance)) : '$0.00'}
            </p>
            <p className="text-xs text-[var(--color-adp-tinta-2)] mt-1">
              {customer.balance > 0 ? 'Pendiente de pago' : customer.balance < 0 ? `Saldo a favor ${formatPrice(Math.abs(customer.balance))}` : 'Cuenta al día'}
            </p>
          </div>
        </div>

        {/* Ledger + Sessions history */}
        <div className="lg:col-span-2 space-y-4">
          {/* ─── Servicio directo al cliente ─────────────────────────────
              Rentas, vuelos y bicis que NO necesitan una cuenta de
              restaurante abierta. Pablo: "no tiene que ver con que el
              cliente esté justo pidiendo un platillo para pedir
              alojamiento. Puede coincidir pero no necesariamente".

              Un descuento exige el PIN de un administrador (Cheny o
              Pablo). Se guarda quién lo autorizó. */}
          <div className="bg-white rounded-xl shadow-sm border border-[var(--color-adp-borde)] p-5">
            <h2 className="text-lg font-semibold text-[var(--color-adp-tinta)] mb-3">
              Cargar un servicio
            </h2>

            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2 sm:col-span-1">
                <label className="block text-xs text-[var(--color-adp-tinta-2)] mb-1">Servicio</label>
                <select
                  value={servicioDirectoId}
                  onChange={e => setServicioDirectoId(e.target.value)}
                  className="w-full px-3 py-2 border border-[var(--color-adp-borde-2)] rounded-lg text-sm bg-white"
                >
                  <option value="">Elige uno…</option>
                  {itemsServicio.map(x => (
                    <option key={x.id} value={x.id}>{x.name} — {formatPrice(x.price)}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-[var(--color-adp-tinta-2)] mb-1">Cantidad</label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={cantidadDirectaTexto}
                  onChange={e => setCantidadDirectaTexto(e.target.value.replace(/[^0-9]/g, ''))}
                  onBlur={() => {
                    const n = parseInt(cantidadDirectaTexto, 10);
                    setCantidadDirecta(n > 0 ? n : 1);
                    setCantidadDirectaTexto(String(n > 0 ? n : 1));
                  }}
                  className="w-full px-3 py-2 border border-[var(--color-adp-borde-2)] rounded-lg text-sm"
                />
              </div>
            </div>

            {/* Descuento opcional */}
            <div className="mt-3 grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs text-[var(--color-adp-tinta-2)] mb-1">Descuento</label>
                <select
                  value={descuentoTipo}
                  onChange={e => setDescuentoTipo(e.target.value as '' | 'PORCENTAJE' | 'MONTO')}
                  className="w-full px-3 py-2 border border-[var(--color-adp-borde-2)] rounded-lg text-sm bg-white"
                >
                  <option value="">Sin descuento</option>
                  <option value="PORCENTAJE">Porcentaje (%)</option>
                  <option value="MONTO">Monto ($)</option>
                </select>
              </div>
              {descuentoTipo !== '' && (
                <>
                  <div>
                    <label className="block text-xs text-[var(--color-adp-tinta-2)] mb-1">
                      {descuentoTipo === 'PORCENTAJE' ? 'Por ciento (por unidad)' : 'Pesos (por unidad)'}
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={descuentoValorTexto}
                      onChange={e => setDescuentoValorTexto(e.target.value.replace(/[^0-9]/g, ''))}
                      className="w-full px-3 py-2 border border-[var(--color-adp-borde-2)] rounded-lg text-sm"
                      placeholder={descuentoTipo === 'PORCENTAJE' ? '10' : '500'}
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[var(--color-adp-tinta-2)] mb-1">PIN que autoriza</label>
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={4}
                      value={descuentoPin}
                      onChange={e => setDescuentoPin(e.target.value.replace(/[^0-9]/g, ''))}
                      className="w-full px-3 py-2 border border-[var(--color-adp-borde-2)] rounded-lg text-sm"
                      placeholder="••••"
                    />
                  </div>
                </>
              )}
            </div>

            {descuentoTipo !== '' && (
              <input
                type="text"
                value={descuentoMotivo}
                onChange={e => setDescuentoMotivo(e.target.value)}
                placeholder="Motivo del descuento (ej. promoción de temporada)"
                className="mt-2 w-full px-3 py-2 border border-[var(--color-adp-borde-2)] rounded-lg text-sm"
              />
            )}

            {/* Total en vivo */}
            {servicioDirectoId && (
              <p className="mt-3 text-sm text-[var(--color-adp-tinta-2)]">
                {(() => {
                  const it = itemsServicio.find(x => x.id === servicioDirectoId);
                  if (!it) return null;
                  const sub = it.price * cantidadDirecta;
                  const val = parseInt(descuentoValorTexto, 10) || 0;
                  /* ── POR UNIDAD, igual que el servidor ───────────────
                     Pablo: "puse 500 de descuento por dos días de una
                     cabaña y el diálogo decía que serían 3500... eso engaña
                     al operador".

                     El cálculo se hacía sobre el TOTAL, mientras el backend
                     lo hacía por unidad: el cajero veía un número y se
                     cobraba otro.

                       Cabaña $2,000 × 2 días, descuento $500:
                         antes:  $4,000 − $500   = $3,500  (mal)
                         ahora:  $4,000 − $1,000 = $3,000  (bien) */
                  const descUnitario = descuentoTipo === ''
                    ? 0
                    : descuentoTipo === 'PORCENTAJE'
                      ? Math.round(it.price * Math.min(val, 100) / 100)
                      : Math.min(val, it.price);
                  const desc = descUnitario * cantidadDirecta;
                  return (
                    <>
                      {desc > 0 && <>Subtotal {formatPrice(sub)} − descuento {formatPrice(desc)} = </>}
                      <span className="font-semibold text-[var(--color-adp-tinta)]">
                        {formatPrice(sub - desc)}
                      </span>
                    </>
                  );
                })()}
              </p>
            )}

            {servicioDirectoError && (
              <p className="mt-2 text-xs text-[var(--color-adp-urgente)]">{servicioDirectoError}</p>
            )}
            {servicioDirectoOk && (
              <p className="mt-2 text-xs text-[var(--color-adp-pino)]">{servicioDirectoOk}</p>
            )}

            <button
              onClick={cargarServicioDirecto}
              disabled={!servicioDirectoId || servicioDirectoCargando}
              className="mt-3 w-full py-2.5 bg-[var(--color-adp-pino)] hover:bg-[var(--color-adp-pino-hondo)] disabled:opacity-40 text-white text-sm font-medium rounded-lg transition-colors"
            >
              {servicioDirectoCargando ? 'Cargando…' : 'Cargar a su cuenta'}
            </button>

            {serviciosDirectos.length > 0 && (
              <div className="mt-4 pt-3 border-t border-[var(--color-adp-borde)]">
                <p className="text-xs text-[var(--color-adp-tinta-2)] mb-2">Cargados sin cuenta</p>
                <div className="space-y-1">
                  {serviciosDirectos.map(s => (
                    <div key={s.id} className="flex justify-between text-sm">
                      <span className="text-[var(--color-adp-tinta)]">
                        {s.descripcion}{s.cantidad > 1 ? ` ×${s.cantidad}` : ''}
                        {s.descuentoMonto > 0 && (
                          <span className="text-[11px] text-[var(--color-adp-tinta-3)]">
                            {' '}· desc. {formatPrice(s.descuentoMonto)}
                            {s.descuentoAutorizadoPor ? ` (${s.descuentoAutorizadoPor})` : ''}
                          </span>
                        )}
                      </span>
                      <span className="flex items-center gap-2">
                        <span className="text-[var(--color-adp-tinta-2)]">{formatPrice(s.total)}</span>
                        <button
                          onClick={() => borrarServicioDirecto(s.id, s.descripcion)}
                          className="text-[10px] text-[var(--color-adp-tinta-3)] hover:text-[var(--color-adp-urgente)] transition-colors"
                        >
                          Borrar
                        </button>
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Ledger */}
          <div className="bg-white rounded-xl shadow-sm border border-[var(--color-adp-borde)] p-5">
            <h2 className="text-lg font-semibold text-[var(--color-adp-tinta)] mb-3">Libro contable</h2>
            {customer.ledgerEntries.length === 0 ? (
              <p className="text-[var(--color-adp-tinta-2)] text-sm">Sin movimientos</p>
            ) : (
              <div className="space-y-2 max-h-96 overflow-y-auto">
                {customer.ledgerEntries.map(e => (
                  <div key={e.id} className="flex justify-between items-center py-2 border-b border-[var(--color-adp-borde)] last:border-0">
                    <div>
                      <span className={`inline-block px-2 py-0.5 text-xs font-medium rounded-full mr-2 ${e.type === 'CHARGE' ? 'bg-[var(--color-adp-urgente)] text-white' : e.type === 'PAYMENT' ? 'bg-[var(--color-adp-listo)] text-white' : e.type === 'REFUND' ? 'bg-[var(--color-adp-info)] text-white' : 'bg-[var(--color-adp-papel-3)] text-[var(--color-adp-tinta-2)]'}`}>
                        {typeLabels[e.type] || e.type}
                      </span>
                      {e.note && <span className="text-sm text-[var(--color-adp-tinta-2)]">{e.note}</span>}
                    </div>
                    <div className="text-right">
                      <span className={`text-sm font-medium ${e.amount > 0 ? 'text-[var(--color-adp-urgente)]' : 'text-[var(--color-adp-pino)]'}`}>
                        {e.amount > 0 ? `+${formatPrice(e.amount)}` : formatPrice(e.amount)}
                      </span>
                      <p className="text-xs text-[var(--color-adp-tinta-2)]">{fechaMx(e.createdAt)}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Sessions history */}
          <div className="bg-white rounded-xl shadow-sm border border-[var(--color-adp-borde)] p-5">
            <h2 className="text-lg font-semibold text-[var(--color-adp-tinta)] mb-3">Historial de sesiones</h2>

            {/* ── Resumen del adeudo completo ──────────────────────────────
                Pablo: "lo que necesito es un resumen de todo el adeudo con
                fecha de cada consumo. estar viendo por orden independiente
                es un poco tedioso en una estadía de varios días".

                Todos los consumos de todas las sesiones, agrupados por día
                y en orden cronológico. Se ve la estadía de un tirón. */}
            {resumenConsumos.length > 0 && (
              <div className="mb-5 bg-[var(--color-adp-papel-2)] rounded-xl border border-[var(--color-adp-borde)] overflow-hidden">
                <button
                  onClick={() => setResumenAbierto(!resumenAbierto)}
                  className="w-full flex items-center justify-between px-5 py-3 hover:bg-[var(--color-adp-papel-3)] transition-colors"
                >
                  <div className="text-left">
                    <p className="text-sm font-semibold text-[var(--color-adp-tinta)]">
                      Resumen de todo el consumo
                    </p>
                    <p className="text-xs text-[var(--color-adp-tinta-2)] mt-0.5">
                      {resumenConsumos.length} consumos · {diasResumen.length} {diasResumen.length === 1 ? "día" : "días"} · {formatPrice(totalResumen)}
                    </p>
                    {/* Desglose por área: cocina, café, servicios, alojamiento.
                        Pablo lo pidió separado para saber de dónde viene cada
                        consumo. */}
                    {areasResumen.length > 1 && (
                      <p className="text-[11px] text-[var(--color-adp-tinta-2)] mt-1">
                        {areasResumen.map(a => `${a.area} ${formatPrice(a.subtotal)}`).join(" · ")}
                      </p>
                    )}
                    {totalPagadoResumen > 0 && (
                      <p className="text-[11px] text-[var(--color-adp-tinta-3)] mt-1">
                        Pagado {formatPrice(totalPagadoResumen)} ·{' '}
                        {(estado?.saldo ?? 0) < 0
                          ? `Saldo a favor ${formatPrice(Math.abs(estado?.saldo ?? 0))}`
                          : `Saldo ${formatPrice(estado?.saldo ?? 0)}`}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-3">
                    {/* Enviar el consolidado completo por correo. Pablo:
                        "cuando pido el resumen de todas las operaciones no
                        me deja enviarlo por correo. Solo se puede mandar
                        las ordenes individuales. creo que lo mas
                        importante es el consolidado completo". */}
                    <button
                      onClick={(e) => { e.stopPropagation(); enviarEstadoCuenta(); }}
                      disabled={enviandoEstado}
                      className="text-xs font-medium text-[var(--color-adp-tinta-2)] hover:text-[var(--color-adp-pino)] disabled:opacity-50 transition-colors"
                    >
                      {enviandoEstado ? "Enviando…" : "Enviar al correo"}
                    </button>
                    <span className="text-xs font-medium text-[var(--color-adp-pino)]">
                      {resumenAbierto ? "Ocultar" : "Ver resumen"}
                    </span>
                  </div>
                  </button>

                  {avisoEstadoCuenta && (
                  <p
                    className={`px-5 pb-2 text-[11px] ${
                      avisoEstadoCuenta.ok
                        ? "text-[var(--color-adp-pino)]"
                        : "text-[var(--color-adp-atencion)]"
                    }`}
                  >
                    {avisoEstadoCuenta.mensaje}
                  </p>
                  )}

                {resumenAbierto && (
                  <div className="px-5 pb-4 space-y-4">
                    {diasResumen.map(dia => {
                      const delDia = resumenConsumos.filter(c => c.dia === dia);
                      /* El día se lee como un libro: lo que se cargó, lo
                         que se abonó y lo que quedó. Con solo el total,
                         el cliente no sabe si ya pagó. */
                      const cargosDia = delDia
                        .filter(c => c.tipo === 'CARGO')
                        .reduce((s, c) => s + c.total, 0);
                      const pagadoEnCargos = delDia
                        .filter(c => c.tipo === 'CARGO' && c.pagado)
                        .reduce((s, c) => s + c.total, 0);
                      const abonosDia = delDia
                        .filter(c => c.tipo === 'ABONO')
                        .reduce((s, c) => s + Math.abs(c.total), 0);
                      const saldoDia = cargosDia - pagadoEnCargos - abonosDia;

                      return (
                        <div key={dia}>
                          <div className="flex justify-between items-baseline border-b border-[var(--color-adp-borde-2)] pb-1 mb-1.5">
                            <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--color-adp-tinta-2)]">
                              {diaLargoMx(dia)}
                            </p>
                            <p className="text-[11px] font-bold text-[var(--color-adp-tinta)]">
                              {formatPrice(cargosDia)}
                            </p>
                          </div>
                          <div className="space-y-1">
                            {delDia.map((c, i) => (
                              <div key={i} className="flex justify-between gap-3 text-xs">
                                <span className="text-[var(--color-adp-tinta)]">
                                  <span className="text-[var(--color-adp-tinta-2)] tabular-nums mr-1.5">
                                    {c.hora}
                                  </span>
                                  {c.cantidad > 1 && <span className="font-semibold">{c.cantidad} × </span>}
                                  {c.nombre}
                                  {c.variante && (
                                    <span className="text-[var(--color-adp-tinta-2)]"> · {c.variante}</span>
                                  )}
                                  {/* ── Cómo se pagó ─────────────────────
                                      Pablo: "que cada orden diga si se
                                      pagó en efectivo, tarjeta o a
                                      crédito". Sin esto el cliente ve
                                      los consumos pero no sabe cuáles
                                      ya están saldados. */}
                                  {c.tipo === 'CARGO' ? (
                                    <span
                                      className={`block text-[10px] pl-11 ${
                                        c.pagado
                                          ? 'text-[var(--color-adp-pino)]'
                                          : 'text-[var(--color-adp-tinta-3)]'
                                      }`}
                                    >
                                      {c.pagado ? `${c.formaPago} ✓` : 'A su cuenta'}
                                    </span>
                                  ) : (
                                    <span className="block text-[10px] pl-11 text-[var(--color-adp-pino)]">
                                      {c.formaPago}
                                    </span>
                                  )}
                                  {c.modificadores.length > 0 && (
                                    <span className="block text-[10px] text-[var(--color-adp-tinta-2)] pl-11">
                                      {c.modificadores.join(" · ")}
                                    </span>
                                  )}
                                  {c.tipo === 'CARGO' && c.sesion && (
                                    <span className="block text-[10px] text-[var(--color-adp-tinta-2)] pl-11">
                                      {c.sesion}
                                    </span>
                                  )}
                                </span>
                                <span
                                  className={`font-medium whitespace-nowrap ${
                                    c.tipo === 'ABONO'
                                      ? 'text-[var(--color-adp-pino)]'
                                      : 'text-[var(--color-adp-tinta)]'
                                  }`}
                                >
                                  {c.tipo === 'ABONO'
                                    ? `−${formatPrice(Math.abs(c.total))}`
                                    : formatPrice(c.total)}
                                </span>
                              </div>
                            ))}
                          </div>
                            {/* Pie del día: qué se cargó, qué se pagó y
                                qué quedó. Es lo que hace que el cliente
                                entienda su estatus de un vistazo. */}
                            <div className="mt-2 pt-1.5 border-t border-dashed border-[var(--color-adp-borde-2)] flex justify-between text-[10px] text-[var(--color-adp-tinta-2)]">
                              <span>
                                Cargos {formatPrice(cargosDia)}
                                {(pagadoEnCargos > 0 || abonosDia > 0) && (
                                  <> · Pagado {formatPrice(pagadoEnCargos + abonosDia)}</>
                                )}
                              </span>
                              <span className={saldoDia > 0 ? "font-semibold text-[var(--color-adp-tinta)]" : "text-[var(--color-adp-pino)]"}>
                                {saldoDia > 0
                                  ? `Quedó ${formatPrice(saldoDia)}`
                                  : saldoDia < 0
                                    ? `Saldo a favor ${formatPrice(Math.abs(saldoDia))}`
                                    : "Saldado"}
                              </span>
                            </div>
                        </div>
                      );
                    })}
                    <div className="flex justify-between pt-3 border-t-2 border-[var(--color-adp-tinta-2)] text-sm font-bold text-[var(--color-adp-tinta)]">
                      <span>Total consumido</span>
                      <span>{formatPrice(totalResumen)}</span>
                    </div>
                  </div>
                )}
              </div>
            )}
            {closedSessions.length === 0 && openSessions.length === 0 ? (
              <p className="text-[var(--color-adp-tinta-2)] text-sm">Sin sesiones</p>
            ) : (
              <div className="space-y-2">
                {/* ── Visitas del café ──────────────────────────────────────────
                  El café no abre cuentas, así que no tenía ficha propia en
                  el historial: sus consumos salían en el resumen pero
                  desaparecían de aquí. Ahora se agrupan por día y se
                  pintan con la misma forma que una sesión, para que todo
                  se lea igual. */}
              {visitasCafe.map(v => {
                const abierto = detalleAbierto === v.id;
                return (
                  <div key={v.id} className="border-b border-[var(--color-adp-borde)] last:border-0 py-2">
                    <button
                      onClick={() => setDetalleAbierto(abierto ? null : v.id)}
                      className="w-full flex justify-between items-center text-left hover:bg-[var(--color-adp-papel-2)] rounded px-1 -mx-1"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <p className="text-sm font-medium text-[var(--color-adp-tinta)]">
                            Café del Despegue
                          </p>
                          <span className="text-xs px-1.5 py-0.5 rounded-full font-medium bg-[var(--color-adp-papel-3)] text-[var(--color-adp-tinta-2)]">
                            Mostrador
                          </span>
                        </div>
                        <p className="text-xs text-[var(--color-adp-tinta-2)]">
                          {v.etiqueta} · {v.movimientos.length}{" "}
                          {v.movimientos.length === 1 ? "consumo" : "consumos"} ·{" "}
                          {formatPrice(v.total)}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-xs">
                          {v.todoACuenta ? (
                            <span className="text-[var(--color-adp-tinta-2)]">
                              A su cuenta {formatPrice(v.total)}
                            </span>
                          ) : (
                            <span className="text-[var(--color-adp-pino)]">
                              Pagado {formatPrice(v.pagado)}
                            </span>
                          )}
                        </p>
                        <span className="text-[10px] text-[var(--color-adp-pino)]">
                          {abierto ? "Ocultar" : "Ver detalle"}
                        </span>
                      </div>
                    </button>

                    {abierto && (
                      <div className="mt-2 pl-2 space-y-1">
                        {v.movimientos.map((m, i) => (
                          <div key={i} className="flex justify-between text-xs">
                            <span>
                              <span className="text-[var(--color-adp-tinta-2)] tabular-nums mr-1.5">
                                {m.hora}
                              </span>
                              {m.cantidad > 1 && <span className="font-semibold">{m.cantidad} × </span>}
                              {m.nombre}
                              <span className="block text-[10px] pl-11 text-[var(--color-adp-tinta-2)]">
                                {m.pagado ? `${m.formaPago} ✓` : "A su cuenta"}
                              </span>
                            </span>
                            <span className="font-medium">{formatPrice(m.total)}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}

              {[...openSessions, ...closedSessions].slice(0, 15).map(s => {
                  const ordersTotal = s.orders.reduce((sum, o) => sum + o.total, 0);
                  const paidTotal = s.payments.reduce((sum, p) => sum + p.amount, 0);
                  const abierto = detalleAbierto === s.id;
                  return (
                    <div key={s.id} className="border-b border-[var(--color-adp-borde)] last:border-0 py-2">
                      <div className="flex justify-between items-center">
                        <div>
                          <div className="flex items-center gap-2">
                            <p className="text-sm font-medium text-[var(--color-adp-tinta)]">{s.label}</p>
                            <span className={`text-xs px-1.5 py-0.5 rounded-full font-medium ${s.status === 'OPEN' ? 'bg-[var(--color-adp-info)] text-white' : 'bg-[var(--color-adp-papel-3)] text-[var(--color-adp-tinta-2)]'}`}>
                              {s.status === 'OPEN' ? 'Abierta' : 'Cerrada'}
                            </span>
                          </div>
                          <p className="text-xs text-[var(--color-adp-tinta-2)]">
                            {fechaMx(s.openedAt, { conHora: true })} · {s.orders.length} órdenes · {formatPrice(ordersTotal)}
                          </p>
                        </div>
                        <div className="text-right">
                          {(() => {
                            if (paidTotal <= 0) return null;
                            const aCuenta = s.payments
                              .filter(p => p.method === 'ON_ACCOUNT')
                              .reduce((sum, p) => sum + p.amount, 0);
                            const enEfectivo = paidTotal - aCuenta;
                            if (enEfectivo <= 0) {
                              return (
                                <span className="text-xs font-medium text-[var(--color-adp-atencion)]">
                                  A su línea de crédito {formatPrice(aCuenta)}
                                </span>
                              );
                            }
                            return (
                              <span className="text-xs font-medium text-[var(--color-adp-pino)]">
                                Pagado {formatPrice(enEfectivo)}
                                {aCuenta > 0 && (
                                  <span className="text-[var(--color-adp-atencion)]">
                                    {' '}· {formatPrice(aCuenta)} a cuenta
                                  </span>
                                )}
                              </span>
                            );
                          })()}
                          {s.closedAt && (
                            <p className="text-xs text-[var(--color-adp-tinta-2)]">Cerrada {fechaMx(s.closedAt, { conHora: true })}</p>
                          )}
                        </div>
                      </div>

                      {/* ── Detalle de lo consumido ──────────────────────
                          Pablo: "hoy solo se ve el adeudo pero la gente pide
                          el detalle". Aquí está, platillo por platillo con
                          sus opciones. Es lo que se le enseña al cliente. */}
                      {abierto && (
                        <div className="mt-2">
                          {(() => {
                            const todos = s.orders.flatMap(o => o.orderItems ?? []);
                            if (todos.length === 0) {
                              return (
                                <p className="text-xs text-[var(--color-adp-tinta-2)] italic">
                                  Esta cuenta no tiene renglones registrados.
                                </p>
                              );
                            }
                            return (
                              <div className="bg-[var(--color-adp-papel-3)] rounded-lg p-3 space-y-1">
                                {todos.map((it, idx) => (
                                  <div key={idx} className="flex justify-between gap-3 text-xs">
                                    <span className="text-[var(--color-adp-tinta)]">
                                      {it.quantity > 1 && (
                                        <span className="font-semibold">{it.quantity} × </span>
                                      )}
                                      {it.menuItem?.name ?? "Platillo"}
                                      {it.variant && (
                                        <span className="text-[var(--color-adp-tinta-2)]"> · {it.variant.name}</span>
                                      )}
                                      {it.modificadores.length > 0 && (
                                        <span className="block text-[10px] text-[var(--color-adp-tinta-2)] pl-3">
                                          {it.modificadores.join(" · ")}
                                        </span>
                                      )}
                                    </span>
                                    <span className="font-medium text-[var(--color-adp-tinta)] whitespace-nowrap">
                                      {formatPrice(it.total)}
                                    </span>
                                  </div>
                                ))}
                                <div className="flex justify-between pt-2 mt-1 border-t border-[var(--color-adp-borde-2)] text-xs font-bold text-[var(--color-adp-tinta)]">
                                  <span>Total consumido</span>
                                  <span>{formatPrice(todos.reduce((sum, it) => sum + it.total, 0))}</span>
                                </div>
                              </div>
                            );
                          })()}
                        </div>
                      )}

                      <button
                        onClick={() => setDetalleAbierto(abierto ? null : s.id)}
                        className="text-[11px] text-[var(--color-adp-pino)] hover:underline mt-1"
                      >
                        {abierto ? "Ocultar detalle" : "Ver detalle de consumo"}
                      </button>

                      {/* Enviar la cuenta por correo, a discreción. Va al
                          correo del cliente con el detalle completo. */}
                      <button
                        onClick={() => enviarCuenta(s.id, s.label)}
                        disabled={enviandoCuenta === s.id}
                        className="text-[11px] text-[var(--color-adp-pino)] hover:underline mt-1 ml-3 disabled:opacity-50"
                      >
                        {enviandoCuenta === s.id ? "Enviando…" : "Enviar al correo"}
                      </button>
                      {avisoEnvio && avisoEnvio.sesion === s.id && (
                        <span
                          className={`text-[11px] mt-1 ml-3 ${
                            avisoEnvio.ok
                              ? "text-[var(--color-adp-pino)]"
                              : "text-[var(--color-adp-atencion)]"
                          }`}
                        >
                          {avisoEnvio.mensaje}
                        </span>
                      )}
                    </div>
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
