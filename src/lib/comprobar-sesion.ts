'use client';

/**
 * Comprobar la sesión sin sacar a nadie por un hipo de red.
 *
 * ── El bug que esto arregla ─────────────────────────────────────────
 * Tres pantallas del mesero hacían:
 *
 *   fetch('/api/auth/login').then(r => { if (!r.ok) router.replace('/login') })
 *
 * Un solo fallo de red (Render despertando, wifi del Hangar, un timeout)
 * mandaba al login AUNQUE la sesión estuviera perfecta. Pablo lo describió
 * exacto: "la primera vez como que carga algo y luego vuelve al inicio,
 * pero después de volver a ingresar sí lo logra".
 *
 * Y si el fallo se repetía, entraba y salía en bucle.
 *
 * ── Qué hace distinto ───────────────────────────────────────────────
 *   1. Reintenta antes de rendirse (3 veces, con pausa creciente).
 *   2. Distingue "no hay sesión" (401) de "no pude preguntar" (error de
 *      red). Solo manda al login cuando el servidor DICE que no hay
 *      sesión, no cuando no se pudo llegar a él.
 *   3. Si tras los reintentos sigue sin poder preguntar, NO saca a nadie:
 *      deja la pantalla como está. Es mejor una pantalla sin el nombre del
 *      rol que un mesero en plena toma de pedido expulsado al login.
 */

export interface SesionStaff {
  id?: string;
  name?: string;
  role?: string;
}

export type ResultadoSesion =
  | { estado: 'con-sesion'; staff: SesionStaff }
  | { estado: 'sin-sesion' }
  | { estado: 'sin-respuesta' };

/** Una sola consulta, sin reintentos. */
async function consultarUnaVez(): Promise<ResultadoSesion> {
  const res = await fetch('/api/auth/login', { cache: 'no-store' });

  /* 401/403 = el servidor respondió y dijo "no hay sesión". Eso sí es
     motivo para ir al login. */
  if (res.status === 401 || res.status === 403) {
    return { estado: 'sin-sesion' };
  }

  if (!res.ok) {
    /* 5xx, 502 de Render despertando, etc. No sabemos nada: tratarlo como
       "no pude preguntar" y no expulsar. */
    throw new Error(`HTTP ${res.status}`);
  }

  const data = (await res.json()) as { staff?: SesionStaff };
  if (!data?.staff) return { estado: 'sin-sesion' };
  return { estado: 'con-sesion', staff: data.staff };
}

/**
 * Consulta la sesión con reintentos.
 * Devuelve `sin-respuesta` si no se pudo hablar con el servidor.
 */
export async function comprobarSesion(intentos = 3): Promise<ResultadoSesion> {
  let ultimoError: unknown = null;

  for (let i = 0; i < intentos; i++) {
    try {
      return await consultarUnaVez();
    } catch (e) {
      ultimoError = e;
      /* Pausa creciente: 400 ms, 800 ms, 1600 ms. Con Render despertando,
         la segunda casi siempre ya entra. */
      if (i < intentos - 1) {
        await new Promise((r) => setTimeout(r, 400 * Math.pow(2, i)));
      }
    }
  }

  console.warn('[sesion] No se pudo comprobar la sesión:', ultimoError);
  return { estado: 'sin-respuesta' };
}
