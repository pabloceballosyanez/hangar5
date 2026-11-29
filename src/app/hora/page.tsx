'use client';

import { useEffect, useState } from 'react';

/**
 * Diagnóstico del reloj del dispositivo.
 *
 * Se abre desde el navegador de la tablet o el teléfono que está fallando.
 * Compara la hora del servidor con la del propio aparato: si no coinciden,
 * ahí está la causa de que la sesión se caiga sola y regrese al login.
 */
export default function HoraPage() {
  const [datos, setDatos] = useState<{ servidorUTC: string; servidorMexico: string; epochMs: number } | null>(null);
  const [localMs, setLocalMs] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const cuandoRespondio = Date.now();
    fetch('/api/hora', { cache: 'no-store' })
      .then(r => r.json())
      .then(d => {
        setDatos(d);
        /* La hora local en el momento de la respuesta, no al cargar la
           página: así la comparación no arrastra segundos de diferencia. */
        setLocalMs(cuandoRespondio);
      })
      .catch(() => setError('No se pudo consultar la hora del servidor.'));
  }, []);

  const diferencia = datos && localMs != null ? Math.round((localMs - datos.epochMs) / 1000) : null;
  const grave = diferencia != null && Math.abs(diferencia) > 120;

  return (
    <main className="min-h-screen bg-[#FAF7F2] px-4 py-10">
      <div className="max-w-md mx-auto bg-[#FFFEFB] border border-[#E7DED2] rounded-xl p-6">
        <p className="text-[11px] tracking-[0.18em] uppercase text-[#706964] mb-1">Hangar 5</p>
        <h1 className="text-xl font-semibold text-[#1C1917] mb-1">Reloj de este aparato</h1>
        <p className="text-xs text-[#57534E] mb-6">
          Si la fecha y hora no coinciden con el servidor, la sesión se cae
          sola y regresa al login.
        </p>

        {error && <p className="text-sm text-[#9A5B2C]">{error}</p>}

        {!datos && !error && <p className="text-sm text-[#57534E]">Consultando…</p>}

        {datos && (
          <div className="space-y-4">
            <div className="bg-[#F4EFE6] rounded-lg p-3">
              <p className="text-[10px] uppercase tracking-wider text-[#706964] mb-0.5">Hora del servidor</p>
              <p className="text-sm text-[#1C1917]">{datos.servidorMexico}</p>
            </div>

            <div className="bg-[#F4EFE6] rounded-lg p-3">
              <p className="text-[10px] uppercase tracking-wider text-[#706964] mb-0.5">Hora de este aparato</p>
              <p className="text-sm text-[#1C1917]">
                {localMs != null
                  ? new Intl.DateTimeFormat('es-MX', {
                      dateStyle: 'full',
                      timeStyle: 'long',
                      timeZone: 'America/Mexico_City',
                    }).format(new Date(localMs))
                  : '—'}
              </p>
            </div>

            <div
              className={`rounded-lg p-3 border-l-4 ${
                grave ? 'bg-[#FBEDE4] border-[#9A5B2C]' : 'bg-[#EEF3EF] border-[#3A5A44]'
              }`}
            >
              <p className="text-[10px] uppercase tracking-wider text-[#706964] mb-0.5">Diferencia</p>
              <p className={`text-sm font-semibold ${grave ? 'text-[#9A5B2C]' : 'text-[#3A5A44]'}`}>
                {diferencia == null
                  ? '—'
                  : diferencia === 0
                    ? 'Exacta'
                    : `${Math.abs(diferencia)} segundos ${diferencia > 0 ? 'adelantado' : 'atrasado'}`}
              </p>
              {grave && (
                <p className="text-xs text-[#9A5B2C] mt-2">
                  Este aparato está desfasado. Entra en Ajustes → Fecha y hora
                  y activa «Ajustar automáticamente». Después la sesión dejará
                  de caerse.
                </p>
              )}
            </div>

            <p className="text-[11px] text-[#706964] pt-2 border-t border-[#E7DED2]">
              Manda esta pantalla a Pablo si el problema sigue.
            </p>
          </div>
        )}
      </div>
    </main>
  );
}
