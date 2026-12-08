'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { diaClaveMx } from '@/lib/fechas-mx';

/**
 * Nómina: días trabajados y pagos.
 *
 * Pablo: "la idea es registrar los días de trabajo de los empleados y
 * tendremos 2 tipos de días. Normal y Extra. Para que cada día al finalizar
 * se ponga que se trabajó. Y un botón de registro de pago y la forma de
 * pago: efectivo y transferencia".
 *
 * Lo afinó después: tarifa por PUESTO con tres turnos (medio día, normal,
 * extendido), y el pago es semanal.
 *
 * La pantalla tiene tres partes:
 *   1. Tarifas por puesto — donde el administrador pone los montos.
 *   2. Marcar el día — de cada persona, para hoy o para otro día.
 *   3. Cerrar la semana — paga todos los días pendientes de una persona.
 */

function pesos(n: number) {
  return `$${(n || 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fechaCorta(iso: string) {
  /* "2026-12-02" → "2 dic". Se parte el texto en vez de crear un Date,
     porque new Date("2026-12-02") cae en UTC y se corre un día. */
  const [a, m, d] = iso.split('-').map(Number);
  const meses = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  return `${d} ${meses[m - 1]}`;
}

interface Tarifa {
  rol: string;
  etiqueta: string;
  medioDia: number;
  diaNormal: number;
  diaExtendido: number;
  notas: string | null;
}

interface Dia {
  id: string;
  fecha: string;
  turno: string;
  etiquetaTurno: string;
  staffId: string;
  staffNombre: string;
  rolAlMomento: string;
  monto: number;
  pagado: boolean;
  pagoMetodo: string | null;
}

interface Pago {
  id: string;
  staffNombre: string;
  monto: number;
  etiquetaMetodo: string;
  desde: string;
  hasta: string;
  dias: number;
  registradoPor: string | null;
}

interface Persona {
  id: string;
  name: string;
  role: string;
  isActive?: boolean;
  tieneAcceso?: boolean;
}

export default function NominaPage() {
  const [tarifas, setTarifas] = useState<Tarifa[]>([]);
  const [dias, setDias] = useState<Dia[]>([]);
  const [pagos, setPagos] = useState<Pago[]>([]);
  const [staff, setStaff] = useState<Persona[]>([]);
  const [cargando, setCargando] = useState(true);
  const [aviso, setAviso] = useState<{ ok: boolean; texto: string } | null>(null);

  /* Captura de tarifas: se edita como texto para no pelear con los ceros. */
  const [editando, setEditando] = useState<string | null>(null);
  const [tMedio, setTMedio] = useState('');
  const [tNormal, setTNormal] = useState('');
  const [tExtendido, setTExtendido] = useState('');
  const [pinTarifa, setPinTarifa] = useState('');

  /* Marcar un día */
  const [quien, setQuien] = useState('');
  const [fecha, setFecha] = useState('');
  const [turno, setTurno] = useState<'MEDIO_DIA' | 'NORMAL' | 'EXTENDIDO'>('NORMAL');

  /* Cerrar semana */
  const [cerrarPara, setCerrarPara] = useState<string | null>(null);
  const [metodo, setMetodo] = useState<'CASH' | 'TRANSFER'>('CASH');
  const [pinPago, setPinPago] = useState('');
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');

  const cargar = useCallback(async () => {
    setCargando(true);
    try {
      const [t, d, p, s] = await Promise.all([
        fetch('/api/admin/restaurant/nomina/tarifas').then((r) => (r.ok ? r.json() : [])),
        fetch('/api/admin/restaurant/nomina/dias').then((r) => (r.ok ? r.json() : [])),
        fetch('/api/admin/restaurant/nomina/pagos').then((r) => (r.ok ? r.json() : [])),
        fetch('/api/admin/restaurant/staff').then((r) => (r.ok ? r.json() : [])),
      ]);
      setTarifas(Array.isArray(t) ? t : []);
      setDias(Array.isArray(d) ? d : []);
      setPagos(Array.isArray(p) ? p : []);
      setStaff(Array.isArray(s) ? s : s.staff ?? s.items ?? []);
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    cargar();
    /* Hoy, en hora de México. */
    setFecha(diaClaveMx(new Date()));
  }, [cargar]);

  const abrirTarifa = (t: Tarifa) => {
    setEditando(t.rol);
    setTMedio(t.medioDia ? String(t.medioDia) : '');
    setTNormal(t.diaNormal ? String(t.diaNormal) : '');
    setTExtendido(t.diaExtendido ? String(t.diaExtendido) : '');
    setPinTarifa('');
    setAviso(null);
  };

  const guardarTarifa = async (rol: string) => {
    if (!pinTarifa) {
      setAviso({ ok: false, texto: 'Falta el PIN de administrador' });
      return;
    }
    const res = await fetch('/api/admin/restaurant/nomina/tarifas', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rol,
        medioDia: parseInt(tMedio, 10) || 0,
        diaNormal: parseInt(tNormal, 10) || 0,
        diaExtendido: parseInt(tExtendido, 10) || 0,
        supervisorPin: pinTarifa,
      }),
    });
    const d = await res.json();
    if (res.ok) {
      setAviso({ ok: true, texto: `Tarifa de ${d.tarifa.etiqueta} guardada` });
      setEditando(null);
      cargar();
    } else {
      setAviso({ ok: false, texto: d.error || 'No se pudo guardar' });
    }
  };

  const marcarDia = async () => {
    if (!quien) {
      setAviso({ ok: false, texto: 'Elige a la persona' });
      return;
    }
    const res = await fetch('/api/admin/restaurant/nomina/dias', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ staffId: quien, fecha, turno }),
    });
    const d = await res.json();
    if (res.ok) {
      setAviso({
        ok: true,
        texto: `${d.dia.staffNombre}: ${d.dia.etiquetaTurno} del ${d.dia.fecha} · ${pesos(d.dia.monto)}`,
      });
      cargar();
    } else {
      setAviso({ ok: false, texto: d.error || 'No se pudo marcar' });
    }
  };

  const borrarDia = async (id: string) => {
    if (!window.confirm('¿Quitar este día?')) return;
    const res = await fetch('/api/admin/restaurant/nomina/dias', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    const d = await res.json();
    setAviso(res.ok ? { ok: true, texto: 'Día quitado' } : { ok: false, texto: d.error });
    if (res.ok) cargar();
  };

  const pendientesDe = (staffId: string) => dias.filter((d) => d.staffId === staffId && !d.pagado);

  /* ── Quiénes tienen algo que cobrar ──────────────────────────────────
     Antes se recorrían solo los staff ACTIVOS. Si a alguien lo desactivaban
     al renunciar y todavía tenía días sin pagar, su deuda desaparecía de la
     pantalla y nunca se le pagaba.

     Ahora: toda persona con días pendientes, esté activa o no. El nombre
     se busca en el catálogo completo; si no aparece (caso raro, borrada),
     se usa un texto genérico en vez de perder el renglón. */
  const conPendientes = useMemo(() => {
    const ids = [...new Set(dias.filter((d) => !d.pagado).map((d) => d.staffId))];
    return ids.map((id) => {
      const persona = staff.find((s) => s.id === id);
      return {
        id,
        name: persona?.name ?? 'Persona dada de baja',
        activo: persona?.isActive ?? false,
        pendientes: pendientesDe(id),
      };
    }).sort((a, b) => a.name.localeCompare(b.name));
  }, [dias, staff]);

  const abrirCierre = (staffId: string) => {
    const pend = pendientesDe(staffId);
    setCerrarPara(staffId);
    setDesde(pend.length ? pend[pend.length - 1].fecha : '');
    setHasta(pend.length ? pend[0].fecha : '');
    setMetodo('CASH');
    setPinPago('');
    setAviso(null);
  };

  const cerrarSemana = async () => {
    if (!cerrarPara) return;
    const res = await fetch('/api/admin/restaurant/nomina/pagos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        staffId: cerrarPara,
        desde,
        hasta,
        metodo,
        supervisorPin: pinPago,
      }),
    });
    const d = await res.json();
    if (res.ok) {
      setAviso({
        ok: true,
        texto: `Pagado a ${d.pago.staffNombre}: ${pesos(d.pago.monto)} (${d.pago.dias} días · ${d.pago.etiquetaMetodo})`,
      });
      setCerrarPara(null);
      cargar();
    } else {
      setAviso({ ok: false, texto: d.error || 'No se pudo pagar' });
    }
  };

  if (cargando) {
    return (
      <div className="p-8">
        <p className="text-sm text-[var(--color-adp-tinta-2)]">Cargando nómina…</p>
      </div>
    );
  }

  const pendientesTotal = dias.filter((d) => !d.pagado);

  return (
    <div className="p-4 sm:p-6 max-w-5xl mx-auto space-y-4">
      <div>
        <h1 className="text-2xl font-semibold text-[var(--color-adp-tinta)]">Nómina</h1>
        <p className="text-sm text-[var(--color-adp-tinta-2)] mt-1">
          Días trabajados y pagos del equipo
        </p>
      </div>

      {aviso && (
        <div
          className={`rounded-lg px-4 py-2.5 text-sm border-l-4 ${
            aviso.ok
              ? 'bg-[var(--color-adp-listo)]/10 border-[var(--color-adp-pino)] text-[var(--color-adp-pino)]'
              : 'bg-[var(--color-adp-papel-2)] border-[var(--color-adp-urgente)] text-[var(--color-adp-urgente)]'
          }`}
        >
          {aviso.texto}
        </div>
      )}

      {/* ─── 1. Tarifas por puesto ─────────────────────────────────────── */}
      <section className="bg-white rounded-xl border border-[var(--color-adp-borde)] p-5">
        <h2 className="text-base font-semibold text-[var(--color-adp-tinta)] mb-1">
          Tarifas por puesto
        </h2>
        <p className="text-xs text-[var(--color-adp-tinta-2)] mb-4">
          Se paga por puesto, no por persona. Si entra alguien nuevo a ese puesto, hereda la tarifa.
        </p>

        <div className="space-y-2">
          {tarifas.map((t) => {
            const sinTarifa = t.medioDia === 0 && t.diaNormal === 0 && t.diaExtendido === 0;
            const editandoEsta = editando === t.rol;

            return (
              <div key={t.rol} className="border-b border-[var(--color-adp-borde)] last:border-0 pb-2">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex-1">
                    <p className="text-sm font-medium text-[var(--color-adp-tinta)]">{t.etiqueta}</p>
                    {!editandoEsta && (
                      <p className={`text-xs mt-0.5 ${sinTarifa ? 'text-[var(--color-adp-urgente)]' : 'text-[var(--color-adp-tinta-2)]'}`}>
                        {sinTarifa
                          ? 'Sin tarifa capturada'
                          : `Medio día ${pesos(t.medioDia)} · Normal ${pesos(t.diaNormal)} · Extendido ${pesos(t.diaExtendido)}`}
                      </p>
                    )}
                  </div>
                  {!editandoEsta && (
                    <button
                      onClick={() => abrirTarifa(t)}
                      className="text-xs text-[var(--color-adp-pino)] hover:underline"
                    >
                      {sinTarifa ? 'Capturar' : 'Editar'}
                    </button>
                  )}
                </div>

                {editandoEsta && (
                  <div className="mt-2 grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <div>
                      <label className="block text-[10px] text-[var(--color-adp-tinta-2)] mb-0.5">Medio día</label>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={tMedio}
                        onChange={(e) => setTMedio(e.target.value.replace(/[^0-9]/g, ''))}
                        className="w-full px-2 py-1.5 border border-[var(--color-adp-borde-2)] rounded-lg text-sm"
                        placeholder="0"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-[var(--color-adp-tinta-2)] mb-0.5">Día normal</label>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={tNormal}
                        onChange={(e) => setTNormal(e.target.value.replace(/[^0-9]/g, ''))}
                        className="w-full px-2 py-1.5 border border-[var(--color-adp-borde-2)] rounded-lg text-sm"
                        placeholder="0"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-[var(--color-adp-tinta-2)] mb-0.5">Día extendido</label>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={tExtendido}
                        onChange={(e) => setTExtendido(e.target.value.replace(/[^0-9]/g, ''))}
                        className="w-full px-2 py-1.5 border border-[var(--color-adp-borde-2)] rounded-lg text-sm"
                        placeholder="0"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-[var(--color-adp-tinta-2)] mb-0.5">PIN</label>
                      <div className="flex gap-1">
                        <input
                          type="password"
                          inputMode="numeric"
                          maxLength={4}
                          value={pinTarifa}
                          onChange={(e) => setPinTarifa(e.target.value.replace(/[^0-9]/g, ''))}
                          className="w-full px-2 py-1.5 border border-[var(--color-adp-borde-2)] rounded-lg text-sm"
                          placeholder="••••"
                        />
                      </div>
                    </div>
                    <div className="col-span-2 sm:col-span-4 flex gap-2">
                      <button
                        onClick={() => guardarTarifa(t.rol)}
                        className="px-3 py-1.5 bg-[var(--color-adp-pino)] text-white text-xs rounded-lg hover:bg-[var(--color-adp-pino-hondo)]"
                      >
                        Guardar
                      </button>
                      <button
                        onClick={() => setEditando(null)}
                        className="px-3 py-1.5 text-xs text-[var(--color-adp-tinta-2)]"
                      >
                        Cancelar
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* ─── 2. Marcar el día ──────────────────────────────────────────── */}
      <section className="bg-white rounded-xl border border-[var(--color-adp-borde)] p-5">
        <h2 className="text-base font-semibold text-[var(--color-adp-tinta)] mb-1">Marcar un día</h2>
        <p className="text-xs text-[var(--color-adp-tinta-2)] mb-4">
          El monto se congela al marcarlo. Si mañana sube la tarifa, este día conserva lo suyo.
        </p>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <div className="col-span-2 sm:col-span-1">
            <label className="block text-[10px] text-[var(--color-adp-tinta-2)] mb-0.5">Persona</label>
            <select
              value={quien}
              onChange={(e) => setQuien(e.target.value)}
              className="w-full px-2 py-1.5 border border-[var(--color-adp-borde-2)] rounded-lg text-sm bg-white"
            >
              <option value="">Elige…</option>
              {staff.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[10px] text-[var(--color-adp-tinta-2)] mb-0.5">Fecha</label>
            <input
              type="date"
              value={fecha}
              onChange={(e) => setFecha(e.target.value)}
              className="w-full px-2 py-1.5 border border-[var(--color-adp-borde-2)] rounded-lg text-sm"
            />
          </div>
          <div>
            <label className="block text-[10px] text-[var(--color-adp-tinta-2)] mb-0.5">Turno</label>
            <select
              value={turno}
              onChange={(e) => setTurno(e.target.value as typeof turno)}
              className="w-full px-2 py-1.5 border border-[var(--color-adp-borde-2)] rounded-lg text-sm bg-white"
            >
              <option value="MEDIO_DIA">Medio día</option>
              <option value="NORMAL">Día normal</option>
              <option value="EXTENDIDO">Día extendido</option>
            </select>
          </div>
          <div className="col-span-2 sm:col-span-1 flex items-end">
            <button
              onClick={marcarDia}
              className="w-full px-3 py-1.5 bg-[var(--color-adp-pino)] text-white text-sm rounded-lg hover:bg-[var(--color-adp-pino-hondo)]"
            >
              Marcar
            </button>
          </div>
        </div>
      </section>

      {/* ─── 3. Pendientes de pago ─────────────────────────────────────── */}
      <section className="bg-white rounded-xl border border-[var(--color-adp-borde)] p-5">
        <h2 className="text-base font-semibold text-[var(--color-adp-tinta)] mb-1">
          Días por pagar
          {pendientesTotal.length > 0 && (
            <span className="ml-2 text-xs font-normal text-[var(--color-adp-tinta-2)]">
              {pendientesTotal.length} {pendientesTotal.length === 1 ? 'día' : 'días'} ·{' '}
              {pesos(pendientesTotal.reduce((s, d) => s + d.monto, 0))}
            </span>
          )}
        </h2>

        {staff.filter((s) => pendientesDe(s.id).length > 0).length === 0 ? (
          <p className="text-sm text-[var(--color-adp-tinta-2)] mt-3">Nada pendiente.</p>
        ) : (
          <div className="mt-3 space-y-3">
            {staff.map((s) => {
              const pend = pendientesDe(s.id);
              if (pend.length === 0) return null;
              const suma = pend.reduce((x, d) => x + d.monto, 0);
              const cerrando = cerrarPara === s.id;

              return (
                <div key={s.id} className="border-b border-[var(--color-adp-borde)] last:border-0 pb-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-sm font-medium text-[var(--color-adp-tinta)]">{s.name}</p>
                      <p className="text-xs text-[var(--color-adp-tinta-2)]">
                        {pend.length} {pend.length === 1 ? 'día' : 'días'} · {pesos(suma)}
                      </p>
                    </div>
                    {!cerrando && (
                      <button
                        onClick={() => abrirCierre(s.id)}
                        className="text-xs px-3 py-1.5 bg-[var(--color-adp-pino)] text-white rounded-lg hover:bg-[var(--color-adp-pino-hondo)]"
                      >
                        Registrar pago
                      </button>
                    )}
                  </div>

                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {pend.map((d) => (
                      <span
                        key={d.id}
                        className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-[var(--color-adp-papel-2)] text-[var(--color-adp-tinta-2)]"
                      >
                        {fechaCorta(d.fecha)} · {d.etiquetaTurno}
                        <button
                          onClick={() => borrarDia(d.id)}
                          className="text-[var(--color-adp-tinta-3)] hover:text-[var(--color-adp-urgente)] ml-0.5"
                          title="Quitar este día"
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>

                  {cerrando && (
                    <div className="mt-2 p-3 bg-[var(--color-adp-papel-2)] rounded-lg space-y-2">
                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <label className="block text-[10px] text-[var(--color-adp-tinta-2)] mb-0.5">Desde</label>
                          <input
                            type="date"
                            value={desde}
                            onChange={(e) => setDesde(e.target.value)}
                            className="w-full px-2 py-1.5 border border-[var(--color-adp-borde-2)] rounded-lg text-sm"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-[var(--color-adp-tinta-2)] mb-0.5">Hasta</label>
                          <input
                            type="date"
                            value={hasta}
                            onChange={(e) => setHasta(e.target.value)}
                            className="w-full px-2 py-1.5 border border-[var(--color-adp-borde-2)] rounded-lg text-sm"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-[var(--color-adp-tinta-2)] mb-0.5">Método</label>
                          <select
                            value={metodo}
                            onChange={(e) => setMetodo(e.target.value as 'CASH' | 'TRANSFER')}
                            className="w-full px-2 py-1.5 border border-[var(--color-adp-borde-2)] rounded-lg text-sm bg-white"
                          >
                            <option value="CASH">Efectivo</option>
                            <option value="TRANSFER">Transferencia</option>
                          </select>
                        </div>
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        <div className="col-span-2">
                          <label className="block text-[10px] text-[var(--color-adp-tinta-2)] mb-0.5">PIN que autoriza</label>
                          <input
                            type="password"
                            inputMode="numeric"
                            maxLength={4}
                            value={pinPago}
                            onChange={(e) => setPinPago(e.target.value.replace(/[^0-9]/g, ''))}
                            className="w-full px-2 py-1.5 border border-[var(--color-adp-borde-2)] rounded-lg text-sm"
                            placeholder="••••"
                          />
                        </div>
                        <div className="flex items-end gap-1">
                          <button
                            onClick={cerrarSemana}
                            className="flex-1 px-2 py-1.5 bg-[var(--color-adp-pino)] text-white text-xs rounded-lg"
                          >
                            Pagar
                          </button>
                          <button
                            onClick={() => setCerrarPara(null)}
                            className="px-2 py-1.5 text-xs text-[var(--color-adp-tinta-2)]"
                          >
                            No
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* ─── 4. Historial de pagos ─────────────────────────────────────── */}
      {pagos.length > 0 && (
        <section className="bg-white rounded-xl border border-[var(--color-adp-borde)] p-5">
          <h2 className="text-base font-semibold text-[var(--color-adp-tinta)] mb-3">Pagos registrados</h2>
          <div className="space-y-1">
            {pagos.slice(0, 20).map((p) => (
              <div key={p.id} className="flex justify-between items-center text-sm border-b border-[var(--color-adp-borde)] last:border-0 py-1.5">
                <div>
                  <span className="text-[var(--color-adp-tinta)]">{p.staffNombre}</span>
                  <span className="text-xs text-[var(--color-adp-tinta-2)] ml-2">
                    {fechaCorta(p.desde)}–{fechaCorta(p.hasta)} · {p.dias} días · {p.etiquetaMetodo}
                  </span>
                </div>
                <span className="font-medium text-[var(--color-adp-pino)]">{pesos(p.monto)}</span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
