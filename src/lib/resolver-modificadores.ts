/**
 * Resolución única de grupos de modificadores para un platillo.
 *
 * ── Por qué existe ───────────────────────────────────────────────────
 * Antes `/api/menu` solo leía `menuItemModifierGroups` (enlaces directos)
 * e ignoraba `tipo.modifierGroups` (herencia por TipoProducto), además de
 * filtrar `priceDelta > 0`, dejando fuera "Cocción huevos" y "Aderezo".
 * Tampoco `/api/cafe/barra` leía `tipo.modifierGroups`.
 *
 * Unificando aquí:
 *   1. Se combinan los grupos heredados del TipoProducto + propios del platillo.
 *   2. Si un grupo está en ambos, gana el enlace propio (sin duplicados).
 *   3. Solo se exponen modificadores activos (`isActive: true`).
 *   4. Los grupos OBLIGATORIOS van SIEMPRE primero, aunque sus opciones cuesten $0.
 *
 * ── Previsto para inventario de modificadores (ej. tipos de leche) ───
 * `Modifier` ya cuenta con `deductsInventory`, `inventoryIngredientId` e
 * `inventoryQuantity` en `schema.prisma`.
 * Cuando Pablo cargue los tipos de leche como `Ingredient` y ligue cada
 * opción del modificador a su insumo (`deductsInventory = true`), basta
 * con activar el filtro de disponibilidad por `StockAlmacen` en este mismo
 * helper (ver `filtrarOpcionesPorStockAlmacen`) para que cualquier leche sin
 * existencia desaparezca automáticamente del endpoint del cliente (`/api/menu`
 * y `/api/pedir/catalogo`) y sea rechazada en `calcularCarrito()`.
 */

export interface ModificadorResuelto {
  id: string;
  name: string;
  priceDelta: number; // en centavos
  /** Previsto para enganche con inventario real (ej. tipos de leche). */
  deductsInventory?: boolean;
  inventoryIngredientId?: string | null;
  inventoryQuantity?: number;
  /** true = disponible hoy; false = sin stock en el almacén de la ubicación. */
  disponibleStock?: boolean;
}

export interface GrupoModificadorResuelto {
  id: string;
  name: string;
  isRequired: boolean;
  minSelections: number;
  maxSelections: number;
  heredado: boolean;
  fuente: string | null;
  modifiers: ModificadorResuelto[];
}

export interface RawModifierGroup {
  id: string;
  name: string;
  minSelections: number;
  maxSelections: number;
  isRequired: boolean;
  modifiers: Array<{
    id: string;
    name: string;
    priceDelta: number;
    isActive?: boolean;
    deductsInventory?: boolean;
    inventoryIngredientId?: string | null;
    inventoryQuantity?: number;
  }>;
}

export interface RawItemConGrupos {
  tipo?: {
    nombre: string;
    modifierGroups: Array<{ modifierGroup: RawModifierGroup }>;
  } | null;
  menuItemModifierGroups?: Array<{ modifierGroup: RawModifierGroup }>;
}

/** Include reutilizable de Prisma para traer grupos heredados + propios activos. */
export const INCLUDE_MODIFICADORES_COMPLETOS = {
  tipo: {
    select: {
      id: true,
      nombre: true,
      modifierGroups: {
        select: {
          modifierGroup: {
            select: {
              id: true,
              name: true,
              minSelections: true,
              maxSelections: true,
              isRequired: true,
              modifiers: {
                where: { isActive: true },
                select: {
                  id: true,
                  name: true,
                  priceDelta: true,
                  isActive: true,
                  deductsInventory: true,
                  inventoryIngredientId: true,
                  inventoryQuantity: true,
                },
                orderBy: [{ priceDelta: "asc" as const }, { name: "asc" as const }],
              },
            },
          },
        },
      },
    },
  },
  menuItemModifierGroups: {
    select: {
      id: true,
      modifierGroup: {
        select: {
          id: true,
          name: true,
          minSelections: true,
          maxSelections: true,
          isRequired: true,
          modifiers: {
            where: { isActive: true },
            select: {
              id: true,
              name: true,
              priceDelta: true,
              isActive: true,
              deductsInventory: true,
              inventoryIngredientId: true,
              inventoryQuantity: true,
            },
            orderBy: [{ priceDelta: "asc" as const }, { name: "asc" as const }],
          },
        },
      },
    },
  },
};

export interface OpcionesResolucion {
  /**
   * Mapa opcional `ingredientId -> cantidad en StockAlmacen` del almacén de la
   * ubicación. Cuando se pase y `ocultarSinStock` sea true, cualquier
   * modificador con `deductsInventory && inventoryIngredientId` cuyo stock sea
   * menor a `inventoryQuantity` se oculta automáticamente.
   * Hoy queda apagado por defecto (`ocultarSinStock: false`) porque Pablo
   * todavía no carga las leches ni cuadra el stock del almacén del café.
   */
  stockAlmacen?: Map<string, number>;
  ocultarSinStock?: boolean;
}

/**
 * Combina, dedupea y ordena los grupos de modificadores de un platillo:
 *   · Obligatorios primero (`isRequired || minSelections > 0`), con TODAS sus opciones activas (incluyendo $0).
 *   · Opcionales después, con todas sus opciones activas.
 *   · Grupos vacíos (sin opciones activas) se descartan.
 */
export function resolverGruposModificadores(
  item: RawItemConGrupos,
  opciones: OpcionesResolucion = {}
): GrupoModificadorResuelto[] {
  const { stockAlmacen, ocultarSinStock = false } = opciones;
  const mapa = new Map<string, GrupoModificadorResuelto>();

  const normalizarGrupo = (
    g: RawModifierGroup,
    heredado: boolean,
    fuente: string | null
  ): GrupoModificadorResuelto | null => {
    const oblig = Boolean(g.isRequired) || g.minSelections > 0;
    const min = oblig ? Math.max(1, g.minSelections || 1) : Math.max(0, g.minSelections || 0);
    const max = Math.max(min, g.maxSelections || 1);

    const mods: ModificadorResuelto[] = [];
    for (const m of g.modifiers ?? []) {
      if (m.isActive === false) continue;

      let disponibleStock = true;
      if (
        m.deductsInventory &&
        m.inventoryIngredientId &&
        stockAlmacen !== undefined
      ) {
        const requerido = m.inventoryQuantity && m.inventoryQuantity > 0 ? m.inventoryQuantity : 1;
        const hay = stockAlmacen.get(m.inventoryIngredientId) ?? 0;
        disponibleStock = hay >= requerido;
        if (ocultarSinStock && !disponibleStock) continue;
      }

      mods.push({
        id: m.id,
        name: m.name,
        priceDelta: m.priceDelta,
        deductsInventory: Boolean(m.deductsInventory),
        inventoryIngredientId: m.inventoryIngredientId ?? null,
        inventoryQuantity: m.inventoryQuantity ?? 0,
        disponibleStock,
      });
    }

    if (mods.length === 0) return null;

    return {
      id: g.id,
      name: g.name,
      isRequired: oblig,
      minSelections: min,
      maxSelections: max,
      heredado,
      fuente,
      modifiers: mods,
    };
  };

  // 1. Heredados por TipoProducto
  for (const rel of item.tipo?.modifierGroups ?? []) {
    if (!rel.modifierGroup) continue;
    const g = normalizarGrupo(rel.modifierGroup, true, item.tipo?.nombre ?? null);
    if (g) mapa.set(g.id, g);
  }

  // 2. Propios del platillo (sobrescriben si el mismo grupo existía por herencia)
  for (const rel of item.menuItemModifierGroups ?? []) {
    if (!rel.modifierGroup) continue;
    const g = normalizarGrupo(rel.modifierGroup, false, null);
    if (g) mapa.set(g.id, g);
  }

  // 3. Obligatorios primero, luego opcionales; estable por nombre dentro de cada bloque
  return Array.from(mapa.values()).sort((a, b) => {
    if (a.isRequired !== b.isRequired) return a.isRequired ? -1 : 1;
    return a.name.localeCompare(b.name, "es");
  });
}

/**
 * Extrae los extras con costo > 0 (para compatibilidad con las cartas web
 * existentes `/restaurante` y `/despegue` que muestran la lista plana).
 */
export function extraerExtrasConCosto(grupos: GrupoModificadorResuelto[]) {
  const vistos = new Set<string>();
  const extras: Array<{ id: string; name: string; priceDelta: number }> = [];
  for (const g of grupos) {
    for (const m of g.modifiers) {
      if (m.priceDelta > 0 && !vistos.has(m.id)) {
        vistos.add(m.id);
        extras.push({ id: m.id, name: m.name, priceDelta: m.priceDelta });
      }
    }
  }
  return extras.sort((a, b) => a.priceDelta - b.priceDelta);
}
