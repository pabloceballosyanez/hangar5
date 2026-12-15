import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import {
  ejecutarRecordatoriosSemanales,
  listarClientesConSaldo,
  semanaIsoMx,
} from "@/lib/recordatorio-pago";

export const dynamic = "force-dynamic";

function resolverBaseUrl(req: NextRequest): string {
  return (
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.NEXT_PUBLIC_URL ||
    req.nextUrl.origin ||
    "https://hangar5.onrender.com"
  );
}

/**
 * GET /api/admin/restaurant/recordatorios
 *
 * Devuelve:
 *   · `semanaActual`: "YYYY-WW" en America/Mexico_City
 *   · `mpConfigurado` / `emailConfigurado`: estado real de credenciales
 *   · `clientes`: clientes con saldo > 0, con estado de pausa y si ya se envió esta semana
 *   · `historial`: últimos 100 registros de RecordatorioPago (más recientes primero)
 */
export async function GET() {
  try {
    const semanaActual = semanaIsoMx();
    const [clientes, historial] = await Promise.all([
      listarClientesConSaldo(semanaActual),
      prisma.recordatorioPago.findMany({
        orderBy: { enviadoAt: "desc" },
        take: 100,
        include: {
          customer: { select: { id: true, name: true, email: true, recordatoriosPausados: true } },
        },
      }),
    ]);

    return NextResponse.json({
      semanaActual,
      mpConfigurado: Boolean(process.env.MP_ACCESS_TOKEN),
      emailConfigurado: Boolean(process.env.EMAIL_USER && process.env.EMAIL_PASS),
      cronSecretConfigurado: Boolean(process.env.CRON_SECRET),
      clientes,
      historial,
    });
  } catch (err) {
    console.error("[GET /api/admin/restaurant/recordatorios]", err);
    return NextResponse.json(
      { error: "Error al cargar los recordatorios" },
      { status: 500 }
    );
  }
}

const ejecutarSchema = z.object({
  /** Si se indica un correo, TODOS los correos salen a ese único destinatario (modo prueba). */
  correoPrueba: z.string().email("Correo de prueba inválido").optional().nullable(),
  /** Vista previa sin enviar correos ni escribir en DB. */
  dryRun: z.boolean().optional().default(false),
  /** Enviar solo a un cliente puntual (opcional). */
  soloCustomerId: z.string().optional().nullable(),
  /** En modo prueba, permitir probar el correo aunque falte MP_ACCESS_TOKEN en local. */
  enviarAunqueFalteMP: z.boolean().optional().default(false),
  /** Para disparo real (sin correoPrueba y sin dryRun), exigir confirmación explícita. */
  confirmarEnvioReal: z.boolean().optional().default(false),
});

/**
 * POST /api/admin/restaurant/recordatorios
 *
 * Ejecuta la ronda de recordatorios (modo prueba a un solo correo, dryRun o envío real).
 * Por seguridad, el envío real a clientes exige `confirmarEnvioReal: true`.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const parsed = ejecutarSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Parámetros inválidos", detalle: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { correoPrueba, dryRun, soloCustomerId, enviarAunqueFalteMP, confirmarEnvioReal } =
      parsed.data;

    if (!correoPrueba && !dryRun && !confirmarEnvioReal) {
      return NextResponse.json(
        {
          error:
            "Por seguridad, especifica correoPrueba (modo prueba) o confirma explícitamente el envío real (confirmarEnvioReal: true).",
        },
        { status: 400 }
      );
    }

    const resultado = await ejecutarRecordatoriosSemanales({
      baseUrl: resolverBaseUrl(req),
      correoPrueba: correoPrueba || null,
      dryRun,
      soloCustomerId: soloCustomerId || null,
      enviarAunqueFalteMP: Boolean(correoPrueba && enviarAunqueFalteMP),
    });

    return NextResponse.json({ ok: true, ...resultado });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Error al ejecutar recordatorios";
    console.error("[POST /api/admin/restaurant/recordatorios]", err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
