import { prisma } from "@/lib/prisma";

/**
 * Migración a grados de nómina.
 *
 * ── Qué hace ────────────────────────────────────────────────────────────
 * Antes la paga colgaba del rol (TarifaPuesto). Ahora cuelga de un grado
 * (GradoNomina). Esta migración, si corre sobre una base donde nadie tiene
 * grado todavía:
 *
 *   1. Crea un grado por cada TarifaPuesto que ya exista, copiando sus tres
 *      montos. El nombre sale del rol: «Mesero», «Cocinero»…
 *   2. Asigna a cada persona el grado de su rol.
 *   3. Rellena `gradoNombreAlMomento` en los días ya marcados, para que el
 *      historial siga diciendo con qué se pagó.
 *
 * ── Por qué es idempotente ──────────────────────────────────────────────
 * Si ya hay grados, no crea nada nuevo y solo rellena lo que falte. Se puede
 * correr en cada arranque sin duplicar.
 *
 * ── Lo que NO toca ──────────────────────────────────────────────────────
 * No modifica montos de días ya marcados ni pagos. El historial de dinero
 * queda exactamente como está.
 */

const NOMBRE_ROL: Record<string, string> = {
  SUPER_ADMIN: "Administración",
  GERENTE: "Gerencia",
  CAJA: "Caja",
  MESERO: "Mesero",
  COCINERO: "Cocina",
  BAR: "Barra",
};

export async function migrarAGrados() {
  const tarifas = await prisma.tarifaPuesto.findMany();
  const gradosExistentes = await prisma.gradoNomina.count();

  let gradosCreados = 0;

  /* ── Siempre debe haber al menos los grados base ─────────────────────
     En producción no había NINGUNA tarifa capturada: la tabla estaba
     vacía. Consecuencia: todos los días se marcaban en $0 y nadie se
     enteraba, porque el sistema no avisaba.

     Así que si no hay grados, se crean los cuatro peldaños base en cero
     para que Pablo los llene. Los montos quedan en 0 a propósito: el
     registro diario deshabilita los botones en $0, así que no se puede
     marcar un día que no paga nada hasta que se capture la tarifa. */
  if (gradosExistentes === 0) {
    if (tarifas.length > 0) {
      for (const t of tarifas) {
        const tieneMonto = t.medioDia > 0 || t.diaNormal > 0 || t.diaExtendido > 0;
        if (!tieneMonto) continue;

        await prisma.gradoNomina.create({
          data: {
            nombre: NOMBRE_ROL[t.rol] ?? t.rol,
            grupo: "Operación",
            medioDia: t.medioDia,
            diaNormal: t.diaNormal,
            diaExtendido: t.diaExtendido,
            notas: "Creado al migrar la tarifa por rol.",
          },
        });
        gradosCreados++;
      }
    } else {
      /* Sin tarifas previas: cuatro grados vacíos, listos para capturar.
         El orden va de menor a mayor responsabilidad. */
      const base = ["Grado 1", "Grado 2", "Grado 3", "Grado 4"];
      for (let i = 0; i < base.length; i++) {
        await prisma.gradoNomina.create({
          data: {
            nombre: base[i],
            grupo: "Operación",
            orden: i,
            notas: "Captura los montos de cada turno para empezar a usarlo.",
          },
        });
        gradosCreados++;
      }
    }
  }

  /* Asignar grado a quien no tenga. Solo si hay un grado con el nombre
     exacto de su rol, para no adivinar. */
  const sinGrado = await prisma.staff.findMany({ where: { gradoId: null } });
  let asignados = 0;

  for (const s of sinGrado) {
    const nombre = NOMBRE_ROL[s.role] ?? s.role;
    const grado = await prisma.gradoNomina.findFirst({ where: { nombre } });
    if (!grado) continue;
    await prisma.staff.update({ where: { id: s.id }, data: { gradoId: grado.id } });
    asignados++;
  }

  /* Rellenar el nombre del grado en los días viejos, para que el historial
     no quede en blanco. No toca montos. */
  const diasSinGrado = await prisma.diaTrabajado.findMany({
    where: { gradoNombreAlMomento: null },
    select: { id: true, rolAlMomento: true },
  });

  let diasRellenados = 0;
  for (const d of diasSinGrado) {
    const nombre = NOMBRE_ROL[d.rolAlMomento] ?? d.rolAlMomento;
    await prisma.diaTrabajado.update({
      where: { id: d.id },
      data: { gradoNombreAlMomento: `${nombre} (por rol)` },
    });
    diasRellenados++;
  }

  return { gradosCreados, asignados, diasRellenados };
}
