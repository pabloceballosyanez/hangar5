/**
 * Crea el servicio "Fogata" en la tabla Item si aún no existe.
 *
 * Es idempotente: busca por slug = "fogata". Si ya existe, no sobreescribe
 * precio ni descripción (para respetar cambios hechos desde Admin).
 * Se ejecuta en `npm start` después de `prisma db push` y antes de `next start`.
 */
import { prisma } from "../src/lib/prisma";

async function main() {
  const existente = await prisma.item.findUnique({
    where: { slug: "fogata" },
    select: { id: true, name: true, price: true, type: true, active: true },
  });

  if (existente) {
    console.log(
      `[servicios] Fogata ya existe (${existente.id} · tipo=${existente.type} · $${(existente.price / 100).toFixed(2)} · active=${existente.active}).`
    );
    return;
  }

  const creado = await prisma.item.create({
    data: {
      name: "Fogata",
      slug: "fogata",
      type: "fogata",
      description: "Servicio de fogata con leña preparada para huéspedes. Se cobra por unidad.",
      price: 25000,
      capacity: "1 unidad",
      image: "/img/items/fogata/01.jpg",
      featured: false,
      active: true,
    },
  });

  console.log(
    `[servicios] Creado servicio Fogata (${creado.id} · tipo=${creado.type} · $${(creado.price / 100).toFixed(2)}).`
  );
}

main()
  .catch((e) => {
    console.error("[servicios] Error asegurando Fogata:", e);
  })
  .finally(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
