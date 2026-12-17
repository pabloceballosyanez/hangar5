import nodemailer from "nodemailer";

/**
 * Enviar la cuenta o el estado de cuenta de un cliente a su correo.
 *
 * Pablo: "un botón que permita enviar la cuenta al correo electrónico
 * registrado con todo el detalle. Así solo lo enviamos a discreción".
 *
 * Y para el estado de cuenta general:
 * "que la orden se pagó en efectivo o tarjeta, que hubo un abono a cuenta
 * crédito de xxx cantidad en efectivo o tarjeta o transferencia y por lo
 * tanto el saldo actual es cero o lo que sea... busquemos una manera amable
 * de presentar la información para minimizar la fricción al momento de hacer
 * cuentas."
 *
 * A discreción significa: nadie recibe correos solos. Alguien del equipo
 * toca el botón y se manda; si no lo toca, no sale nada.
 *
 * Sin emojis, en papel limpio, fácil de leer en celular o impreso.
 */

export interface RenglonCuenta {
  cantidad: number;
  nombre: string;
  variante?: string | null;
  modificadores?: string[];
  precioUnitario: number; // en pesos
  total: number; // en pesos
  hora?: string | null;
  formaPago?: string | null;
  pagado?: boolean;
}

export interface MovimientoCorreo {
  tipo: "CARGO" | "ABONO";
  hora: string; // HH:MM (hora de entrega en consumos, hora del pago en abonos)
  area: string;
  nombre: string;
  cantidad: number;
  variante?: string | null;
  modificadores?: string[];
  precioUnitario: number; // pesos
  formaPago: string; // "Efectivo", "Tarjeta", "A su cuenta", etc.
  metodo: string; // "CASH" | "CARD" | "TRANSFER" | "MP" | "ON_ACCOUNT"
  pagado: boolean;
  total: number; // pesos (negativo en ABONO)
}

export interface DiaCorreo {
  dia: string; // YYYY-MM-DD
  etiqueta: string; // "lunes 14 de diciembre"
  movimientos: MovimientoCorreo[];
  consumido: number; // pesos
  pagadoEnMomento: number; // pesos (contado: efectivo/tarjeta/etc.)
  aCuenta: number; // pesos (cargado a crédito ese día)
  abonos: number; // pesos (abonos recibidos ese día)
  pagado: number; // pesos (pagadoEnMomento + abonos)
  saldo: number; // pesos (consumido - pagado)
}

export interface CuentaParaCorreo {
  clienteNombre: string;
  clienteEmail: string;
  sesionLabel: string;
  abierta: string; // fecha legible
  cerrada?: string | null;
  renglones: RenglonCuenta[];
  total: number; // en pesos
  pagado?: number | null;
  saldo?: number | null;
  negocio: string;
  /** Cuando viene `dias`, se usa la plantilla de Estado de Cuenta por día
   *  (con hora de entrega, separación contado vs a cuenta y abonos visibles). */
  dias?: DiaCorreo[];
  /** Desglose general opcional (en pesos) cuando viene `dias`. */
  resumen?: {
    consumidoTotal: number;
    pagadoEnMomento: number;
    consumoACuenta: number;
    abonosACuenta: number;
    pagadoTotal: number;
    saldoActual: number; // >0 pendiente, <0 a favor, 0 al corriente
  };
  /** En modo prueba no manda copia oculta al negocio ni toca al cliente real. */
  sinCopia?: boolean;
}

function pesos(n: number): string {
  const signo = n < 0 ? "−" : "";
  const abs = Math.abs(n);
  return `${signo}${abs.toLocaleString("es-MX", {
    style: "currency",
    currency: "MXN",
    minimumFractionDigits: 2,
  })}`;
}

function escapar(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function capitalizar(s: string): string {
  if (!s) return s;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Frase amable para explicar cómo se pagó un consumo en la fila. */
function frasePagoConsumo(m: MovimientoCorreo): string {
  if (!m.pagado || m.metodo === "ON_ACCOUNT") {
    if (m.formaPago === "Transferencia de saldo") return "Transferencia de saldo";
    return "Quedó a cuenta";
  }
  const f = m.formaPago.toLowerCase();
  if (f === "efectivo") return "Pagado en efectivo en el momento";
  if (f === "tarjeta") return "Pagado con tarjeta en el momento";
  if (f === "transferencia") return "Pagado por transferencia en el momento";
  if (f.includes("línea") || f.includes("linea") || m.metodo === "MP") {
    return "Pagado en línea (MercadoPago) en el momento";
  }
  return `Pagado (${m.formaPago}) en el momento`;
}

/** Frase amable para un abono a la cuenta. */
function fraseMetodoAbono(m: MovimientoCorreo): string {
  const f = m.formaPago.toLowerCase();
  if (f === "efectivo") return "Abono en efectivo";
  if (f === "tarjeta") return "Abono con tarjeta";
  if (f === "transferencia") return "Abono por transferencia";
  if (f.includes("línea") || f.includes("linea") || m.metodo === "MP") {
    return "Abono por MercadoPago";
  }
  if (m.formaPago === "Transferencia de saldo") return "Ajuste por transferencia de saldo";
  return `Abono (${m.formaPago})`;
}

/** Limpia el nombre visible de un abono para no repetir "Abono · Pago en CASH". */
function tituloAbono(m: MovimientoCorreo): string {
  const base = m.nombre.replace(/^Abono\s*·\s*/i, "").trim();
  const generico =
    !base ||
    /^pago manual desde admin$/i.test(base) ||
    /^pago en (cash|card|transfer|mp)$/i.test(base) ||
    /^abono$/i.test(base);
  if (generico) return fraseMetodoAbono(m);
  return `${fraseMetodoAbono(m)} · ${base}`;
}

function construirResumenEstado(c: CuentaParaCorreo) {
  if (c.resumen) return c.resumen;
  const dias = c.dias ?? [];
  const consumidoTotal = Math.round(dias.reduce((s, d) => s + d.consumido, 0) * 100) / 100;
  const pagadoEnMomento = Math.round(dias.reduce((s, d) => s + d.pagadoEnMomento, 0) * 100) / 100;
  const consumoACuenta = Math.round(dias.reduce((s, d) => s + d.aCuenta, 0) * 100) / 100;
  const abonosACuenta = Math.round(dias.reduce((s, d) => s + d.abonos, 0) * 100) / 100;
  const pagadoTotal =
    c.pagado != null ? c.pagado : Math.round((pagadoEnMomento + abonosACuenta) * 100) / 100;
  const saldoActual = c.saldo ?? Math.round((consumidoTotal - pagadoTotal) * 100) / 100;
  return {
    consumidoTotal,
    pagadoEnMomento,
    consumoACuenta,
    abonosACuenta,
    pagadoTotal,
    saldoActual,
  };
}

/** Plantilla amable del Estado de Cuenta por día (con consumos, abonos y cuadre claro). */
export function construirHtmlEstadoCuenta(c: CuentaParaCorreo): string {
  const dias = c.dias ?? [];
  const res = construirResumenEstado(c);

  // Mensaje principal de saldo arriba, para entender el estatus en 2 segundos
  let estadoEtiqueta = "Cuenta al corriente";
  let estadoMonto = pesos(0);
  let estadoColor = "#3A5A44";
  let estadoBg = "#F2F6F3";
  let estadoBorde = "#D3E2D8";
  let estadoNota = "Todo lo consumido está cubierto.";

  if (res.saldoActual > 0.005) {
    estadoEtiqueta = "Saldo pendiente";
    estadoMonto = pesos(res.saldoActual);
    estadoColor = "#8C4A1C";
    estadoBg = "#FBF5EE";
    estadoBorde = "#E9D5BF";
    estadoNota = "Corresponde únicamente a lo que quedó a cuenta menos sus abonos.";
  } else if (res.saldoActual < -0.005) {
    estadoEtiqueta = "Saldo a su favor";
    estadoMonto = pesos(Math.abs(res.saldoActual));
    estadoColor = "#3A5A44";
    estadoBg = "#F2F6F3";
    estadoBorde = "#D3E2D8";
    estadoNota = "Tiene crédito disponible para sus próximos consumos o devolución.";
  }

  const bloquesDia = dias
    .map((dia) => {
      const consumosEnMomento = dia.movimientos.filter((m) => m.tipo === "CARGO" && m.pagado);
      const consumosACuenta = dia.movimientos.filter((m) => m.tipo === "CARGO" && !m.pagado);
      const abonosDia = dia.movimientos.filter((m) => m.tipo === "ABONO");

      const pintarCargo = (m: MovimientoCorreo) => {
        const detalles = [
          m.area && m.area !== "Restaurante" ? escapar(m.area) : null,
          m.variante ? escapar(m.variante) : null,
          ...(m.modificadores ?? []).map(escapar),
        ].filter(Boolean);

        const badgeColor = m.pagado ? "#3A5A44" : "#8C4A1C";
        const badgeBg = m.pagado ? "#F2F6F3" : "#FBF5EE";

        return `
          <tr>
            <td style="padding:9px 8px 9px 0;border-bottom:1px solid #EFEAE2;vertical-align:top;width:48px;
                       font-size:12px;color:#706964;white-space:nowrap;font-variant-numeric:tabular-nums;">
              ${escapar(m.hora)}
            </td>
            <td style="padding:9px 8px;border-bottom:1px solid #EFEAE2;vertical-align:top;">
              <div style="font-size:14px;color:#1C1917;font-weight:600;line-height:1.35;">
                ${m.cantidad > 1 ? `${m.cantidad} &times; ` : ""}${escapar(m.nombre)}
              </div>
              ${detalles.length ? `<div style="font-size:12px;color:#706964;margin-top:2px;">${detalles.join(" · ")}</div>` : ""}
              <div style="margin-top:4px;">
                <span style="display:inline-block;font-size:11px;color:${badgeColor};background:${badgeBg};
                             padding:2px 7px;border-radius:4px;font-weight:500;">
                  ${escapar(frasePagoConsumo(m))}
                </span>
              </div>
            </td>
            <td style="padding:9px 0 9px 8px;border-bottom:1px solid #EFEAE2;text-align:right;vertical-align:top;
                       font-size:14px;color:#1C1917;font-weight:600;white-space:nowrap;font-variant-numeric:tabular-nums;">
              ${pesos(m.total)}
            </td>
          </tr>`;
      };

      const pintarAbono = (m: MovimientoCorreo) => `
          <tr style="background:#F7FAF8;">
            <td style="padding:9px 8px 9px 6px;border-bottom:1px solid #E2ECE5;vertical-align:top;width:48px;
                       font-size:12px;color:#3A5A44;white-space:nowrap;font-variant-numeric:tabular-nums;">
              ${escapar(m.hora)}
            </td>
            <td style="padding:9px 8px;border-bottom:1px solid #E2ECE5;vertical-align:top;">
              <div style="font-size:14px;color:#264230;font-weight:600;line-height:1.35;">
                ${escapar(tituloAbono(m))}
              </div>
              <div style="font-size:11px;color:#3A5A44;margin-top:2px;">
                Aplicado a su cuenta
              </div>
            </td>
            <td style="padding:9px 6px 9px 8px;border-bottom:1px solid #E2ECE5;text-align:right;vertical-align:top;
                       font-size:14px;color:#264230;font-weight:700;white-space:nowrap;font-variant-numeric:tabular-nums;">
              ${pesos(-Math.abs(m.total))}
            </td>
          </tr>`;

      const subSeccion = (titulo: string, filasHtml: string) =>
        filasHtml
          ? `
            <tr>
              <td colspan="3" style="padding:12px 0 4px 0;font-size:10px;letter-spacing:.12em;
                                     text-transform:uppercase;color:#706964;font-weight:700;">
                ${escapar(titulo)}
              </td>
            </tr>
            ${filasHtml}`
          : "";

      const saldoDiaTxt =
        Math.abs(dia.saldo) < 0.005
          ? "$0.00"
          : dia.saldo > 0
            ? `${pesos(dia.saldo)} pendiente`
            : `${pesos(Math.abs(dia.saldo))} a favor`;

      return `
        <tr><td style="padding:16px 28px 6px 28px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
            <tr>
              <td colspan="3" style="padding:8px 12px;background:#FAF7F2;border:1px solid #E7DED2;border-radius:8px;">
                <span style="font-size:13px;font-weight:700;color:#1C1917;">
                  ${escapar(capitalizar(dia.etiqueta))}
                </span>
              </td>
            </tr>
            ${subSeccion("Pagado en el momento", consumosEnMomento.map(pintarCargo).join(""))}
            ${subSeccion("Cargado a su cuenta", consumosACuenta.map(pintarCargo).join(""))}
            ${subSeccion("Abonos recibidos ese día", abonosDia.map(pintarAbono).join(""))}
          </table>

          <table role="presentation" width="100%" cellpadding="0" cellspacing="0"
                 style="margin-top:8px;background:#FAF7F2;border-radius:6px;">
            <tr>
              <td style="padding:8px 12px;font-size:12px;color:#57534E;line-height:1.5;">
                <strong style="color:#1C1917;">Total del día:</strong>
                Consumido ${pesos(dia.consumido)}
                &nbsp;·&nbsp;
                Pagado <span style="color:#3A5A44;font-weight:600;">${pesos(dia.pagado)}</span>
                &nbsp;·&nbsp;
                Saldo del día <strong style="color:#1C1917;">${saldoDiaTxt}</strong>
              </td>
            </tr>
          </table>
        </td></tr>`;
    })
    .join("");

  const lineaSaldoResumen =
    res.saldoActual > 0.005
      ? `<td style="padding:10px 0 4px 0;font-size:15px;font-weight:700;color:#8C4A1C;">Saldo actual pendiente</td>
         <td style="padding:10px 0 4px 0;text-align:right;font-size:16px;font-weight:700;color:#8C4A1C;white-space:nowrap;">${pesos(res.saldoActual)}</td>`
      : res.saldoActual < -0.005
        ? `<td style="padding:10px 0 4px 0;font-size:15px;font-weight:700;color:#3A5A44;">Saldo actual a su favor</td>
           <td style="padding:10px 0 4px 0;text-align:right;font-size:16px;font-weight:700;color:#3A5A44;white-space:nowrap;">${pesos(Math.abs(res.saldoActual))}</td>`
        : `<td style="padding:10px 0 4px 0;font-size:15px;font-weight:700;color:#3A5A44;">Saldo actual</td>
           <td style="padding:10px 0 4px 0;text-align:right;font-size:16px;font-weight:700;color:#3A5A44;white-space:nowrap;">${pesos(0)} (al corriente)</td>`;

  return `<!doctype html>
<html lang="es">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#FAF7F2;font-family:-apple-system,'Segoe UI',Helvetica,Arial,sans-serif;color:#1C1917;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#FAF7F2;padding:24px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"
             style="max-width:600px;background:#FFFEFB;border:1px solid #E7DED2;border-radius:12px;">

        <!-- Encabezado -->
        <tr><td style="padding:28px 28px 16px 28px;">
          <p style="margin:0;font-size:11px;letter-spacing:.18em;text-transform:uppercase;color:#706964;">
            ${escapar(c.negocio)}
          </p>
          <h1 style="margin:8px 0 0 0;font-size:24px;font-weight:600;color:#1C1917;letter-spacing:-.01em;">
            Estado de cuenta
          </h1>
          <p style="margin:8px 0 0 0;font-size:14px;color:#57534E;">
            Hola ${escapar(c.clienteNombre)}, aquí tiene el detalle de sus consumos y pagos en ${escapar(c.negocio)}.
          </p>
          <p style="margin:4px 0 0 0;font-size:12px;color:#706964;">
            Periodo: ${escapar(c.abierta)}${c.cerrada && c.cerrada !== c.abierta ? ` — ${escapar(c.cerrada)}` : ""}
            &nbsp;·&nbsp; Horas mostradas en hora de entrega (hora centro de México).
          </p>
        </td></tr>

        <!-- Tarjeta de saldo actual al inicio -->
        <tr><td style="padding:0 28px 12px 28px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0"
                 style="background:${estadoBg};border:1px solid ${estadoBorde};border-radius:10px;">
            <tr>
              <td style="padding:14px 16px;">
                <div style="font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:${estadoColor};font-weight:700;">
                  ${escapar(estadoEtiqueta)}
                </div>
                <div style="font-size:26px;font-weight:700;color:${estadoColor};margin-top:4px;font-variant-numeric:tabular-nums;">
                  ${estadoMonto}
                </div>
                <div style="font-size:12px;color:#57534E;margin-top:4px;">
                  ${escapar(estadoNota)}
                </div>
              </td>
            </tr>
          </table>
        </td></tr>

        <!-- Resumen rápido separado: contado vs a cuenta -->
        <tr><td style="padding:4px 28px 8px 28px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0"
                 style="border:1px solid #EDE7DD;border-radius:8px;">
            <tr>
              <td style="padding:10px 14px;border-bottom:1px solid #EFEAE2;font-size:12px;color:#57534E;">
                Consumos pagados en el momento (efectivo / tarjeta)
              </td>
              <td style="padding:10px 14px;border-bottom:1px solid #EFEAE2;text-align:right;font-size:13px;font-weight:600;color:#1C1917;white-space:nowrap;">
                ${pesos(res.pagadoEnMomento)}
              </td>
            </tr>
            <tr>
              <td style="padding:10px 14px;border-bottom:1px solid #EFEAE2;font-size:12px;color:#57534E;">
                Consumos que quedaron a su cuenta
              </td>
              <td style="padding:10px 14px;border-bottom:1px solid #EFEAE2;text-align:right;font-size:13px;font-weight:600;color:#1C1917;white-space:nowrap;">
                ${pesos(res.consumoACuenta)}
              </td>
            </tr>
            <tr>
              <td style="padding:10px 14px;font-size:12px;color:#3A5A44;">
                Abonos aplicados a su cuenta
              </td>
              <td style="padding:10px 14px;text-align:right;font-size:13px;font-weight:600;color:#3A5A44;white-space:nowrap;">
                ${res.abonosACuenta > 0 ? pesos(-res.abonosACuenta) : pesos(0)}
              </td>
            </tr>
          </table>
        </td></tr>

        <!-- Detalle día por día -->
        ${bloquesDia}

        <!-- Resumen general al final -->
        <tr><td style="padding:20px 28px 0 28px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0"
                 style="border-top:2px solid #1C1917;padding-top:8px;">
            <tr>
              <td style="padding:10px 0 4px 0;font-size:13px;color:#57534E;">Consumido total</td>
              <td style="padding:10px 0 4px 0;text-align:right;font-size:14px;font-weight:600;color:#1C1917;white-space:nowrap;">
                ${pesos(res.consumidoTotal)}
              </td>
            </tr>
            <tr>
              <td style="padding:4px 0;font-size:13px;color:#3A5A44;">Pagado total (en el momento + abonos)</td>
              <td style="padding:4px 0;text-align:right;font-size:14px;font-weight:600;color:#3A5A44;white-space:nowrap;">
                ${pesos(res.pagadoTotal)}
              </td>
            </tr>
            <tr>
              ${lineaSaldoResumen}
            </tr>
          </table>
          <p style="margin:10px 0 0 0;font-size:11px;color:#706964;">
            Precios en pesos mexicanos (MXN), IVA incluido.
          </p>
        </td></tr>

        <!-- Pie -->
        <tr><td style="padding:22px 28px 28px 28px;">
          <p style="margin:0;font-size:12px;color:#706964;border-top:1px solid #E7DED2;padding-top:14px;line-height:1.5;">
            Si nota cualquier detalle o tiene alguna duda con algún consumo, con gusto lo revisamos juntos.<br>
            Gracias por visitarnos · ${escapar(c.negocio)} · El Peñón, Temascaltepec
          </p>
        </td></tr>

      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

/** Versión texto plano del Estado de Cuenta por día. */
export function construirTextoEstadoCuenta(c: CuentaParaCorreo): string {
  const dias = c.dias ?? [];
  const res = construirResumenEstado(c);
  const lineas: string[] = [
    `Estado de cuenta — ${c.negocio}`,
    `${c.clienteNombre}`,
    `Periodo: ${c.abierta}${c.cerrada && c.cerrada !== c.abierta ? ` — ${c.cerrada}` : ""}`,
    `(Horas en hora de entrega, centro de México)`,
    "",
    `RESUMEN`,
    `  Pagado en el momento: ${pesos(res.pagadoEnMomento)}`,
    `  Quedó a cuenta:       ${pesos(res.consumoACuenta)}`,
    `  Abonos a cuenta:      ${pesos(-res.abonosACuenta)}`,
    `  Consumido total:      ${pesos(res.consumidoTotal)}`,
    `  Pagado total:         ${pesos(res.pagadoTotal)}`,
    res.saldoActual > 0.005
      ? `  Saldo pendiente:      ${pesos(res.saldoActual)}`
      : res.saldoActual < -0.005
        ? `  Saldo a favor:        ${pesos(Math.abs(res.saldoActual))}`
        : `  Saldo actual:         ${pesos(0)} (al corriente)`,
    "",
  ];

  for (const dia of dias) {
    lineas.push(`── ${capitalizar(dia.etiqueta)} ──`);
    for (const m of dia.movimientos) {
      if (m.tipo === "CARGO") {
        const cant = m.cantidad > 1 ? `${m.cantidad}x ` : "";
        const mods = m.modificadores?.length ? ` (${m.modificadores.join(", ")})` : "";
        lineas.push(
          `  ${m.hora}  ${cant}${m.nombre}${mods} — ${pesos(m.total)} [${frasePagoConsumo(m)}]`
        );
      } else {
        lineas.push(`  ${m.hora}  ${tituloAbono(m)} — ${pesos(-Math.abs(m.total))}`);
      }
    }
    const saldoDiaTxt =
      Math.abs(dia.saldo) < 0.005
        ? pesos(0)
        : dia.saldo > 0
          ? `${pesos(dia.saldo)} pendiente`
          : `${pesos(Math.abs(dia.saldo))} a favor`;
    lineas.push(
      `  Total del día: Consumido ${pesos(dia.consumido)} · Pagado ${pesos(dia.pagado)} · Saldo ${saldoDiaTxt}`
    );
    lineas.push("");
  }

  return lineas.join("\n");
}

/** Plantilla simple para cuenta de una sola sesión (sessions/[sessionId]/enviar-cuenta). */
function construirHtmlSesionSimple(c: CuentaParaCorreo): string {
  const filas = c.renglones
    .map((r) => {
      const opciones = [
        r.hora ? escapar(r.hora) : null,
        r.variante ? escapar(r.variante) : null,
        ...(r.modificadores ?? []).map(escapar),
        r.formaPago ? escapar(r.formaPago) : null,
      ].filter(Boolean);

      return `
        <tr>
          <td style="padding:10px 8px;border-bottom:1px solid #EDE7DD;vertical-align:top;">
            <div style="font-size:14px;color:#1C1917;font-weight:600;">
              ${r.cantidad > 1 ? `${r.cantidad} &times; ` : ""}${escapar(r.nombre)}
            </div>
            ${opciones.length ? `<div style="font-size:12px;color:#706964;margin-top:3px;">${opciones.join(" · ")}</div>` : ""}
          </td>
          <td style="padding:10px 8px;border-bottom:1px solid #EDE7DD;text-align:right;vertical-align:top;
                     font-size:13px;color:#57534E;white-space:nowrap;">
            ${pesos(r.precioUnitario)}
          </td>
          <td style="padding:10px 8px;border-bottom:1px solid #EDE7DD;text-align:right;vertical-align:top;
                     font-size:13px;color:#1C1917;font-weight:600;white-space:nowrap;">
            ${pesos(r.total)}
          </td>
        </tr>`;
    })
    .join("");

  const bloquePago =
    c.pagado != null && c.pagado > 0
      ? `
      <tr>
        <td colspan="2" style="padding:6px 8px;text-align:right;font-size:13px;color:#3A5A44;">Pagado</td>
        <td style="padding:6px 8px;text-align:right;font-size:13px;color:#3A5A44;font-weight:600;">${pesos(c.pagado)}</td>
      </tr>`
      : "";

  const bloqueSaldo =
    c.saldo != null && Math.abs(c.saldo) > 0.005
      ? `
      <tr>
        <td colspan="2" style="padding:6px 8px;text-align:right;font-size:13px;color:${c.saldo > 0 ? "#8C4A1C" : "#3A5A44"};">
          ${c.saldo > 0 ? "Saldo pendiente" : "Saldo a su favor"}
        </td>
        <td style="padding:6px 8px;text-align:right;font-size:13px;color:${c.saldo > 0 ? "#8C4A1C" : "#3A5A44"};font-weight:600;">${pesos(Math.abs(c.saldo))}</td>
      </tr>`
      : "";

  return `<!doctype html>
<html lang="es">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#FAF7F2;font-family:-apple-system,'Segoe UI',Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#FAF7F2;padding:24px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"
             style="max-width:560px;background:#FFFEFB;border:1px solid #E7DED2;border-radius:12px;">

        <tr><td style="padding:28px 28px 8px 28px;">
          <p style="margin:0;font-size:11px;letter-spacing:.18em;text-transform:uppercase;color:#706964;">
            ${escapar(c.negocio)}
          </p>
          <h1 style="margin:10px 0 0 0;font-size:24px;font-weight:400;color:#1C1917;letter-spacing:-.01em;">
            Detalle de su cuenta
          </h1>
          <p style="margin:8px 0 0 0;font-size:13px;color:#57534E;">
            ${escapar(c.clienteNombre)} · ${escapar(c.sesionLabel)}
          </p>
          <p style="margin:4px 0 0 0;font-size:12px;color:#706964;">
            ${escapar(c.abierta)}${c.cerrada ? ` — ${escapar(c.cerrada)}` : ""}
          </p>
        </td></tr>

        <tr><td style="padding:20px 28px 4px 28px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
            <tr>
              <th style="text-align:left;padding:0 8px 8px 8px;font-size:10px;letter-spacing:.14em;
                         text-transform:uppercase;color:#706964;font-weight:600;">Consumo</th>
              <th style="text-align:right;padding:0 8px 8px 8px;font-size:10px;letter-spacing:.14em;
                         text-transform:uppercase;color:#706964;font-weight:600;">Precio</th>
              <th style="text-align:right;padding:0 8px 8px 8px;font-size:10px;letter-spacing:.14em;
                         text-transform:uppercase;color:#706964;font-weight:600;">Importe</th>
            </tr>
            ${filas}
          </table>
        </td></tr>

        <tr><td style="padding:12px 28px 0 28px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0"
                 style="border-top:2px solid #1C1917;">
            <tr>
              <td colspan="2" style="padding:12px 8px 6px 8px;text-align:right;font-size:15px;font-weight:700;color:#1C1917;">
                Total
              </td>
              <td style="padding:12px 8px 6px 8px;text-align:right;font-size:15px;font-weight:700;color:#1C1917;white-space:nowrap;">
                ${pesos(c.total)}
              </td>
            </tr>
            ${bloquePago}
            ${bloqueSaldo}
          </table>
          <p style="margin:10px 8px 0 8px;font-size:11px;color:#706964;">
            Precios en pesos mexicanos, IVA incluido.
          </p>
        </td></tr>

        <tr><td style="padding:24px 28px 28px 28px;">
          <p style="margin:0;font-size:12px;color:#706964;border-top:1px solid #E7DED2;padding-top:16px;">
            Gracias por su visita.<br>
            ${escapar(c.negocio)} · El Peñón, Temascaltepec
          </p>
        </td></tr>

      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

export function construirHtmlCuenta(c: CuentaParaCorreo): string {
  if (c.dias && c.dias.length > 0) {
    return construirHtmlEstadoCuenta(c);
  }
  return construirHtmlSesionSimple(c);
}

/**
 * Manda la cuenta o el estado de cuenta. Devuelve si salió, y por qué no cuando falla.
 */
export async function enviarCuentaPorCorreo(
  c: CuentaParaCorreo
): Promise<{ ok: boolean; error?: string; html?: string }> {
  const emailUser = process.env.EMAIL_USER;
  const emailPass = process.env.EMAIL_PASS;

  if (!emailUser || !emailPass) {
    return {
      ok: false,
      error: "Falta configurar EMAIL_USER y EMAIL_PASS en Render para poder enviar correos.",
    };
  }

  if (!c.clienteEmail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c.clienteEmail)) {
    return { ok: false, error: "Este cliente no tiene un correo válido registrado." };
  }

  const hayDias = Boolean(c.dias && c.dias.some((d) => d.movimientos.length > 0));
  if (!hayDias && c.renglones.length === 0) {
    return { ok: false, error: "La cuenta no tiene movimientos que enviar." };
  }

  const html = construirHtmlCuenta(c);
  const text = hayDias
    ? construirTextoEstadoCuenta(c)
    : `Detalle de su cuenta — ${c.negocio}\n` +
      `${c.clienteNombre} · ${c.sesionLabel}\n${c.abierta}\n\n` +
      c.renglones
        .map(
          (r) =>
            `${r.cantidad}x ${r.nombre}` +
            (r.modificadores?.length ? ` (${r.modificadores.join(", ")})` : "") +
            ` — ${pesos(r.total)}`
        )
        .join("\n") +
      `\n\nTotal: ${pesos(c.total)}\n`;

  try {
    const transporter = nodemailer.createTransport({
      service: "gmail",
      auth: { user: emailUser, pass: emailPass },
    });

    await transporter.sendMail({
      from: `"Hangar 5" <${emailUser}>`,
      to: c.clienteEmail,
      ...(c.sinCopia ? {} : { bcc: emailUser }),
      subject: hayDias
        ? `Estado de cuenta · ${c.clienteNombre} · ${c.negocio}`
        : `Detalle de su cuenta · ${c.sesionLabel} · ${c.negocio}`,
      html,
      text,
    });

    console.log(`[email] Cuenta enviada a ${c.clienteEmail}`);
    return { ok: true, html };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[email] Falló el envío de la cuenta:", msg);
    return { ok: false, error: `No se pudo enviar: ${msg}` };
  }
}
