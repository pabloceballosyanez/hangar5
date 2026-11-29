/**
 * Horarios, días de apertura y validación de recogida en hora de México.
 *
 * ── Regla de zona horaria ────────────────────────────────────────────
 * Render corre en UTC. Nunca usar `new Date().getHours()` pelado en el
 * servidor: a las 19:00 en El Peñón (UTC-6) ya sería el día siguiente.
 * Todo cálculo de día de la semana, fecha YYYY-MM-DD y minutos del día
 * pasa por `Intl.DateTimeFormat(..., { timeZone: 'America/Mexico_City' })`.
 *
 * ── Borde del cierre (confirmado por Pablo) ──────────────────────────
 * Último minuto para recibir un pedido = `horaCierreMin - prepMinutos`:
 *   · Café del Despegue: 12:30 − 5 min  = 12:25
 *   · Cocina:            20:00 − 20 min = 19:40
 * Si el cliente elige una hora que no cumple el mínimo de preparación o
 * queda fuera del horario, NO se redondea en silencio: se bloquea y se
 * devuelve `sugeridaHHMM` para que pueda ajustarla con 1 toque.
 */

export const TZ_MEXICO = "America/Mexico_City";

const DIAS_ES = [
  "domingo",
  "lunes",
  "martes",
  "miércoles",
  "jueves",
  "viernes",
  "sábado",
] as const;

const DIAS_CORTOS_ES = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"] as const;

export interface UbicacionHorario {
  id: string;
  clave: string;
  nombre: string;
  diasApertura: string;
  horaAperturaMin: number;
  horaCierreMin: number;
  prepMinutos: number;
  pedidosOnlinePausados: boolean;
  pausaMotivo: string | null;
  pausadoHasta: Date | string | null;
  pausadoElDia: string | null;
}

export interface AhoraMexico {
  year: number;
  month: number;
  day: number;
  ymd: string;          // "YYYY-MM-DD"
  weekday: number;      // 0 (dom) .. 6 (sáb)
  minutosDelDia: number; // 0 .. 1439
  hhmm: string;         // "HH:MM"
}

export type MotivoEstadoUbicacion =
  | "ABIERTO"
  | "PAUSADO"
  | "CERRADO_DIA"
  | "CERRADO_HORARIO"
  | "CERRADO_ULTIMO_MINUTO";

export interface EstadoUbicacionOnline {
  abierto: boolean;
  motivo: MotivoEstadoUbicacion;
  etiquetaCorta: string;
  mensaje: string;
  proximoAviso: string;
  horarioTexto: string;
  diasTexto: string;
  diasApertura: number[];
  horaAperturaMin: number;
  horaCierreMin: number;
  ultimoPedidoMin: number;
  prepMinutos: number;
  minRecogidaHHMM: string | null;
  maxRecogidaHHMM: string | null;
  estimadaAhoraHHMM: string | null;
  pausaMotivo: string | null;
  ultimosMinutos: boolean; // faltan <= 15 min para el último pedido
  hoyYmd: string;
  ahoraHHMM: string;
}

export type ResultadoHoraRecogida =
  | {
      ok: true;
      recogidaTipo: "AHORA" | "PROGRAMADA";
      recogidaAt: Date;
      horaHHMM: string;
      etiqueta: string;
    }
  | {
      ok: false;
      code: "UBICACION_CERRADA" | "HORA_FORMATO" | "HORA_PASADA" | "HORA_MUY_PRONTO" | "HORA_FUERA_HORARIO";
      mensaje: string;
      sugeridaHHMM?: string;
    };

/** Convierte minutos del día (0..1439) a "HH:MM" de 24 h. */
export function minutosAHHMM(min: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(min)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** Formato amigable: "9:00" o "12:30" (sin cero inicial para texto corrido). */
export function minutosAHoraCorta(min: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(min)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${h}:${String(m).padStart(2, "0")}`;
}

/** Parsea "HH:MM" a minutos del día, o null si el formato es inválido. */
export function parseHHMM(valor: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(valor.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isInteger(h) || !Number.isInteger(min) || h < 0 || h > 23 || min < 0 || min > 59) {
    return null;
  }
  return h * 60 + min;
}

/** Parsea "0,6" o "0,1,2,3,4,5,6" en lista deduplicada y ordenada de días [0..6]. */
export function parseDiasApertura(diasStr: string | null | undefined): number[] {
  if (!diasStr) return [0, 1, 2, 3, 4, 5, 6];
  const set = new Set<number>();
  for (const part of diasStr.split(",")) {
    const n = Number(part.trim());
    if (Number.isInteger(n) && n >= 0 && n <= 6) set.add(n);
  }
  return set.size > 0 ? Array.from(set).sort((a, b) => a - b) : [0, 1, 2, 3, 4, 5, 6];
}

/** Etiqueta legible de los días de apertura ("Todos los días", "Sáb y Dom", etc.). */
export function formatearDiasApertura(dias: number[]): string {
  if (dias.length === 7) return "Todos los días";
  if (dias.length === 2 && dias.includes(0) && dias.includes(6)) return "Sáb y Dom";
  return dias.map((d) => DIAS_CORTOS_ES[d]).join(", ");
}

/** Obtiene fecha, hora y día de la semana actuales en America/Mexico_City. */
export function obtenerAhoraMexico(ahora: Date = new Date()): AhoraMexico {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: TZ_MEXICO,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
    hour12: false,
  });

  const parts = fmt.formatToParts(ahora);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";

  const year = Number(get("year"));
  const month = Number(get("month"));
  const day = Number(get("day"));
  let hour = Number(get("hour"));
  if (hour === 24) hour = 0;
  const minute = Number(get("minute"));

  const wdStr = get("weekday");
  const wdMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  const weekday = wdMap[wdStr] ?? 0;

  const ymd = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const minutosDelDia = hour * 60 + minute;

  return {
    year,
    month,
    day,
    ymd,
    weekday,
    minutosDelDia,
    hhmm: minutosAHHMM(minutosDelDia),
  };
}

/**
 * Construye un Date UTC exacto para una fecha YYYY-MM-DD y minutos del día en
 * America/Mexico_City (UTC-6 permanente desde 2022, sin horario de verano).
 */
export function fechaMexicoADate(ymd: string, minutosDelDia: number): Date {
  const hhmm = minutosAHHMM(minutosDelDia);
  return new Date(`${ymd}T${hhmm}:00-06:00`);
}

/** Formatea una fecha UTC a "HH:MM" en America/Mexico_City. */
export function formatearHoraMexico(fecha: Date | string | null | undefined): string | null {
  if (!fecha) return null;
  const d = typeof fecha === "string" ? new Date(fecha) : fecha;
  if (Number.isNaN(d.getTime())) return null;
  const info = obtenerAhoraMexico(d);
  return info.hhmm;
}

/** Calcula el texto exacto de la próxima apertura (nunca dice "mañana" si abre el sábado). */
export function textoProximaApertura(
  dias: number[],
  horaAperturaMin: number,
  ahoraMx: AhoraMexico,
  antesDeAbrirHoy: boolean
): string {
  const horaStr = minutosAHoraCorta(horaAperturaMin);

  if (antesDeAbrirHoy && dias.includes(ahoraMx.weekday)) {
    return `Abrimos hoy a las ${horaStr}`;
  }

  for (let offset = 1; offset <= 7; offset++) {
    const cand = (ahoraMx.weekday + offset) % 7;
    if (dias.includes(cand)) {
      if (offset === 1) {
        return `Abrimos mañana ${DIAS_ES[cand]} a las ${horaStr}`;
      }
      return `Abrimos el ${DIAS_ES[cand]} a las ${horaStr}`;
    }
  }

  return `Horario habitual desde las ${horaStr}`;
}

/** Evalúa si la pausa manual sigue vigente hoy. */
export function pausaVigente(ubicacion: UbicacionHorario, ahora: Date, hoyYmd: string): boolean {
  if (!ubicacion.pedidosOnlinePausados) return false;
  // Si la pausa se prendió otro día, se limpia automáticamente al día siguiente
  if (ubicacion.pausadoElDia && ubicacion.pausadoElDia !== hoyYmd) return false;
  // Si tiene fecha límite y ya venció, ya no está pausada
  if (ubicacion.pausadoHasta) {
    const hasta = typeof ubicacion.pausadoHasta === "string"
      ? new Date(ubicacion.pausadoHasta)
      : ubicacion.pausadoHasta;
    if (!Number.isNaN(hasta.getTime()) && hasta.getTime() <= ahora.getTime()) {
      return false;
    }
  }
  return true;
}

/**
 * ── Interruptor de pruebas ─────────────────────────────────────────
 * Con PEDIR_SIN_HORARIO=1 las dos ubicaciones quedan siempre abiertas y
 * la hora de recogida no se valida contra el horario. Sirve para probar
 * el flujo cualquier día y a cualquier hora, sin esperar al sábado.
 *
 * Solo en el preview. En producción la variable no existe y todo
 * funciona con horario normal. La lógica de horarios NO se borra: queda
 * intacta debajo, lista para volver a usarse.
 */
function sinHorario(): boolean {
  return process.env.PEDIR_SIN_HORARIO === "1";
}

/**
 * Estado completo de una ubicación para pedidos en línea (`/pedir`).
 * Acepta opcionalmente `ahora` para pruebas deterministas y simulador.
 */
export function estadoUbicacionOnline(
  ubicacion: UbicacionHorario,
  ahora: Date = new Date()
): EstadoUbicacionOnline {
  const mx = obtenerAhoraMexico(ahora);
  const dias = parseDiasApertura(ubicacion.diasApertura);
  const abre = ubicacion.horaAperturaMin;
  const cierra = ubicacion.horaCierreMin;
  const prep = Math.max(1, ubicacion.prepMinutos || 10);
  const ultimoPedidoMin = Math.max(abre, cierra - prep);

  const horarioTexto = `${minutosAHoraCorta(abre)} – ${minutosAHoraCorta(cierra)}`;
  const diasTexto = formatearDiasApertura(dias);
  const nombreCorto = ubicacion.clave === "cafe" ? "Café «El Despegue»" : "Cocina";

  /* Modo pruebas: siempre abierto, sin importar el día ni la hora. */
  if (sinHorario()) {
    return {
      abierto: true,
      motivo: "ABIERTO",
      etiquetaCorta: "Abierto · modo pruebas",
      mensaje: `${nombreCorto} está abierto (modo pruebas: sin horario).`,
      proximoAviso: "",
      horarioTexto,
      diasTexto,
      diasApertura: dias,
      horaAperturaMin: abre,
      horaCierreMin: cierra,
      ultimoPedidoMin: ultimoPedidoMin,
      prepMinutos: prep,
        minRecogidaHHMM: null,
        maxRecogidaHHMM: "23:59",
        estimadaAhoraHHMM: minutosAHHMM(Math.min(mx.minutosDelDia + prep, 1439)),
        pausaMotivo: null,
        ultimosMinutos: false,
        hoyYmd: mx.ymd,
        ahoraHHMM: minutosAHHMM(mx.minutosDelDia),
    };
  }

  const abreHoy = dias.includes(mx.weekday);

  // 1. Hoy no abre por día de la semana (ej. martes en El Despegue)
  if (!abreHoy) {
    const proximoAviso = textoProximaApertura(dias, abre, mx, false);
    return {
      abierto: false,
      motivo: "CERRADO_DIA",
      etiquetaCorta: `Cerrado · ${diasTexto}`,
      mensaje: `${nombreCorto} solo abre ${diasTexto.toLowerCase()} de ${horarioTexto} (hora centro). ${proximoAviso}.`,
      proximoAviso,
      horarioTexto,
      diasTexto,
      diasApertura: dias,
      horaAperturaMin: abre,
      horaCierreMin: cierra,
      ultimoPedidoMin,
      prepMinutos: prep,
      minRecogidaHHMM: null,
      maxRecogidaHHMM: null,
      estimadaAhoraHHMM: null,
      pausaMotivo: null,
      ultimosMinutos: false,
      hoyYmd: mx.ymd,
      ahoraHHMM: mx.hhmm,
    };
  }

  // 2. Hoy sí abre, pero todavía no es hora de apertura
  if (mx.minutosDelDia < abre) {
    const proximoAviso = textoProximaApertura(dias, abre, mx, true);
    return {
      abierto: false,
      motivo: "CERRADO_HORARIO",
      etiquetaCorta: `Abre hoy ${minutosAHoraCorta(abre)}`,
      mensaje: `${nombreCorto} todavía no abre. Recibe pedidos de ${horarioTexto} (hora centro). ${proximoAviso}.`,
      proximoAviso,
      horarioTexto,
      diasTexto,
      diasApertura: dias,
      horaAperturaMin: abre,
      horaCierreMin: cierra,
      ultimoPedidoMin,
      prepMinutos: prep,
      minRecogidaHHMM: null,
      maxRecogidaHHMM: null,
      estimadaAhoraHHMM: null,
      pausaMotivo: null,
      ultimosMinutos: false,
      hoyYmd: mx.ymd,
      ahoraHHMM: mx.hhmm,
    };
  }

  // 3. Ya cerró por horario
  if (mx.minutosDelDia >= cierra) {
    const proximoAviso = textoProximaApertura(dias, abre, mx, false);
    return {
      abierto: false,
      motivo: "CERRADO_HORARIO",
      etiquetaCorta: "Cerrado",
      mensaje: `${nombreCorto} cerró pedidos a las ${minutosAHoraCorta(cierra)} (hora centro). ${proximoAviso}.`,
      proximoAviso,
      horarioTexto,
      diasTexto,
      diasApertura: dias,
      horaAperturaMin: abre,
      horaCierreMin: cierra,
      ultimoPedidoMin,
      prepMinutos: prep,
      minRecogidaHHMM: null,
      maxRecogidaHHMM: null,
      estimadaAhoraHHMM: null,
      pausaMotivo: null,
      ultimosMinutos: false,
      hoyYmd: mx.ymd,
      ahoraHHMM: mx.hhmm,
    };
  }

  // 4. Borde del cierre: ya pasó `cierre - prepMinutos` (ej. 12:26 en café o 19:41 en cocina)
  if (mx.minutosDelDia > ultimoPedidoMin) {
    const proximoAviso = textoProximaApertura(dias, abre, mx, false);
    return {
      abierto: false,
      motivo: "CERRADO_ULTIMO_MINUTO",
      etiquetaCorta: "Cerrando",
      mensaje: `${nombreCorto} deja de recibir pedidos en línea ${prep} min antes de cerrar (${minutosAHoraCorta(ultimoPedidoMin)}, cierre a las ${minutosAHoraCorta(cierra)}). ${proximoAviso}.`,
      proximoAviso,
      horarioTexto,
      diasTexto,
      diasApertura: dias,
      horaAperturaMin: abre,
      horaCierreMin: cierra,
      ultimoPedidoMin,
      prepMinutos: prep,
      minRecogidaHHMM: null,
      maxRecogidaHHMM: null,
      estimadaAhoraHHMM: null,
      pausaMotivo: null,
      ultimosMinutos: false,
      hoyYmd: mx.ymd,
      ahoraHHMM: mx.hhmm,
    };
  }

  // 5. Pausa manual dentro del horario hábil
  if (pausaVigente(ubicacion, ahora, mx.ymd)) {
    const motivoDetalle = ubicacion.pausaMotivo?.trim()
      ? ` Motivo: ${ubicacion.pausaMotivo.trim()}.`
      : "";
    return {
      abierto: false,
      motivo: "PAUSADO",
      etiquetaCorta: "Pausado",
      mensaje: `${nombreCorto} pausó pedidos en línea temporalmente.${motivoDetalle} Intenta de nuevo en unos minutos.`,
      proximoAviso: "Pausado temporalmente",
      horarioTexto,
      diasTexto,
      diasApertura: dias,
      horaAperturaMin: abre,
      horaCierreMin: cierra,
      ultimoPedidoMin,
      prepMinutos: prep,
      minRecogidaHHMM: null,
      maxRecogidaHHMM: null,
      estimadaAhoraHHMM: null,
      pausaMotivo: ubicacion.pausaMotivo ?? null,
      ultimosMinutos: false,
      hoyYmd: mx.ymd,
      ahoraHHMM: mx.hhmm,
    };
  }

  // 6. Abierto y recibiendo pedidos
  const minRecogida = Math.max(abre + prep, mx.minutosDelDia + prep);
  const minRecogidaHHMM = minutosAHHMM(Math.min(minRecogida, cierra));
  const maxRecogidaHHMM = minutosAHHMM(cierra);
  const faltanParaUltimo = ultimoPedidoMin - mx.minutosDelDia;

  return {
    abierto: true,
    motivo: "ABIERTO",
    etiquetaCorta: "Abierto",
    mensaje: `Abierto hasta las ${minutosAHoraCorta(cierra)} (último pedido ${minutosAHoraCorta(ultimoPedidoMin)}).`,
    proximoAviso: `Recoger desde ${minRecogidaHHMM}`,
    horarioTexto,
    diasTexto,
    diasApertura: dias,
    horaAperturaMin: abre,
    horaCierreMin: cierra,
    ultimoPedidoMin,
    prepMinutos: prep,
    minRecogidaHHMM,
    maxRecogidaHHMM,
    estimadaAhoraHHMM: minRecogidaHHMM,
    pausaMotivo: null,
    ultimosMinutos: faltanParaUltimo <= 15,
    hoyYmd: mx.ymd,
    ahoraHHMM: mx.hhmm,
  };
}

/**
 * Valida la hora de recogida elegida por el cliente ("AHORA" o "PROGRAMADA" con HH:MM).
 * Regla de Pablo: NO redondear en silencio si la hora no alcanza; bloquear y
 * devolver `sugeridaHHMM` para que el cliente elija con 1 toque.
 */
export function validarHoraRecogida(
  ubicacion: UbicacionHorario,
  tipo: "AHORA" | "PROGRAMADA",
  horaHHMM: string | null | undefined,
  ahora: Date = new Date()
): ResultadoHoraRecogida {
  const estado = estadoUbicacionOnline(ubicacion, ahora);
  if (!estado.abierto) {
    return {
      ok: false,
      code: "UBICACION_CERRADA",
      mensaje: estado.mensaje,
    };
  }

  /* Modo pruebas: sin horario, cualquier hora sirve (hasta 23:59). */
  if (sinHorario()) {
    const mxP = obtenerAhoraMexico(ahora);
    if (tipo === "PROGRAMADA" && horaHHMM) {
      const min = parseHHMM(horaHHMM);
      if (min === null) {
        return { ok: false, code: "HORA_FORMATO", mensaje: "Escribe la hora como HH:MM." };
      }
      return {
        ok: true,
        recogidaTipo: "PROGRAMADA",
        recogidaAt: fechaMexicoADate(mxP.ymd, min),
        horaHHMM: minutosAHHMM(min),
        etiqueta: `Recoger a las ${minutosAHoraCorta(min)}`,
      };
    }
    const minAhora = Math.min(mxP.minutosDelDia + estado.prepMinutos, 1439);
    return {
      ok: true,
      recogidaTipo: "AHORA",
      recogidaAt: fechaMexicoADate(mxP.ymd, minAhora),
      horaHHMM: minutosAHHMM(minAhora),
      etiqueta: "Lo antes posible",
    };
  }

  const mx = obtenerAhoraMexico(ahora);
  const prep = estado.prepMinutos;
  const minPermitido = Math.max(estado.horaAperturaMin + prep, mx.minutosDelDia + prep);
  const maxPermitido = estado.horaCierreMin;
  const minHHMM = minutosAHHMM(minPermitido);
  const maxHHMM = minutosAHHMM(maxPermitido);

  if (tipo === "AHORA") {
    const recogidaAt = fechaMexicoADate(mx.ymd, minPermitido);
    return {
      ok: true,
      recogidaTipo: "AHORA",
      recogidaAt,
      horaHHMM: minHHMM,
      etiqueta: `Lo antes posible (~${prep} min, aprox. ${minHHMM})`,
    };
  }

  // PROGRAMADA
  if (!horaHHMM) {
    return {
      ok: false,
      code: "HORA_FORMATO",
      mensaje: `Elige una hora entre ${minHHMM} y ${maxHHMM}.`,
      sugeridaHHMM: minHHMM,
    };
  }

  const elegidaMin = parseHHMM(horaHHMM);
  if (elegidaMin === null) {
    return {
      ok: false,
      code: "HORA_FORMATO",
      mensaje: "Formato de hora inválido. Usa HH:MM (ej. 11:30).",
      sugeridaHHMM: minHHMM,
    };
  }

  const nombreCorto = ubicacion.clave === "cafe" ? "El Despegue" : "Cocina";

  // Fuera del horario de cierre o antes de apertura
  if (elegidaMin > maxPermitido) {
    return {
      ok: false,
      code: "HORA_FUERA_HORARIO",
      mensaje: `${nombreCorto} cierra a las ${minutosAHoraCorta(maxPermitido)}. Elige una hora entre ${minHHMM} y ${maxHHMM}.`,
      sugeridaHHMM: maxHHMM,
    };
  }

  if (elegidaMin < estado.horaAperturaMin) {
    return {
      ok: false,
      code: "HORA_FUERA_HORARIO",
      mensaje: `${nombreCorto} abre a las ${minutosAHoraCorta(estado.horaAperturaMin)}. La hora más temprana disponible hoy es ${minHHMM}.`,
      sugeridaHHMM: minHHMM,
    };
  }

  // Hora que ya pasó
  if (elegidaMin <= mx.minutosDelDia) {
    return {
      ok: false,
      code: "HORA_PASADA",
      mensaje: `Esa hora (${minutosAHHMM(elegidaMin)}) ya pasó. La hora más temprana disponible es ${minHHMM}.`,
      sugeridaHHMM: minHHMM,
    };
  }

  // Demasiado pronto: no cumple tiempo mínimo de preparación
  if (elegidaMin < minPermitido) {
    return {
      ok: false,
      code: "HORA_MUY_PRONTO",
      mensaje: `Necesitamos al menos ${prep} min para prepararlo. La hora más temprana disponible es ${minHHMM}.`,
      sugeridaHHMM: minHHMM,
    };
  }

  return {
    ok: true,
    recogidaTipo: "PROGRAMADA",
    recogidaAt: fechaMexicoADate(mx.ymd, elegidaMin),
    horaHHMM: minutosAHHMM(elegidaMin),
    etiqueta: `Recoger hoy a las ${minutosAHHMM(elegidaMin)}`,
  };
}
