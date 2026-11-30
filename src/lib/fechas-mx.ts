/**
 * Fechas y horas en hora de México.
 *
 * ── Por qué existe ──────────────────────────────────────────────────
 * Render corre en UTC. Cualquier `toLocaleDateString('es-MX')` sin zona
 * horaria se pinta en UTC, o sea 6 horas adelantado. Pablo: "poner las
 * fechas bien, porque creo que están mal por los horarios que estoy viendo
 * en Mariela y Cedric".
 *
 * Con esto, una cuenta abierta a las 10:59 de la mañana en El Peñón dice
 * 10:59, no 4:59 de la tarde — y una del 26 de noviembre a las 7 PM no
 * aparece como 27.
 *
 * Todo lo que se muestre al usuario pasa por aquí. Nada de toLocale* a
 * pelo en las pantallas.
 */

const ZONA = "America/Mexico_City";

/**
 * ¿El valor es un DÍA sin hora? ("2026-11-29")
 *
 * Importa distinguirlo: new Date("2026-11-29") se toma como medianoche UTC,
 * y al pasarlo a hora de México se le restan 6 horas, así que cae al día
 * anterior. Ese día ya viene en hora de México — no hay nada que convertir.
 */
function esSoloElDia(valor: string | Date | null | undefined): valor is string {
  return typeof valor === "string" && /^\d{4}-\d{2}-\d{2}$/.test(valor);
}

/** Convierte "2026-11-29" en una fecha a mediodía UTC, inmune a desfases. */
function diaComoFecha(valor: string): Date | null {
  const [a, m, d] = valor.split("-").map(Number);
  const f = new Date(Date.UTC(a, m - 1, d, 12, 0, 0));
  return Number.isNaN(f.getTime()) ? null : f;
}

/** dd/mm/aaaa (o "26 nov 2026" si se pide el mes corto). */
export function fechaMx(
  valor: string | Date | null | undefined,
  opciones: { corto?: boolean; conHora?: boolean } = {}
): string {
  if (!valor) return "—";

  /* Un día sin hora se pinta tal cual, en UTC para que no se corra. */
  if (esSoloElDia(valor)) {
    const f = diaComoFecha(valor);
    if (!f) return "—";
    const base: Intl.DateTimeFormatOptions = opciones.corto
      ? { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }
      : { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" };
    return new Intl.DateTimeFormat("es-MX", base).format(f);
  }

  const d = typeof valor === "string" ? new Date(valor) : valor;
  if (Number.isNaN(d.getTime())) return "—";

  const base: Intl.DateTimeFormatOptions = opciones.corto
    ? { day: "2-digit", month: "short", year: "numeric", timeZone: ZONA }
    : { day: "2-digit", month: "2-digit", year: "numeric", timeZone: ZONA };

  if (!opciones.conHora) {
    return new Intl.DateTimeFormat("es-MX", base).format(d);
  }

  return new Intl.DateTimeFormat("es-MX", {
    ...base,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: ZONA,
  }).format(d);
}

/** Solo la hora, 24 h, en hora de México. */
export function horaMx(valor: string | Date | null | undefined): string {
  if (!valor) return "—";
  const d = typeof valor === "string" ? new Date(valor) : valor;
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("es-MX", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: ZONA,
  }).format(d);
}

/** "26 de noviembre de 2026" — para documentos y correos. */
export function fechaLargaMx(valor: string | Date | null | undefined): string {
  if (!valor) return "—";

  /* Igual que arriba: un día sin hora no se convierte de zona. */
  if (esSoloElDia(valor)) {
    const f = diaComoFecha(valor);
    if (!f) return "—";
    return new Intl.DateTimeFormat("es-MX", {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(f);
  }

  const d = typeof valor === "string" ? new Date(valor) : valor;
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("es-MX", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: ZONA,
  }).format(d);
}

/** Clave aaaa-mm-dd en hora de México, para agrupar consumos por día. */
export function diaClaveMx(valor: string | Date | null | undefined): string {
  if (!valor) return "";
  const d = typeof valor === "string" ? new Date(valor) : valor;
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: ZONA,
  }).format(d);
}

/** "sábado 26 de noviembre" — encabezado de un día en el resumen. */
export function diaLargoMx(valor: string | Date | null | undefined): string {
  if (!valor) return "—";

  /* ── Una fecha SIN hora ya está en hora de México ────────────────────
     "2026-11-29" no es un instante: es un día. Pero new Date("2026-11-29")
     lo toma como medianoche UTC, y al convertirlo a México se le restan 6
     horas, así que cae al día anterior.

     Pablo: "las del resumen parecen ser de un día anterior al que
     sucedieron". El agrupado por día estaba bien; lo que se veía mal era
     el encabezado: mandaba "2026-11-29" y aquí aparecía "sábado 28".

     Si viene solo el día (YYYY-MM-DD), se formatea tal cual, sin zona. */
  if (esSoloElDia(valor)) {
    const fecha = diaComoFecha(valor);
    if (!fecha) return "—";
    return new Intl.DateTimeFormat("es-MX", {
      weekday: "long",
      day: "numeric",
      month: "long",
      timeZone: "UTC",
    }).format(fecha);
  }

  const d = typeof valor === "string" ? new Date(valor) : valor;
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("es-MX", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: ZONA,
  }).format(d);
}
