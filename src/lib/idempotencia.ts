import crypto from "crypto";

/**
 * Protección contra doble clic y reintentos de red en endpoints que escriben dinero.
 *
 * Cómo funciona:
 *  - Si el cliente manda una `idempotencyKey` (o `key` / header `Idempotency-Key`),
 *    se usa tal cual acotada al endpoint y customerId.
 *  - Si no la manda, se deriva un hash determinístico del payload normalizado
 *    (endpoint + customerId + monto/item + método + notas) válido durante una
 *    ventana corta (por defecto 30 s) — suficiente para absorber doble clic o
 *    reintento automático sin bloquear dos operaciones legítimas hechas después.
 *
 * Además guarda la Promesa en vuelo (`enVuelo`) para que dos peticiones que
 * lleguen en el mismo milisegundo (Promise.all / doble toque simultáneo) compartan
 * la misma ejecución y devuelvan exactamente la misma respuesta sin crear dos
 * registros en base de datos.
 */

export type RespuestaIdempotente = {
  status: number;
  body: unknown;
};

type EntradaCache = {
  expiraEn: number;
  respuesta?: RespuestaIdempotente;
  enVuelo?: Promise<RespuestaIdempotente>;
};

const globalStore = globalThis as unknown as {
  __h5Idempotencia?: Map<string, EntradaCache>;
};

const cache: Map<string, EntradaCache> =
  globalStore.__h5Idempotencia ?? (globalStore.__h5Idempotencia = new Map());

const TTL_EXPLICITA_MS = 10 * 60 * 1000; // 10 minutos cuando el cliente envía key explícita
const TTL_HUELLA_MS = 30 * 1000; // 30 segundos para huella determinística (doble clic / red lenta)

function limpiarVencidas(ahora: number) {
  if (cache.size < 200) return;
  for (const [k, v] of cache.entries()) {
    if (!v.enVuelo && v.expiraEn <= ahora) {
      cache.delete(k);
    }
  }
}

/** Calcula una clave determinística estable a partir de un objeto JSON. */
export function construirClaveIdempotencia(
  alcance: string,
  claveExplicita: string | null | undefined,
  payloadDeterministico: Record<string, unknown>
): { clave: string; ttlMs: number; esExplicita: boolean } {
  const limpia = claveExplicita?.trim();
  if (limpia) {
    return {
      clave: `${alcance}:key:${limpia}`,
      ttlMs: TTL_EXPLICITA_MS,
      esExplicita: true,
    };
  }
  const ordenado = Object.keys(payloadDeterministico)
    .sort()
    .reduce<Record<string, unknown>>((acc, k) => {
      acc[k] = payloadDeterministico[k];
      return acc;
    }, {});
  const hash = crypto
    .createHash("sha256")
    .update(JSON.stringify(ordenado))
    .digest("hex")
    .slice(0, 32);
  return {
    clave: `${alcance}:hash:${hash}`,
    ttlMs: TTL_HUELLA_MS,
    esExplicita: false,
  };
}

/**
 * Ejecuta `trabajo` una sola vez para `clave` dentro de su TTL.
 * Si llega una segunda petición idéntica (simultánea o dentro del TTL),
 * devuelve la misma respuesta sin volver a ejecutar `trabajo`.
 *
 * Solo cachea respuestas exitosas (status < 400): si falló por validación
 * (ej. faltó confirmarExcedente o PIN incorrecto), el reintento con el dato
 * corregido o reenviado vuelve a ejecutarse normalmente.
 */
export async function ejecutarConIdempotencia(
  clave: string,
  ttlMs: number,
  trabajo: () => Promise<RespuestaIdempotente>
): Promise<{ respuesta: RespuestaIdempotente; repetida: boolean }> {
  const ahora = Date.now();
  limpiarVencidas(ahora);

  const existente = cache.get(clave);
  if (existente) {
    if (existente.enVuelo) {
      const res = await existente.enVuelo;
      return { respuesta: res, repetida: true };
    }
    if (existente.respuesta && existente.expiraEn > ahora) {
      return { respuesta: existente.respuesta, repetida: true };
    }
    cache.delete(clave);
  }

  const promesa = trabajo();
  cache.set(clave, { expiraEn: ahora + ttlMs, enVuelo: promesa });

  try {
    const res = await promesa;
    if (res.status >= 200 && res.status < 400) {
      cache.set(clave, { expiraEn: Date.now() + ttlMs, respuesta: res });
    } else {
      cache.delete(clave);
    }
    return { respuesta: res, repetida: false };
  } catch (err) {
    cache.delete(clave);
    throw err;
  }
}

/** Solo para pruebas automatizadas. */
export function limpiarCacheIdempotencia() {
  cache.clear();
}
