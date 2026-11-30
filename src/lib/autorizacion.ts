import { prisma } from "@/lib/prisma";
import { verifyPassword } from "@/lib/auth";
import { puede } from "@/lib/permisos";

/**
 * Autorización de supervisor por PIN.
 *
 * ── Por qué es una librería y no código suelto ───────────────────────
 * El mismo bloque estaba copiado en la cancelación de una orden y en el
 * borrado de un servicio. Ahora los descuentos necesitan exactamente lo
 * mismo, y una tercera copia es una tercera oportunidad de que una quede
 * distinta de las otras (que es justo lo que ya pasó con los permisos de
 * acceso y provocó el círculo del login).
 *
 * Autorizan los roles que pueden "admin": SUPER_ADMIN y GERENTE. Pablo:
 * "Eso lo debe aprobar el administrador como Cheny o yo".
 *
 * También acepta la llave maestra (ADMIN_PASSWORD) para pruebas y para
 * cuando Pablo entra desde el panel de reservas.
 */

export type Autorizacion = {
  ok: boolean;
  nombre?: string;
  staffId?: string;
  rol?: string;
  motivo?: string;
};

export async function autorizarSupervisor(clave: string): Promise<Autorizacion> {
  if (!clave) return { ok: false, motivo: "Falta el PIN de autorización" };

  const maestra = process.env.ADMIN_PASSWORD;
  if (maestra && clave === maestra) {
    return { ok: true, nombre: "Llave maestra", staffId: undefined, rol: "SUPER_ADMIN" };
  }

  if (!/^\d{4}$/.test(clave)) {
    return { ok: false, motivo: "El PIN debe ser de 4 dígitos" };
  }

  const candidatos = await prisma.staff.findMany({
    where: { isActive: true, pin: { not: null } },
    select: { id: true, name: true, role: true, pin: true },
  });

  for (const c of candidatos) {
    /* Solo quien administra puede autorizar un descuento. */
    if (!puede(c.role, "admin")) continue;

    const coincide = c.pin!.includes(":")
      ? await verifyPassword(clave, c.pin!)
      : c.pin === clave;

    if (coincide) {
      return { ok: true, nombre: c.name, staffId: c.id, rol: c.role };
    }
  }

  return { ok: false, motivo: "PIN no válido, o quien autoriza no tiene permiso de administrador" };
}

/**
 * Calcula el descuento de un renglón.
 *
 * @param precioUnitario  centavos
 * @param cantidad        piezas
 * @param tipo            "PORCENTAJE" | "MONTO"
 * @param valor           el 10 (por ciento) o los 5000 (centavos)
 * @returns subtotal, descuento y total, todo en centavos
 */
export function calcularDescuento(
  precioUnitario: number,
  cantidad: number,
  tipo: "PORCENTAJE" | "MONTO" | null | undefined,
  valor: number | null | undefined
): { subtotal: number; descuento: number; total: number } {
  const subtotal = precioUnitario * cantidad;

  if (!tipo || !valor || valor <= 0) {
    return { subtotal, descuento: 0, total: subtotal };
  }

  let descuento =
    tipo === "PORCENTAJE"
      ? Math.round((subtotal * Math.min(valor, 100)) / 100)
      : valor;

  /* Nunca puede quedar negativo: si el descuento supera el precio, se topa
     al subtotal. Un total negativo rompería el cierre de la cuenta y el
     libro del cliente. */
  descuento = Math.max(0, Math.min(descuento, subtotal));

  return { subtotal, descuento, total: subtotal - descuento };
}
