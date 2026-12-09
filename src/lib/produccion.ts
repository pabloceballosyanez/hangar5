import fs from "fs";
import path from "path";
import os from "os";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "@prisma/client";
import { prisma } from "./prisma";

/**
 * Lectura segura de la base de PRODUCCIÓN en modo SOLO LECTURA.
 *
 * Cómo funciona:
 *   1. Descarga el archivo SQLite completo de producción desde
 *      `GET ${PRODUCCION_URL}/api/admin/backup` autenticándose vía
 *      `POST ${PRODUCCION_URL}/api/admin/login` con `PRODUCCION_ADMIN_PASSWORD`.
 *   2. Escribe atómicamente en un archivo temporal (`*.tmp` → `rename`) para
 *      que ningún lector vea un archivo a medio bajar.
 *   3. Conserva el archivo en caché corta (5 minutos por defecto) para no
 *      descargar 4+ MB en cada recarga del dashboard.
 *   4. Abre un PrismaClient APARTE usando `@prisma/adapter-better-sqlite3`
 *      con `{ readonly: true, fileMustExist: true }`. Cualquier intento de
 *      escritura falla a nivel SQLite/OS (`attempt to write a readonly database`).
 *
 * Variables de entorno (solo servidor, nunca NEXT_PUBLIC_*):
 *   - PRODUCCION_URL              ej. https://hangar5.onrender.com
 *   - PRODUCCION_ADMIN_PASSWORD   contraseña de admin de producción
 *   - PRODUCCION_DB_LOCAL_PATH    (opcional, solo pruebas locales con un backup .db)
 *   - PRODUCCION_CACHE_TTL_MS     (opcional, default 5 * 60 * 1000)
 *
 * Nunca se inventan datos: si falla la descarga y no hay un respaldo válido,
 * se devuelve un error estructurado para que el dashboard muestre un aviso claro.
 */

const DEFAULT_TTL_MS = 5 * 60 * 1000; // 5 minutos
const SNAPSHOT_PATH = path.join(os.tmpdir(), "hangar5-produccion-ro.db");
const SQLITE_MAGIC = "SQLite format 3\0";

export interface EstadoSnapshotProduccion {
  fuente: "remota" | "archivo-local";
  actualizadoAt: string; // ISO
  edadSegundos: number;
  desdeCache: boolean;
  tamanioBytes: number;
  avisoStale?: string;
}

export type ResultadoConexionProduccion =
  | {
      ok: true;
      prisma: PrismaClient;
      estado: EstadoSnapshotProduccion;
    }
  | {
      ok: false;
      codigo: "SIN_CONFIGURACION" | "AUTH_FALLIDA" | "DESCARGA_FALLIDA" | "ARCHIVO_INVALIDO";
      mensaje: string;
      detalle?: string;
    };

interface CacheProduccion {
  prisma: PrismaClient | null;
  dbPath: string | null;
  descargadoEnMs: number;
  tamanioBytes: number;
  fuente: "remota" | "archivo-local";
  descargaEnCurso: Promise<void> | null;
}

const globalForProd = globalThis as unknown as {
  __hangar5ProduccionCache?: CacheProduccion;
};

function obtenerCache(): CacheProduccion {
  if (!globalForProd.__hangar5ProduccionCache) {
    globalForProd.__hangar5ProduccionCache = {
      prisma: null,
      dbPath: null,
      descargadoEnMs: 0,
      tamanioBytes: 0,
      fuente: "remota",
      descargaEnCurso: null,
    };
  }
  return globalForProd.__hangar5ProduccionCache;
}

function ttlMs(): number {
  const raw = process.env.PRODUCCION_CACHE_TTL_MS;
  if (!raw) return DEFAULT_TTL_MS;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_TTL_MS;
}

function esArchivoSqliteValido(buf: Buffer): boolean {
  if (buf.length < 100) return false;
  return buf.subarray(0, 16).toString("utf8") === SQLITE_MAGIC;
}

function validarArchivoEnDisco(filePath: string): { valido: boolean; size: number } {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size < 100) return { valido: false, size: 0 };
    const fd = fs.openSync(filePath, "r");
    try {
      const header = Buffer.alloc(16);
      fs.readSync(fd, header, 0, 16, 0);
      return {
        valido: header.toString("utf8") === SQLITE_MAGIC,
        size: stat.size,
      };
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return { valido: false, size: 0 };
  }
}

async function cerrarCliente(cache: CacheProduccion): Promise<void> {
  if (cache.prisma) {
    const prev = cache.prisma;
    cache.prisma = null;
    cache.dbPath = null;
    try {
      await prev.$disconnect();
    } catch {
      // Ignorar errores al cerrar el cliente anterior
    }
  }
}

function crearClienteSoloLectura(dbPath: string): PrismaClient {
  const adapter = new PrismaBetterSqlite3({
    url: `file:${dbPath}`,
    readonly: true,
    fileMustExist: true,
  });
  return new PrismaClient({ adapter });
}

function extraerCookieAdmin(headers: Headers): string | null {
  // Node 20+ / undici expone getSetCookie(); hacemos fallback a get('set-cookie').
  const withGetSetCookie = headers as Headers & { getSetCookie?: () => string[] };
  const cookies =
    typeof withGetSetCookie.getSetCookie === "function"
      ? withGetSetCookie.getSetCookie()
      : (headers.get("set-cookie") ?? "").split(/,(?=[^;]+=)/);

  for (const raw of cookies) {
    const match = raw.match(/hangar5_admin_session=([^;]+)/);
    if (match && match[1]) {
      return `hangar5_admin_session=${match[1]}`;
    }
  }
  return null;
}

async function descargarSnapshotRemoto(baseUrl: string, password: string): Promise<{ size: number }> {
  const urlLimpia = baseUrl.replace(/\/+$/, "");

  // 1) Iniciar sesión en producción para obtener la cookie de admin
  const loginRes = await fetch(`${urlLimpia}/api/admin/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password }),
    redirect: "manual",
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });

  const cookieHeader = extraerCookieAdmin(loginRes.headers);
  if (!cookieHeader) {
    const err = new Error(
      `No se pudo autenticar en producción (HTTP ${loginRes.status}). Revisa PRODUCCION_ADMIN_PASSWORD.`
    );
    (err as Error & { codigo?: string }).codigo = "AUTH_FALLIDA";
    throw err;
  }

  // 2) Descargar el respaldo binario SQLite completo
  const backupRes = await fetch(`${urlLimpia}/api/admin/backup`, {
    method: "GET",
    headers: { Cookie: cookieHeader },
    redirect: "manual",
    cache: "no-store",
    signal: AbortSignal.timeout(45_000),
  });

  if (!backupRes.ok) {
    const err = new Error(
      `La descarga del respaldo de producción respondió HTTP ${backupRes.status}.`
    );
    (err as Error & { codigo?: string }).codigo =
      backupRes.status === 401 || backupRes.status === 403 ? "AUTH_FALLIDA" : "DESCARGA_FALLIDA";
    throw err;
  }

  const arrayBuf = await backupRes.arrayBuffer();
  const buffer = Buffer.from(arrayBuf);

  if (!esArchivoSqliteValido(buffer)) {
    const err = new Error("La respuesta de producción no es un archivo SQLite válido.");
    (err as Error & { codigo?: string }).codigo = "ARCHIVO_INVALIDO";
    throw err;
  }

  // 3) Escritura atómica: archivo temporal → rename
  const tmpPath = `${SNAPSHOT_PATH}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, buffer, { mode: 0o600 });
  try {
    fs.renameSync(tmpPath, SNAPSHOT_PATH);
  } catch (renameErr) {
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // ignorar
    }
    throw renameErr;
  }

  return { size: buffer.length };
}

/**
 * Obtiene un cliente Prisma conectado EN SOLO LECTURA a la copia más reciente
 * de la base de producción.
 *
 * - Si `forzarActualizacion` es true, ignora la caché de 5 min y vuelve a bajar.
 * - Si falla la descarga y NO hay copia previa válida, devuelve `{ ok: false, ... }`.
 * - Si falla la descarga pero existe una copia previa válida en `/tmp`, devuelve
 *   esa copia con `avisoStale` para que el usuario sepa que está viendo el último
 *   respaldo descargado y no datos inventados.
 */
export async function obtenerClienteProduccion(
  opciones: { forzarActualizacion?: boolean } = {}
): Promise<ResultadoConexionProduccion> {
  const cache = obtenerCache();
  const ahora = Date.now();

  /* ── Modo DIRECTO: el dashboard corre dentro del propio Hangar 5 ─────
     Cuando este código vive en producción no tiene ningún sentido
     descargarse la base a sí misma cada 5 minutos: gastaría red, disco y
     añadiría puntos de falla (login, descarga, archivo temporal) donde no
     hace falta ninguno.

     Se activa solo cuando NO hay PRODUCCION_URL configurada. El preview sí
     la tiene, así que ahí sigue leyendo la producción remota. */
  const urlRemota = process.env.PRODUCCION_URL?.trim();
  const rutaLocal = process.env.PRODUCCION_DB_LOCAL_PATH?.trim();
  if (!urlRemota && !rutaLocal) {
    if (!cache.prisma || cache.dbPath !== "directo" || opciones.forzarActualizacion) {
      cache.prisma = prisma;
      cache.dbPath = "directo";
      cache.descargadoEnMs = ahora;
      cache.tamanioBytes = 0;
      cache.fuente = "archivo-local";
    }
    return {
      ok: true,
      prisma: cache.prisma,
      estado: {
        fuente: "archivo-local",
        actualizadoAt: new Date(cache.descargadoEnMs).toISOString(),
        edadSegundos: 0,
        desdeCache: true,
        tamanioBytes: 0,
        avisoStale: "Lectura directa: el dashboard corre en el mismo servidor que los datos.",
      },
    };
  }

  // Modo opcional para pruebas locales contra un archivo .db de respaldo
  // (nunca se usa si no está explícitamente configurado en entorno).
  const localPath = rutaLocal;
  if (localPath) {
    const check = validarArchivoEnDisco(localPath);
    if (!check.valido) {
      return {
        ok: false,
        codigo: "ARCHIVO_INVALIDO",
        mensaje: "El respaldo local configurado en PRODUCCION_DB_LOCAL_PATH no existe o no es un SQLite válido.",
        detalle: localPath,
      };
    }

    const stat = fs.statSync(localPath);
    if (!cache.prisma || cache.dbPath !== localPath || opciones.forzarActualizacion) {
      await cerrarCliente(cache);
      cache.prisma = crearClienteSoloLectura(localPath);
      cache.dbPath = localPath;
      cache.descargadoEnMs = stat.mtimeMs;
      cache.tamanioBytes = check.size;
      cache.fuente = "archivo-local";
    }

    return {
      ok: true,
      prisma: cache.prisma,
      estado: {
        fuente: "archivo-local",
        actualizadoAt: new Date(cache.descargadoEnMs).toISOString(),
        edadSegundos: Math.max(0, Math.round((ahora - cache.descargadoEnMs) / 1000)),
        desdeCache: !opciones.forzarActualizacion,
        tamanioBytes: cache.tamanioBytes,
      },
    };
  }

  const prodUrl = process.env.PRODUCCION_URL?.trim();
  const prodPassword = process.env.PRODUCCION_ADMIN_PASSWORD?.trim();

  if (!prodUrl || !prodPassword) {
    return {
      ok: false,
      codigo: "SIN_CONFIGURACION",
      mensaje:
        "Faltan las credenciales de lectura de producción (PRODUCCION_URL y PRODUCCION_ADMIN_PASSWORD en variables de entorno).",
    };
  }

  const vigente =
    !opciones.forzarActualizacion &&
    cache.descargadoEnMs > 0 &&
    ahora - cache.descargadoEnMs < ttlMs();

  if (vigente && cache.prisma && cache.dbPath === SNAPSHOT_PATH) {
    return {
      ok: true,
      prisma: cache.prisma,
      estado: {
        fuente: "remota",
        actualizadoAt: new Date(cache.descargadoEnMs).toISOString(),
        edadSegundos: Math.max(0, Math.round((ahora - cache.descargadoEnMs) / 1000)),
        desdeCache: true,
        tamanioBytes: cache.tamanioBytes,
      },
    };
  }

  // Si el proceso se reinició pero el archivo sigue reciente en /tmp, reutilizarlo dentro del TTL
  if (!opciones.forzarActualizacion && cache.descargadoEnMs === 0) {
    const checkDisco = validarArchivoEnDisco(SNAPSHOT_PATH);
    if (checkDisco.valido) {
      const mtimeMs = fs.statSync(SNAPSHOT_PATH).mtimeMs;
      if (ahora - mtimeMs < ttlMs()) {
        await cerrarCliente(cache);
        cache.prisma = crearClienteSoloLectura(SNAPSHOT_PATH);
        cache.dbPath = SNAPSHOT_PATH;
        cache.descargadoEnMs = mtimeMs;
        cache.tamanioBytes = checkDisco.size;
        cache.fuente = "remota";
        return {
          ok: true,
          prisma: cache.prisma,
          estado: {
            fuente: "remota",
            actualizadoAt: new Date(mtimeMs).toISOString(),
            edadSegundos: Math.max(0, Math.round((ahora - mtimeMs) / 1000)),
            desdeCache: true,
            tamanioBytes: checkDisco.size,
          },
        };
      }
    }
  }

  // Evitar descargas duplicadas concurrentes
  try {
    if (!cache.descargaEnCurso) {
      cache.descargaEnCurso = (async () => {
        const { size } = await descargarSnapshotRemoto(prodUrl, prodPassword);
        await cerrarCliente(cache);
        cache.prisma = crearClienteSoloLectura(SNAPSHOT_PATH);
        cache.dbPath = SNAPSHOT_PATH;
        cache.descargadoEnMs = Date.now();
        cache.tamanioBytes = size;
        cache.fuente = "remota";
      })().finally(() => {
        cache.descargaEnCurso = null;
      });
    }

    await cache.descargaEnCurso;

    if (!cache.prisma) {
      return {
        ok: false,
        codigo: "DESCARGA_FALLIDA",
        mensaje: "No se pudo abrir el respaldo descargado de producción.",
      };
    }

    return {
      ok: true,
      prisma: cache.prisma,
      estado: {
        fuente: "remota",
        actualizadoAt: new Date(cache.descargadoEnMs).toISOString(),
        edadSegundos: 0,
        desdeCache: false,
        tamanioBytes: cache.tamanioBytes,
      },
    };
  } catch (err) {
    const mensajeError = err instanceof Error ? err.message : "Error desconocido al descargar respaldo.";
    const codigo =
      (err as Error & { codigo?: "AUTH_FALLIDA" | "DESCARGA_FALLIDA" | "ARCHIVO_INVALIDO" }).codigo ??
      "DESCARGA_FALLIDA";

    // Si hay una copia previa válida en disco y no fue fallo de autenticación,
    // permitir consulta con aviso explícito de que la copia no se pudo refrescar.
    const checkPrevio = validarArchivoEnDisco(SNAPSHOT_PATH);
    if (checkPrevio.valido && codigo !== "AUTH_FALLIDA") {
      const mtimeMs = fs.statSync(SNAPSHOT_PATH).mtimeMs;
      if (!cache.prisma || cache.dbPath !== SNAPSHOT_PATH) {
        await cerrarCliente(cache);
        cache.prisma = crearClienteSoloLectura(SNAPSHOT_PATH);
        cache.dbPath = SNAPSHOT_PATH;
        cache.descargadoEnMs = mtimeMs;
        cache.tamanioBytes = checkPrevio.size;
      }
      return {
        ok: true,
        prisma: cache.prisma,
        estado: {
          fuente: "remota",
          actualizadoAt: new Date(cache.descargadoEnMs).toISOString(),
          edadSegundos: Math.max(0, Math.round((Date.now() - cache.descargadoEnMs) / 1000)),
          desdeCache: true,
          tamanioBytes: cache.tamanioBytes,
          avisoStale: `No se pudo actualizar desde producción (${mensajeError}). Se muestra el último respaldo descargado.`,
        },
      };
    }

    return {
      ok: false,
      codigo,
      mensaje: "No se pudieron obtener los datos en vivo de producción.",
      detalle: mensajeError,
    };
  }
}

/**
 * Invalida la caché en memoria para forzar una descarga fresca en la siguiente lectura.
 */
export async function invalidarCacheProduccion(): Promise<void> {
  const cache = obtenerCache();
  cache.descargadoEnMs = 0;
  await cerrarCliente(cache);
}
