'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

/**
 * Nómina — reportes.
 *
 * ── Qué es esta pantalla ────────────────────────────────────────────────
 * Pablo: «la pestaña de nómina crea confusión. Dejemos esa página para
 * mostrar reportes pero quítale todo lo que sea registrar, porque se
 * sobrepone con el de registro del día».
 *
 * Tenía razón: aquí vivían cuatro bloques (capturar tarifas, marcar el día,
 * pendientes, historial) y dos de ellos duplicaban lo que ya hace
 * Registro del día. Ahora esta pantalla SOLO MUESTRA:
 *
 *   · Lo que se debe (días pendientes de pago)
 *   · El historial de pagos hechos
 *   · Un resumen del mes
 *
 * Lo único que sigue siendo acción aquí es registrar el pago de los días
 * pendientes: eso no se duplica en ningún otro lugar.
 *
 * Para marcar días  → Registro del día
 * Para montos        → Grados y tarifas
 */

interface Dia {
  id: string;
  staffId: string;
  staffNombre?: string;
  fecha: string;
  turno: string;
  monto: number;
  pagado: boolean;
  gradoNombreAlMomento?: string | null;
}

interface Pago {
  id: string;
  staffId: string;
  staffNombre?: string;
  monto: number;
  metodo: string;
  fechaPago: string;
  desde: string;
  hasta: string;
  dias: number;
}

interface Persona {
  id: string;
  name: string;
  isActive?: boolean;
  tieneAcceso?: boolean;
}

const TURNO: Record<string, string> = {
  MEDIO_DIA: 'Medio',
  NORMAL: 'Normal',
  EXTENDIDO: 'Extendido',
};


/* ── Leer la respuesta sin reventar ──────────────────────────────────
   Si la sesión venció, el middleware redirige al login y devuelve HTML.
   `res.json()` sobre HTML lanza "Unexpected token 'doctype'… invalid
   json", que no le dice nada al usuario. */
async function leerJson(res: Response): Promise<any> {
  const tipo = res.headers.get('content-type') ?? '';
  if (!tipo.includes('application/json')) {
    if (res.status === 401 || res.status === 403 || res.redirected || res.url.includes('/login')) {
      throw new Error('Tu sesión venció. Vuelve a entrar.');
    }
    throw new Error(`El servidor respondió algo inesperado (${res.status}). Recarga la página.`);
  }
  return res.json();
}

function pesos(centavos: number) {
  return `$${(centavos / 100).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fechaCorta(f: string) {
  /* "2026-12-07" → "7 dic". Se arma a mano para no pasar por zona horaria. */
  const meses = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const [a, m, d] = f.split('-').map(Number);
  return `${d} ${meses[m - 1]} ${a}`;
}

export default function NominaReportesPage() {
  const [dias, setDias] = useState<Dia[]>([]);
  const [pagos, setPagos] = useState<Pago[]>([]);
  const [staff, setStaff] = useState<Persona[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  /* Cobro de días pendientes. Es la única acción que queda aquí: no existe
     en ningún otro lado y sin ella el dinero no se puede liquidar. */
  const [pagandoA, setPagandoA] = useState<string | null>(null);
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');
  const [metodo, setMetodo] = useState<'CASH' | 'TRANSFER'>('CASH');
  const [pin, setPin] = useState('');
  const [guardando, setGuardando] = useState(false);

  const cargar = useCallback(async () => {
    setCargando(true);
    setError(null);
    try {
      const [d, p, s] = await Promise.all([
        fetch('/api/admin/restaurant/nomina/dias', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : [])),
        fetch('/api/admin/restaurant/nomina/pagos', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : [])),
        fetch('/api/admin/restaurant/staff', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : [])),
      ]);
      setDias(Array.isArray(d) ? d : d.dias ?? []);
      setPagos(Array.isArray(p) ? p : p.pagos ?? []);
      setStaff(Array.isArray(s) ? s : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error al cargar');
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    cargar();
  }, [cargar]);

  const nombreDe = (id: string) => staff.find((s) => s.id === id)?.name ?? 'Persona';

  /* ── Días por pagar ──────────────────────────────────────────────────
     Se construye desde los DÍAS, no desde los staff activos: si alguien
     renunció y se le desactiva, su deuda tiene que seguir visible. */
  const conPendientes = useMemo(() => {
    const ids = [...new Set(dias.filter((d) => !d.pagado).map((d) => d.staffId))];
    return ids
      .map((id) => {
        const persona = staff.find((s) => s.id === id);
        const pend = dias
          .filter((d) => d.staffId === id && !d.pagado)
          .sort((a, b) => a.fecha.localeCompare(b.fecha));
        return {
          id,
          nombre: persona?.name ?? pend[0]?.staffNombre ?? 'Persona',
          /* Solo marcar "dado de baja" cuando isActive es explícitamente false.
             Si viene undefined (campo ausente), no afirmar que está dada de baja. */
          dadoDeBaja: persona?.isActive === false,
          pendientes: pend,
          total: pend.reduce((s, d) => s + d.monto, 0),
        };
      })
      .sort((a, b) => a.nombre.localeCompare(b.nombre));
  }, [dias, staff]);

  const totalPendiente = conPendientes.reduce((s, p) => s + p.total, 0);

  /* ── Resumen del mes en curso ────────────────────────────────────────
     Solo lectura: cuánto se generó y cuánto ya salió. */
  const resumenMes = useMemo(() => {
    const hoy = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Mexico_City',
      year: 'numeric',
      month: '2-digit',
    }).format(new Date());
    const delMes = dias.filter((d) => d.fecha.startsWith(hoy));
    const pagado = delMes.filter((d) => d.pagado).reduce((s, d) => s + d.monto, 0);
    const pendiente = delMes.filter((d) => !d.pagado).reduce((s, d) => s + d.monto, 0);
    return { dias: delMes.length, pagado, pendiente, total: pagado + pendiente };
  }, [dias]);

  function abrirPago(staffId: string, pendientes: Dia[]) {
    setPagandoA(staffId);
    setDesde(pendientes[0]?.fecha ?? '');
    setHasta(pendientes[pendientes.length - 1]?.fecha ?? '');
    setMetodo('CASH');
    setPin('');
    setError(null);
  }

  async function registrarPago() {
    if (!pagandoA) return;
    setGuardando(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/restaurant/nomina/pagos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ staffId: pagandoA, desde, hasta, metodo, supervisorPin: pin }),
      });
      const data = await leerJson(res);
      if (!res.ok) throw new Error(data?.error ?? 'No se pudo registrar el pago');
      setAviso(`Pago registrado · ${pesos(data.monto ?? data.pago?.monto ?? 0)}`);
      setPagandoA(null);
      await cargar();
      setTimeout(() => setAviso(null), 4000);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error');
    } finally {
      setGuardando(false);
    }
  }

  if (cargando) {
    return <p className="px-4 py-10 text-center text-[13px] text-[var(--color-smoke)]">Cargando…</p>;
  }

  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-5">
      <h1 className="mb-1 text-[24px] font-semibold text-[var(--color-snow)]">Nómina</h1>
      <p className="mb-5 text-[13px] text-[var(--color-ash)]">
        Lo que se debe y lo que ya se pagó. Para marcar días usa{' '}
        <span className="font-medium text-[var(--color-brass)]">Registro del día</span>.
      </p>

      {aviso && (
        <div className="mb-3 rounded-md border border-[var(--color-good)]/40 bg-[var(--color-good)]/10 px-3 py-2 text-[13px]">
          {aviso}
        </div>
      )}
      {error && (
        <div className="mb-3 rounded-md border border-[var(--color-bad)]/40 bg-[var(--color-bad)]/10 px-3 py-2 text-[13px] text-[var(--color-bad)]">
          {error}
        </div>
      )}

      {/* ── Resumen del mes ──────────────────────────────────────────── */}
      <div className="mb-6 grid grid-cols-3 gap-2">
        {[
          ['Este mes', resumenMes.total],
          ['Pagado', resumenMes.pagado],
          ['Por pagar', resumenMes.pendiente],
        ].map(([etiqueta, monto]) => (
          <div key={etiqueta as string} className="rounded-lg border border-[var(--color-hair)] bg-[var(--color-ink-2)] px-3 py-2">
            <p className="text-[10px] uppercase tracking-[0.12em] text-[var(--color-smoke)]">
              {etiqueta as string}
            </p>
            <p className="text-[15px] font-medium tabular-nums text-[var(--color-snow)]">
              {pesos(monto as number)}
            </p>
          </div>
        ))}
      </div>

      {/* ── Días por pagar ───────────────────────────────────────────── */}
      <section className="mb-8">
        <div className="mb-2 flex items-baseline justify-between">
          <h2 className="text-[11px] font-medium uppercase tracking-[0.16em] text-[var(--color-smoke)]">
            Por pagar
          </h2>
          {totalPendiente > 0 && (
            <p className="text-[13px] font-medium tabular-nums text-[var(--color-brass)]">
              {pesos(totalPendiente)}
            </p>
          )}
        </div>

        {conPendientes.length === 0 ? (
          <p className="rounded-lg border border-[var(--color-hair)] bg-[var(--color-ink-2)] px-4 py-6 text-center text-[13px] text-[var(--color-smoke)]">
            Nada pendiente. Todo está pagado.
          </p>
        ) : (
          <div className="space-y-2">
            {conPendientes.map((p) => (
              <div key={p.id} className="rounded-lg border border-[var(--color-hair)] bg-[var(--color-ink-2)] px-3 py-3">
                <div className="flex items-baseline justify-between gap-2">
                  <div>
                    <p className="text-[15px] font-medium text-[var(--color-snow)]">
                      {p.nombre}
                      {p.dadoDeBaja && (
                        <span className="ml-2 text-[10px] uppercase tracking-[0.1em] text-[var(--color-bad)]">
                          dado de baja
                        </span>
                      )}
                    </p>
                    <p className="text-[12px] text-[var(--color-ash)]">
                      {p.pendientes.length} {p.pendientes.length === 1 ? 'día' : 'días'} ·{' '}
                      <span className="tabular-nums">{pesos(p.total)}</span>
                    </p>
                  </div>
                  {pagandoA !== p.id && (
                    <button
                      type="button"
                      onClick={() => abrirPago(p.id, p.pendientes)}
                      className="h-9 rounded-md bg-[var(--color-brass)] px-3 text-[12px] font-medium text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-brass)]"
                    >
                      Registrar pago
                    </button>
                  )}
                </div>

                <div className="mt-2 flex flex-wrap gap-1">
                  {p.pendientes.map((d) => (
                    <span
                      key={d.id}
                      className="rounded bg-[var(--color-ink-3)] px-1.5 py-0.5 text-[11px] text-[var(--color-ash)] tabular-nums"
                    >
                      {fechaCorta(d.fecha)} · {TURNO[d.turno] ?? d.turno} · {pesos(d.monto)}
                    </span>
                  ))}
                </div>

                {pagandoA === p.id && (
                  <div className="mt-3 space-y-2 rounded-md border border-[var(--color-hair)] bg-[var(--color-ink-3)] p-3">
                    <div className="grid grid-cols-2 gap-2">
                      <label className="block">
                        <span className="mb-1 block text-[11px] text-[var(--color-smoke)]">Desde</span>
                        <input
                          type="date"
                          value={desde}
                          onChange={(e) => setDesde(e.target.value)}
                          className="h-10 w-full rounded-md border border-[var(--color-hair)] bg-white px-2 text-[13px]"
                        />
                      </label>
                      <label className="block">
                        <span className="mb-1 block text-[11px] text-[var(--color-smoke)]">Hasta</span>
                        <input
                          type="date"
                          value={hasta}
                          onChange={(e) => setHasta(e.target.value)}
                          className="h-10 w-full rounded-md border border-[var(--color-hair)] bg-white px-2 text-[13px]"
                        />
                      </label>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        value={metodo}
                        onChange={(e) => setMetodo(e.target.value as 'CASH' | 'TRANSFER')}
                        className="h-10 rounded-md border border-[var(--color-hair)] bg-white px-2 text-[13px]"
                      >
                        <option value="CASH">Efectivo</option>
                        <option value="TRANSFER">Transferencia</option>
                      </select>
                      <input
                        type="password"
                        inputMode="numeric"
                        placeholder="PIN"
                        value={pin}
                        onChange={(e) => setPin(e.target.value)}
                        className="h-10 rounded-md border border-[var(--color-hair)] bg-white px-2 text-[13px]"
                      />
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={registrarPago}
                        disabled={guardando || !pin}
                        className="h-10 flex-1 rounded-md bg-[var(--color-brass)] text-[13px] font-medium text-white disabled:opacity-40"
                      >
                        {guardando ? 'Registrando…' : 'Confirmar pago'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setPagandoA(null)}
                        className="h-10 rounded-md border border-[var(--color-hair)] px-3 text-[13px] text-[var(--color-ash)]"
                      >
                        Cancelar
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* ── Historial de pagos ───────────────────────────────────────── */}
      <section>
        <h2 className="mb-2 text-[11px] font-medium uppercase tracking-[0.16em] text-[var(--color-smoke)]">
          Pagos hechos
        </h2>
        {pagos.length === 0 ? (
          <p className="rounded-lg border border-[var(--color-hair)] bg-[var(--color-ink-2)] px-4 py-6 text-center text-[13px] text-[var(--color-smoke)]">
            Todavía no hay pagos registrados.
          </p>
        ) : (
          <div className="divide-y divide-[var(--color-hair)] rounded-lg border border-[var(--color-hair)] bg-[var(--color-ink-2)]">
            {pagos.map((p) => (
              <div key={p.id} className="flex items-baseline justify-between gap-3 px-3 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-[14px] text-[var(--color-snow)]">
                    {p.staffNombre ?? nombreDe(p.staffId)}
                  </p>
                  <p className="text-[11px] text-[var(--color-smoke)]">
                    {p.desde && p.hasta ? `${fechaCorta(p.desde)} – ${fechaCorta(p.hasta)} · ` : ''}
                    {p.dias ?? '—'} días · {p.metodo === 'CASH' ? 'Efectivo' : 'Transferencia'}
                  </p>
                </div>
                <p className="shrink-0 text-[14px] tabular-nums text-[var(--color-snow)]">
                  {pesos(p.monto)}
                </p>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
