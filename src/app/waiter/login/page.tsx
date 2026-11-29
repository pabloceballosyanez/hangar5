'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

/**
 * Compatibilidad: algunas tablets tienen /waiter/login guardado como inicio
 * de la app instalada.
 *
 * ── Cambio importante ───────────────────────────────────────────────
 * Antes esta página mandaba a /login?from=/waiter para "volver al mesero".
 * Eso funcionaba para Nina, pero metía en un círculo a quien no es mesero:
 * Maira (COCINERO) ponía su PIN, la mandaban a /waiter, la página del mesero
 * la rechazaba y la devolvía al login con el mismo from. Pablo: "se queda en
 * Entrando… y luego no hace nada; al segundo intento entra".
 *
 * Ahora el destino NO se arrastra. Cada rol entra a donde le toca, que lo
 * decide inicioDe() en el login. El mesero llega a /waiter igual, porque ese
 * es su inicio; y cocina llega a /solo, que es el suyo.
 *
 * Además se cambió start_url del manifest a /login: la app ya no arranca
 * aquí, esto solo cubre las tablets que tienen la ruta vieja guardada.
 */
export default function WaiterLoginPage() {
  const router = useRouter();

  useEffect(() => {
    /* window.location en vez de router.replace: carga completa, para que la
       cookie y el rol se resuelvan de una vez. */
    window.location.replace('/login');
  }, [router]);

  return (
    <div className="min-h-screen bg-ink flex items-center justify-center">
      <p className="op-body text-ash">Entrando…</p>
    </div>
  );
}
