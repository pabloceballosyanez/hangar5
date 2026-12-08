'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

/**
 * Nómina — registro diario.
 *
 * ── Cómo se usa ─────────────────────────────────────────────────────────
 * Pablo: «en una sola pantalla de registro al final del día yo solo
 * seleccione rápidamente quiénes trabajaron y cuánto… serían como 3 botones
 * por persona, los marco todos juntos y al final un botón de registrar».
 *
 * La pantalla está pensada para usarse de pie, con una mano, en el teléfono,
 * al cerrar el día. Por eso:
 *
 *   · El registro es lo primero. Lo demás vive en pestañas.
 *   · Cada persona es una fila con tres botones grandes (44 px mínimo).
 *   · Los botones son EXCLUYENTES: un turno por persona por día.
 *   · Tocar el botón ya seleccionado lo desmarca (deshacer en un toque).
 *   · El monto va dentro del botón: si alguien tiene mal su grado, se ve
 *     antes de registrar, no después.
 *   · La barra de abajo dice cuántas personas y cuánto dinero, siempre.
 *   · Un solo botón guarda todo.
 */

type Turno = 'MEDIO_DIA' | 'NORMAL' | 'EXTENDIDO';

interface Grado {
  id: string;
  nombre: string;
  medioDia: number;
  diaNormal: number;
  diaExtendido: number;
}

interface Persona {
  id: string;
  nombre: string;
  rol: string;
  puesto: string | null;
  tieneAcceso: boolean;
  activo: boolean;
  grado: Grado | null;
  marcado: { diaId: string; turno: Turno; monto: number; pagado: boolean } | null;
}

const TURNOS: { clave: Turno; etiqueta: string; campo: keyof Grado }[] = [
  { clave: 'MEDIO_DIA', etiqueta: 'Medio', campo: 'medioDia' },
  { clave: 'NORMAL', etiqueta: 'Normal', campo: 'diaNormal' },
  { clave: 'EXTENDIDO', etiqueta: 'Extendido', campo: 'diaExtendido' },
];

const ROL_LEGIBLE: Record<string, string> = {
  SUPER_ADMIN: 'Administración',
  GERENTE: 'Gerencia',
  CAJA: 'Caja',
  MESERO: 'Mesero',
  COCINERO: 'Cocina',
  BAR: 'Barra',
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
  return `$${(centavos / 100).toLocaleString('es-MX', { maximumFractionDigits: 0 })}`;
}

function hoyMx() {
  /* La fecha del día en México, no en UTC. Render corre en UTC y a las 7 pm
     ya sería mañana allá: marcaríamos el día equivocado toda la tarde. */
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Mexico_City',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function diaLargo(fecha: string) {
  const [a, m, d] = fecha.split('-').map(Number);
  const f = new Date(Date.UTC(a, m - 1, d));
  return new Intl.DateTimeFormat('es-MX', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(f);
}

export default function NominaPage() {
  const [fecha, setFecha] = useState(hoyMx);
  const [personas, setPersonas] = useState<Persona[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  /* Solo lo que el usuario tocó en esta sesión. Lo que ya estaba marcado
     vive en persona.marcado y no se reenvía salvo que lo cambie. */
  const [seleccion, setSeleccion] = useState<Record<string, Turno>>({});
  const [guardando, setGuardando] = useState(false);

  const cargar = useCallback(async (f: string) => {
    setCargando(true);
    setError(null);
    setSeleccion({});
    try {
      const res = await fetch(`/api/admin/restaurant/nomina/dias/lote?fecha=${f}`, {
        cache: 'no-store',
      });
      const data = await leerJson(res);
      if (!res.ok) throw new Error(data?.error ?? 'No se pudo cargar la lista');
      setPersonas(data.personas ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error al cargar');
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    cargar(fecha);
  }, [fecha, cargar]);

  const activos = useMemo(() => personas.filter((p) => p.activo), [personas]);

  const conAcceso = useMemo(() => activos.filter((p) => p.tieneAcceso), [activos]);
  const sinAcceso = useMemo(() => activos.filter((p) => !p.tieneAcceso), [activos]);

  const totalSeleccion = useMemo(() => {
    let suma = 0;
    for (const [id, turno] of Object.entries(seleccion)) {
      const p = personas.find((x) => x.id === id);
      const g = p?.grado;
      if (!g) continue;
      const campo = turno === 'MEDIO_DIA' ? 'medioDia' : turno === 'NORMAL' ? 'diaNormal' : 'diaExtendido';
      suma += g[campo] as number;
    }
    return suma;
  }, [seleccion, personas]);

  const cuantos = Object.keys(seleccion).length;

  function tocar(p: Persona, turno: Turno) {
    if (p.marcado?.pagado) return;
    setSeleccion((prev) => {
      const copia = { ...prev };
      /* Ya seleccionado → desmarcar. Otro turno → reemplaza. Los botones
         son excluyentes: nunca dos turnos para la misma persona. */
      if (copia[p.id] === turno) delete copia[p.id];
      else copia[p.id] = turno;
      return copia;
    });
  }

  async function registrar() {
    const registros = Object.entries(seleccion).map(([staffId, turno]) => ({ staffId, turno }));
    if (registros.length === 0) return;

    setGuardando(true);
    setError(null);
    setAviso(null);
    try {
      const res = await fetch('/api/admin/restaurant/nomina/dias/lote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fecha, registros }),
      });
      const data = await leerJson(res);
      if (!res.ok) throw new Error(data?.error ?? 'No se pudo registrar');
      setAviso(
        `${data.personas} ${data.personas === 1 ? 'persona' : 'personas'} registrada${
          data.personas === 1 ? '' : 's'
        } · ${pesos(data.total)}`
      );
      await cargar(fecha);
      setTimeout(() => setAviso(null), 4000);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error al registrar');
    } finally {
      setGuardando(false);
    }
  }

  function Fila({ p }: { p: Persona }) {
    const elegido = seleccion[p.id];
    const yaEstaba = p.marcado?.turno;
    const mostrado = elegido ?? yaEstaba;
    const pagado = p.marcado?.pagado;
    const sinGrado = !p.grado;

    return (
      <div
        className={`rounded-lg border bg-[var(--color-ink-2)] px-3 py-2.5 transition-colors ${
          elegido ? 'border-[var(--color-brass)]' : 'border-[var(--color-hair)]'
        }`}
      >
        <div className="flex items-baseline justify-between gap-2 mb-2">
          <div className="min-w-0">
            <p className="text-[15px] font-medium text-[var(--color-snow)] truncate">
              {p.nombre}
            </p>
            <p className="text-[11px] uppercase tracking-[0.14em] text-[var(--color-smoke)]">
              {p.grado ? p.grado.nombre : p.puesto || ROL_LEGIBLE[p.rol] || p.rol}
              {!p.tieneAcceso && !p.grado ? ' · sin acceso' : ''}
            </p>
          </div>
          {sinGrado && (
            <span className="text-[11px] text-[var(--color-bad)] shrink-0">Sin grado</span>
          )}
          {pagado && (
            <span className="text-[11px] text-[var(--color-good)] shrink-0">Pagado</span>
          )}
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          {TURNOS.map((t) => {
            const monto = p.grado ? (p.grado[t.campo] as number) : 0;
            const activo = monto > 0 && !pagado && !sinGrado;
            const sel = mostrado === t.clave;
            return (
              <button
                key={t.clave}
                type="button"
                disabled={!activo}
                onClick={() => tocar(p, t.clave)}
                aria-pressed={sel}
                className={`flex flex-col items-center justify-center rounded-md px-1 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-brass)] ${
                  sel
                    ? 'bg-[var(--color-brass)] text-white'
                    : activo
                      ? 'bg-[var(--color-ink-3)] text-[var(--color-snow)] hover:bg-[var(--color-ink-4)]'
                      : 'bg-[var(--color-ink-3)] text-[var(--color-smoke)] opacity-45 cursor-not-allowed'
                }`}
                style={{ minHeight: 44 }}
              >
                <span className="text-[12px] font-medium leading-tight">{t.etiqueta}</span>
                <span
                  className={`text-[11px] leading-tight tabular-nums ${
                    sel ? 'text-white/80' : 'text-[var(--color-smoke)]'
                  }`}
                >
                  {activo ? pesos(monto) : '—'}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--color-ink)] pb-28">
      <div className="mx-auto w-full max-w-2xl px-4 pt-4">
        {/* ── Fecha ─────────────────────────────────────────────────── */}
        <div className="flex items-center justify-between gap-2 mb-4">
          <button
            type="button"
            onClick={() => {
              const [a, m, d] = fecha.split('-').map(Number);
              const f = new Date(Date.UTC(a, m - 1, d - 1));
              setFecha(f.toISOString().slice(0, 10));
            }}
            className="h-11 w-11 shrink-0 rounded-md border border-[var(--color-hair)] text-[var(--color-ash)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-brass)]"
            aria-label="Día anterior"
          >
            <span aria-hidden>←</span>
          </button>

          <div className="text-center">
            <p className="text-[15px] font-medium text-[var(--color-snow)] first-letter:uppercase">
              {diaLargo(fecha)}
            </p>
            <p className="text-[11px] uppercase tracking-[0.16em] text-[var(--color-smoke)]">
              Registro del día
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              const [a, m, d] = fecha.split('-').map(Number);
              const f = new Date(Date.UTC(a, m - 1, d + 1));
              const fStr = f.toISOString().slice(0, 10);
              if (fStr <= hoyMx()) setFecha(fStr);
            }}
            disabled={fecha >= hoyMx()}
            className="h-11 w-11 shrink-0 rounded-md border border-[var(--color-hair)] text-[var(--color-ash)] disabled:opacity-30 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-brass)]"
            aria-label="Día siguiente"
          >
            <span aria-hidden>→</span>
          </button>
        </div>

        {aviso && (
          <div className="mb-3 rounded-md border border-[var(--color-good)]/40 bg-[var(--color-good)]/10 px-3 py-2 text-[13px] text-[var(--color-snow)]">
            {aviso}
          </div>
        )}
        {error && (
          <div className="mb-3 rounded-md border border-[var(--color-bad)]/40 bg-[var(--color-bad)]/10 px-3 py-2 text-[13px] text-[var(--color-bad)]">
            {error}
          </div>
        )}

        {cargando ? (
          <p className="py-10 text-center text-[13px] text-[var(--color-smoke)]">Cargando…</p>
        ) : activos.length === 0 ? (
          <div className="rounded-lg border border-[var(--color-hair)] bg-[var(--color-ink-2)] px-4 py-10 text-center">
            <p className="text-[14px] text-[var(--color-snow)] mb-1">No hay personas registradas</p>
            <p className="text-[12px] text-[var(--color-smoke)]">
              Da de alta a tu equipo en Personas y vuelve aquí.
            </p>
          </div>
        ) : (
          <>
            <p className="mb-2 text-[11px] font-medium uppercase tracking-[0.16em] text-[var(--color-smoke)]">
              Equipo · {conAcceso.length}
            </p>
            <div className="space-y-2 mb-5">
              {conAcceso.map((p) => (
                <Fila key={p.id} p={p} />
              ))}
            </div>

            {sinAcceso.length > 0 && (
              <>
                <p className="mb-2 text-[11px] font-medium uppercase tracking-[0.16em] text-[var(--color-smoke)]">
                  Apoyo · {sinAcceso.length}
                </p>
                <div className="space-y-2">
                  {sinAcceso.map((p) => (
                    <Fila key={p.id} p={p} />
                  ))}
                </div>
              </>
            )}
          </>
        )}
      </div>

      {/* ── Barra fija: lo que se va a registrar ─────────────────────── */}
      <div className="fixed inset-x-0 bottom-0 border-t border-[var(--color-hair)] bg-[var(--color-ink-2)]/95 backdrop-blur">
        <div className="mx-auto flex w-full max-w-2xl items-center justify-between gap-3 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <div>
            <p className="text-[15px] font-medium text-[var(--color-snow)] tabular-nums">
              {cuantos === 0 ? 'Nadie marcado' : `${cuantos} ${cuantos === 1 ? 'persona' : 'personas'}`}
            </p>
            <p className="text-[12px] text-[var(--color-brass)] tabular-nums">
              {cuantos === 0 ? 'Selecciona quién trabajó' : pesos(totalSeleccion)}
            </p>
          </div>
          <button
            type="button"
            onClick={registrar}
            disabled={cuantos === 0 || guardando}
            className="h-12 rounded-md bg-[var(--color-brass)] px-5 text-[14px] font-medium text-white disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-brass)]"
          >
            {guardando
              ? 'Registrando…'
              : cuantos === 0
                ? 'Registrar'
                : `Registrar ${cuantos} ${cuantos === 1 ? 'día' : 'días'}`}
          </button>
        </div>
      </div>
    </div>
  );
}
