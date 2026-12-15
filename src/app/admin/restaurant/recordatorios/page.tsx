'use client';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { fechaMx } from '@/lib/fechas-mx';

interface ClienteSaldo {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  recordatoriosPausados: boolean;
  saldoCentavos: number;
  yaEnviadoEstaSemana: boolean;
  ultimoRecordatorio: {
    id: string;
    semana: string;
    estado: string;
    montoCentavos: number;
    linkPago: string | null;
    enviadoAt: string;
    modoPrueba: boolean;
  } | null;
}

interface RegistroRecordatorio {
  id: string;
  customerId: string;
  montoCentavos: number;
  linkPago: string | null;
  mpPreferenceId: string | null;
  destinatario: string;
  modoPrueba: boolean;
  enviadoAt: string;
  estado: string;
  errorDetalle: string | null;
  semana: string;
  customer: {
    id: string;
    name: string;
    email: string | null;
    recordatoriosPausados: boolean;
  };
}

interface PayloadRecordatorios {
  semanaActual: string;
  mpConfigurado: boolean;
  emailConfigurado: boolean;
  cronSecretConfigurado: boolean;
  clientes: ClienteSaldo[];
  historial: RegistroRecordatorio[];
}

function formatPesos(centavos: number): string {
  return (centavos / 100).toLocaleString('es-MX', {
    style: 'currency',
    currency: 'MXN',
    minimumFractionDigits: 2,
  });
}

export default function RecordatoriosPagoPage() {
  const [data, setData] = useState<PayloadRecordatorios | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Modo prueba (envío controlado a un solo destinatario)
  const [correoPrueba, setCorreoPrueba] = useState('');
  const [soloClienteId, setSoloClienteId] = useState('');
  const [enviarAunqueFalteMP, setEnviarAunqueFalteMP] = useState(false);
  const [ejecutando, setEjecutando] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [resultadoMsg, setResultadoMsg] = useState<{ ok: boolean; texto: string } | null>(null);

  const cargar = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch('/api/admin/restaurant/recordatorios', { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Error al cargar recordatorios');
      setData(json);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error de conexión');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    cargar();
  }, [cargar]);

  async function togglePausa(cliente: ClienteSaldo) {
    setTogglingId(cliente.id);
    setResultadoMsg(null);
    try {
      const res = await fetch(`/api/admin/restaurant/customers/${cliente.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recordatoriosPausados: !cliente.recordatoriosPausados }),
      });
      if (!res.ok) throw new Error('No se pudo actualizar el estado');
      await cargar();
    } catch (e) {
      setResultadoMsg({
        ok: false,
        texto: e instanceof Error ? e.message : 'No se pudo cambiar la pausa',
      });
    } finally {
      setTogglingId(null);
    }
  }

  async function ejecutarModoPrueba(e: React.FormEvent) {
    e.preventDefault();
    if (!correoPrueba.trim()) {
      setResultadoMsg({ ok: false, texto: 'Escribe un correo de prueba para redirigir los envíos.' });
      return;
    }
    setEjecutando(true);
    setResultadoMsg(null);
    try {
      const res = await fetch('/api/admin/restaurant/recordatorios', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          correoPrueba: correoPrueba.trim(),
          soloCustomerId: soloClienteId || null,
          enviarAunqueFalteMP,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Error al ejecutar la prueba');
      setResultadoMsg({
        ok: json.errores === 0,
        texto:
          `Prueba semana ${json.semana} hacia ${json.correoPrueba}: ` +
          `${json.enviados} enviado(s), ${json.omitidosPausados} pausado(s), ` +
          `${json.omitidosYaEnviados} ya enviados esta semana, ${json.errores} error(es).`,
      });
      await cargar();
    } catch (e) {
      setResultadoMsg({ ok: false, texto: e instanceof Error ? e.message : 'Error' });
    } finally {
      setEjecutando(false);
    }
  }

  async function ejecutarEnvioReal() {
    if (!data) return;
    const activos = data.clientes.filter(
      c => !c.recordatoriosPausados && !c.yaEnviadoEstaSemana && c.email
    );
    if (activos.length === 0) {
      setResultadoMsg({
        ok: false,
        texto: 'No hay clientes pendientes con correo válido y sin pausa para esta semana.',
      });
      return;
    }
    const confirmar = window.confirm(
      `¿Enviar recordatorio REAL con link de Mercado Pago a ${activos.length} cliente(s) para la semana ${data.semanaActual}?\n\nCada cliente recibirá el correo solo una vez esta semana.`
    );
    if (!confirmar) return;

    setEjecutando(true);
    setResultadoMsg(null);
    try {
      const res = await fetch('/api/admin/restaurant/recordatorios', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmarEnvioReal: true }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Error al enviar');
      setResultadoMsg({
        ok: json.errores === 0,
        texto:
          `Ronda semana ${json.semana}: ${json.enviados} enviado(s), ` +
          `${json.omitidosPausados} pausado(s), ${json.omitidosSinCorreo} sin correo, ${json.errores} error(es).`,
      });
      await cargar();
    } catch (e) {
      setResultadoMsg({ ok: false, texto: e instanceof Error ? e.message : 'Error' });
    } finally {
      setEjecutando(false);
    }
  }

  if (loading) {
    return (
      <div className="max-w-5xl mx-auto text-center py-12">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-[var(--color-adp-pino)] mx-auto mb-4" />
        <p className="text-[var(--color-adp-tinta-2)] text-sm">Cargando recordatorios…</p>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="max-w-5xl mx-auto py-8">
        <div className="bg-white rounded-xl border border-[var(--color-adp-borde)] p-6">
          <p className="text-sm text-[var(--color-adp-urgente)]">{error || 'Sin datos'}</p>
        </div>
      </div>
    );
  }

  const carteraTotalCentavos = data.clientes.reduce((s, c) => s + c.saldoCentavos, 0);
  const elegiblesCount = data.clientes.filter(
    c => !c.recordatoriosPausados && !c.yaEnviadoEstaSemana && c.email
  ).length;
  const pausadosCount = data.clientes.filter(c => c.recordatoriosPausados).length;

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      {/* Encabezado */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-wider text-[var(--color-adp-tinta-2)] font-semibold">
            Cartera · Semana {data.semanaActual}
          </p>
          <h1 className="text-2xl font-bold text-[var(--color-adp-tinta)] mt-0.5">
            Recordatorios de pago
          </h1>
          <p className="text-sm text-[var(--color-adp-tinta-2)] mt-1">
            Envío semanal (lunes 9:00 CDMX) con link de Mercado Pago por el saldo exacto de cada cliente.
          </p>
        </div>
        <button
          type="button"
          onClick={ejecutarEnvioReal}
          disabled={ejecutando || !data.mpConfigurado || !data.emailConfigurado || elegiblesCount === 0}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-[var(--color-adp-pino)] hover:bg-[var(--color-adp-pino-hondo)] disabled:opacity-40 text-white text-sm font-semibold rounded-lg transition-colors"
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
          </svg>
          Enviar ronda semanal ({elegiblesCount})
        </button>
      </div>

      {/* Estado de integraciones */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-[var(--color-adp-papel-2)] rounded-xl border border-[var(--color-adp-borde)] p-4">
          <p className="text-xs text-[var(--color-adp-tinta-2)]">Cartera con saldo</p>
          <p className="text-2xl font-bold text-[var(--color-adp-tinta)] mt-1">
            {formatPesos(carteraTotalCentavos)}
          </p>
          <p className="text-xs text-[var(--color-adp-tinta-2)] mt-0.5">
            {data.clientes.length} clientes · {pausadosCount} pausados
          </p>
        </div>

        <div className="bg-[var(--color-adp-papel-2)] rounded-xl border border-[var(--color-adp-borde)] p-4">
          <p className="text-xs text-[var(--color-adp-tinta-2)]">Mercado Pago (MP_ACCESS_TOKEN)</p>
          <p
            className={`text-sm font-semibold mt-1.5 ${
              data.mpConfigurado ? 'text-[var(--color-adp-pino)]' : 'text-[var(--color-adp-urgente)]'
            }`}
          >
            {data.mpConfigurado ? 'Configurado (Checkout Pro activo)' : 'No configurado en este entorno'}
          </p>
          <p className="text-xs text-[var(--color-adp-tinta-2)] mt-0.5">
            {data.mpConfigurado
              ? 'Genera links por el saldo exacto.'
              : 'Sin token no se generan links de pago.'}
          </p>
        </div>

        <div className="bg-[var(--color-adp-papel-2)] rounded-xl border border-[var(--color-adp-borde)] p-4">
          <p className="text-xs text-[var(--color-adp-tinta-2)]">Correo (EMAIL_USER / EMAIL_PASS)</p>
          <p
            className={`text-sm font-semibold mt-1.5 ${
              data.emailConfigurado ? 'text-[var(--color-adp-pino)]' : 'text-[var(--color-adp-urgente)]'
            }`}
          >
            {data.emailConfigurado ? 'Configurado' : 'Sin configurar'}
          </p>
          <p className="text-xs text-[var(--color-adp-tinta-2)] mt-0.5">
            Cron semanal: {data.cronSecretConfigurado ? 'CRON_SECRET listo' : 'falta CRON_SECRET'}
          </p>
        </div>
      </div>

      {/* Modo prueba controlado */}
      <form
        onSubmit={ejecutarModoPrueba}
        className="bg-white rounded-xl border border-[var(--color-adp-borde)] p-5 space-y-3"
      >
        <div className="flex items-center gap-2">
          <svg className="w-4 h-4 text-[var(--color-adp-pino)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          <h2 className="text-base font-semibold text-[var(--color-adp-tinta)]">
            Modo prueba (un solo destinatario)
          </h2>
        </div>
        <p className="text-xs text-[var(--color-adp-tinta-2)]">
          Redirige todos los correos de prueba a una sola dirección antes de activar los envíos reales a clientes.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs text-[var(--color-adp-tinta-2)] mb-1">
              Correo destinatario de prueba
            </label>
            <input
              type="email"
              value={correoPrueba}
              onChange={e => setCorreoPrueba(e.target.value)}
              placeholder="ej. pabloceballosy@gmail.com"
              className="w-full px-3 py-2 border border-[var(--color-adp-borde-2)] rounded-lg text-sm bg-white focus:ring-2 focus:ring-[var(--color-adp-pino)]/40 outline-none"
              required
            />
          </div>
          <div>
            <label className="block text-xs text-[var(--color-adp-tinta-2)] mb-1">
              Cliente a probar
            </label>
            <select
              value={soloClienteId}
              onChange={e => setSoloClienteId(e.target.value)}
              className="w-full px-3 py-2 border border-[var(--color-adp-borde-2)] rounded-lg text-sm bg-white focus:ring-2 focus:ring-[var(--color-adp-pino)]/40 outline-none"
            >
              <option value="">Todos los clientes con saldo ({data.clientes.length})</option>
              {data.clientes.map(c => (
                <option key={c.id} value={c.id}>
                  {c.name} ({formatPesos(c.saldoCentavos)})
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-end">
            <button
              type="submit"
              disabled={ejecutando || !correoPrueba.trim()}
              className="w-full px-4 py-2 bg-[var(--color-adp-tinta)] hover:bg-black disabled:opacity-40 text-white text-sm font-medium rounded-lg transition-colors"
            >
              {ejecutando ? 'Enviando prueba…' : 'Probar envío'}
            </button>
          </div>
        </div>

        {!data.mpConfigurado && (
          <label className="flex items-center gap-2 text-xs text-[var(--color-adp-tinta-2)]">
            <input
              type="checkbox"
              checked={enviarAunqueFalteMP}
              onChange={e => setEnviarAunqueFalteMP(e.target.checked)}
              className="rounded border-[var(--color-adp-borde-2)]"
            />
            Enviar correo de prueba aunque falte MP_ACCESS_TOKEN (el correo avisará que falta el link de pago)
          </label>
        )}

        {resultadoMsg && (
          <div
            className={`p-3 rounded-lg text-xs font-medium border ${
              resultadoMsg.ok
                ? 'bg-[var(--color-adp-papel)] border-[var(--color-adp-pino)] text-[var(--color-adp-pino)]'
                : 'bg-[var(--color-adp-papel)] border-[var(--color-adp-urgente)] text-[var(--color-adp-urgente)]'
            }`}
          >
            {resultadoMsg.texto}
          </div>
        )}
      </form>

      {/* Lista de destinatarios (clientes con saldo > 0) */}
      <div className="bg-white rounded-xl border border-[var(--color-adp-borde)] overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--color-adp-borde)] flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-[var(--color-adp-tinta)]">
              Clientes con saldo pendiente ({data.clientes.length})
            </h2>
            <p className="text-xs text-[var(--color-adp-tinta-2)]">
              Pausa a cualquier cliente para excluirlo de los recordatorios automáticos.
            </p>
          </div>
        </div>

        {data.clientes.length === 0 ? (
          <p className="p-6 text-sm text-[var(--color-adp-tinta-2)]">
            No hay clientes con saldo mayor a $0.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[var(--color-adp-borde)] bg-[var(--color-adp-papel)] text-xs text-[var(--color-adp-tinta-2)] uppercase">
                  <th className="text-left py-2.5 px-4 font-medium">Cliente</th>
                  <th className="text-left py-2.5 px-4 font-medium">Correo</th>
                  <th className="text-right py-2.5 px-4 font-medium">Saldo</th>
                  <th className="text-left py-2.5 px-4 font-medium">Semana {data.semanaActual}</th>
                  <th className="text-right py-2.5 px-4 font-medium">Estado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-adp-borde)]">
                {data.clientes.map(c => (
                  <tr key={c.id} className={c.recordatoriosPausados ? 'opacity-65 bg-[var(--color-adp-papel)]' : ''}>
                    <td className="py-3 px-4">
                      <Link
                        href={`/admin/restaurant/customers/${c.id}`}
                        className="font-medium text-[var(--color-adp-pino)] hover:underline"
                      >
                        {c.name}
                      </Link>
                    </td>
                    <td className="py-3 px-4 text-xs text-[var(--color-adp-tinta-2)]">
                      {c.email || <span className="text-[var(--color-adp-urgente)]">Sin correo</span>}
                    </td>
                    <td className="py-3 px-4 text-right font-semibold text-[var(--color-adp-tinta)] tabular-nums">
                      {formatPesos(c.saldoCentavos)}
                    </td>
                    <td className="py-3 px-4 text-xs">
                      {c.yaEnviadoEstaSemana ? (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[var(--color-adp-pino)] text-white font-medium">
                          Enviado
                        </span>
                      ) : c.recordatoriosPausados ? (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[var(--color-adp-papel-3)] text-[var(--color-adp-tinta-2)] font-medium">
                          Pausado
                        </span>
                      ) : !c.email ? (
                        <span className="text-[var(--color-adp-tinta-2)]">Omitido (sin correo)</span>
                      ) : (
                        <span className="text-[var(--color-adp-tinta-2)]">Pendiente</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => togglePausa(c)}
                        disabled={togglingId === c.id}
                        className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors disabled:opacity-40 ${
                          c.recordatoriosPausados
                            ? 'bg-[var(--color-adp-pino)] text-white border-[var(--color-adp-pino)] hover:bg-[var(--color-adp-pino-hondo)]'
                            : 'bg-white text-[var(--color-adp-tinta)] border-[var(--color-adp-borde-2)] hover:bg-[var(--color-adp-papel-3)]'
                        }`}
                      >
                        {togglingId === c.id
                          ? 'Guardando…'
                          : c.recordatoriosPausados
                            ? 'Reanudar'
                            : 'Pausar'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Historial de envíos registrados */}
      <div className="bg-white rounded-xl border border-[var(--color-adp-borde)] overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--color-adp-borde)]">
          <h2 className="text-base font-semibold text-[var(--color-adp-tinta)]">
            Historial de recordatorios ({data.historial.length})
          </h2>
        </div>

        {data.historial.length === 0 ? (
          <p className="p-6 text-sm text-[var(--color-adp-tinta-2)]">
            Aún no se han registrado envíos de recordatorios.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[var(--color-adp-borde)] bg-[var(--color-adp-papel)] text-xs text-[var(--color-adp-tinta-2)] uppercase">
                  <th className="text-left py-2.5 px-4 font-medium">Fecha</th>
                  <th className="text-left py-2.5 px-4 font-medium">Semana</th>
                  <th className="text-left py-2.5 px-4 font-medium">Cliente</th>
                  <th className="text-right py-2.5 px-4 font-medium">Monto</th>
                  <th className="text-left py-2.5 px-4 font-medium">Estado</th>
                  <th className="text-left py-2.5 px-4 font-medium">Link de pago</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-adp-borde)]">
                {data.historial.map(r => (
                  <tr key={r.id}>
                    <td className="py-3 px-4 text-xs text-[var(--color-adp-tinta-2)] whitespace-nowrap">
                      {fechaMx(r.enviadoAt, { conHora: true })}
                    </td>
                    <td className="py-3 px-4 text-xs font-mono text-[var(--color-adp-tinta)]">
                      {r.semana}
                    </td>
                    <td className="py-3 px-4">
                      <Link
                        href={`/admin/restaurant/customers/${r.customerId}`}
                        className="font-medium text-[var(--color-adp-pino)] hover:underline"
                      >
                        {r.customer?.name ?? r.customerId}
                      </Link>
                      <p className="text-[11px] text-[var(--color-adp-tinta-2)]">
                        {r.destinatario}
                        {r.modoPrueba && ' · PRUEBA'}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-right font-semibold tabular-nums text-[var(--color-adp-tinta)]">
                      {formatPesos(r.montoCentavos)}
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-full font-medium ${
                          r.estado === 'enviado'
                            ? 'bg-[var(--color-adp-pino)] text-white'
                            : 'bg-[var(--color-adp-urgente)] text-white'
                        }`}
                      >
                        {r.estado === 'enviado' ? 'Enviado' : 'Error'}
                      </span>
                      {r.errorDetalle && (
                        <p className="text-[11px] text-[var(--color-adp-urgente)] mt-1 max-w-xs">
                          {r.errorDetalle}
                        </p>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs">
                      {r.linkPago ? (
                        <a
                          href={r.linkPago}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[var(--color-adp-pino)] hover:underline font-medium"
                        >
                          Abrir link MP
                        </a>
                      ) : (
                        <span className="text-[var(--color-adp-tinta-2)]">—</span>
                      )}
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
