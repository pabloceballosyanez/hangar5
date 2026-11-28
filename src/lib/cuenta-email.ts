import nodemailer from "nodemailer";

/**
 * Enviar la cuenta de un cliente a su correo.
 *
 * Pablo: "un botón que permita enviar la cuenta al correo electrónico
 * registrado con todo el detalle. Así solo lo enviamos a discreción".
 *
 * A discreción significa: nadie recibe correos solos. Alguien del equipo
 * toca el botón y se manda; si no lo toca, no sale nada.
 *
 * La cuenta es del cliente, no del sistema: por eso va sin emojis y sin
 * adornos, en papel blanco, para que se lea bien y se pueda imprimir.
 */

export interface RenglonCuenta {
  cantidad: number;
  nombre: string;
  variante?: string | null;
  modificadores?: string[];
  precioUnitario: number; // en pesos
  total: number; // en pesos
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
}

function pesos(n: number): string {
  return n.toLocaleString("es-MX", { style: "currency", currency: "MXN", minimumFractionDigits: 2 });
}

function escapar(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function construirHtml(c: CuentaParaCorreo): string {
  const filas = c.renglones
    .map((r) => {
      const opciones = [
        r.variante ? escapar(r.variante) : null,
        ...(r.modificadores ?? []).map(escapar),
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
        <td colspan="2" style="padding:6px 8px;text-align:right;font-size:13px;color:#9A5B2C;">
          ${c.saldo > 0 ? "Saldo pendiente" : "Saldo a favor"}
        </td>
        <td style="padding:6px 8px;text-align:right;font-size:13px;color:#9A5B2C;font-weight:600;">${pesos(Math.abs(c.saldo))}</td>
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

/**
 * Manda la cuenta. Devuelve si salió, y por qué no cuando falla — para que
 * la pantalla pueda decirle a quien toca el botón qué pasó.
 */
export async function enviarCuentaPorCorreo(
  c: CuentaParaCorreo
): Promise<{ ok: boolean; error?: string }> {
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

  if (c.renglones.length === 0) {
    return { ok: false, error: "La cuenta no tiene consumos que enviar." };
  }

  try {
    const transporter = nodemailer.createTransport({
      service: "gmail",
      auth: { user: emailUser, pass: emailPass },
    });

    await transporter.sendMail({
      from: `"Hangar 5" <${emailUser}>`,
      to: c.clienteEmail,
      bcc: emailUser, // copia al negocio, para tener registro
      subject: `Detalle de su cuenta · ${c.sesionLabel} · ${c.negocio}`,
      html: construirHtml(c),
      text:
        `Detalle de su cuenta — ${c.negocio}\n` +
        `${c.clienteNombre} · ${c.sesionLabel}\n${c.abierta}\n\n` +
        c.renglones
          .map(
            (r) =>
              `${r.cantidad}x ${r.nombre}` +
              (r.modificadores?.length ? ` (${r.modificadores.join(", ")})` : "") +
              ` — ${pesos(r.total)}`
          )
          .join("\n") +
        `\n\nTotal: ${pesos(c.total)}\n`,
    });

    console.log(`[email] Cuenta enviada a ${c.clienteEmail}`);
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[email] Falló el envío de la cuenta:", msg);
    return { ok: false, error: `No se pudo enviar: ${msg}` };
  }
}
