import { prisma } from "@/lib/prisma";

/**
 * Crea el servicio "Fogata" ($250 por unidad).
 *
 * Pablo: "un servicio que se llame fogata... Tiene el mismo tratamiento que
 * un vuelo prácticamente y la idea es que se puedan poner unidades. Cada
 * unidad cuesta 250 pesos."
 *
 * Idempotente: si ya existe, no duplica.
 */
async function main() {
  const existe = await prisma.item.findFirst({
    where: { name: "Fogata" },
  });

  if (existe) {
    console.log(`  Ya existe: ${existe.name} · $${existe.price / 100} · activo=${existe.active}`);
    return;
  }

  const item = await prisma.item.create({
    data: {
      name: "Fogata",
      slug: "fogata",
      type: "fogata",
      price: 25000, // centavos = $250
      capacity: "1 unidad",
      description:
        "Leña seca, encendido y todo listo para la noche. Se cobra por fogata.",
      active: true,
      featured: false,
    },
  });

  console.log(`  ✓ Creado: ${item.name} · $${item.price / 100} · tipo ${item.type} · id ${item.id}`);
}

main()
  .catch((e) => {
    console.error("  Error:", e.message);
    process.exit(1);
  })
  .finally(() => process.exit(0));
