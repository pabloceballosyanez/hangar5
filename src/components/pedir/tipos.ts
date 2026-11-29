import type { EstadoUbicacionOnline } from "@/lib/horario-ubicacion";

export interface ModificadorUI {
  id: string;
  name: string;
  priceDelta: number; // centavos
}

export interface GrupoModificadorUI {
  id: string;
  name: string;
  isRequired: boolean;
  minSelections: number;
  maxSelections: number;
  heredado: boolean;
  fuente: string | null;
  modifiers: ModificadorUI[];
}

export interface VarianteUI {
  id: string;
  name: string;
  priceDelta: number; // centavos
  isDefault: boolean;
}

export interface AlternativaUI {
  id: string;
  name: string;
  basePrice: number;
  imageUrl: string | null;
  tieneObligatorios: boolean;
}

export interface PlatilloUI {
  id: string;
  categoryId: string;
  name: string;
  description: string | null;
  basePrice: number; // centavos
  imageUrl: string | null;
  prepStation: string;
  estimatedPrepMinutes: number;
  slug: string;
  tipoNombre: string | null;
  agotado: boolean;
  tieneObligatorios: boolean;
  obligatoriosNombres: string[];
  variants: VarianteUI[];
  modifierGroups: GrupoModificadorUI[];
  extras: Array<{ id: string; name: string; priceDelta: number }>;
  alternativas: AlternativaUI[];
}

export interface CategoriaUI {
  id: string;
  name: string;
  sortOrder: number;
  kind: string;
  menuItems: PlatilloUI[];
}

export interface UbicacionUI {
  id: string;
  clave: string;
  nombre: string;
  puntoRecogida: string;
  puntoRecogidaCorto: string;
  estado: EstadoUbicacionOnline;
}

export interface CatalogoResponse {
  ubicaciones: UbicacionUI[];
  ubicacionActual: UbicacionUI;
  categorias: CategoriaUI[];
  servidorAhoraISO: string;
  modoPruebaPago: boolean;
  esPreview: boolean;
}

export interface LineaCarrito {
  lineKey: string; // único por combinación (platillo + variante + modificadores + nota)
  menuItemId: string;
  nombre: string;
  imageUrl: string | null;
  basePrice: number; // centavos
  quantity: number;
  variantId: string | null;
  variantName: string | null;
  variantDelta: number; // centavos
  modificadores: Array<{
    id: string;
    name: string;
    priceDelta: number; // centavos
    groupId: string;
    groupName: string;
    isRequired: boolean;
  }>;
  specialInstructions: string;
}

export interface CarritoGuardado {
  fechaYmd: string; // YYYY-MM-DD en America/Mexico_City
  updatedAt: number;
  porUbicacion: Record<string, LineaCarrito[]>;
  customerName?: string;
}

export function formatoPesos(centavos: number): string {
  const pesos = centavos / 100;
  return Number.isInteger(pesos)
    ? `$${pesos.toLocaleString("es-MX")}`
    : `$${pesos.toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function precioUnitarioLinea(l: LineaCarrito): number {
  return (
    l.basePrice +
    l.variantDelta +
    l.modificadores.reduce((s, m) => s + m.priceDelta, 0)
  );
}

export function construirLineKey(args: {
  menuItemId: string;
  variantId: string | null;
  modifierIds: string[];
  specialInstructions: string;
}): string {
  const mods = [...args.modifierIds].sort().join(",");
  const nota = args.specialInstructions.trim().toLowerCase();
  return `${args.menuItemId}::${args.variantId ?? ""}::${mods}::${nota}`;
}
