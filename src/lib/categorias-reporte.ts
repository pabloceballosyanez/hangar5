/**
 * Agrupación de categorías de la carta para reportes financieros y operativos.
 *
 * Las categorías de `Category` en la base de datos están pensadas para el
 * cliente (cómo se ordena en la carta y en la cocina) y NO se modifican.
 *
 * Este mapa explícito traduce cada categoría de la carta a una categoría
 * de reporte fácil de leer para el dueño y sencilla de ajustar aquí sin
 * tocar producción ni el menú.
 */

export type ClaveCategoriaReporte =
  | "comida"
  | "cafe-y-pan"
  | "bebidas-con-alcohol"
  | "bebidas-sin-alcohol"
  | "postres"
  | "otros";

export interface DefinicionCategoriaReporte {
  clave: ClaveCategoriaReporte;
  nombre: string;
  orden: number;
  /** Nombres exactos de `Category.name` en la carta que caen en este grupo. */
  categoriasCarta: readonly string[];
}

export const CATEGORIAS_REPORTE: readonly DefinicionCategoriaReporte[] = [
  {
    clave: "comida",
    nombre: "Comida",
    orden: 1,
    categoriasCarta: [
      "Desayunos",
      "Ensaladas",
      "Horno",
      "Parrilla",
      "PIZZAS",
      "ENTRADAS",
    ],
  },
  {
    clave: "cafe-y-pan",
    nombre: "Café y pan",
    orden: 2,
    categoriasCarta: [
      "Cafetería Comida",
      "Cafetería Bebidas",
    ],
  },
  {
    clave: "bebidas-con-alcohol",
    nombre: "Bebidas con alcohol",
    orden: 3,
    categoriasCarta: [
      "Bebidas con Alcohol",
    ],
  },
  {
    clave: "bebidas-sin-alcohol",
    nombre: "Bebidas sin alcohol",
    orden: 4,
    categoriasCarta: [
      "Bebidas sin Alcohol",
    ],
  },
  {
    clave: "postres",
    nombre: "Postres",
    orden: 5,
    categoriasCarta: [
      "Postres",
    ],
  },
] as const;

export const CATEGORIA_REPORTE_OTROS: DefinicionCategoriaReporte = {
  clave: "otros",
  nombre: "Otros",
  orden: 99,
  categoriasCarta: [],
};

/** Normaliza acentos, mayúsculas y espacios para tolerar variaciones menores de captura. */
function normalizarNombreCategoria(nombre: string): string {
  return nombre
    .trim()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ");
}

/** Mapa directo nombre-de-carta-normalizado → definición de categoría de reporte. */
export const MAPA_CATEGORIA_CARTA_A_REPORTE: ReadonlyMap<string, DefinicionCategoriaReporte> = (() => {
  const mapa = new Map<string, DefinicionCategoriaReporte>();
  for (const def of CATEGORIAS_REPORTE) {
    for (const nombreCarta of def.categoriasCarta) {
      mapa.set(normalizarNombreCategoria(nombreCarta), def);
    }
  }
  return mapa;
})();

/**
 * Devuelve la categoría de reporte correspondiente a una categoría de la carta.
 * Si aparece una categoría nueva aún no listada en el mapa (por ejemplo "Para llevar"),
 * cae en "Otros" para que nunca se pierda un solo peso del total.
 */
export function resolverCategoriaReporte(
  nombreCategoriaCarta: string | null | undefined
): DefinicionCategoriaReporte {
  if (!nombreCategoriaCarta) return CATEGORIA_REPORTE_OTROS;
  return (
    MAPA_CATEGORIA_CARTA_A_REPORTE.get(normalizarNombreCategoria(nombreCategoriaCarta)) ??
    CATEGORIA_REPORTE_OTROS
  );
}
