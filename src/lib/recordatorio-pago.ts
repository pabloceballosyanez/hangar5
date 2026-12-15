import nodemailer from "nodemailer";
import { MercadoPagoConfig, Preference } from "mercadopago";
import { prisma } from "@/lib/prisma";
import { diaClaveMx, fechaLargaMx } from "@/lib/fechas-mx";

/**
 * Recordatorios semanales de pago con link de MercadoPago (Checkout Pro).
 *
 * ── Cómo funciona ─────────────────────────────────────────────────────
 * 1. Busca todos los clientes activos con saldo > 0 en el libro contable
 *    (SUM(CustomerLedgerEntry.amount) simple — pagos ya van negativos).
 * 2. Filtra clientes con `recordatoriosPausados = true` o sin correo válido
 *    (salvo en modo prueba, donde todo sale a `correoPrueba`).
 * 3. Identifica la semana ISO actual en `America/Mexico_City` (`YYYY-WW`)
 *    para garantizar, mediante el índice único `(customerId, semana)` en
 *    `RecordatorioPago`, que ningún cliente reciba dos correos en la misma
 *    semana.
 * 4. Por cada cliente crea una Preferencia de MercadoPago por su SALDO
 *    EXACTO (en pesos = centavos / 100) con:
 *      · `external_reference = "SALDO:<customerId>:<semana>"`
 *      · `notification_url   = "<baseUrl>/api/restaurant/webhook"`
 *      · `back_urls` apuntando a `/cuenta`
 *    Si falta `MP_ACCESS_TOKEN` en el entorno, NO se inventa link ni
 *    credencial: se reporta honestamente. En modo normal sin credencial
 *    se registra el error; en modo prueba (`modoPrueba: true`) se puede
 *    permitir generar/enviar el correo indicando que el link de pago está
 *    pendiente de `MP_ACCESS_TOKEN` si `permitirSinMP` es true, o se
 *    reporta sin simular una pasarela.
 * 5. Envía el correo en papel blanco («Papel y Pino», sin emojis) usando
 *    `EMAIL_USER` / `EMAIL_PASS` (misma configuración que `cuenta-email.ts`).
 */

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** Calcula la semana ISO (`YYYY-WW`) para una fecha interpretada en America/Mexico_City. */
export function semanaIsoMx(ahora: Date = new Date()): string {
  const clave = diaClaveMx(ahora); // "YYYY-MM-DD" en America/Mexico_City
  const [y, m, d] = clave.split("-").map(Number);
  const fechaUtc = new Date(Date.UTC(y, m - 1, d));
  // ISO 8601: jueves decide el año de la semana
  const diaSemana = fechaUtc.getUTCDay() || 7; // 1 (lun) .. 7 (dom)
  fechaUtc.setUTCDate(fechaUtc.getUTCDate() + 4 - diaSemana);
  const inicioAnio = new Date(Date.UTC(fechaUtc.getUTCFullYear(), 0, 1));
  const numSemana = Math.ceil(((fechaUtc.getTime() - inicioAnio.getTime()) / 86400000 + 1) / 7);
  return `${fechaUtc.getUTCFullYear()}-${String(numSemana).padStart(2, "0")}`;
}

export function formatPesosDesdeCentavos(centavos: number): string {
  return (centavos / 100).toLocaleString("es-MX", {
    style: "currency",
    currency: "MXN",
    minimumFractionDigits: 2,
  });
}

function escapar(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export interface ClienteConSaldo {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  recordatoriosPausados: boolean;
  saldoCentavos: number;
  yaEnviadoEstaSemana: boolean;
  ultimoRecordatorio: {
    id: string;
    semana: string;
    estado: string;
    montoCentavos: number;
    linkPago: string | null;
    enviadoAt: Date;
    modoPrueba: boolean;
  } | null;
}

/** Lista todos los clientes activos con saldo > 0 en el libro contable. */
export async function listarClientesConSaldo(semana?: string): Promise<ClienteConSaldo[]> {
  const semanaActual = semana || semanaIsoMx();

  // SUM simple de CustomerLedgerEntry.amount (pagos ya son negativos).
  const saldos = await prisma.customerLedgerEntry.groupBy({
    by: ["customerId"],
    _sum: { amount: true },
  });

  const conDeuda = saldos
    .map((s) => ({ customerId: s.customerId, saldoCentavos: s._sum.amount ?? 0 }))
    .filter((s) => s.saldoCentavos > 0);

  if (conDeuda.length === 0) return [];

  const saldoMap = new Map(conDeuda.map((s) => [s.customerId, s.saldoCentavos]));
  const ids = conDeuda.map((s) => s.customerId);

  const clientes = await prisma.customer.findMany({
    where: { id: { in: ids }, isActive: true },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      recordatoriosPausados: true,
      recordatorios: {
        orderBy: { enviadoAt: "desc" },
        take: 1,
        select: {
          id: true,
          semana: true,
          estado: true,
          montoCentavos: true,
          linkPago: true,
          enviadoAt: true,
          modoPrueba: true,
        },
      },
    },
  });

  const enviadosSemana = await prisma.recordatorioPago.findMany({
    where: {
      customerId: { in: ids },
      semana: semanaActual,
      estado: "enviado",
    },
    select: { customerId: true },
  });
  const yaEnviadoSet = new Set(enviadosSemana.map((r) => r.customerId));

  return clientes
    .map((c) => ({
      id: c.id,
      name: c.name,
      email: c.email,
      phone: c.phone,
      recordatoriosPausados: c.recordatoriosPausados,
      saldoCentavos: saldoMap.get(c.id) ?? 0,
      yaEnviadoEstaSemana: yaEnviadoSet.has(c.id),
      ultimoRecordatorio: c.recordatorios[0] ?? null,
    }))
    .sort((a, b) => b.saldoCentavos - a.saldoCentavos);
}

/**
 * Crea una preferencia de MercadoPago (Checkout Pro) por el saldo exacto
 * del cliente, reutilizando el mismo patrón de `src/app/api/restaurant/checkout/route.ts`.
 */
export async function crearPreferenciaSaldoMP(args: {
  customerId: string;
  customerName: string;
  customerEmail: string | null;
  montoCentavos: number;
  semana: string;
  baseUrl: string;
}): Promise<
  | { ok: true; preferenceId: string; initPoint: string }
  | { ok: false; code: "SIN_CREDENCIAL" | "ERROR_MP"; error: string }
> {
  const token = process.env.MP_ACCESS_TOKEN;
  if (!token) {
    return {
      ok: false,
      code: "SIN_CREDENCIAL",
      error: "MP_ACCESS_TOKEN no está configurado en este entorno.",
    };
  }

  try {
    const client = new MercadoPagoConfig({ accessToken: token });
    const preferenceApi = new Preference(client);
    const montoPesos = Math.round(args.montoCentavos) / 100;
    const externalRef = `SALDO:${args.customerId}:${args.semana}`;

    const result = await preferenceApi.create({
      body: {
        items: [
          {
            id: `saldo-${args.customerId}-${args.semana}`,
            title: `Saldo pendiente Hangar 5 · ${args.customerName}`,
            quantity: 1,
            unit_price: montoPesos,
            currency_id: "MXN",
          },
        ],
        payer:
          args.customerEmail && EMAIL_RE.test(args.customerEmail)
            ? { name: args.customerName, email: args.customerEmail }
            : undefined,
        back_urls: {
          success: `${args.baseUrl}/cuenta?pago=aprobado`,
          failure: `${args.baseUrl}/cuenta?pago=rechazado`,
          pending: `${args.baseUrl}/cuenta?pago=pendiente`,
        },
        auto_return: "approved",
        notification_url: `${args.baseUrl}/api/restaurant/webhook`,
        external_reference: externalRef,
        metadata: {
          tipo: "recordatorio_saldo",
          customerId: args.customerId,
          semana: args.semana,
          montoCentavos: args.montoCentavos,
        },
      },
    });

    if (!result.id || !result.init_point) {
      return {
        ok: false,
        code: "ERROR_MP",
        error: "MercadoPago no devolvió init_point para la preferencia.",
      };
    }

    return {
      ok: true,
      preferenceId: result.id,
      initPoint: result.init_point,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      code: "ERROR_MP",
      error: `Error al crear preferencia en MercadoPago: ${msg}`,
    };
  }
}

export function construirHtmlRecordatorio(args: {
  clienteNombre: string;
  montoCentavos: number;
  linkPago: string | null;
  urlCuenta: string;
  fechaLegible: string;
  modoPrueba: boolean;
  correoOriginal: string | null;
}): string {
  const montoTexto = formatPesosDesdeCentavos(args.montoCentavos);
  const bannerPrueba = args.modoPrueba
    ? `<tr><td style="padding:12px 28px;background:#FAF7F2;border-bottom:1px solid #E7DED2;">
         <p style="margin:0;font-size:12px;color:#9A5B2C;font-weight:600;">
           MODO PRUEBA — Destinatario original del cliente: ${escapar(args.correoOriginal || "(sin correo registrado)")}
         </p>
       </td></tr>`
    : "";

  const bloqueBotonPago = args.linkPago
    ? `<a href="${escapar(args.linkPago)}"
          style="display:inline-block;padding:13px 24px;background:#3A5A44;color:#FFFFFF;
                 text-decoration:none;border-radius:8px;font-size:14px;font-weight:600;">
         Pagar ${escapar(montoTexto)} con Mercado Pago
       </a>`
    : `<p style="margin:0;padding:12px 14px;background:#FAF7F2;border:1px solid #E7DED2;border-radius:8px;font-size:12px;color:#706964;">
         El enlace directo de Mercado Pago no se pudo generar en este entorno (falta MP_ACCESS_TOKEN).
       </p>`;

  return `<!doctype html>
<html lang="es">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#FAF7F2;font-family:-apple-system,'Segoe UI',Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#FAF7F2;padding:24px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"
             style="max-width:560px;background:#FFFEFB;border:1px solid #E7DED2;border-radius:12px;overflow:hidden;">
        ${bannerPrueba}
        <tr><td style="padding:28px 28px 12px 28px;">
          <p style="margin:0;font-size:11px;letter-spacing:.18em;text-transform:uppercase;color:#706964;">
            Hangar 5 · El Peñón
          </p>
          <h1 style="margin:10px 0 0 0;font-size:24px;font-weight:400;color:#1C1917;letter-spacing:-.01em;">
            Recordatorio de saldo pendiente
          </h1>
          <p style="margin:12px 0 0 0;font-size:14px;color:#57534E;line-height:1.5;">
            Hola ${escapar(args.clienteNombre)}, te compartimos el resumen de tu saldo abierto al ${escapar(args.fechaLegible)}.
          </p>
        </td></tr>

        <tr><td style="padding:12px 28px 20px 28px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0"
                 style="background:#FAF7F2;border:1px solid #E7DED2;border-radius:10px;">
            <tr><td style="padding:18px 20px;">
              <p style="margin:0;font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:#706964;">
                Saldo pendiente
              </p>
              <p style="margin:6px 0 0 0;font-size:30px;font-weight:700;color:#1C1917;letter-spacing:-.02em;">
                ${escapar(montoTexto)}
              </p>
              <p style="margin:4px 0 0 0;font-size:12px;color:#706964;">
                Pesos mexicanos (MXN), IVA incluido.
              </p>
            </td></tr>
          </table>
        </td></tr>

        <tr><td style="padding:4px 28px 20px 28px;">
          ${bloqueBotonPago}
          <p style="margin:16px 0 0 0;font-size:13px;color:#57534E;line-height:1.5;">
            ¿Ya realizaste tu pago o quieres revisar tus movimientos?
            <a href="${escapar(args.urlCuenta)}" style="color:#3A5A44;font-weight:600;text-decoration:underline;">
              Ya pagué / Ir a mi cuenta
            </a>
          </p>
          <p style="margin:8px 0 0 0;font-size:12px;color:#706964;">
            Si pagaste en efectivo o transferencia recientemente, solo responde a este correo con tu comprobante para conciliar tu saldo.
          </p>
        </td></tr>

        <tr><td style="padding:16px 28px 28px 28px;">
          <p style="margin:0;font-size:12px;color:#706964;border-top:1px solid #E7DED2;padding-top:16px;">
            Gracias por ser parte de Hangar 5.<br>
            El Peñón, Temascaltepec
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

export interface ResultadoEjecucionRecordatorios {
  semana: string;
  modoPrueba: boolean;
  correoPrueba: string | null;
  mpConfigurado: boolean;
  emailConfigurado: boolean;
  totalCandidatos: number;
  enviados: number;
  omitidosYaEnviados: number;
  omitidosPausados: number;
  omitidosSinCorreo: number;
  errores: number;
  detalle: Array<{
    customerId: string;
    customerName: string;
    destinatario: string | null;
    montoCentavos: number;
    estado: "enviado" | "error" | "omitido";
    motivo?: string;
    linkPago: string | null;
    recordatorioId?: string;
  }>;
}

export async function ejecutarRecordatoriosSemanales(opciones: {
  /** Base URL pública para back_urls y webhook (ej. https://hangar5.onrender.com). */
  baseUrl: string;
  /** Si se pasa un correo aquí, TODOS los correos van a este único destinatario (modo prueba). */
  correoPrueba?: string | null;
  /** Solo simular sin mandar correos reales ni escribir en DB (vista previa). */
  dryRun?: boolean;
  /** Limitar a un solo customerId (útil para pruebas puntuales). */
  soloCustomerId?: string | null;
  /** Override opcional de semana (por defecto semana ISO actual en America/Mexico_City). */
  semana?: string;
  /**
   * En producción normal, si falta MP_ACCESS_TOKEN no se manda un correo roto
   * sin link de pago (se marca error y se avisa). En modo prueba se puede
   * activar `enviarAunqueFalteMP: true` para probar el diseño del correo.
   */
  enviarAunqueFalteMP?: boolean;
}): Promise<ResultadoEjecucionRecordatorios> {
  const semana = opciones.semana || semanaIsoMx();
  const correoPrueba = opciones.correoPrueba?.trim() || null;
  const modoPrueba = Boolean(correoPrueba);
  const dryRun = Boolean(opciones.dryRun);
  const mpConfigurado = Boolean(process.env.MP_ACCESS_TOKEN);
  const emailUser = process.env.EMAIL_USER;
  const emailPass = process.env.EMAIL_PASS;
  const emailConfigurado = Boolean(emailUser && emailPass);

  if (modoPrueba && correoPrueba && !EMAIL_RE.test(correoPrueba)) {
    throw new Error("El correo de prueba no tiene un formato válido.");
  }

  let candidatos = await listarClientesConSaldo(semana);
  if (opciones.soloCustomerId) {
    candidatos = candidatos.filter((c) => c.id === opciones.soloCustomerId);
  }

  const res: ResultadoEjecucionRecordatorios = {
    semana,
    modoPrueba,
    correoPrueba,
    mpConfigurado,
    emailConfigurado,
    totalCandidatos: candidatos.length,
    enviados: 0,
    omitidosYaEnviados: 0,
    omitidosPausados: 0,
    omitidosSinCorreo: 0,
    errores: 0,
    detalle: [],
  };

  const transporter =
    emailConfigurado && !dryRun
      ? nodemailer.createTransport({
          service: "gmail",
          auth: { user: emailUser, pass: emailPass },
        })
      : null;

  const fechaLegible = fechaLargaMx(new Date());
  const urlCuenta = `${opciones.baseUrl.replace(/\/$/, "")}/cuenta`;

  for (const c of candidatos) {
    // 1. Pausado manualmente
    if (c.recordatoriosPausados) {
      res.omitidosPausados++;
      res.detalle.push({
        customerId: c.id,
        customerName: c.name,
        destinatario: c.email,
        montoCentavos: c.saldoCentavos,
        estado: "omitido",
        motivo: "Recordatorios pausados para este cliente",
        linkPago: null,
      });
      continue;
    }

    // 2. Ya se envió esta semana (protección contra duplicados)
    if (c.yaEnviadoEstaSemana) {
      res.omitidosYaEnviados++;
      res.detalle.push({
        customerId: c.id,
        customerName: c.name,
        destinatario: c.email,
        montoCentavos: c.saldoCentavos,
        estado: "omitido",
        motivo: `Ya enviado en la semana ${semana}`,
        linkPago: c.ultimoRecordatorio?.linkPago ?? null,
      });
      continue;
    }

    // 3. Destinatario final
    const destinatario = modoPrueba ? correoPrueba! : c.email?.trim() || "";
    if (!EMAIL_RE.test(destinatario)) {
      res.omitidosSinCorreo++;
      res.detalle.push({
        customerId: c.id,
        customerName: c.name,
        destinatario: c.email,
        montoCentavos: c.saldoCentavos,
        estado: "omitido",
        motivo: "Sin correo electrónico válido registrado",
        linkPago: null,
      });
      continue;
    }

    // En dryRun no creamos preferencia en MP ni enviamos correo ni guardamos en DB
    if (dryRun) {
      res.detalle.push({
        customerId: c.id,
        customerName: c.name,
        destinatario,
        montoCentavos: c.saldoCentavos,
        estado: "omitido",
        motivo: mpConfigurado
          ? "Vista previa (dryRun) — listo para generar link MP y enviar"
          : "Vista previa (dryRun) — falta MP_ACCESS_TOKEN en este entorno",
        linkPago: null,
      });
      continue;
    }

    // 4. Crear preferencia de MercadoPago por el saldo exacto
    const mp = await crearPreferenciaSaldoMP({
      customerId: c.id,
      customerName: c.name,
      customerEmail: c.email,
      montoCentavos: c.saldoCentavos,
      semana,
      baseUrl: opciones.baseUrl.replace(/\/$/, ""),
    });

    const linkPago = mp.ok ? mp.initPoint : null;
    const mpPreferenceId = mp.ok ? mp.preferenceId : null;

    // Si falló MercadoPago y no se pidió explícitamente enviar sin link en prueba, registrar error
    if (!mp.ok && !(modoPrueba && opciones.enviarAunqueFalteMP)) {
      const reg = await prisma.recordatorioPago.upsert({
        where: { customerId_semana: { customerId: c.id, semana } },
        create: {
          customerId: c.id,
          montoCentavos: c.saldoCentavos,
          linkPago: null,
          mpPreferenceId: null,
          destinatario,
          modoPrueba,
          estado: "error",
          errorDetalle: mp.error,
          semana,
        },
        update: {
          montoCentavos: c.saldoCentavos,
          destinatario,
          modoPrueba,
          estado: "error",
          errorDetalle: mp.error,
          enviadoAt: new Date(),
        },
      });
      res.errores++;
      res.detalle.push({
        customerId: c.id,
        customerName: c.name,
        destinatario,
        montoCentavos: c.saldoCentavos,
        estado: "error",
        motivo: mp.error,
        linkPago: null,
        recordatorioId: reg.id,
      });
      continue;
    }

    // 5. Enviar correo
    if (!transporter) {
      const errEmail = "Falta configurar EMAIL_USER y EMAIL_PASS para enviar correos.";
      const reg = await prisma.recordatorioPago.upsert({
        where: { customerId_semana: { customerId: c.id, semana } },
        create: {
          customerId: c.id,
          montoCentavos: c.saldoCentavos,
          linkPago,
          mpPreferenceId,
          destinatario,
          modoPrueba,
          estado: "error",
          errorDetalle: errEmail,
          semana,
        },
        update: {
          montoCentavos: c.saldoCentavos,
          linkPago,
          mpPreferenceId,
          destinatario,
          modoPrueba,
          estado: "error",
          errorDetalle: errEmail,
          enviadoAt: new Date(),
        },
      });
      res.errores++;
      res.detalle.push({
        customerId: c.id,
        customerName: c.name,
        destinatario,
        montoCentavos: c.saldoCentavos,
        estado: "error",
        motivo: errEmail,
        linkPago,
        recordatorioId: reg.id,
      });
      continue;
    }

    try {
      const montoTexto = formatPesosDesdeCentavos(c.saldoCentavos);
      const html = construirHtmlRecordatorio({
        clienteNombre: c.name,
        montoCentavos: c.saldoCentavos,
        linkPago,
        urlCuenta,
        fechaLegible,
        modoPrueba,
        correoOriginal: c.email,
      });

      const asuntoBase = `Recordatorio de saldo (${montoTexto}) · Hangar 5`;
      await transporter.sendMail({
        from: `"Hangar 5" <${emailUser}>`,
        to: destinatario,
        bcc: modoPrueba ? undefined : emailUser,
        subject: modoPrueba ? `[PRUEBA] ${asuntoBase} · ${c.name}` : asuntoBase,
        html,
        text:
          `${modoPrueba ? `[MODO PRUEBA - original: ${c.email || "sin correo"}]\n\n` : ""}` +
          `Hola ${c.name},\n\n` +
          `Tienes un saldo pendiente de ${montoTexto} en Hangar 5 al ${fechaLegible}.\n\n` +
          (linkPago
            ? `Paga en línea con Mercado Pago: ${linkPago}\n\n`
            : `(Enlace de Mercado Pago no generado: falta MP_ACCESS_TOKEN en este entorno)\n\n`) +
          `Ya pagué / Ir a mi cuenta: ${urlCuenta}\n\n` +
          `Hangar 5 · El Peñón, Temascaltepec\n`,
      });

      const reg = await prisma.recordatorioPago.upsert({
        where: { customerId_semana: { customerId: c.id, semana } },
        create: {
          customerId: c.id,
          montoCentavos: c.saldoCentavos,
          linkPago,
          mpPreferenceId,
          destinatario,
          modoPrueba,
          estado: "enviado",
          errorDetalle: mp.ok ? null : mp.error,
          semana,
        },
        update: {
          montoCentavos: c.saldoCentavos,
          linkPago,
          mpPreferenceId,
          destinatario,
          modoPrueba,
          estado: "enviado",
          errorDetalle: mp.ok ? null : mp.error,
          enviadoAt: new Date(),
        },
      });

      res.enviados++;
      res.detalle.push({
        customerId: c.id,
        customerName: c.name,
        destinatario,
        montoCentavos: c.saldoCentavos,
        estado: "enviado",
        motivo: mp.ok ? undefined : mp.error,
        linkPago,
        recordatorioId: reg.id,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const reg = await prisma.recordatorioPago.upsert({
        where: { customerId_semana: { customerId: c.id, semana } },
        create: {
          customerId: c.id,
          montoCentavos: c.saldoCentavos,
          linkPago,
          mpPreferenceId,
          destinatario,
          modoPrueba,
          estado: "error",
          errorDetalle: `No se pudo enviar el correo: ${msg}`,
          semana,
        },
        update: {
          montoCentavos: c.saldoCentavos,
          linkPago,
          mpPreferenceId,
          destinatario,
          modoPrueba,
          estado: "error",
          errorDetalle: `No se pudo enviar el correo: ${msg}`,
          enviadoAt: new Date(),
        },
      });
      res.errores++;
      res.detalle.push({
        customerId: c.id,
        customerName: c.name,
        destinatario,
        montoCentavos: c.saldoCentavos,
        estado: "error",
        motivo: `No se pudo enviar el correo: ${msg}`,
        linkPago,
        recordatorioId: reg.id,
      });
    }
  }

  return res;
}
