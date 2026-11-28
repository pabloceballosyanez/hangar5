'use client';

import { useState, useEffect } from 'react';
import { useRouter, useParams } from 'next/navigation';
import Link from 'next/link';

interface Modifier {
  id: string;
  name: string;
  priceDelta: number; // pesos from API
  deductsInventory: boolean;
  inventoryIngredientId: string | null;
  inventoryIngredientName?: string | null;
  inventoryQuantity: number;
}

interface Ingredient {
  id: string;
  name: string;
  unit: string;
}

interface ModifierGroup {
  id: string;
  name: string;
  minSelections: number;
  maxSelections: number;
  isRequired: boolean;
  modifiers: Modifier[];
}

export default function ModifierGroupPage() {
  const router = useRouter();
  const params = useParams();
  const groupId = (params.groupId as string) || '';

  const isNew = groupId === 'nuevo';

  // Group form state
  const [name, setName] = useState('');
  const [minSelections, setMinSelections] = useState(0);
  const [maxSelections, setMaxSelections] = useState(1);
  const [isRequired, setIsRequired] = useState(false);

  // Modifier list state
  const [modifiers, setModifiers] = useState<Modifier[]>([]);

  /* Lo que se está escribiendo en el campo de cantidad, por modificador.
     Se guarda como texto para no perder ceros ni el punto decimal; se
     convierte a número al salir del campo. */
  const [cantidadesTexto, setCantidadesTexto] = useState<Record<string, string>>({});

  // New modifier inline form
  const [newModName, setNewModName] = useState('');
  const [newModPrice, setNewModPrice] = useState('');

  // UI state
  const [loading, setLoading] = useState(!isNew);
  const [saving, setSaving] = useState(false);
  const [addingMod, setAddingMod] = useState(false);
  const [deletingModId, setDeletingModId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Ingredients list (for inventory dropdown)
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);

  useEffect(() => {
    if (!isNew) loadGroup();
    fetch('/api/admin/restaurant/ingredients')
      .then(r => r.json())
      .then(data => setIngredients(Array.isArray(data) ? data : []))
      .catch(() => {});
  }, [groupId]);

  async function loadGroup() {
    try {
      const res = await fetch(`/api/admin/restaurant/modifier-groups/${groupId}`);
      if (!res.ok) throw new Error('Grupo no encontrado');
      const data: ModifierGroup = await res.json();
      setName(data.name);
      setMinSelections(data.minSelections);
      setMaxSelections(data.maxSelections);
      setIsRequired(data.isRequired);
      setModifiers(data.modifiers || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error al cargar');
    } finally {
      setLoading(false);
    }
  }

  // ─── Save group (create or update) ─────────────────────────────────────────
  async function handleSaveGroup(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);

    try {
      const body = {
        name: name.trim(),
        minSelections: Number(minSelections),
        maxSelections: Number(maxSelections),
        isRequired,
      };

      if (isNew) {
        const res = await fetch('/api/admin/restaurant/modifier-groups', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        if (!res.ok) {
          const d = await res.json().catch(() => ({}));
          throw new Error(d.error || 'Error al crear');
        }
        const data = await res.json();
        router.push(`/admin/restaurant/modifier-groups/${data.id}`);
      } else {
        const res = await fetch(`/api/admin/restaurant/modifier-groups/${groupId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        if (!res.ok) {
          const d = await res.json().catch(() => ({}));
          throw new Error(d.error || 'Error al guardar');
        }
        // Refresh modifier list in case PUT returned updated data
        await loadGroup();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error');
    } finally {
      setSaving(false);
    }
  }

  // ─── Delete entire group ───────────────────────────────────────────────────
  async function handleDeleteGroup() {
    if (!confirm(`¿Eliminar el grupo "${name}" y todos sus modificadores?`)) return;
    setError(null);
    try {
      const res = await fetch(`/api/admin/restaurant/modifier-groups/${groupId}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Error al eliminar');
      }
      router.push('/admin/restaurant/modifier-groups');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error al eliminar');
    }
  }

  // ─── Add a modifier to this group ──────────────────────────────────────────
  async function handleAddModifier(e: React.FormEvent) {
    e.preventDefault();
    if (!newModName.trim()) return;

    setError(null);
    setAddingMod(true);

    try {
      const newPriceDelta = newModPrice ? parseFloat(newModPrice) : 0;

      const res = await fetch(`/api/admin/restaurant/modifier-groups/${groupId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newModName.trim(),
          priceDelta: newPriceDelta,
        }),
      });

      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(typeof d.error === 'string' ? d.error : 'Error al agregar modificador');
      }

      const data: ModifierGroup = await res.json();
      setModifiers(data.modifiers || []);
      setNewModName('');
      setNewModPrice('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error al agregar');
    } finally {
      setAddingMod(false);
    }
  }

  // ─── Delete a single modifier ──────────────────────────────────────────────
  async function handleDeleteModifier(modifier: Modifier) {
    if (!confirm(`¿Eliminar el modificador "${modifier.name}"?`)) return;

    setDeletingModId(modifier.id);
    setError(null);

    try {
      const res = await fetch(`/api/admin/restaurant/modifier-groups/${groupId}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ modifierId: modifier.id }),
      });

      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(typeof d.error === 'string' ? d.error : 'Error al eliminar modificador');
      }

      const data: ModifierGroup & { desactivado?: boolean; usos?: number; mensaje?: string } =
        await res.json();

      /* Si el modificador ya se vendió, el servidor lo desactiva en vez de
         borrarlo. Antes se refrescaba la lista tal cual y el modificador
         seguía ahí igual — parecía que el botón no hacía nada. Hay que
         decirlo en pantalla, no solo en la respuesta. */
      if (data.desactivado) {
        setError(
          `⚠️ ${data.mensaje ?? 'Se desactivó el modificador.'} ` +
          `Ya no se ofrece, pero sigue visible aquí como inactivo.`
        );
      }

      /* Los inactivos se siguen mostrando (marcados), para que se pueda
         reactivar. Pero si SE BORRÓ de verdad, desaparece. */
      setModifiers(data.modifiers || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error al eliminar');
    } finally {
      setDeletingModId(null);
    }
  }

  async function updateModifierField(modifierId: string, field: string, value: any) {
    // Optimistic update
    setModifiers(prev => prev.map(m =>
      m.id === modifierId ? { ...m, [field]: value } : m
    ));
    try {
      const res = await fetch(`/api/admin/restaurant/modifier-groups/${groupId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ modifierId, [field]: value }),
      });
      if (!res.ok) {
        // Revert on failure
        const data = await res.json().catch(() => ({}));
        setError(data.error || 'Error al actualizar');
        await loadGroup();
      }
    } catch {
      await loadGroup();
    }
  }

  // ─── Render ────────────────────────────────────────────────────────────────

  if (loading) {
    return (
      <div className="text-center py-12">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-[var(--color-adp-info)] mx-auto mb-4" />
        <p className="text-[var(--color-adp-tinta-2)]">Cargando grupo...</p>
      </div>
    );
  }

  if (error && !name && !isNew) {
    return (
      <div className="max-w-md mx-auto text-center py-12">
        <p className="text-[var(--color-adp-urgente)] mb-4">{error}</p>
        <Link
          href="/admin/restaurant/modifier-groups"
          className="text-[var(--color-adp-pino)] hover:text-[var(--color-adp-info)] text-sm font-medium"
        >
          ← Volver a modificadores
        </Link>
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto">
      <div className="mb-6">
        <Link
          href="/admin/restaurant/modifier-groups"
          className="text-sm text-[var(--color-adp-tinta-2)] hover:text-[var(--color-adp-tinta)] transition-colors"
        >
          ← Volver a modificadores
        </Link>
        <h1 className="text-2xl font-bold text-[var(--color-adp-tinta)] mt-2">
          {isNew ? 'Nuevo grupo de modificadores' : `Editar: ${name}`}
        </h1>
      </div>

      {error && (
        <div className="mb-4 p-3 bg-[var(--color-adp-urgente)] border border-[var(--color-adp-urgente)] rounded-lg text-sm text-white">{error}</div>
      )}

      {/* Group form */}
      <div className="bg-white rounded-xl shadow-sm border border-[var(--color-adp-borde)] p-6 mb-6">
        <form onSubmit={handleSaveGroup} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-[var(--color-adp-tinta)] mb-1">
              Nombre <span className="text-[var(--color-adp-urgente)]">*</span>
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              className="w-full border border-[var(--color-adp-borde-2)] rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-[var(--color-adp-pino)]/40 focus:border-[var(--color-adp-info)] outline-none"
              placeholder='Ej: "Término de la carne", "Extras"'
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-[var(--color-adp-tinta)] mb-1">
                Selección mínima
              </label>
              <input
                type="number"
                value={minSelections}
                onChange={(e) => setMinSelections(Math.max(0, parseInt(e.target.value) || 0))}
                min={0}
                className="w-full border border-[var(--color-adp-borde-2)] rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-[var(--color-adp-pino)]/40 focus:border-[var(--color-adp-info)] outline-none"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-[var(--color-adp-tinta)] mb-1">
                Selección máxima
              </label>
              <input
                type="number"
                value={maxSelections}
                onChange={(e) => setMaxSelections(Math.max(1, parseInt(e.target.value) || 1))}
                min={1}
                className="w-full border border-[var(--color-adp-borde-2)] rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-[var(--color-adp-pino)]/40 focus:border-[var(--color-adp-info)] outline-none"
              />
            </div>
          </div>

          <div className="flex items-center gap-3">
            <input
              type="checkbox"
              id="isRequired"
              checked={isRequired}
              onChange={(e) => setIsRequired(e.target.checked)}
              className="w-4 h-4 text-[var(--color-adp-pino)] rounded border-[var(--color-adp-borde-2)] focus:ring-[var(--color-adp-pino)]/40"
            />
            <label htmlFor="isRequired" className="text-sm font-medium text-[var(--color-adp-tinta)]">
              Requerido
            </label>
            <span className="text-xs text-[var(--color-adp-tinta-2)]">
              (el cliente debe seleccionar al menos una opción)
            </span>
          </div>

          <div className="flex gap-3 pt-2">
            <Link
              href="/admin/restaurant/modifier-groups"
              className="px-4 py-2 border border-[var(--color-adp-borde)] text-[var(--color-adp-tinta-2)] text-sm font-medium rounded-lg hover:bg-[var(--color-adp-papel-3)] transition-colors"
            >
              {isNew ? 'Cancelar' : 'Volver'}
            </Link>
            {!isNew && (
              <button
                type="button"
                onClick={handleDeleteGroup}
                className="px-4 py-2 border border-[var(--color-adp-urgente)] text-white text-sm font-medium rounded-lg hover:bg-[var(--color-adp-urgente)]/85 transition-colors"
              >
                Eliminar grupo
              </button>
            )}
            <button
              type="submit"
              disabled={saving || !name.trim()}
              className="flex-1 py-2 bg-[var(--color-adp-pino)] text-white text-sm font-medium rounded-lg hover:bg-[var(--color-adp-pino-hondo)] disabled:opacity-50 transition-colors"
            >
              {saving ? 'Guardando...' : isNew ? 'Crear grupo' : 'Guardar cambios'}
            </button>
          </div>
        </form>
      </div>

      {/* Modifiers section (only for existing groups) */}
      {!isNew && (
        <div className="bg-white rounded-xl shadow-sm border border-[var(--color-adp-borde)] p-6">
          <h2 className="text-lg font-semibold text-[var(--color-adp-tinta)] mb-4">
            Modificadores ({modifiers.length})
          </h2>

          {/* Add modifier form */}
          <form onSubmit={handleAddModifier} className="flex gap-3 mb-4 pb-4 border-b border-[var(--color-adp-borde)]">
            <div className="flex-1">
              <input
                type="text"
                value={newModName}
                onChange={(e) => setNewModName(e.target.value)}
                placeholder="Nombre del modificador"
                className="w-full border border-[var(--color-adp-borde-2)] rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-[var(--color-adp-pino)]/40 focus:border-[var(--color-adp-info)] outline-none"
              />
            </div>
            <div className="w-28">
              <input
                type="number"
                step="0.01"
                value={newModPrice}
                onChange={(e) => setNewModPrice(e.target.value)}
                placeholder="Precio"
                className="w-full border border-[var(--color-adp-borde-2)] rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-[var(--color-adp-pino)]/40 focus:border-[var(--color-adp-info)] outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={addingMod || !newModName.trim()}
              className="px-4 py-2 bg-[var(--color-adp-pino)] text-white text-sm font-medium rounded-lg hover:bg-[var(--color-adp-pino-hondo)] disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              {addingMod ? '...' : '+ Agregar'}
            </button>
          </form>

          {/* Modifiers list with inline inventory controls */}
          {modifiers.length === 0 ? (
            <p className="text-sm text-[var(--color-adp-tinta-2)] text-center py-4">
              No hay modificadores. Agrega uno usando el formulario de arriba.
            </p>
          ) : (
            <div className="divide-y divide-[var(--color-adp-borde)]">
              {modifiers.map((mod) => (
                <div
                  key={mod.id}
                  className={`py-3 first:pt-0 last:pb-0 space-y-2 ${
                    (mod as Modifier & { isActive?: boolean }).isActive === false ? "opacity-50" : ""
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-sm font-medium text-[var(--color-adp-tinta)]">
                        {mod.name}
                        {/* Marcado como inactivo: sigue aquí para poder
                            reactivarlo, pero ya no se ofrece. */}
                        {(mod as Modifier & { isActive?: boolean }).isActive === false && (
                          <span className="ml-2 px-1.5 py-0.5 text-[10px] font-semibold uppercase rounded bg-[var(--color-adp-borde)] text-[var(--color-adp-tinta-2)]">
                            Inactivo
                          </span>
                        )}
                      </p>
                      <p className="text-xs text-[var(--color-adp-tinta-2)]">
                        {mod.priceDelta === 0
                          ? 'Sin costo adicional'
                          : `+$${mod.priceDelta.toFixed(2)} MXN`}
                      </p>
                    </div>
                    {/* Un inactivo no se puede volver a eliminar (ya está
                        desactivado); lo que hace falta es reactivarlo. */}
                    {(mod as Modifier & { isActive?: boolean }).isActive === false ? (
                      <button
                        onClick={() => updateModifierField(mod.id, 'isActive', true)}
                        className="text-[var(--color-adp-pino)] hover:text-[var(--color-adp-pino-hondo)] text-sm font-medium transition-colors"
                      >
                        Reactivar
                      </button>
                    ) : (
                      <button
                        onClick={() => handleDeleteModifier(mod)}
                        disabled={deletingModId === mod.id}
                        className="text-[var(--color-adp-urgente)] hover:text-[var(--color-adp-urgente)] text-sm font-medium disabled:opacity-50 transition-colors"
                      >
                        {deletingModId === mod.id ? 'Eliminando...' : 'Eliminar'}
                      </button>
                    )}
                  </div>

                  {/* Inventory controls */}
                  <div className="bg-[var(--color-adp-papel-3)] rounded-lg p-3 space-y-2">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={mod.deductsInventory}
                        onChange={(e) => updateModifierField(mod.id, 'deductsInventory', e.target.checked)}
                        className="w-4 h-4 text-[var(--color-adp-pino)] rounded border-[var(--color-adp-borde-2)] focus:ring-[var(--color-adp-pino)]/40"
                      />
                      <span className="text-xs font-medium text-[var(--color-adp-tinta)]">
                        ☑️ ¿Descuenta inventario?
                      </span>
                    </label>

                    {mod.deductsInventory && (
                      <div className="flex gap-2 items-end">
                        <div className="flex-1">
                          <label className="block text-[10px] text-[var(--color-adp-tinta-2)] mb-0.5">Ingrediente</label>
                          <select
                            value={mod.inventoryIngredientId || ''}
                            onChange={(e) => updateModifierField(mod.id, 'inventoryIngredientId', e.target.value || null)}
                            className="w-full px-2 py-1.5 border border-[var(--color-adp-borde-2)] rounded text-xs focus:ring-1 focus:ring-[var(--color-adp-pino)]/40 outline-none"
                          >
                            <option value="">Seleccionar...</option>
                            {ingredients.map(ing => (
                              <option key={ing.id} value={ing.id}>{ing.name} ({ing.unit})</option>
                            ))}
                          </select>
                        </div>
                        <div className="w-24">
                          <label className="block text-[10px] text-[var(--color-adp-tinta-2)] mb-0.5">
                            Cantidad <span className="text-[var(--color-adp-tinta-2)]">({ingredients.find(ing => ing.id === mod.inventoryIngredientId)?.unit || '?'})</span>
                          </label>
                          {/* El campo guarda TEXTO mientras escribes y
                              convierte al salir del campo. Antes hacía
                              parseFloat en cada tecla: escribir "0.5"
                              se volvía 0 al teclear el punto, y escribir
                              "050" perdía los ceros. Pablo: "intenté
                              poner un valor que empezaba con 0 y no me
                              dejaba". */}
                          <input
                            type="text"
                            inputMode="decimal"
                            value={cantidadesTexto[mod.id] ?? (mod.inventoryQuantity ?? '')}
                            onChange={(e) => setCantidadesTexto(prev => ({ ...prev, [mod.id]: e.target.value }))}
                            onBlur={(e) => {
                              const crudo = e.target.value.trim();
                              const n = crudo === '' ? 0 : parseFloat(crudo);
                              const valor = Number.isFinite(n) ? n : 0;
                              setCantidadesTexto(prev => ({ ...prev, [mod.id]: String(valor) }));
                              updateModifierField(mod.id, 'inventoryQuantity', valor);
                            }}
                            className="w-full px-2 py-1.5 border border-[var(--color-adp-borde-2)] rounded text-xs focus:ring-1 focus:ring-[var(--color-adp-pino)]/40 outline-none"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
