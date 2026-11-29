'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { IconoBolsa, IconoReloj } from '@/components/pedir/IconosPedir';

/**
 * Barra del Café del Despegue.
 *
 * ── El flujo del negocio ────────────────────────────────────────────
 *   1. ¿Quién pide?   (nombre, o cliente del Hangar)
 *   2. Productos      (+ modificadores cuando el producto los tiene)
 *   3. Cobrar
 *   4. Preparar → Entregar
 *
 * ── Regla de negocio ────────────────────────────────────────────────
 * Nada entra a preparación sin responsable del dinero: o se cobra en el
 * acto, o se carga a la cuenta de un huésped. El servidor lo impone; la
 * pantalla lo refleja.
 */

interface Opcion { id: string; nombre: string; delta: number; }
interface Grupo {
  id: string; nombre: string; min: number; max: number; obligatorio: boolean;
  opciones: Opcion[];
}
interface Variante { id: string; nombre: string; delta: number; }
interface Producto {
  id: string; nombre: string; precio: number; categoria: string;
  variantes: Variante[]; grupos: Grupo[];
}
interface ItemPedido {
  id: string; cantidad: number; nombre: string;
  variante: string | null; extras: string[]; notas: string | null;
}
interface Pedido {
  id: string; nombre: string; codigo: string | null;
  estado: 'PREPARANDO' | 'LISTO';
  minutos: number; total: number; origen: string;
  source?: string;
  recogidaTipo?: string | null;
  recogidaHoraMX?: string | null;
  minutosParaRecogida?: number | null;
  notaLibre: string | null; pagado: boolean; aCuenta: boolean;
  items: ItemPedido[];
}
interface Barra { productos: Producto[]; preparando: Pedido[]; listos: Pedido[]; }
interface ClienteHangar { id: string; name: string; email: string | null; }

interface Linea {
  key: string;
  producto: Producto;
  cantidad: number;
  varianteId: string | null;
  modifierIds: string[];
  notas: string;
}

const pesos = (centavos: number) =>
  `$${(centavos / 100).toLocaleString('es-MX', { minimumFractionDigits: 2 })}`;

const METODOS = [
  { valor: 'CASH', etiqueta: 'Efectivo' },
  { valor: 'CARD', etiqueta: 'Tarjeta' },
  { valor: 'TRANSFER', etiqueta: 'Transferencia' },
  { valor: 'CUENTA', etiqueta: 'A su cuenta' },
] as const;

let contadorLineas = 0;

export default function BarraCafe() {
  const [barra, setBarra] = useState<Barra>({ productos: [], preparando: [], listos: [] });
  const [lineas, setLineas] = useState<Linea[]>([]);
  const [lineaActiva, setLineaActiva] = useState<string | null>(null);
  const [nombre, setNombre] = useState('');
  const [clienteId, setClienteId] = useState<string | null>(null);
  const [metodo, setMetodo] = useState<string>('CASH');
  const [filtro, setFiltro] = useState('');
  const [error, setError] = useState('');
  const [cobrando, setCobrando] = useState(false);
  const [ultimaVenta, setUltimaVenta] = useState<{ nombre: string; total: number } | null>(null);

  /* Dos vistas: vender y revisar lo vendido. */
  const [vista, setVista] = useState<'vender' | 'ventas'>('vender');

  /* El aviso de "cobrado" se va solo. Antes se quedaba pegado para
     siempre: cobrabas el pedido de Juan y el cartel seguía diciendo
     "Cobrado a Juan" cuando ya estabas con otro cliente. Ocho segundos
     alcanzan para leerlo y confirmar que la venta entró. */
  useEffect(() => {
    if (!ultimaVenta) return;
    const t = setTimeout(() => setUltimaVenta(null), 8000);
    return () => clearTimeout(t);
  }, [ultimaVenta]);

  const [buscaCliente, setBuscaCliente] = useState('');
  const [sugerencias, setSugerencias] = useState<ClienteHangar[]>([]);
  const [mostrarSugerencias, setMostrarSugerencias] = useState(false);
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cargar = useCallback(async () => {
    try {
      const r = await fetch('/api/cafe/barra');
      if (!r.ok) throw new Error();
      setBarra(await r.json());
    } catch {
      /* se reintenta en el siguiente ciclo */
    }
  }, []);

  useEffect(() => {
    cargar();
    const t = setInterval(cargar, 12000);
    return () => clearInterval(t);
  }, [cargar]);

  useEffect(() => {
    if (debounce.current) clearTimeout(debounce.current);
    if (buscaCliente.trim().length < 2) { setSugerencias([]); return; }
    debounce.current = setTimeout(async () => {
      try {
        const r = await fetch(
          `/api/admin/restaurant/customers?search=${encodeURIComponent(buscaCliente.trim())}`
        );
        if (!r.ok) return;
        const d = await r.json();
        setSugerencias((Array.isArray(d) ? d : d.customers ?? []).slice(0, 6));
      } catch { /* silencioso */ }
    }, 250);
  }, [buscaCliente]);

  const precioLinea = useCallback((l: Linea) => {
    let p = l.producto.precio;
    const v = l.producto.variantes.find((x) => x.id === l.varianteId);
    if (v) p += v.delta;
    for (const g of l.producto.grupos) {
      for (const m of g.opciones) {
        if (l.modifierIds.includes(m.id)) p += m.delta;
      }
    }
    return p * l.cantidad;
  }, []);

  const total = lineas.reduce((s, l) => s + precioLinea(l), 0);
  const activa = lineas.find((l) => l.key === lineaActiva) ?? null;

  const visibles = useMemo(
    () => barra.productos.filter((p) => {
      if (!filtro) return true;
      const f = filtro.toLowerCase();
      return p.nombre.toLowerCase().includes(f) || p.categoria.toLowerCase().includes(f);
    }),
    [barra.productos, filtro]
  );

  const porCategoria = useMemo(() => {
    const g = new Map<string, Producto[]>();
    for (const p of visibles) {
      if (!g.has(p.categoria)) g.set(p.categoria, []);
      g.get(p.categoria)!.push(p);
    }
    return Array.from(g.entries());
  }, [visibles]);

  function agregar(p: Producto) {
    setUltimaVenta(null);
    const key = `l${++contadorLineas}`;
    const nueva: Linea = {
      key, producto: p, cantidad: 1, varianteId: null, modifierIds: [], notas: '',
    };
    setLineas((prev) => [...prev, nueva]);
    // Si el producto tiene opciones, se abre para elegirlas
    if (p.grupos.length > 0 || p.variantes.length > 0) setLineaActiva(key);
  }

  function cambiar(key: string, delta: number) {
    setLineas((prev) =>
      prev.map((l) => (l.key === key ? { ...l, cantidad: l.cantidad + delta } : l))
        .filter((l) => l.cantidad > 0)
    );
  }

  function alternarModificador(key: string, grupo: Grupo, modId: string) {
    setLineas((prev) => prev.map((l) => {
      if (l.key !== key) return l;
      const ya = l.modifierIds.includes(modId);
      const delGrupo = grupo.opciones.map((o) => o.id);
      let ids = l.modifierIds.filter((id) => !delGrupo.includes(id));

      if (ya) {
        ids = l.modifierIds.filter((id) => id !== modId);
      } else if (grupo.max === 1) {
        ids = [...ids, modId];
      } else {
        const actualesDelGrupo = l.modifierIds.filter((id) => delGrupo.includes(id));
        if (actualesDelGrupo.length < grupo.max) ids = [...l.modifierIds, modId];
        else ids = [...ids, modId];
      }
      return { ...l, modifierIds: ids };
    }));
  }

  function limpiar() {
    setLineas([]); setNombre(''); setClienteId(null);
    setBuscaCliente(''); setSugerencias([]); setError(''); setLineaActiva(null);
  }

  async function cobrar() {
    if (lineas.length === 0) return;
    if (!nombre.trim()) { setError('Escribe el nombre de quien pide'); return; }

    // Validar grupos obligatorios antes de mandar
    for (const l of lineas) {
      for (const g of l.producto.grupos) {
        if (!g.obligatorio && g.min === 0) continue;
        const elegidos = l.modifierIds.filter((id) => g.opciones.some((o) => o.id === id));
        if (elegidos.length < g.min) {
          setError(`Falta elegir "${g.nombre}" en ${l.producto.nombre}`);
          setLineaActiva(l.key);
          return;
        }
      }
    }

    setError('');
    setCobrando(true);
    try {
      const r = await fetch('/api/cafe/barra', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: lineas.map((l) => ({
            menuItemId: l.producto.id,
            cantidad: l.cantidad,
            variantId: l.varianteId,
            modifierIds: l.modifierIds,
            notas: l.notas || null,
          })),
          metodoPago: metodo,
          clienteNombre: nombre.trim(),
          clienteId,
        }),
      });
      const d = await r.json();
      if (!r.ok) { setError(d.error ?? 'No se pudo cobrar'); return; }
      setUltimaVenta({ nombre: nombre.trim(), total: d.total * 100 });
      limpiar();
      await cargar();
    } catch {
      setError('No se pudo cobrar');
    } finally {
      setCobrando(false);
    }
  }

  async function avanzar(orderId: string, accion: 'listo' | 'entregar') {
    setError('');
    try {
      const r = await fetch('/api/cafe/pedidos', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId, accion }),
      });
      if (!r.ok) {
        const d = await r.json().catch(() => ({}));
        setError(r.status === 401
          ? 'Tu sesión caducó. Vuelve a entrar con tu PIN.'
          : d.error ?? 'No se pudo avanzar el pedido');
        return;
      }
      await cargar();
    } catch {
      setError('Sin conexión. Revisa la red del café.');
    }
  }

  const activos = barra.preparando.length + barra.listos.length;

  return (
    <div className="min-h-screen bg-ink text-snow">
      <header className="op-header">
        <div className="min-w-0">
          <h1 className="op-title">Despegue</h1>
          <p className="op-small text-smoke">
            Barra · {activos} {activos === 1 ? 'pedido activo' : 'pedidos activos'}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <div className="flex rounded-lg border border-hair overflow-hidden">
            <button onClick={() => setVista('vender')}
              className={`px-3 py-1.5 op-small transition-colors ${
                vista === 'vender' ? 'bg-brass text-white font-semibold' : 'text-ash hover:bg-ink-3'
              }`}>Vender</button>
            <button onClick={() => setVista('ventas')}
              className={`px-3 py-1.5 op-small transition-colors ${
                vista === 'ventas' ? 'bg-brass text-white font-semibold' : 'text-ash hover:bg-ink-3'
              }`}>Ventas</button>
          </div>
          <button onClick={cargar} className="op-btn op-btn-ghost op-btn-sm">
            Actualizar
          </button>
        </div>
      </header>

      {error && (
        <div className="bg-bad/15 border-b border-bad/40 px-4 py-2 op-body text-bad">{error}</div>
      )}

      {vista === 'ventas' ? (
        <Ventas />
      ) : (
      <div className="grid lg:grid-cols-[1fr_400px]">
        {/* IZQUIERDA */}
        <div className="p-4 border-r border-hair">
            <section className="mb-3">
              <h2 className="op-small uppercase tracking-wide text-brass mb-1.5">1 · ¿Quién pide?</h2>
              {/* Un solo campo para las dos cosas: se teclea el nombre y, si
                  coincide con un cliente del Hangar, aparece debajo para
                  cargarlo a su cuenta. Antes eran dos campos apilados que
                  ocupaban el doble, y el segundo casi siempre sobraba. */}
              <div className="relative">
                <input
                  value={nombre}
                  onChange={(e) => {
                    setNombre(e.target.value);
                    setClienteId(null);
                    setBuscaCliente(e.target.value);
                    setMostrarSugerencias(true);
                  }}
                  onFocus={() => setMostrarSugerencias(true)}
                  onBlur={() => setTimeout(() => setMostrarSugerencias(false), 150)}
                  placeholder="Nombre, o busca un cliente del Hangar…"
                  className="w-full px-3 py-2 rounded-lg bg-ink-2 border border-hair text-snow op-body placeholder:text-smoke focus:outline-none focus:border-brass/60" />

                {clienteId && (
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 op-micro text-good pointer-events-none">
                    cliente del Hangar
                  </span>
                )}

                {mostrarSugerencias && sugerencias.length > 0 && !clienteId && (
                  <div className="absolute z-20 mt-1 w-full bg-ink-3 border border-hair rounded-lg overflow-hidden">
                    {sugerencias.map((c) => (
                      <button key={c.id}
                        onClick={() => {
                          setNombre(c.name);
                          setClienteId(c.id);
                          /* Elegir un cliente del Hangar casi siempre es para
                             cargarlo a su cuenta: para eso lo buscó. Se
                             preselecciona "A su cuenta" para que no se cobre
                             en efectivo por descuido. */
                          setMetodo('CUENTA');
                          setBuscaCliente('');
                          setSugerencias([]);
                          setMostrarSugerencias(false);
                        }}
                        className="block w-full text-left px-3 py-1.5 op-body hover:bg-ink-4">
                        <span className="text-snow">{c.name}</span>
                        {c.email && <span className="text-smoke op-micro ml-2">{c.email}</span>}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </section>

          <section>
            <h2 className="op-small uppercase tracking-wide text-brass mb-2">2 · Productos</h2>
            <input type="search" placeholder="Buscar producto…" value={filtro}
              onChange={(e) => setFiltro(e.target.value)}
              className="w-full mb-3 px-3 py-2 rounded-lg bg-ink-2 border border-hair op-body text-snow placeholder:text-smoke focus:outline-none" />

            {barra.productos.length === 0 && (
              <p className="op-body text-smoke bg-ink-2 rounded-xl px-4 py-6 text-center">
                No hay productos marcados para el café. Márcalos en Admin → Ubicaciones.
              </p>
            )}

            {porCategoria.map(([cat, items]) => (
              <div key={cat} className="mb-3">
                <h3 className="op-micro text-smoke mb-1.5">{cat}</h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {items.map((p) => (
                    <button key={p.id} onClick={() => agregar(p)}
                      className="w-full text-left px-3 py-3 rounded-lg bg-ink-2 border border-hair hover:border-brass/50 transition-colors min-h-[52px]">
                      <span className="block op-body leading-tight">{p.nombre}</span>
                      <span className="block op-small text-brass mt-0.5">{pesos(p.precio)}</span>
                      {(p.grupos.length > 0 || p.variantes.length > 0) && (
                        <span className="block op-micro text-smoke mt-0.5">con opciones</span>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </section>
        </div>

        {/* DERECHA: ticket + opciones */}
        <aside className="p-4 lg:sticky lg:top-0 lg:self-start lg:max-h-screen lg:overflow-y-auto">
          <h2 className="op-small uppercase tracking-wide text-brass mb-2">3 · Cobrar</h2>

          {ultimaVenta && (
            <div className="mb-3 bg-good/10 border border-good/30 rounded-xl px-3 py-2.5">
              <p className="op-small text-good">
                Cobrado a <span className="font-medium">{ultimaVenta.nombre}</span> ·{' '}
                {pesos(ultimaVenta.total)}
              </p>
              <p className="op-micro text-smoke mt-0.5">Ya está abajo, en preparación</p>
            </div>
          )}

          <div className="bg-ink-2 rounded-xl border border-hair p-3">
            {nombre.trim() && (
              <p className="op-small text-ash border-b border-hair pb-2 mb-2">
                Para: <span className="text-snow font-medium">{nombre}</span>
              </p>
            )}

            {lineas.length === 0 ? (
              <p className="op-body text-smoke py-6 text-center">Toca un producto para empezar</p>
            ) : (
              <div className="space-y-1.5 mb-3">
                {lineas.map((l) => {
                  const v = l.producto.variantes.find((x) => x.id === l.varianteId);
                  const mods = l.producto.grupos
                    .flatMap((g) => g.opciones)
                    .filter((o) => l.modifierIds.includes(o.id));
                  const isActiva = l.key === lineaActiva;
                  return (
                    <div key={l.key}
                      className={`rounded-lg p-1 -m-1 ${isActiva ? 'bg-brass/5 border border-brass/30' : ''}`}>
                      <div className="flex items-center gap-2">
                        <button onClick={() => setLineaActiva(isActiva ? null : l.key)}
                          className="flex-1 min-w-0 text-left">
                          <p className="op-body truncate">
                            {l.producto.nombre}
                            {v && <span className="text-smoke"> ({v.nombre})</span>}
                          </p>
                          <p className="op-small text-smoke">{pesos(precioLinea(l))}</p>
                          {mods.length > 0 && (
                            <p className="op-micro text-brass/80 truncate">
                              + {mods.map((m) => m.nombre).join(', ')}
                            </p>
                          )}
                        </button>
                        <div className="flex items-center gap-1 shrink-0">
                          <button onClick={() => cambiar(l.key, -1)}
                            className="w-9 h-9 rounded-lg bg-ink-3 hover:bg-ink-4 transition-colors" aria-label="Quitar uno">−</button>
                          <span className="w-6 text-center op-body">{l.cantidad}</span>
                          <button onClick={() => cambiar(l.key, 1)}
                            className="w-9 h-9 rounded-lg bg-ink-3 hover:bg-ink-4 transition-colors" aria-label="Agregar uno">+</button>
                        </div>
                      </div>
                    </div>
                  );
                })}

                <div className="flex justify-between pt-2 border-t border-hair">
                  <span className="op-body font-medium">Total</span>
                  <span className="op-lead font-bold text-brass">{pesos(total)}</span>
                </div>
              </div>
            )}

            {/* Opciones de la línea activa */}
            {activa && (activa.producto.variantes.length > 0 || activa.producto.grupos.length > 0) && (
              <div className="mb-3 border-t border-hair pt-2">
                <p className="op-micro text-smoke mb-1.5">
                  Opciones de <span className="text-snow">{activa.producto.nombre}</span>
                </p>

                {activa.producto.variantes.length > 0 && (
                  <div className="mb-2">
                    <p className="op-micro text-brass mb-1">Tamaño</p>
                    {activa.producto.variantes.map((v) => (
                      <button key={v.id}
                        onClick={() => setLineas((prev) => prev.map((l) =>
                          l.key === activa.key ? { ...l, varianteId: v.id } : l))}
                        className={`w-full flex justify-between op-small px-3 py-2.5 rounded-lg mb-1 min-h-[42px] items-center ${ activa.varianteId === v.id ? 'bg-brass/15 text-snow border border-brass/40' : 'bg-ink-3 text-ash border border-transparent' }`}>
                        <span>{v.nombre}</span>
                        <span>{v.delta ? `+${pesos(v.delta)}` : '—'}</span>
                      </button>
                    ))}
                  </div>
                )}

                {activa.producto.grupos.map((g) => (
                  <div key={g.id} className="mb-2">
                    <p className="op-micro text-brass mb-1">
                      {g.nombre}
                      {g.obligatorio && <span className="text-bad"> · obligatorio</span>}
                      {!g.obligatorio && <span className="text-smoke"> · opcional</span>}
                    </p>
                    {g.opciones.map((o) => {
                      const sel = activa.modifierIds.includes(o.id);
                      return (
                        <button key={o.id}
                          onClick={() => alternarModificador(activa.key, g, o.id)}
                          className={`w-full flex justify-between op-small px-3 py-2.5 rounded-lg mb-1 min-h-[42px] items-center ${ sel ? 'bg-brass/15 text-snow border border-brass/40' : 'bg-ink-3 text-ash border border-transparent' }`}>
                          <span>{sel ? '✓ ' : ''}{o.nombre}</span>
                          <span>{o.delta ? `+${pesos(o.delta)}` : '—'}</span>
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            )}

            {/* Método de pago. El elegido se marca fuerte: antes todos
                se veían igual y era fácil cobrar en efectivo sin querer
                una venta que iba a cuenta. */}
            <div className="grid grid-cols-2 gap-1.5 mb-2">
              {METODOS.map((m) => {
                const activo = metodo === m.valor;
                return (
                  <button key={m.valor} onClick={() => setMetodo(m.valor)}
                    className={`h-11 rounded-lg op-small border font-semibold transition-colors ${ activo ? 'bg-brass text-ink border-brass' : 'border-hair text-ash hover:border-brass/40' }`}>
                    {activo ? '✓ ' : ''}{m.etiqueta}
                  </button>
                );
              })}
            </div>

            {clienteId && metodo !== 'CUENTA' && (
              <p className="op-micro text-warn bg-warn/10 rounded px-2 py-1.5 mb-2">
                Elegiste un cliente del Hangar pero vas a cobrar en{' '}
                {METODOS.find((m) => m.valor === metodo)?.etiqueta.toLowerCase()}.
                Si va a su cuenta, toca “A su cuenta”.
              </p>
            )}

            {metodo === 'CUENTA' && (
              <p className="op-micro text-smoke bg-ink-3 rounded px-2 py-1.5 mb-2">
                Se carga a la cuenta del huésped. Hace falta que tenga correo registrado.
              </p>
            )}

            <button onClick={cobrar} disabled={cobrando || lineas.length === 0}
              className="op-btn op-btn-primary w-full h-14 text-[17px]">
              {cobrando ? 'Cobrando…' : `Cobrar ${pesos(total)}`}
            </button>

            {lineas.length > 0 && (
              <button onClick={limpiar} className="op-btn op-btn-ghost op-btn-sm w-full mt-2">
                Cancelar
              </button>
            )}
          </div>
        </aside>

      {/* Colas */}
      <div className="border-t border-hair grid md:grid-cols-2 gap-4 p-4">
        <Cola titulo="En preparación" pedidos={barra.preparando}
          accion={{ texto: 'Listo', tipo: 'listo' }} onAccion={avanzar}
          vacio="Sin pedidos pendientes" />
        <Cola titulo="Listos para entregar" pedidos={barra.listos}
          accion={{ texto: 'Entregado', tipo: 'entregar' }} onAccion={avanzar}
          vacio="Nada esperando" destacado />
      </div>
      </div>
      )}
    </div>
  );
}

function Cola({
  titulo, pedidos, accion, onAccion, vacio, destacado,
}: {
  titulo: string;
  pedidos: Pedido[];
  accion: { texto: string; tipo: 'listo' | 'entregar' };
  onAccion: (id: string, tipo: 'listo' | 'entregar') => void;
  vacio: string;
  destacado?: boolean;
}) {
  return (
    <section>
      <h2 className="op-small uppercase tracking-wide text-smoke mb-2">
        {titulo} ({pedidos.length})
      </h2>
      {pedidos.length === 0 ? (
        <p className="op-body text-smoke bg-ink-2 rounded-xl px-4 py-5 text-center">{vacio}</p>
      ) : (
        <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-2.5">
          {pedidos.map((p) => {
            const esOnline = p.source === 'ONLINE' || p.origen === 'En línea';
            const badgeRecogida =
              p.recogidaTipo === 'PROGRAMADA' && typeof p.minutosParaRecogida === 'number'
                ? p.minutosParaRecogida <= 0
                  ? 'bg-[#B3261E] text-white'
                  : p.minutosParaRecogida <= 10
                  ? 'bg-[#A35C00] text-white'
                  : 'bg-[#F4EFE8] text-[#2A2622] border border-[#D9CFC0]'
                : 'bg-[#ECF1ED] text-[#2F4A38] border border-[#C6D8CB]';

            return (
              <div
                key={p.id}
                className={`bg-[#FFFEFB] rounded-xl p-3.5 border ${
                  esOnline
                    ? 'border-[#3A5A44] border-l-[5px] border-l-[#3A5A44]'
                    : destacado
                    ? 'border-good/50 border-l-[4px] border-l-[#167D2E]'
                    : 'border-hair'
                }`}
              >
                {esOnline ? (
                  <div className="mb-2.5 pb-2 border-b border-[#E7DED2] space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#3A5A44] text-white text-[10px] font-extrabold uppercase tracking-wider">
                        <IconoBolsa size={11} />
                        <span>PEDIDO EN LÍNEA</span>
                      </span>
                      {p.codigo && (
                        <span className="px-2 py-0.5 rounded-md bg-[#F4EFE8] border-2 border-[#3A5A44] font-mono text-[16px] font-extrabold tracking-[0.14em] text-[#1C1917] leading-none">
                          {p.codigo}
                        </span>
                      )}
                    </div>
                    <div className="flex items-baseline justify-between gap-2">
                      <p className="text-[20px] font-extrabold text-[#1C1917] leading-tight truncate">
                        {p.nombre}
                      </p>
                      <span className={`op-micro shrink-0 ${p.minutos >= 8 ? 'text-[#A35C00] font-bold' : 'text-smoke'}`}>
                        {p.minutos}′
                      </span>
                    </div>
                    {p.recogidaHoraMX && (
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-extrabold ${badgeRecogida}`}>
                        <IconoReloj size={12} />
                        <span>
                          {p.recogidaTipo === 'PROGRAMADA'
                            ? `Recoger ${p.recogidaHoraMX}`
                            : `Ahora · ~${p.recogidaHoraMX}`}
                        </span>
                      </span>
                    )}
                  </div>
                ) : (
                  <div className="flex justify-between items-start mb-1.5">
                    <div className="min-w-0">
                      <p className="op-lead font-bold text-[#1C1917] truncate">{p.nombre}</p>
                      <p className="op-micro text-smoke">
                        {p.origen}
                        {p.codigo && <span className="font-mono text-brass font-bold"> · {p.codigo}</span>}
                        {p.aCuenta && <span className="text-[#A35C00] font-bold"> · a cuenta</span>}
                      </p>
                    </div>
                    <span className={`op-micro shrink-0 ml-2 ${p.minutos >= 8 ? 'text-[#A35C00] font-bold' : 'text-smoke'}`}>
                      {p.minutos}′
                    </span>
                  </div>
                )}

                <ul className="op-small space-y-1 mb-2.5">
                  {p.items.map((i) => (
                    <li key={i.id} className="text-[#1C1917]">
                      <span className="text-brass font-extrabold">{i.cantidad}×</span>{' '}
                      <span className="font-semibold">{i.nombre}</span>
                      {i.variante && <span className="text-smoke"> ({i.variante})</span>}
                      {i.extras.length > 0 && (
                        <span className="block pl-4 text-[12px] font-semibold text-[#2F4A38]">
                          + {i.extras.join(' · ')}
                        </span>
                      )}
                      {i.notas && <span className="block text-[#8A5A14] font-semibold pl-4">{i.notas}</span>}
                    </li>
                  ))}
                </ul>
                {p.notaLibre && (
                  <p className="op-micro text-[#8A5A14] bg-[#FBF6EA] border border-[#E2CCA0] rounded px-2 py-1 mb-2">{p.notaLibre}</p>
                )}
                <button
                  onClick={() => onAccion(p.id, accion.tipo)}
                  className={`op-btn op-btn-sm w-full ${accion.tipo === 'entregar' ? 'op-good' : 'op-warn'}`}
                >
                  {accion.texto}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

/**
 * Reporte de lo vendido en el Despegue.
 *
 * La pantalla servía para cobrar, pero al cerrar el turno no había dónde
 * ver cuánto entró ni qué se movió. Este tab responde eso: el resumen del
 * día, el ranking de lo más vendido y la lista de pedidos.
 */
function Ventas() {
  interface Fila {
    id: string;
    hora: string;
    codigo: string | null;
    cliente: string;
    total: number;
    metodo: string | null;
    entregado: boolean;
    items: { nombre: string; cantidad: number; importe: number }[];
  }
  interface Datos {
    resumen: {
      total: number;
      pedidos: number;
      ticketPromedio: number;
      unidades: number;
      porMetodo: Record<string, { total: number; pedidos: number }>;
    };
    ranking: { nombre: string; unidades: number; importe: number }[];
    pedidos: Fila[];
  }

  const [datos, setDatos] = useState<Datos | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');

  const cargar = useCallback(async () => {
    try {
      const r = await fetch('/api/cafe/ventas');
      if (!r.ok) throw new Error('No se pudo cargar');
      setDatos(await r.json());
      setError('');
    } catch {
      setError('No se pudieron cargar las ventas');
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    cargar();
    const t = setInterval(cargar, 60000);
    return () => clearInterval(t);
  }, [cargar]);

  const pesos = (c: number) =>
    new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(c / 100);

  const hora = (iso: string) =>
    new Date(iso).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });

  const metodo = (m: string | null) =>
    m === 'CASH' ? 'Efectivo'
    : m === 'CARD' ? 'Tarjeta'
    : m === 'TRANSFER' ? 'Transferencia'
    : m === 'ON_ACCOUNT' ? 'A su cuenta'
    : 'sin pago';

  if (cargando) return <div className="p-8 text-center op-body text-smoke">Cargando ventas…</div>;

  if (error) {
    return (
      <div className="p-8 text-center">
        <p className="op-body text-bad">{error}</p>
        <button onClick={cargar} className="op-btn op-btn-ghost op-btn-sm mt-3">Reintentar</button>
      </div>
    );
  }

  const r = datos!.resumen;

  if (r.pedidos === 0) {
    return (
      <div className="text-center py-16">
        <p className="op-lead text-ash">Todavía no hay ventas hoy</p>
        <p className="op-small text-smoke mt-1">Cobra la primera en la pestaña Vender</p>
      </div>
    );
  }

  return (
    <div className="p-4">
      {/* ── Cuánto hay en la caja, por forma de pago ─────────────────
          Lo primero que pregunta el barista al cerrar: ¿cuánto efectivo
          debo tener? Cada método va en su caja para que cuadre el cajón
          sin tener que sumar pedido por pedido. "A su cuenta" va aparte
          y en ámbar: no es dinero en la caja, es deuda del cliente. */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
        {([
          { clave: 'CASH',       nombre: 'Efectivo',     color: 'text-snow',   nota: 'en la caja' },
          { clave: 'CARD',       nombre: 'Tarjeta',      color: 'text-snow',   nota: 'en el terminal' },
          { clave: 'TRANSFER',   nombre: 'Transferencia', color: 'text-snow',  nota: 'al banco' },
          { clave: 'ON_ACCOUNT', nombre: 'A su cuenta',  color: 'text-[#A35C00]', nota: 'queda a deber' },
        ] as const).map((m) => {
          const d = r.porMetodo?.[m.clave] ?? { total: 0, pedidos: 0 };
          return (
            <div key={m.clave} className="op-surface rounded-xl p-3">
              <p className="op-micro text-smoke">{m.nombre}</p>
              <p className={`op-title font-mono mt-0.5 ${m.color}`}>{pesos(d.total)}</p>
              <p className="op-micro text-smoke mt-0.5">
                {d.pedidos} {d.pedidos === 1 ? 'pedido' : 'pedidos'} · {m.nota}
              </p>
            </div>
          );
        })}
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
        <div className="op-surface rounded-xl p-3">
          <p className="op-micro text-smoke">Vendido hoy</p>
          <p className="op-title text-brass font-mono mt-0.5">{pesos(r.total)}</p>
        </div>
        <div className="op-surface rounded-xl p-3">
          <p className="op-micro text-smoke">Pedidos</p>
          <p className="op-title text-snow mt-0.5">{r.pedidos}</p>
        </div>
        <div className="op-surface rounded-xl p-3">
          <p className="op-micro text-smoke">Ticket promedio</p>
          <p className="op-title text-snow font-mono mt-0.5">{pesos(r.ticketPromedio)}</p>
        </div>
        <div className="op-surface rounded-xl p-3">
          <p className="op-micro text-smoke">Productos vendidos</p>
          <p className="op-title text-snow mt-0.5">{r.unidades}</p>
        </div>
      </div>

      <section className="mb-4">
        <h2 className="op-small uppercase tracking-wide text-brass mb-2">Lo que más se vendió</h2>
        <div className="op-surface rounded-xl divide-y divide-[var(--color-hair)]">
          {datos!.ranking.slice(0, 8).map((prod, i) => (
            <div key={prod.nombre} className="flex items-center gap-3 px-3 py-2">
              <span className="op-micro text-smoke w-4 shrink-0">{i + 1}</span>
              <span className="op-body text-snow flex-1 truncate">{prod.nombre}</span>
              <span className="op-small text-ash shrink-0">{prod.unidades} u</span>
              <span className="op-body text-snow font-mono shrink-0 w-20 text-right">
                {pesos(prod.importe)}
              </span>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 className="op-small uppercase tracking-wide text-brass mb-2">
          Pedidos de hoy ({r.pedidos})
        </h2>
        <div className="op-surface rounded-xl divide-y divide-[var(--color-hair)]">
          {datos!.pedidos.map((o) => (
            <div key={o.id} className="px-3 py-2.5">
              <div className="flex items-center gap-2">
                <span className="op-body text-snow font-medium truncate">{o.cliente}</span>
                {o.codigo && <span className="op-micro text-smoke font-mono">{o.codigo}</span>}
                <span className="op-micro text-smoke">{hora(o.hora)}</span>
                <span className={`op-micro px-1.5 py-0.5 rounded-full ${
                  o.entregado ? 'text-white bg-[#167D2E]' : 'op-neutral'
                }`}>
                  {o.entregado ? 'Entregado' : 'Pendiente'}
                </span>
                <span className="ml-auto op-body text-snow font-mono shrink-0">{pesos(o.total)}</span>
              </div>
              <p className="op-micro text-smoke mt-0.5 truncate">
                {o.items.map((i) => `${i.cantidad}× ${i.nombre}`).join(' · ')}
                {' · '}{metodo(o.metodo)}
              </p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
