'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * Grados de nómina.
 *
 * Pablo: «grados: grado 1, 2, 3, 4 y así… mientras más alto el salario más
 * alto el cargo. Ahí los roles definen quién entra al sistema.»
 *
 * Cada grado tiene tres montos: medio día, día normal y día extendido. La
 * paga de una persona sale de su grado, no de su rol. Dos meseros pueden
 * estar en grados distintos y ganar distinto.
 *
 * Dejar un turno en cero lo deshabilita en el registro diario: así no se
 * puede marcar por error un día que no paga nada.
 */

interface Grado {
  id: string;
  nombre: string;
  grupo: string | null;
  orden: number;
  medioDia: number;
  diaNormal: number;
  diaExtendido: number;
  activo: boolean;
  notas: string | null;
  personas: number;
}


/* ── Leer la respuesta sin reventar ──────────────────────────────────
   Si la sesión venció, el middleware redirige al login y devuelve HTML.
   `res.json()` sobre HTML lanza "Unexpected token 'doctype'… invalid
   json", que no le dice nada al usuario. Este helper detecta el caso y
   responde algo entendible. */
async function leerJson(res: Response): Promise<Record<string, unknown>> {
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

export default function GradosPage() {
  const [grados, setGrados] = useState<Grado[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [editando, setEditando] = useState<string | null>(null);

  /* Borrador de edición: pesos como texto para poder borrar el campo sin
     que se vuelva 0 de golpe. */
  const [borrador, setBorrador] = useState<Record<string, string>>({});
  const [pin, setPin] = useState('');
  const [guardando, setGuardando] = useState(false);

  /* Alta de un grado nuevo. */
  const [creando, setCreando] = useState(false);
  const [nuevoNombre, setNuevoNombre] = useState('');

  const cargar = useCallback(async () => {
    setCargando(true);
    try {
      const res = await fetch('/api/admin/restaurant/nomina/grados', { cache: 'no-store' });
      if (!res.ok) throw new Error('No se pudieron cargar los grados');
      setGrados(await res.json());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error');
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    cargar();
  }, [cargar]);

  function abrir(g: Grado) {
    setEditando(g.id);
    setBorrador({
      medioDia: String(g.medioDia / 100),
      diaNormal: String(g.diaNormal / 100),
      diaExtendido: String(g.diaExtendido / 100),
    });
    setPin('');
    setError(null);
  }

  async function crear() {
    setGuardando(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/restaurant/nomina/grados', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nombre: nuevoNombre.trim(),
          medioDia: 0,
          diaNormal: 0,
          diaExtendido: 0,
          pin,
        }),
      });
      const data = await leerJson(res);
      if (!res.ok) throw new Error((data.error as string) ?? 'No se pudo crear');
      setAviso(`${nuevoNombre.trim()} creado. Ahora ponle los montos.`);
      setNuevoNombre('');
      setCreando(false);
      setPin('');
      await cargar();
      setTimeout(() => setAviso(null), 4000);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error');
    } finally {
      setGuardando(false);
    }
  }

  async function guardar(g: Grado) {
    setGuardando(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/restaurant/nomina/grados', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: g.id,
          medioDia: Math.round(Number(borrador.medioDia || 0) * 100),
          diaNormal: Math.round(Number(borrador.diaNormal || 0) * 100),
          diaExtendido: Math.round(Number(borrador.diaExtendido || 0) * 100),
          pin,
        }),
      });
      const data = await leerJson(res);
      if (!res.ok) throw new Error((data.error as string) ?? 'No se pudo guardar');
      setAviso(`${g.nombre} actualizado`);
      setEditando(null);
      await cargar();
      setTimeout(() => setAviso(null), 3000);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error');
    } finally {
      setGuardando(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-5">
      <h1 className="text-[24px] font-semibold text-[var(--color-snow)] mb-1">Grados</h1>
      <p className="text-[13px] text-[var(--color-ash)] mb-4">
        La paga sale del grado. Un turno en cero no se puede marcar.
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

      {cargando ? (
        <p className="py-8 text-center text-[13px] text-[var(--color-smoke)]">Cargando…</p>
      ) : (
        <div className="space-y-2">
          {grados.map((g) => (
            <div
              key={g.id}
              className="rounded-lg border border-[var(--color-hair)] bg-[var(--color-ink-2)] px-3 py-3"
            >
              <div className="flex items-baseline justify-between gap-2">
                <div>
                  <p className="text-[15px] font-medium text-[var(--color-snow)]">{g.nombre}</p>
                  <p className="text-[11px] uppercase tracking-[0.14em] text-[var(--color-smoke)]">
                    {g.personas} {g.personas === 1 ? 'persona' : 'personas'}
                  </p>
                </div>
                {editando !== g.id && (
                  <button
                    type="button"
                    onClick={() => abrir(g)}
                    className="h-9 rounded-md border border-[var(--color-hair)] px-3 text-[12px] text-[var(--color-ash)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-brass)]"
                  >
                    Editar montos
                  </button>
                )}
              </div>

              {editando === g.id ? (
                <div className="mt-3 space-y-2">
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        ['medioDia', 'Medio día'],
                        ['diaNormal', 'Día normal'],
                        ['diaExtendido', 'Extendido'],
                      ] as const
                    ).map(([campo, etiqueta]) => (
                      <label key={campo} className="block">
                        <span className="mb-1 block text-[11px] text-[var(--color-smoke)]">
                          {etiqueta}
                        </span>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={borrador[campo] ?? ''}
                          onChange={(e) =>
                            setBorrador((b) => ({ ...b, [campo]: e.target.value }))
                          }
                          className="h-11 w-full rounded-md border border-[var(--color-hair)] bg-white px-2 text-[14px] tabular-nums text-[var(--color-snow)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-brass)]"
                        />
                      </label>
                    ))}
                  </div>
                  <input
                    type="password"
                    inputMode="numeric"
                    placeholder="PIN de autorización"
                    value={pin}
                    onChange={(e) => setPin(e.target.value)}
                    className="h-11 w-full rounded-md border border-[var(--color-hair)] bg-white px-3 text-[14px] text-[var(--color-snow)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-brass)]"
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => guardar(g)}
                      disabled={guardando || !pin}
                      className="h-11 flex-1 rounded-md bg-[var(--color-brass)] text-[14px] font-medium text-white disabled:opacity-40"
                    >
                      {guardando ? 'Guardando…' : 'Guardar montos'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditando(null)}
                      className="h-11 rounded-md border border-[var(--color-hair)] px-4 text-[14px] text-[var(--color-ash)]"
                    >
                      Cancelar
                    </button>
                  </div>
                  <p className="text-[11px] text-[var(--color-smoke)]">
                    Cambiar el monto no altera los días ya registrados: cada uno guarda lo que
                    valía cuando se trabajó.
                  </p>
                </div>
              ) : (
                <div className="mt-2 grid grid-cols-3 gap-2">
                  {[
                    ['Medio', g.medioDia],
                    ['Normal', g.diaNormal],
                    ['Extendido', g.diaExtendido],
                  ].map(([etiqueta, monto]) => (
                    <div key={etiqueta as string} className="rounded-md bg-[var(--color-ink-3)] px-2 py-1.5">
                      <p className="text-[10px] uppercase tracking-[0.1em] text-[var(--color-smoke)]">
                        {etiqueta as string}
                      </p>
                      <p
                        className={`text-[14px] tabular-nums ${
                          (monto as number) > 0
                            ? 'font-medium text-[var(--color-snow)]'
                            : 'text-[var(--color-smoke)]'
                        }`}
                      >
                        {(monto as number) > 0 ? pesos(monto as number) : '—'}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
            ))}

            {/* ── Grado nuevo ─────────────────────────────────────────
              Se crea vacío y luego se le ponen los montos, para no
              tener que decidir los tres precios de golpe. */}
            {creando ? (
            <div className="space-y-2 rounded-lg border border-[var(--color-brass)] bg-[var(--color-ink-2)] px-3 py-3">
              <input
                type="text"
                autoFocus
                placeholder="Nombre del grado (Grado 5, Capitán, Limpieza…)"
                value={nuevoNombre}
                onChange={(e) => setNuevoNombre(e.target.value)}
                className="h-11 w-full rounded-md border border-[var(--color-hair)] bg-white px-3 text-[14px] text-[var(--color-snow)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-brass)]"
              />
              <input
                type="password"
                inputMode="numeric"
                placeholder="PIN de autorización"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                className="h-11 w-full rounded-md border border-[var(--color-hair)] bg-white px-3 text-[14px] text-[var(--color-snow)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-brass)]"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={crear}
                  disabled={guardando || !nuevoNombre.trim() || !pin}
                  className="h-11 flex-1 rounded-md bg-[var(--color-brass)] text-[14px] font-medium text-white disabled:opacity-40"
                >
                  {guardando ? 'Creando…' : 'Crear grado'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCreando(false);
                    setNuevoNombre('');
                    setPin('');
                  }}
                  className="h-11 rounded-md border border-[var(--color-hair)] px-4 text-[14px] text-[var(--color-ash)]"
                >
                  Cancelar
                </button>
              </div>
            </div>
            ) : (
            <button
              type="button"
              onClick={() => {
                setCreando(true);
                setPin('');
                setError(null);
              }}
              className="h-12 w-full rounded-md border border-dashed border-[var(--color-hair)] text-[14px] text-[var(--color-ash)] hover:border-[var(--color-brass)] hover:text-[var(--color-brass)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-brass)]"
            >
              + Crear un grado
            </button>
            )}
          </div>
        )}
      </div>
    );
  }
