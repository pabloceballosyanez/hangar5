import { prisma } from "@/lib/prisma";
import { slugify, tieneHistoria } from "@/lib/carta-historias";
import {
  estadoUbicacionOnline,
  obtenerAhoraMexico,
  type EstadoUbicacionOnline,
} from "@/lib/horario-ubicacion";
import {
  INCLUDE_MODIFICADORES_COMPLETOS,
  resolverGruposModificadores,
  extraerExtrasConCosto,
  type GrupoModificadorResuelto,
} from "@/lib/resolver-modificadores";
import { estaAgotadoHoy } from "@/lib/calcular-carrito";

export interface AlternativaCatalogo {
  id: string;
  name: string;
  basePrice: number;
  imageUrl: string | null;
  tieneObligatorios: boolean;
}

export interface PlatilloCatalogo {
  id: string;
  categoryId: string;
  name: string;
  description: string | null;
  basePrice: number;
  imageUrl: string | null;
  isActive: boolean;
  prepStation: string;
  estimatedPrepMinutes: number;
  sortOrder: number;
  slug: string;
  hasStory: boolean;
  tipoNombre: string | null;
  agotado: boolean;
  tieneObligatorios: boolean;
  obligatoriosNombres: string[];
  variants: Array<{
    id: string;
    name: string;
    priceDelta: number;
    isDefault: boolean;
  }>;
  modifierGroups: GrupoModificadorResuelto[];
  extras: Array<{ id: string; name: string; priceDelta: number }>;
  alternativas: AlternativaCatalogo[];
}

export interface CategoriaCatalogo {
  id: string;
  name: string;
  sortOrder: number;
  kind: string;
  isActive: boolean;
  imageUrl: string | null;
  menuItems: PlatilloCatalogo[];
}

export interface UbicacionConEstado {
  id: string;
  clave: string;
  nombre: string;
  puntoRecogida: string;
  puntoRecogidaCorto: string;
  estado: EstadoUbicacionOnline;
}

/**
 * Devuelve las categorías y platillos de una ubicación con:
 *   · `modifierGroups` completos (heredados por TipoProducto + propios; obligatorios SIEMPRE incluidos aunque cuesten $0)
 *   · `extras` (`priceDelta > 0`) para compatibilidad con `/restaurante` y `/despegue`
 *   · `agotado` (manual por ubicación para hoy en hora centro) + hasta 3 `alternativas` disponibles
 */
export async function obtenerCategoriasUbicacion(
  ubicacionId: string,
  ahora: Date = new Date()
): Promise<CategoriaCatalogo[]> {
  const hoyYmd = obtenerAhoraMexico(ahora).ymd;

  const categories = await prisma.category.findMany({
    where: {
      isActive: true,
      menuItems: {
        some: {
          isActive: true,
          ubicaciones: { some: { ubicacionId, disponible: true } },
        },
      },
    },
    include: {
      menuItems: {
        where: {
          isActive: true,
          ubicaciones: { some: { ubicacionId, disponible: true } },
        },
        include: {
          variants: {
            orderBy: { isDefault: "desc" },
            select: { id: true, name: true, priceDelta: true, isDefault: true },
          },
          ubicaciones: {
            where: { ubicacionId },
            select: { disponible: true, agotadoManual: true, agotadoFecha: true },
          },
          ...INCLUDE_MODIFICADORES_COMPLETOS,
        },
        orderBy: { sortOrder: "asc" },
      },
    },
    orderBy: { sortOrder: "asc" },
  });

  // Primera pasada: construir platillos con grupos resueltos y bandera agotado
  const categoriasBase = categories.map((cat) => {
    const items = cat.menuItems.map((item) => {
      const modifierGroups = resolverGruposModificadores(item);
      const extras = extraerExtrasConCosto(modifierGroups);
      const obligatorios = modifierGroups.filter((g) => g.isRequired);
      const marca = item.ubicaciones[0];
      const agotado = estaAgotadoHoy(marca, hoyYmd);

      return {
        id: item.id,
        categoryId: item.categoryId,
        name: item.name,
        description: item.description,
        basePrice: item.basePrice,
        imageUrl: item.imageUrl,
        isActive: item.isActive,
        prepStation: item.prepStation,
        estimatedPrepMinutes: item.estimatedPrepMinutes,
        sortOrder: item.sortOrder,
        slug: slugify(item.name),
        hasStory: tieneHistoria(item.name),
        tipoNombre: item.tipo?.nombre ?? null,
        agotado,
        tieneObligatorios: obligatorios.length > 0,
        obligatoriosNombres: obligatorios.map((g) => g.name),
        variants: item.variants,
        modifierGroups,
        extras,
        alternativas: [] as AlternativaCatalogo[],
      };
    });

    return {
      id: cat.id,
      name: cat.name,
      sortOrder: cat.sortOrder,
      kind: cat.kind,
      isActive: cat.isActive,
      imageUrl: cat.imageUrl,
      menuItems: items,
    };
  });

  const todosDisponibles = categoriasBase.flatMap((c) => c.menuItems.filter((i) => !i.agotado));

  // Segunda pasada: poblar hasta 3 alternativas para cada platillo agotado
  for (const cat of categoriasBase) {
    const disponiblesCat = cat.menuItems.filter((i) => !i.agotado);
    for (const item of cat.menuItems) {
      if (!item.agotado) continue;
      const pool = disponiblesCat.length > 0 ? disponiblesCat : todosDisponibles;
      item.alternativas = pool
        .filter((cand) => cand.id !== item.id)
        .sort((a, b) => {
          const diff = Math.abs(a.basePrice - item.basePrice) - Math.abs(b.basePrice - item.basePrice);
          return diff !== 0 ? diff : a.sortOrder - b.sortOrder;
        })
        .slice(0, 3)
        .map((c) => ({
          id: c.id,
          name: c.name,
          basePrice: c.basePrice,
          imageUrl: c.imageUrl,
          tieneObligatorios: c.tieneObligatorios,
        }));
    }
  }

  return categoriasBase;
}

/**
 * Arma la respuesta completa para `/pedir` (`GET /api/pedir/catalogo?lugar=...`).
 */
export async function obtenerCatalogoPedir(
  lugarSolicitado?: string | null,
  ahora: Date = new Date()
) {
  const ubicacionesDB = await prisma.ubicacion.findMany({
    where: { activa: true },
    orderBy: { orden: "asc" },
  });

  const ubicaciones: UbicacionConEstado[] = ubicacionesDB.map((u) => ({
    id: u.id,
    clave: u.clave,
    nombre: u.clave === "cafe" ? "Café «El Despegue»" : "Cocina",
    puntoRecogida:
      u.clave === "cafe"
        ? "Recoger en la barra del Café «El Despegue»"
        : "Recoger en la cocina del Restaurante",
    puntoRecogidaCorto: u.clave === "cafe" ? "Barra del café" : "Cocina",
    estado: estadoUbicacionOnline(u, ahora),
  }));

  // Si no se especificó `?lugar=`, elige la primera abierta; si ambas o ninguna, restaurante.
  let actual: UbicacionConEstado | undefined;
  const claveNorm = lugarSolicitado?.trim().toLowerCase();
  if (claveNorm) {
    actual = ubicaciones.find((u) => u.clave === claveNorm);
  }
  if (!actual) {
    actual =
      ubicaciones.find((u) => u.clave === "restaurante" && u.estado.abierto) ||
      ubicaciones.find((u) => u.estado.abierto) ||
      ubicaciones.find((u) => u.clave === "restaurante") ||
      ubicaciones[0];
  }

  if (!actual) {
    return null;
  }

  const categorias = await obtenerCategoriasUbicacion(actual.id, ahora);

  return {
    ubicaciones,
    ubicacionActual: actual,
    categorias,
    servidorAhoraISO: ahora.toISOString(),
  };
}
