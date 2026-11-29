"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type {
  AlternativaUI,
  CarritoGuardado,
  CatalogoResponse,
  LineaCarrito,
  PlatilloUI,
} from "./tipos";
import { construirLineKey, formatoPesos, precioUnitarioLinea } from "./tipos";
import { SelectorUbicacion } from "./SelectorUbicacion";
import { TarjetaPlatillo } from "./TarjetaPlatillo";
import { HojaPlatillo } from "./HojaPlatillo";
import { ResumenCheckout, type ErrorStockCheckout } from "./ResumenCheckout";
import {
  IconoAlerta,
  IconoBolsa,
  IconoBuscar,
  IconoPausa,
  IconoReloj,
} from "./IconosPedir";

const STORAGE_KEY = "hangar5_pedir_v3";
const EXPIRA_MS = 3 * 60 * 60 * 1000; // 3 horas en el mismo día CDMX

interface Props {
  catalogoInicial: CatalogoResponse;
  simularAhora?: string | null;
}

export function PedirClient({ catalogoInicial, simularAhora = null }: Props) {
  const [catalogo, setCatalogo] = useState<CatalogoResponse>(catalogoInicial);
  const [cargandoLugar, setCargandoLugar] = useState(false);

  // Dos carritos independientes (uno por ubicación) guardados en localStorage
  const [carritos, setCarritos] = useState<Record<string, LineaCarrito[]>>({});
  const [customerName, setCustomerName] = useState("");
  const [hidratado, setHidratado] = useState(false);

  // Filtros de carta
  const [busqueda, setBusqueda] = useState("");
  const [categoriaActiva, setCategoriaActiva] = useState<string>("TODAS");

  // Hoja de personalización (nuevo o editar línea existente)
  const [platilloEnHoja, setPlatilloEnHoja] = useState<PlatilloUI | null>(null);
  const [lineaEditando, setLineaEditando] = useState<LineaCarrito | null>(null);

  // Resumen en modal móvil (en escritorio se ve en columna derecha fija)
  const [resumenMovilAbierto, setResumenMovilAbierto] = useState(false);

  // Selector de hora de recogida
  const [recogidaTipo, setRecogidaTipo] = useState<"AHORA" | "PROGRAMADA">("AHORA");
  const [recogidaHora, setRecogidaHora] = useState<string>(
    catalogoInicial.ubicacionActual.estado.minRecogidaHHMM ?? ""
  );

  // Estado de checkout
  const [pagando, setPagando] = useState(false);
  const [errorGeneral, setErrorGeneral] = useState<string | null>(null);
  const [errorHoraServidor, setErrorHoraServidor] = useState<{
    mensaje: string;
    sugeridaHHMM?: string | null;
  } | null>(null);
  const [errorStock, setErrorStock] = useState<ErrorStockCheckout | null>(null);
  const [avisoCarritoNuevo, setAvisoCarritoNuevo] = useState(false);

  const ubicacionActual = catalogo.ubicacionActual;
  const claveActual = ubicacionActual.clave;
  const hoyYmd = ubicacionActual.estado.hoyYmd;

  // Hidratar carritos desde localStorage respetando expiración diaria (America/Mexico_City) y 3h
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as CarritoGuardado;
        const mismoDia = parsed.fechaYmd === hoyYmd;
        const vigente = Date.now() - (parsed.updatedAt || 0) < EXPIRA_MS;
        if (mismoDia && vigente && parsed.porUbicacion) {
          setCarritos(parsed.porUbicacion);
          if (parsed.customerName) setCustomerName(parsed.customerName);
        } else {
          localStorage.removeItem(STORAGE_KEY);
          if (parsed.porUbicacion && Object.values(parsed.porUbicacion).some((a) => a.length > 0)) {
            setAvisoCarritoNuevo(true);
            setTimeout(() => setAvisoCarritoNuevo(false), 5000);
          }
        }
      }
    } catch {
      // ignore corrupted storage
    } finally {
      setHidratado(true);
    }
  }, [hoyYmd]);

  // Persistir carritos en localStorage
  useEffect(() => {
    if (!hidratado) return;
    try {
      const payload: CarritoGuardado = {
        fechaYmd: hoyYmd,
        updatedAt: Date.now(),
        porUbicacion: carritos,
        customerName,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // ignore storage quota
    }
  }, [carritos, customerName, hoyYmd, hidratado]);

  // Mapa rápido de platillos de la ubicación actual
  const mapaPlatillos = useMemo(() => {
    const m = new Map<string, PlatilloUI>();
    for (const cat of catalogo.categorias) {
      for (const item of cat.menuItems) m.set(item.id, item);
    }
    return m;
  }, [catalogo.categorias]);

  const lineasActuales = useMemo(
    () => carritos[claveActual] ?? [],
    [carritos, claveActual]
  );

  const totalUnidadesActual = useMemo(
    () => lineasActuales.reduce((s, l) => s + l.quantity, 0),
    [lineasActuales]
  );

  const totalImporteActual = useMemo(
    () => lineasActuales.reduce((s, l) => s + precioUnitarioLinea(l) * l.quantity, 0),
    [lineasActuales]
  );

  const cantidadesPorUbicacion = useMemo(() => {
    const res: Record<string, number> = {};
    for (const [k, arr] of Object.entries(carritos)) {
      res[k] = arr.reduce((s, l) => s + l.quantity, 0);
    }
    return res;
  }, [carritos]);

  const cantidadPorPlatillo = useMemo(() => {
    const res: Record<string, number> = {};
    for (const l of lineasActuales) {
      res[l.menuItemId] = (res[l.menuItemId] ?? 0) + l.quantity;
    }
    return res;
  }, [lineasActuales]);

  // Cambiar entre El Despegue y Cocina sin perder ninguno de los dos carritos
  const cambiarUbicacion = useCallback(
    async (nuevaClave: string) => {
      if (nuevaClave === claveActual) return;
      setCargandoLugar(true);
      setErrorGeneral(null);
      setErrorHoraServidor(null);
      setErrorStock(null);
      setCategoriaActiva("TODAS");
      setBusqueda("");

      try {
        const qs = new URLSearchParams({ lugar: nuevaClave });
        if (simularAhora) qs.set("simularAhora", simularAhora);
        const res = await fetch(`/api/pedir/catalogo?${qs.toString()}`, {
          cache: "no-store",
        });
        if (!res.ok) throw new Error();
        const data = (await res.json()) as CatalogoResponse;
        setCatalogo(data);
        setRecogidaTipo("AHORA");
        setRecogidaHora(data.ubicacionActual.estado.minRecogidaHHMM ?? "");

        // Reflejar el lugar en la URL sin recargar la página
        const url = new URL(window.location.href);
        url.searchParams.set("lugar", nuevaClave);
        window.history.replaceState({}, "", url.toString());
      } catch {
        setErrorGeneral("No pudimos cambiar de ubicación. Intenta de nuevo.");
      } finally {
        setCargandoLugar(false);
      }
    },
    [claveActual, simularAhora]
  );

  const recargarCatalogo = useCallback(async () => {
    setCargandoLugar(true);
    try {
      const qs = new URLSearchParams({ lugar: claveActual });
      if (simularAhora) qs.set("simularAhora", simularAhora);
      const res = await fetch(`/api/pedir/catalogo?${qs.toString()}`, {
        cache: "no-store",
      });
      if (res.ok) {
        const data = (await res.json()) as CatalogoResponse;
        setCatalogo(data);
      }
    } finally {
      setCargandoLugar(false);
    }
  }, [claveActual, simularAhora]);

  // Agregar platillo SIN obligatorios directamente
  function agregarDirecto(platillo: PlatilloUI) {
    if (!ubicacionActual.estado.abierto) return;
    if (platillo.tieneObligatorios || platillo.variants.length > 0) {
      setLineaEditando(null);
      setPlatilloEnHoja(platillo);
      return;
    }

    const lineKey = construirLineKey({
      menuItemId: platillo.id,
      variantId: null,
      modifierIds: [],
      specialInstructions: "",
    });

    setErrorStock(null);
    setErrorGeneral(null);

    setCarritos((prev) => {
      const actuales = prev[claveActual] ?? [];
      const existente = actuales.find((l) => l.lineKey === lineKey);
      const siguiente = existente
        ? actuales.map((l) =>
            l.lineKey === lineKey ? { ...l, quantity: l.quantity + 1 } : l
          )
        : [
            ...actuales,
            {
              lineKey,
              menuItemId: platillo.id,
              nombre: platillo.name,
              imageUrl: platillo.imageUrl,
              basePrice: platillo.basePrice,
              quantity: 1,
              variantId: null,
              variantName: null,
              variantDelta: 0,
              modificadores: [],
              specialInstructions: "",
            },
          ];
      return { ...prev, [claveActual]: siguiente };
    });
  }

  function cambiarCantidadSimple(menuItemId: string, delta: number) {
    const lineKey = construirLineKey({
      menuItemId,
      variantId: null,
      modifierIds: [],
      specialInstructions: "",
    });
    cambiarCantidadLinea(lineKey, delta);
  }

  function cambiarCantidadLinea(lineKey: string, delta: number) {
    setErrorStock(null);
    setCarritos((prev) => {
      const actuales = prev[claveActual] ?? [];
      const siguiente = actuales
        .map((l) =>
          l.lineKey === lineKey ? { ...l, quantity: l.quantity + delta } : l
        )
        .filter((l) => l.quantity > 0);
      return { ...prev, [claveActual]: siguiente };
    });
  }

  function quitarLinea(lineKey: string) {
    setErrorStock(null);
    setCarritos((prev) => {
      const actuales = prev[claveActual] ?? [];
      return {
        ...prev,
        [claveActual]: actuales.filter((l) => l.lineKey !== lineKey),
      };
    });
  }

  function quitarPorMenuItemId(menuItemId: string) {
    setCarritos((prev) => {
      const actuales = prev[claveActual] ?? [];
      return {
        ...prev,
        [claveActual]: actuales.filter((l) => l.menuItemId !== menuItemId),
      };
    });
    setErrorStock((prev) => {
      if (!prev) return null;
      const restantes = prev.afectados.filter((a) => a.menuItemId !== menuItemId);
      return restantes.length > 0 ? { ...prev, afectados: restantes } : null;
    });
  }

  function sustituirAgotado(menuItemIdViejo: string, menuItemIdNuevo: string) {
    quitarPorMenuItemId(menuItemIdViejo);
    const nuevo = mapaPlatillos.get(menuItemIdNuevo);
    if (!nuevo) return;
    if (nuevo.tieneObligatorios || nuevo.variants.length > 0) {
      setLineaEditando(null);
      setPlatilloEnHoja(nuevo);
    } else {
      agregarDirecto(nuevo);
    }
  }

  function confirmarDesdeHoja(nuevaLinea: LineaCarrito, reemplazarLineKey?: string) {
    setErrorStock(null);
    setErrorGeneral(null);

    setCarritos((prev) => {
      const actuales = prev[claveActual] ?? [];
      const sinVieja = reemplazarLineKey
        ? actuales.filter((l) => l.lineKey !== reemplazarLineKey)
        : actuales;

      const igual = sinVieja.find((l) => l.lineKey === nuevaLinea.lineKey);
      const siguiente = igual
        ? sinVieja.map((l) =>
            l.lineKey === nuevaLinea.lineKey
              ? { ...l, quantity: l.quantity + nuevaLinea.quantity }
              : l
          )
        : [...sinVieja, nuevaLinea];

      return { ...prev, [claveActual]: siguiente };
    });

    setPlatilloEnHoja(null);
    setLineaEditando(null);
  }

  function abrirEditarLinea(linea: LineaCarrito) {
    const platillo = mapaPlatillos.get(linea.menuItemId);
    if (!platillo) return;
    setLineaEditando(linea);
    setPlatilloEnHoja(platillo);
  }

  function seleccionarAlternativa(alt: AlternativaUI) {
    const platillo = mapaPlatillos.get(alt.id);
    if (!platillo) return;
    if (platillo.tieneObligatorios || platillo.variants.length > 0) {
      setLineaEditando(null);
      setPlatilloEnHoja(platillo);
    } else {
      agregarDirecto(platillo);
    }
  }

  // Enviar pedido a POST /api/restaurant/checkout (crea PENDING_PAYMENT → MercadoPago)
  async function handlePagar() {
    if (lineasActuales.length === 0) return;
    setPagando(true);
    setErrorGeneral(null);
    setErrorHoraServidor(null);
    setErrorStock(null);

    try {
      const res = await fetch("/api/restaurant/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          source: "ONLINE",
          ubicacion: claveActual,
          customerName: customerName.trim(),
          recogidaTipo,
          recogidaHora: recogidaTipo === "PROGRAMADA" ? recogidaHora : null,
          ...(simularAhora ? { simularAhora } : {}),
          items: lineasActuales.map((l) => ({
            menuItemId: l.menuItemId,
            variantId: l.variantId,
            quantity: l.quantity,
            modifierIds: l.modificadores.map((m) => m.id),
            specialInstructions: l.specialInstructions || null,
          })),
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        if (data.code === "SIN_STOCK" && Array.isArray(data.afectados)) {
          setErrorStock({ mensaje: data.error, afectados: data.afectados });
          recargarCatalogo();
          return;
        }
        if (data.code === "HORA_INVALIDA") {
          setErrorHoraServidor({
            mensaje: data.error,
            sugeridaHHMM: data.sugeridaHHMM ?? null,
          });
          return;
        }
        if (data.code === "CERRADO_HORARIO" || data.code === "UBICACION_PAUSADA") {
          setErrorGeneral(data.error);
          recargarCatalogo();
          return;
        }
        setErrorGeneral(data.error || "No pudimos procesar tu pedido. Intenta de nuevo.");
        return;
      }

      // Redirige a MercadoPago SIN limpiar el carrito:
      // el carrito se limpia recién en /pedir/confirmacion cuando el pago esté aprobado.
      if (data.initPoint) {
        window.location.href = data.initPoint;
      } else {
        setErrorGeneral("No recibimos enlace de pago. Intenta de nuevo.");
      }
    } catch {
      setErrorGeneral("Error de conexión al iniciar el pago. Tu pedido sigue guardado.");
    } finally {
      setPagando(false);
    }
  }

  // Filtrado de categorías y búsqueda
  const categoriasFiltradas = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    return catalogo.categorias
      .filter((c) => categoriaActiva === "TODAS" || c.id === categoriaActiva)
      .map((c) => ({
        ...c,
        menuItems: q
          ? c.menuItems.filter(
              (m) =>
                m.name.toLowerCase().includes(q) ||
                (m.description ?? "").toLowerCase().includes(q) ||
                c.name.toLowerCase().includes(q)
            )
          : c.menuItems,
      }))
      .filter((c) => c.menuItems.length > 0);
  }, [catalogo.categorias, categoriaActiva, busqueda]);

  const otraUbicacionAbierta = catalogo.ubicaciones.find(
    (u) => u.clave !== claveActual && u.estado.abierto
  );

  return (
    <div className="min-h-screen bg-[#FAF7F2] text-[#1C1917] pb-28 lg:pb-12">
      {/* Encabezado sticky con logo original + selector de ubicaciones (Variante A) */}
      <header className="sticky top-0 z-30 bg-[#FAF7F2]/95 backdrop-blur-md border-b border-[#E7DED2]">
        <div className="max-w-6xl mx-auto px-4 py-3 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <Link href="/" className="shrink-0">
                <img
                  src="/img/logo-hangar.gif"
                  alt="Hangar 5"
                  className="h-9 w-auto object-contain"
                />
              </Link>
              <div className="min-w-0">
                <p className="text-[10px] font-extrabold uppercase tracking-[0.22em] text-[#3A5A44]">
                  Pedidos en línea · Solo recoger
                </p>
                <h1
                  className="text-[20px] sm:text-[22px] text-[#1C1917] leading-tight truncate"
                  style={{ fontFamily: "var(--font-display), Georgia, serif" }}
                >
                  Hangar 5 · El Peñón
                </h1>
              </div>
            </div>

            <div className="hidden sm:flex items-center gap-2 text-[12px] text-[#57534E]">
              <span>Cada punto prepara y entrega con su propio código</span>
            </div>
          </div>

          <SelectorUbicacion
            ubicaciones={catalogo.ubicaciones}
            claveActiva={claveActual}
            cantidadesPorUbicacion={cantidadesPorUbicacion}
            onCambiar={cambiarUbicacion}
          />
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 pt-5">
        {avisoCarritoNuevo && (
          <div className="mb-4 rounded-xl bg-[#ECF1ED] border border-[#C6D8CB] px-4 py-2.5 text-[13px] text-[#2F4A38] font-medium">
            Empezamos un carrito nuevo para hoy.
          </div>
        )}

        {/* Banner de estado: Cerrado por día/horario, Pausado o Últimos 15 min */}
        {!ubicacionActual.estado.abierto ? (
          <div
            className={`mb-5 rounded-2xl p-4 border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
              ubicacionActual.estado.motivo === "PAUSADO"
                ? "bg-[#FBF6EA] border-[#E2CCA0] text-[#7A5212]"
                : "bg-[#F4EFE8] border-[#DED3C4] text-[#2A2622]"
            }`}
          >
            <div className="flex items-start gap-3">
              <span className="mt-0.5 shrink-0">
                {ubicacionActual.estado.motivo === "PAUSADO" ? (
                  <IconoPausa size={20} />
                ) : (
                  <IconoReloj size={20} />
                )}
              </span>
              <div>
                <p className="text-[15px] font-extrabold leading-snug">
                  {ubicacionActual.estado.motivo === "PAUSADO"
                    ? `${ubicacionActual.nombre} está pausado temporalmente`
                    : `${ubicacionActual.nombre} está cerrado · ${ubicacionActual.estado.proximoAviso}`}
                </p>
                <p className="text-[13px] opacity-90 mt-0.5">
                  {ubicacionActual.estado.mensaje} Puedes consultar la carta aquí abajo.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {ubicacionActual.estado.motivo === "PAUSADO" && (
                <button
                  type="button"
                  onClick={recargarCatalogo}
                  className="h-10 px-3.5 rounded-xl border border-[#C9AF7A] bg-[#FFFEFB] text-[#7A5212] text-[13px] font-bold cursor-pointer"
                >
                  Revisar de nuevo
                </button>
              )}
              {otraUbicacionAbierta && (
                <button
                  type="button"
                  onClick={() => cambiarUbicacion(otraUbicacionAbierta.clave)}
                  className="h-10 px-4 rounded-xl bg-[#3A5A44] hover:bg-[#2F4A38] text-white text-[13px] font-bold cursor-pointer"
                >
                  Ir a {otraUbicacionAbierta.nombre} (abierto)
                </button>
              )}
            </div>
          </div>
        ) : ubicacionActual.estado.ultimosMinutos ? (
          <div className="mb-5 rounded-2xl p-3.5 border bg-[#FBF6EA] border-[#E2CCA0] text-[#7A5212] flex items-center gap-2.5 text-[13px] font-semibold">
            <IconoAlerta size={17} className="shrink-0" />
            <span>
              Últimos minutos para pedir en {ubicacionActual.nombre}: cierra pedidos en línea a las{" "}
              {Math.floor(ubicacionActual.estado.ultimoPedidoMin / 60)}:
              {String(ubicacionActual.estado.ultimoPedidoMin % 60).padStart(2, "0")} (hora centro).
            </span>
          </div>
        ) : null}

        {/* Layout 2 columnas en escritorio (Carta izquierda + Resumen antes de pagar derecha) */}
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_410px] gap-6 items-start">
          {/* COLUMNA IZQUIERDA: Buscador, pills de categorías y carta */}
          <div className="min-w-0 space-y-5">
            {/* Buscador + chips de categorías */}
            <div className="space-y-2.5">
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#706964] pointer-events-none">
                  <IconoBuscar size={16} />
                </span>
                <input
                  type="search"
                  value={busqueda}
                  onChange={(e) => setBusqueda(e.target.value)}
                  placeholder={`Buscar en ${ubicacionActual.nombre}…`}
                  className="w-full h-11 pl-10 pr-4 rounded-xl bg-[#FFFEFB] border border-[#D9CFC0] text-[14px] text-[#1C1917] placeholder:text-[#706964] focus:outline-none focus:border-[#3A5A44]"
                />
              </div>

              {catalogo.categorias.length > 1 && (
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  <button
                    type="button"
                    onClick={() => setCategoriaActiva("TODAS")}
                    className={`h-9 px-3.5 rounded-full text-[12px] font-bold shrink-0 border transition-colors cursor-pointer ${
                      categoriaActiva === "TODAS"
                        ? "bg-[#3A5A44] text-white border-[#3A5A44]"
                        : "bg-[#FFFEFB] text-[#57534E] border-[#E7DED2] hover:border-[#C9BFAF]"
                    }`}
                  >
                    Todo ({catalogo.categorias.reduce((s, c) => s + c.menuItems.length, 0)})
                  </button>
                  {catalogo.categorias.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setCategoriaActiva(c.id)}
                      className={`h-9 px-3.5 rounded-full text-[12px] font-bold shrink-0 border transition-colors cursor-pointer ${
                        categoriaActiva === c.id
                          ? "bg-[#3A5A44] text-white border-[#3A5A44]"
                          : "bg-[#FFFEFB] text-[#57534E] border-[#E7DED2] hover:border-[#C9BFAF]"
                      }`}
                    >
                      {c.name} ({c.menuItems.length})
                    </button>
                  ))}
                </div>
              )}
            </div>

            {cargandoLugar ? (
              <div className="rounded-2xl bg-[#FFFEFB] border border-[#E7DED2] p-12 text-center">
                <div className="w-7 h-7 border-2 border-[#3A5A44] border-t-transparent rounded-full animate-spin mx-auto mb-3" />
                <p className="text-[14px] text-[#57534E]">Cargando carta…</p>
              </div>
            ) : categoriasFiltradas.length === 0 ? (
              <div className="rounded-2xl bg-[#FFFEFB] border border-[#E7DED2] p-10 text-center">
                <p className="text-[15px] font-bold text-[#1C1917]">
                  No encontramos platillos con esa búsqueda
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setBusqueda("");
                    setCategoriaActiva("TODAS");
                  }}
                  className="mt-3 h-9 px-4 rounded-xl bg-[#3A5A44] text-white text-[13px] font-bold cursor-pointer"
                >
                  Ver toda la carta
                </button>
              </div>
            ) : (
              <div className="space-y-7">
                {categoriasFiltradas.map((cat) => (
                  <section key={cat.id} className="space-y-3">
                    <div className="flex items-baseline justify-between border-b border-[#E7DED2] pb-2">
                      <h2
                        className="text-[22px] text-[#1C1917]"
                        style={{ fontFamily: "var(--font-display), Georgia, serif" }}
                      >
                        {cat.name}
                      </h2>
                      <span className="text-[12px] font-semibold text-[#706964]">
                        {cat.menuItems.length}{" "}
                        {cat.menuItems.length === 1 ? "opción" : "opciones"}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {cat.menuItems.map((platillo) => (
                        <TarjetaPlatillo
                          key={platillo.id}
                          platillo={platillo}
                          ubicacionAbierta={ubicacionActual.estado.abierto}
                          motivoCerrado={ubicacionActual.estado.motivo}
                          cantidadEnCarrito={cantidadPorPlatillo[platillo.id] ?? 0}
                          onAbrirOpciones={(p) => {
                            setLineaEditando(null);
                            setPlatilloEnHoja(p);
                          }}
                          onAgregarDirecto={agregarDirecto}
                          onCambiarCantidadSimple={cambiarCantidadSimple}
                          onSeleccionarAlternativa={seleccionarAlternativa}
                        />
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            )}
          </div>

          {/* COLUMNA DERECHA (desktop): Resumen completo antes de pagar */}
          <aside className="hidden lg:block sticky top-[156px]">
            <ResumenCheckout
              ubicacion={ubicacionActual}
              lineas={lineasActuales}
              customerName={customerName}
              onChangeCustomerName={setCustomerName}
              recogidaTipo={recogidaTipo}
              onChangeRecogidaTipo={(t) => {
                setRecogidaTipo(t);
                setErrorHoraServidor(null);
              }}
              recogidaHora={recogidaHora}
              onChangeRecogidaHora={(h) => {
                setRecogidaHora(h);
                setErrorHoraServidor(null);
              }}
              onCambiarCantidad={cambiarCantidadLinea}
              onQuitarLinea={quitarLinea}
              onEditarLinea={abrirEditarLinea}
              onSustituirAgotado={sustituirAgotado}
              onQuitarPorMenuItemId={quitarPorMenuItemId}
              onPagar={handlePagar}
              pagando={pagando}
              errorGeneral={errorGeneral}
              errorHoraServidor={errorHoraServidor}
              errorStock={errorStock}
              modoPruebaPago={catalogo.modoPruebaPago}
            />
          </aside>
        </div>
      </main>

      {/* Dock inferior móvil para abrir el Resumen antes de pagar */}
      {ubicacionActual.estado.abierto && totalUnidadesActual > 0 && (
        <div className="lg:hidden fixed inset-x-0 bottom-0 z-40 p-3 bg-[#FAF7F2]/95 backdrop-blur-md border-t border-[#E7DED2]">
          <button
            type="button"
            onClick={() => setResumenMovilAbierto(true)}
            className="w-full h-13 px-4 rounded-2xl bg-[#3A5A44] hover:bg-[#2F4A38] text-white flex items-center justify-between shadow-lg cursor-pointer"
          >
            <span className="inline-flex items-center gap-2 font-bold text-[14px]">
              <span className="w-7 h-7 rounded-lg bg-white/15 flex items-center justify-center">
                <IconoBolsa size={15} />
              </span>
              <span>
                Revisar pedido ({totalUnidadesActual}{" "}
                {totalUnidadesActual === 1 ? "producto" : "productos"})
              </span>
            </span>
            <span className="text-[16px] font-extrabold tabular-nums">
              {formatoPesos(totalImporteActual)}
            </span>
          </button>
        </div>
      )}

      {/* Sheet móvil del Resumen antes de pagar */}
      {resumenMovilAbierto && (
        <div
          className="lg:hidden fixed inset-0 z-50 flex items-end justify-center bg-[#1C1917]/55 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          onClick={() => setResumenMovilAbierto(false)}
        >
          <div className="w-full" onClick={(e) => e.stopPropagation()}>
            <ResumenCheckout
              esModal
              onCerrarModal={() => setResumenMovilAbierto(false)}
              ubicacion={ubicacionActual}
              lineas={lineasActuales}
              customerName={customerName}
              onChangeCustomerName={setCustomerName}
              recogidaTipo={recogidaTipo}
              onChangeRecogidaTipo={(t) => {
                setRecogidaTipo(t);
                setErrorHoraServidor(null);
              }}
              recogidaHora={recogidaHora}
              onChangeRecogidaHora={(h) => {
                setRecogidaHora(h);
                setErrorHoraServidor(null);
              }}
              onCambiarCantidad={cambiarCantidadLinea}
              onQuitarLinea={quitarLinea}
              onEditarLinea={abrirEditarLinea}
              onSustituirAgotado={sustituirAgotado}
              onQuitarPorMenuItemId={quitarPorMenuItemId}
              onPagar={handlePagar}
              pagando={pagando}
              errorGeneral={errorGeneral}
              errorHoraServidor={errorHoraServidor}
              errorStock={errorStock}
              modoPruebaPago={catalogo.modoPruebaPago}
            />
          </div>
        </div>
      )}

      {/* Hoja de personalización (modificadores obligatorios + extras + nota) */}
      {platilloEnHoja && (
        <HojaPlatillo
          platillo={platilloEnHoja}
          lineaEditando={lineaEditando}
          onCerrar={() => {
            setPlatilloEnHoja(null);
            setLineaEditando(null);
          }}
          onConfirmar={confirmarDesdeHoja}
        />
      )}
    </div>
  );
}
