import { prisma } from "@/lib/prisma";

/**
 * Da de alta 3 productos nuevos SOLO para el Café del Despegue.
 *
 * Pablo: "Pongamos el plátano en 20 y la manzana en 30 y el cuernito en 65
 * pesos y nos vamos con eso. Solo para el despegue. Nada en el Hangar
 * cocina."
 *
 * Los costos vienen del ticket de Fresko Avandaro:
 *   Plátano      $37.02 / 12 pzas  =  $3.09
 *   Manzana     $143.30 / 10 pzas  = $14.33
 *   Cuerno      $115.50 / 8 pzas   = $14.44
 *   Jamón 35 g  $95/kg             =  $3.33
 *   Queso 30 g  $117/kg            =  $3.51
 *   Cuernito                          $21.28
 *
 * Margen bruto a los precios que puso Pablo:
 *   Plátano   $20 → 84.5%
 *   Manzana   $30 → 52.2%
 *   Cuernito  $65 → 67.3%
 *
 * Idempotente: si ya existe, no duplica.
 */

const UBICACION_CAFE = "cafe";

const PRODUCTOS = [
  {
    name: "Plátano",
    description:
      "Plátano Tabasco maduro, dulce y en su punto. El snack más simple para seguir el día.",
    basePrice: 2000, // $20
    imageUrl: "/img/menu/platano.jpg",
    sortOrder: 900,
  },
  {
    name: "Manzana",
    description:
      "Manzana Royal Gala, crujiente y refrescante. Perfecta para acompañar el café.",
    basePrice: 3000, // $30
    imageUrl: "/img/menu/manzana.jpg",
    sortOrder: 901,
  },
  {
    name: "Cuernito Jamón y Queso",
    description:
      "Cuernito dorado relleno de jamón de pavo y queso gouda, recién horneado.",
    basePrice: 6500, // $65
    imageUrl: "/img/menu/cuernito-jamon-queso.jpg",
    sortOrder: 902,
  },
];

async function main() {
  /* Categoría "Cafetería Comida" — donde van los alimentos del café. */
  const categoria = await prisma.category.findFirst({
    where: { name: "Cafetería Comida" },
  });
  if (!categoria) {
    throw new Error("No encontré la categoría 'Cafetería Comida'");
  }

  const ubicacion = await prisma.ubicacion.findFirst({
    where: { clave: UBICACION_CAFE },
  });
  if (!ubicacion) {
    throw new Error(`No encontré la ubicación '${UBICACION_CAFE}'`);
  }

  for (const p of PRODUCTOS) {
    const existe = await prisma.menuItem.findFirst({ where: { name: p.name } });
    if (existe) {
      console.log(`  ya existe: ${existe.name} · $${existe.basePrice / 100}`);
      continue;
    }

    const item = await prisma.menuItem.create({
      data: {
        categoryId: categoria.id,
        name: p.name,
        description: p.description,
        basePrice: p.basePrice,
        imageUrl: p.imageUrl,
        isActive: true,
        prepStation: "COCINA",
        estimatedPrepMinutes: 2,
        sortOrder: p.sortOrder,
        ubicaciones: {
          create: [{ ubicacionId: ubicacion.id }],
        },
      },
    });

    console.log(
      `  ✓ ${item.name} · $${item.basePrice / 100} · id ${item.id} · solo ${UBICACION_CAFE}`
    );
  }
}

main()
  .catch((e) => {
    console.error("  Error:", e.message);
    process.exit(1);
  })
  .finally(() => process.exit(0));
