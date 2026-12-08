/**
 * Corre la migración a grados en cada arranque.
 *
 * Es idempotente: si ya hay grados no crea nada, solo rellena lo que falte.
 * Se ejecuta después de `prisma db push` y antes de `next start`, para que
 * el esquema nuevo ya exista cuando la pantalla de nómina lo consulte.
 *
 * Si falla, NO debe tumbar el arranque del servidor: la app tiene que
 * levantar aunque la nómina se quede sin grados un rato. Se avisa en el log
 * y se sigue.
 */
import { migrarAGrados } from "../src/lib/migrar-grados";
import { prisma } from "../src/lib/prisma";

migrarAGrados()
  .then((r) => {
    if (r.gradosCreados || r.asignados || r.diasRellenados) {
      console.log(
        `[nomina] Grados: ${r.gradosCreados} creados, ${r.asignados} asignados, ${r.diasRellenados} días etiquetados.`
      );
    }
  })
  .catch((e) => {
    console.error("[nomina] No se pudo migrar a grados:", e);
  })
  .finally(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
