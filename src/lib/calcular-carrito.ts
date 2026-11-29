import { prisma } from "@/lib/prisma";
import { obtenerAhoraMexico } from "@/lib/horario-ubicacion";
import {
  INCLUDE_MODIFICADORES_COMPLETOS,
  resolverGruposModificadores,
} from "@/lib/resolver-modificadores";

/**
 * Calculadora de precios y validador del carrito — UNA sola fuente de verdad.
 *
 * Además de calcular centavos + IVA incluido (tax = subtotal - subtotal / 1.16),
 * valida en el servidor:
 *   1. Existencia y estado activo del platillo, variante y modificadores.
 *   2. Disponibilidad y agotado manual en la ubicación solicitada (cuando se pasa `ubicacionId`).
 *   3. Grupos de modificadores obligatorios (`isRequired` / `minSelections`) y máximos (`maxSelections`)
 *      usando los grupos reales (heredados por TipoProducto + propios del platillo).
 */

export interface CartItemInput {
  menuItemId: string;
  variantId?: string | null;
  quantity: number;
  specialInstructions?: string | null;
  modifierIds?: string[];
}

export interface LineaCalculada {
  item: CartItemInput;
  menuItem: { id: string; name: string; basePrice: number; isActive: boolean };
  variant: { id: string; name: string; priceDelta: number } | null;
  modificadores: Array<{ id: string; name: string; priceDelta: number }>;
  precioUnitario: number;   // base + variante + modificadores (centavos)
  totalLinea: number;       // precioUnitario × cantidad (centavos)
}

export interface CarritoCalculado {
  lineas: LineaCalculada[];
  subtotal: number;
  tax: number;
  total: number;
}

export type CodigoErrorCarrito =
  | "CARRITO_VACIO"
  | "NO_EXISTE"
  | "NO_DISPONIBLE"
  | "NO_DISPONIBLE_UBICACION"
  | "SIN_STOCK"
  | "MODIFICADOR_OBLIGATORIO"
  | "MODIFICADOR_INVALIDO";

export interface AlternativaSugerida {
  menuItemId: string;
  nombre: string;
  basePrice: number;
  imageUrl: string | null;
}

export interface ProductoAfectadoStock {
  menuItemId: string;
  nombre: string;
  solicitado: number;
  disponible: number;
  alternativas: AlternativaSugerida[];
}

export class ErrorCarrito extends Error {
  code: CodigoErrorCarrito;
  status: number;
  afectados?: ProductoAfectadoStock[];
  detalle?: Record<string, unknown>;

  constructor(
    code: CodigoErrorCarrito,
    message: string,
    opts?: { status?: number; afectados?: ProductoAfectadoStock[]; detalle?: Record<string, unknown> }
  ) {
    super(message);
    this.name = "ErrorCarrito";
    this.code = code;
    this.status = opts?.status ?? (code === "SIN_STOCK" ? 409 : 400);
    this.afectados = opts?.afectados;
    this.detalle = opts?.detalle;
  }
}

export interface OpcionesCalculoCarrito {
  /** Si se pasa, valida que todos los platillos pertenezcan y no estén agotados en esa ubicación. */
  ubicacionId?: string | null;
  /** Exige cumplir grupos de modificadores obligatorios y pertenencia al platillo (default true). */
  validarModificadores?: boolean;
  /** Fecha de referencia para evaluar `agotadoFecha` en America/Mexico_City. */
  ahora?: Date;
}

/** Determina si una marca `MenuItemUbicacion` está agotada manualmente hoy (en hora centro). */
export function estaAgotadoHoy(
  marca: { agotadoManual?: boolean | null; agotadoFecha?: string | null } | null | undefined,
  hoyYmd: string
): boolean {
  if (!marca?.agotadoManual) return false;
  if (!marca.agotadoFecha) return true;
  // Si se marcó hoy o con fecha >= a la consultada (útil en simulación de días), sigue agotado
  return marca.agotadoFecha === hoyYmd;
}

/**
 * Calcula y valida el carrito completo a partir de lo que mandó el cliente.
 */
export async function calcularCarrito(
  items: CartItemInput[],
  opciones: OpcionesCalculoCarrito = {}
): Promise<CarritoCalculado> {
  if (!items.length) {
    throw new ErrorCarrito("CARRITO_VACIO", "El carrito está vacío.");
  }

  const { ubicacionId = null, validarModificadores = true, ahora = new Date() } = opciones;
  const hoyYmd = obtenerAhoraMexico(ahora).ymd;

  const menuItemIds = [...new Set(items.map((i) => i.menuItemId))];
  const variantIds = [...new Set(items.map((i) => i.variantId).filter(Boolean))] as string[];
  const modifierIds = [...new Set(items.flatMap((i) => i.modifierIds || []))];

  const [menuItems, variantes, modificadores, marcasUbicacion] = await Promise.all([
    prisma.menuItem.findMany({
      where: { id: { in: menuItemIds } },
      include: {
        ...INCLUDE_MODIFICADORES_COMPLETOS,
        variants: { select: { id: true, name: true, priceDelta: true } },
      },
    }),
    variantIds.length
      ? prisma.menuItemVariant.findMany({ where: { id: { in: variantIds } } })
      : Promise.resolve([]),
    modifierIds.length
      ? prisma.modifier.findMany({ where: { id: { in: modifierIds } } })
      : Promise.resolve([]),
    ubicacionId
      ? prisma.menuItemUbicacion.findMany({
          where: { ubicacionId, menuItemId: { in: menuItemIds } },
          select: { menuItemId: true, disponible: true, agotadoManual: true, agotadoFecha: true },
        })
      : Promise.resolve([]),
  ]);

  const mapaItems = new Map(menuItems.map((m) => [m.id, m]));
  const mapaVariantes = new Map(variantes.map((v) => [v.id, v]));
  const mapaMods = new Map(modificadores.map((m) => [m.id, m]));
  const mapaMarcas = new Map(marcasUbicacion.map((m) => [m.menuItemId, m]));

  // Primero revisamos si algún artículo está agotado en esta ubicación para
  // responder con un 409 estructurado + alternativas reales de la misma categoría.
  if (ubicacionId) {
    const agotados: Array<{ menuItem: (typeof menuItems)[number]; solicitado: number }> = [];
    for (const item of items) {
      const mi = mapaItems.get(item.menuItemId);
      if (!mi) continue;
      const marca = mapaMarcas.get(mi.id);
      if (!marca || !marca.disponible) {
        throw new ErrorCarrito(
          "NO_DISPONIBLE_UBICACION",
          `"${mi.name}" no está disponible en este punto de recogida.`,
          { status: 409 }
        );
      }
      if (estaAgotadoHoy(marca, hoyYmd)) {
        agotados.push({ menuItem: mi, solicitado: item.quantity });
      }
    }

    if (agotados.length > 0) {
      const catIds = [...new Set(agotados.map((a) => a.menuItem.categoryId))];
      const candidatos = await prisma.menuItem.findMany({
        where: {
          isActive: true,
          categoryId: { in: catIds },
          ubicaciones: { some: { ubicacionId, disponible: true } },
        },
        include: {
          ubicaciones: { where: { ubicacionId }, select: { agotadoManual: true, agotadoFecha: true } },
        },
        orderBy: { sortOrder: "asc" },
      });

      const afectados: ProductoAfectadoStock[] = agotados.map(({ menuItem, solicitado }) => {
        const alts = candidatos
          .filter(
            (c) =>
              c.id !== menuItem.id &&
              c.categoryId === menuItem.categoryId &&
              !estaAgotadoHoy(c.ubicaciones[0], hoyYmd)
          )
          .sort((a, b) => {
            const diff = Math.abs(a.basePrice - menuItem.basePrice) - Math.abs(b.basePrice - menuItem.basePrice);
            return diff !== 0 ? diff : a.sortOrder - b.sortOrder;
          })
          .slice(0, 3)
          .map((c) => ({
            menuItemId: c.id,
            nombre: c.name,
            basePrice: c.basePrice,
            imageUrl: c.imageUrl,
          }));

        return {
          menuItemId: menuItem.id,
          nombre: menuItem.name,
          solicitado,
          disponible: 0,
          alternativas: alts,
        };
      });

      const nombres = afectados.map((a) => `"${a.nombre}"`).join(", ");
      throw new ErrorCarrito(
        "SIN_STOCK",
        `Detuvimos el cobro: ${nombres} se encuentra agotado en este momento.`,
        { status: 409, afectados }
      );
    }
  }

  let subtotal = 0;

  const lineas = items.map((item) => {
    const menuItem = mapaItems.get(item.menuItemId);

    if (!menuItem) {
      throw new ErrorCarrito(
        "NO_EXISTE",
        "El platillo ya no existe. Actualiza el menú e intenta de nuevo."
      );
    }
    if (!menuItem.isActive) {
      throw new ErrorCarrito(
        "NO_DISPONIBLE",
        `"${menuItem.name}" no está disponible en este momento.`
      );
    }
    if (!Number.isFinite(item.quantity) || item.quantity < 1) {
      throw new ErrorCarrito("NO_DISPONIBLE", `Cantidad inválida para "${menuItem.name}".`);
    }

    const variant = item.variantId ? mapaVariantes.get(item.variantId) ?? null : null;
    if (item.variantId && (!variant || variant.menuItemId !== menuItem.id)) {
      throw new ErrorCarrito(
        "NO_DISPONIBLE",
        `La presentación elegida para "${menuItem.name}" ya no está disponible.`
      );
    }

    const idsSolicitados = [...new Set(item.modifierIds || [])];
    const modificadoresLinea = idsSolicitados
      .map((id) => mapaMods.get(id))
      .filter((m): m is NonNullable<typeof m> => Boolean(m));

    if (modificadoresLinea.length !== idsSolicitados.length) {
      throw new ErrorCarrito(
        "MODIFICADOR_INVALIDO",
        `Uno de los extras de "${menuItem.name}" ya no está disponible.`
      );
    }

    const inactivo = modificadoresLinea.find((m) => m.isActive === false);
    if (inactivo) {
      throw new ErrorCarrito(
        "MODIFICADOR_INVALIDO",
        `La opción "${inactivo.name}" en "${menuItem.name}" ya no está disponible.`
      );
    }

    // Validación estricta de grupos obligatorios, máximos y pertenencia al platillo
    if (validarModificadores) {
      const grupos = resolverGruposModificadores(menuItem);
      const permitidos = new Set<string>();
      for (const g of grupos) {
        for (const m of g.modifiers) permitidos.add(m.id);
      }

      const ajeno = modificadoresLinea.find((m) => !permitidos.has(m.id));
      if (ajeno) {
        throw new ErrorCarrito(
          "MODIFICADOR_INVALIDO",
          `La opción "${ajeno.name}" no aplica a "${menuItem.name}".`
        );
      }

      for (const g of grupos) {
        const idsGrupo = new Set(g.modifiers.map((m) => m.id));
        const elegidos = idsSolicitados.filter((id) => idsGrupo.has(id));

        if (g.isRequired && elegidos.length < g.minSelections) {
          throw new ErrorCarrito(
            "MODIFICADOR_OBLIGATORIO",
            `Falta elegir "${g.name}" en "${menuItem.name}".`,
            {
              status: 400,
              detalle: {
                menuItemId: menuItem.id,
                menuItemName: menuItem.name,
                modifierGroupId: g.id,
                modifierGroupName: g.name,
              },
            }
          );
        }

        if (elegidos.length > g.maxSelections) {
          throw new ErrorCarrito(
            "MODIFICADOR_INVALIDO",
            `En "${menuItem.name}" solo puedes elegir hasta ${g.maxSelections} opción(es) de "${g.name}".`
          );
        }
      }
    }

    const precioUnitario =
      menuItem.basePrice +
      (variant?.priceDelta ?? 0) +
      modificadoresLinea.reduce((suma, m) => suma + m.priceDelta, 0);

    const totalLinea = precioUnitario * item.quantity;
    subtotal += totalLinea;

    return {
      item,
      menuItem: {
        id: menuItem.id,
        name: menuItem.name,
        basePrice: menuItem.basePrice,
        isActive: menuItem.isActive,
      },
      variant: variant ? { id: variant.id, name: variant.name, priceDelta: variant.priceDelta } : null,
      modificadores: modificadoresLinea.map((m) => ({
        id: m.id,
        name: m.name,
        priceDelta: m.priceDelta,
      })),
      precioUnitario,
      totalLinea,
    };
  });

  // Los precios se guardan en centavos. El IVA va incluido en el total,
  // así que solo se desglosa: no se suma aparte.
  const tax = Math.round(subtotal - subtotal / 1.16);

  return { lineas, subtotal, tax, total: subtotal };
}

/**
 * Convierte las líneas calculadas al formato que espera MercadoPago.
 */
export function aItemsMercadoPago(carrito: CarritoCalculado) {
  return carrito.lineas.map((l) => {
    const detalles: string[] = [];
    if (l.variant) detalles.push(l.variant.name);
    if (l.modificadores.length) detalles.push(`+ ${l.modificadores.map((m) => m.name).join(", ")}`);

    return {
      id: l.menuItem.id,
      title: detalles.length ? `${l.menuItem.name} (${detalles.join("; ")})` : l.menuItem.name,
      quantity: l.item.quantity,
      unit_price: l.precioUnitario / 100,
      currency_id: "MXN",
    };
  });
}
