'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';

const ROLES = [
  { value: 'SUPER_ADMIN', label: '👑 Super Admin' },
  { value: 'GERENTE', label: '💼 Gerente' },
  { value: 'GERENTE_TURNO', label: '🕐 Gerente Turno' },
  { value: 'MESERO', label: '🤵 Mesero' },
  { value: 'COCINERO', label: '👨‍🍳 Cocinero' },
  { value: 'BAR', label: '🍸 Bartender' },
  { value: 'RECEPCION', label: '🛎️ Recepción' },
  { value: 'CAJA', label: '💰 Caja' },
] as const;

export default function NuevoStaffPage() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [role, setRole] = useState('MESERO');
  const [pin, setPin] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [hourlyRate, setHourlyRate] = useState<number | ''>(50);
  /* ── Acceso al sistema y grado ──────────────────────────────────────
     Pablo: «los roles definen quién entra al sistema… otros roles que
     vayamos creando deberían ser definidos con o sin acceso».

     El handyman y la limpieza trabajan en el Hangar y cobran nómina, pero
     no usan tablets. Para ellos se apaga "tiene acceso": no aparecen en
     /login, no tienen PIN y no pueden autorizar nada. */
  const [tieneAcceso, setTieneAcceso] = useState(true);
  const [puesto, setPuesto] = useState('');
  const [grados, setGrados] = useState<{ id: string; nombre: string }[]>([]);
  const [gradoId, setGradoId] = useState('');

  useEffect(() => {
    fetch('/api/admin/restaurant/nomina/grados')
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setGrados(Array.isArray(d) ? d.filter((g: { activo: boolean }) => g.activo) : []))
      .catch(() => setGrados([]));
  }, []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/restaurant/staff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          role,
          /* Sin PIN: lo genera el sistema y se muestra una vez. Antes
             caía en '0000' para todo el mundo, así que cualquiera podía
             entrar como cualquiera. */
          pin: pin.trim() || undefined,
          phone: phone.trim() || null,
          email: email.trim() || null,
          hourlyRate: hourlyRate === '' ? 0 : Number(hourlyRate),
          isActive: true,
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Error al crear');
      }
      router.push('/admin/restaurant/staff');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="max-w-md mx-auto">
      <h1 className="text-2xl font-bold text-[var(--color-adp-tinta)] mb-6">Nuevo miembro del staff</h1>
      <form onSubmit={handleSubmit} className="bg-white rounded-xl shadow-sm border border-[var(--color-adp-borde)] p-6 space-y-4">
        {error && <p className="text-sm text-white bg-[var(--color-adp-urgente)] p-3 rounded-lg">{error}</p>}

        <div>
          <label className="block text-sm font-medium text-[var(--color-adp-tinta)] mb-1">Nombre <span className="text-[var(--color-adp-urgente)]">*</span></label>
          <input
            type="text"
            value={name}
            onChange={e => setName(e.target.value)}
            required
            className="w-full border border-[var(--color-adp-borde-2)] rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-[var(--color-adp-pino)]/40 focus:border-[var(--color-adp-info)] outline-none"
            placeholder="Ej: Ana López"
          />
        </div>

        {/* ── Acceso al sistema ────────────────────────────────────────
            Los roles definen quién entra. El handyman y la limpieza
            trabajan en el Hangar y cobran nómina, pero no usan tablets:
            con esto apagado no aparecen en /login ni tienen PIN. */}
        <div className="rounded-lg border border-[var(--color-adp-borde)] p-3">
          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={tieneAcceso}
              onChange={(e) => setTieneAcceso(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-[var(--color-adp-pino)]"
            />
            <span>
              <span className="block text-sm font-medium text-[var(--color-adp-tinta)]">
                Entra al sistema
              </span>
              <span className="block text-xs text-[var(--color-adp-tinta-2)]">
                Apágalo para quien trabaja con nosotros pero no usa la app
                (limpieza, mantenimiento). Cobra nómina igual.
              </span>
            </span>
          </label>
          {!tieneAcceso && (
            <div className="mt-3">
              <label className="block text-sm font-medium text-[var(--color-adp-tinta)] mb-1">
                Oficio
              </label>
              <input
                type="text"
                value={puesto}
                onChange={(e) => setPuesto(e.target.value)}
                placeholder="Limpieza, mantenimiento, jardinería…"
                className="w-full border border-[var(--color-adp-borde-2)] rounded-lg px-3 py-2 text-sm"
              />
            </div>
          )}
        </div>

        {/* ── Grado: de aquí sale la paga ───────────────────────────── */}
        <div>
          <label className="block text-sm font-medium text-[var(--color-adp-tinta)] mb-1">
            Grado
          </label>
          <select
            value={gradoId}
            onChange={(e) => setGradoId(e.target.value)}
            className="w-full border border-[var(--color-adp-borde-2)] rounded-lg px-3 py-2 text-sm bg-white"
          >
            <option value="">Sin grado (no se puede marcar en nómina)</option>
            {grados.map((g) => (
              <option key={g.id} value={g.id}>{g.nombre}</option>
            ))}
          </select>
          <p className="mt-1 text-xs text-[var(--color-adp-tinta-2)]">
            La paga viene del grado, no del rol.
          </p>
        </div>

        <div>
          <label className="block text-sm font-medium text-[var(--color-adp-tinta)] mb-1">PIN (4 dígitos)</label>
          <input
            type="text"
            value={pin}
            onChange={e => setPin(e.target.value.replace(/\D/g,'').slice(0,4))}
            maxLength={4}
            className="w-full border border-[var(--color-adp-borde-2)] rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-[var(--color-adp-pino)]/40 outline-none tracking-[0.5em] text-center text-lg"
            placeholder="0000"
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-[var(--color-adp-tinta)] mb-1">Rol <span className="text-[var(--color-adp-urgente)]">*</span></label>
          <select
            value={role}
            onChange={e => setRole(e.target.value)}
            className="w-full border border-[var(--color-adp-borde-2)] rounded-lg px-3 py-2 text-sm bg-white focus:ring-2 focus:ring-[var(--color-adp-pino)]/40 outline-none"
          >
            {ROLES.map(r => (
              <option key={r.value} value={r.value}>{r.label}</option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-[var(--color-adp-tinta)] mb-1">Teléfono</label>
            <input
              type="tel"
              value={phone}
              onChange={e => setPhone(e.target.value)}
              className="w-full border border-[var(--color-adp-borde-2)] rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-[var(--color-adp-pino)]/40 outline-none"
              placeholder="+52..."
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-[var(--color-adp-tinta)] mb-1">Email</label>
            <input
              type="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
              className="w-full border border-[var(--color-adp-borde-2)] rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-[var(--color-adp-pino)]/40 outline-none"
              placeholder="correo@..."
            />
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium text-[var(--color-adp-tinta)] mb-1">Pago por hora (MXN)</label>
          <div className="relative">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--color-adp-tinta-2)] text-sm">$</span>
            <input
              type="number"
              value={hourlyRate}
              onChange={e => setHourlyRate(e.target.value === '' ? '' : Number(e.target.value))}
              min={0}
              step={0.01}
              className="w-full pl-7 pr-3 py-2 border border-[var(--color-adp-borde-2)] rounded-lg text-sm focus:ring-2 focus:ring-[var(--color-adp-pino)]/40 outline-none"
            />
          </div>
        </div>

        <div className="flex gap-3 pt-2">
          <Link
            href="/admin/restaurant/staff"
            className="flex-1 text-center px-4 py-2 border border-[var(--color-adp-borde-2)] text-sm font-medium text-[var(--color-adp-tinta)] rounded-lg hover:bg-[var(--color-adp-papel-3)] transition-colors"
          >
            Cancelar
          </Link>
          <button
            type="submit"
            disabled={saving || !name.trim()}
            className="flex-1 py-2.5 bg-[var(--color-adp-pino)] text-white text-sm font-medium rounded-lg hover:bg-[var(--color-adp-pino-hondo)] disabled:opacity-50 transition-colors"
          >
            {saving ? 'Creando...' : 'Crear staff'}
          </button>
        </div>
      </form>
    </div>
  );
}
