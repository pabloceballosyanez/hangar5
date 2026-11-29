'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { inicioDe, puede, zonaDeRuta } from '@/lib/permisos';

interface Staff {
  id: string;
  name: string;
  role: string;
}

const ROLE_LABELS: Record<string, string> = {
  SUPER_ADMIN: 'Admin',
  GERENTE: 'Gerente',
  GERENTE_TURNO: 'Gerente Turno',
  MESERO: 'Mesero',
  COCINERO: 'Cocinero',
  BAR: 'Bartender',
  RECEPCION: 'Recepción',
  CAJA: 'Caja',
};

const ROLE_EMOJI: Record<string, string> = {
  SUPER_ADMIN: '👑',
  GERENTE: '💼',
  GERENTE_TURNO: '🕐',
  MESERO: '🤵',
  COCINERO: '👨‍🍳',
  BAR: '🍸',
  RECEPCION: '🛎️',
  CAJA: '💰',
};

export default function LoginPage() {
  const router = useRouter();
  const [staff, setStaff] = useState<Staff[]>([]);
  const [selected, setSelected] = useState<Staff | null>(null);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  /* Si el middleware rebotó porque la sesión venció, se dice. Antes la
     persona volvía al login sin saber por qué: "la bota el sistema". */
  const [avisoVencida, setAvisoVencida] = useState(false);
  /* Qué está pasando mientras se valida el PIN. Sin esto, al tocar el
     cuarto dígito la pantalla se quedaba igual y no había forma de saber
     si estaba trabajando, si falló o si se colgó. Pablo: "se queda en la
     pantalla del PIN, no pasa nada". */
  const [paso, setPaso] = useState<'quieto' | 'validando' | 'entrando'>('quieto');
  /* Red de seguridad: si por cualquier razón el paso se queda en
     'validando' (una promesa que nunca resuelve, un finally que no corrió),
     los botones del PIN quedarían deshabilitados y la pantalla muerta.
     Pablo: "la pantalla no hace nada". Cada 25 s que siga así, se libera y
     se le dice a la persona que lo intente otra vez. */
  useEffect(() => {
    if (paso === 'quieto') return;
    const t = setTimeout(() => {
      setPaso('quieto');
      setPin('');
      setError('La conexión se quedó esperando. Intenta de nuevo.');
    }, 25_000);
    return () => clearTimeout(t);
  }, [paso]);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('vencida') === '1') {
      setAvisoVencida(true);
    }
  }, []);

  useEffect(() => {
    fetch('/api/auth/staff')
      .then(r => r.json())
      .then(data => {
        setStaff((Array.isArray(data) ? data : []).filter((s: Staff) => s.role !== 'SUPER_ADMIN' || true));
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  const handlePinInput = (digit: string) => {
    /* Si ya hay 4 dígitos y una validación en curso, se ignora el toque.
       Antes solo se miraba `pin.length < 4`, y si algo dejaba el PIN en 4
       sin navegar (un fallo raro, un catch que no llegó al final), los
       botones quedaban deshabilitados para siempre y la pantalla "no hacía
       nada". Pablo: "la pantalla no hace nada... uno ingresa de nuevo y
       todo funciona de maravilla". */
    if (paso !== 'quieto') return;

    const nuevo = (pin + digit).slice(0, 4);
    setPin(nuevo);
    setError('');
    if (nuevo.length === 4) {
      handleLogin(nuevo);
    }
  };

  const handleLogin = async (finalPin?: string) => {
    if (!selected) return;
    setError('');
    setPaso('validando');
    const p = finalPin || pin;
    
    try {
      /* Con límite de espera: si el servidor no contesta en 20 s, se
         avisa en vez de dejar a la persona mirando la pantalla del PIN
         sin saber qué pasa. Un fetch colgado no lanza error: solo espera,
         y sin esto la pantalla se quedaba muerta para siempre. */
      const corte = new AbortController();
      const alarma = setTimeout(() => corte.abort(), 20_000);
      let res: Response;
      try {
        res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ staffId: selected.id, pin: p }),
          signal: corte.signal,
        });
      } finally {
        clearTimeout(alarma);
      }
      
      if (res.ok) {
        const data = await res.json();
        const role = data.staff.role;

        /* A dónde entrar. El destino lo decide el ROL (ver
           src/lib/permisos.ts), no una cadena de ifs repetida aquí.
           Si venías de una pantalla concreta, se respeta esa — salvo que
           el PIN lo haya puesto el sistema, en cuyo caso se pasa primero
           por /mi-pin. */
        if (data.debeCambiarPin) {
          router.push('/mi-pin');
          return;
        }
        /* ── Solo se respeta ?from= si el rol puede entrar ahí ─────────
           Si Maira trae en el navegador una URL vieja con
           ?from=/admin/restaurant, respetarla la metía en un bucle: el
           middleware la devolvía, ella ponía el PIN, y regresaba al mismo
           lugar. Ahora, si su rol no tiene la zona de esa ruta, se va a
           su propio inicio y el círculo se rompe. */
        const destino = new URLSearchParams(window.location.search).get('from');
        let adonde = inicioDe(role);
        if (destino?.startsWith('/')) {
          const zonaDestino = zonaDeRuta(destino);

          /* ── /waiter y /kds no están en la tabla de zonas ─────────────
             Por eso zonaDeRuta devolvía null y se respetaba el ?from= a
             ciegas. La app instalada en la tablet arranca en /waiter/login,
             que arrastra ?from=/waiter; Maira (COCINERO) ponía su PIN y la
             mandaban a /waiter, que no es su pantalla. La página del mesero
             la rechazaba y la devolvía al login: el círculo de "se queda en
             Entrando…".

             Ahora se valida el rol para esas dos rutas concretas, igual que
             hace el middleware. */
          const esRutaMesero = destino.startsWith('/waiter');
          const esRutaKds = destino.startsWith('/kds');
          const rolPermiteMesero = ['MESERO', 'GERENTE', 'SUPER_ADMIN', 'CAJA'].includes(role);

          let permitido: boolean;
          if (esRutaMesero) permitido = rolPermiteMesero;
          else if (esRutaKds) permitido = true; // el KDS pide preparacion; el middleware decide
          else if (zonaDestino) permitido = puede(role, zonaDestino);
          else permitido = true; // ruta suelta sin zona: se respeta

          if (permitido) adonde = destino;
        }

        /* ── Sin verificación previa: se navega directo ───────────────
           Aquí hubo una comprobación mía ("¿quedó la cookie?") antes de
           navegar. Era la culpable de que Maira se quedara en la pantalla
           del PIN sin que pasara nada.

           El fetch de comprobación no tenía timeout: si esa petición se
           quedaba colgada (sin respuesta y sin error), el código nunca
           llegaba a navegar. Un fetch colgado no lanza excepción, solo
           espera — así que ni el catch la rescataba.

           Y no hacía falta: si la cookie no quedó, el middleware la
           devuelve al login y ahí se ve el aviso de sesión vencida.

           Se navega con carga completa, que es lo único que hacía falta. */

        /* ── Carga completa, no router.push ───────────────────────────
           router.push hace navegación del lado del cliente: pide el
           siguiente trozo por fetch y lo pinta sin recargar. Y ahí está
           el problema: esa petición puede salir ANTES de que el
           navegador tenga lista la cookie que acaba de recibir.

           El middleware ve /solo sin sesión, rebota al login, y la
           persona ve "un pestañeo y volvió a la página principal".
           Depende del navegador y del momento: por eso a veces entra y a
           veces no, y por eso el PIN siempre era correcto.

           location.replace fuerza una petición de página completa,
           donde la cookie ya viaja seguro. replace en vez de href para
           que el botón "atrás" no regrese al formulario del PIN. */
        setPaso('entrando');
        window.location.replace(adonde);
      } else {
        const data = await res.json().catch(() => ({}));
        setError(data.error || 'PIN incorrecto');
        setPin('');
        setPaso('quieto');
      }
    } catch (e) {
      /* Se distingue el corte por tiempo de un error de red: si se quedó
         colgado, la persona tiene que saberlo para poder avisar. */
      const abortado = (e as Error)?.name === 'AbortError';
      setError(
        abortado
          ? 'El servidor no respondió en 20 segundos. Revisa el internet de la tablet e intenta de nuevo.'
          : `Error de conexión: ${(e as Error)?.message || 'no se pudo conectar'}`
      );
      setPin('');
      setPaso('quieto');
    }
  };

  const handleBack = () => {
    setSelected(null);
    setPin('');
    setError('');
    setPaso('quieto');
  };

  if (loading) {
    return (
      <main className="min-h-screen bg-[#0a0a0a] flex items-center justify-center">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-[#b88364]" />
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#0a0a0a] flex items-center justify-center p-4">
      <div className="w-full max-w-sm">
        {/* Logo */}
        <div className="text-center mb-8">
          <h1 className="text-3xl font-serif text-[#f0ebe3] tracking-wider">Hangar 5</h1>
          <p className="text-xs text-[#b88364] tracking-[0.3em] uppercase mt-2">El Peñón</p>
        </div>

        {!selected ? (
          /* Selección de usuario */
          <div className="space-y-2">
            <p className="text-xs text-[#f0ebe3]/40 text-center uppercase tracking-widest mb-4">
              ¿Quién eres?
            </p>
            {staff.map(s => (
              <button
                key={s.id}
                onClick={() => setSelected(s)}
                className="w-full flex items-center gap-3 p-3 rounded-xl bg-white/5 border border-[#b88364]/10 hover:border-[#b88364]/30 hover:bg-white/8 transition-all text-left"
              >
                <span className="text-2xl">{ROLE_EMOJI[s.role] || '👤'}</span>
                <div>
                  <p className="text-[#f0ebe3] font-medium text-sm">{s.name}</p>
                  <p className="text-[10px] text-[#b88364]/60">{ROLE_LABELS[s.role] || s.role}</p>
                </div>
              </button>
            ))}
          </div>
        ) : (
          /* Input de PIN */
          <div className="text-center">
            <button onClick={handleBack} className="text-xs text-[#b88364]/50 hover:text-[#b88364] mb-6 block mx-auto">
              ← Cambiar usuario
            </button>
            
            <div className="text-2xl mb-1">{ROLE_EMOJI[selected.role]}</div>
            <p className="text-[#f0ebe3] font-medium mb-1">{selected.name}</p>
            <p className="text-[10px] text-[#b88364]/60 mb-6">{ROLE_LABELS[selected.role]}</p>

            {/* PIN dots */}
            <div className="flex justify-center gap-3 mb-6">
              {[0, 1, 2, 3].map(i => (
                <div
                  key={i}
                  className={`w-4 h-4 rounded-full border-2 transition-all ${
                    pin.length > i
                      ? 'bg-[#b88364] border-[#b88364]'
                      : 'border-[#b88364]/30'
                  }`}
                />
              ))}
            </div>

            {/* Qué está pasando. Antes, al tocar el cuarto dígito, la
                pantalla se quedaba idéntica: no se sabía si trabajaba o
                si se trabó. */}
            {paso !== 'quieto' && !error && (
              <div className="flex items-center justify-center gap-2 mb-4">
                <span className="w-3 h-3 rounded-full border-2 border-[#b88364] border-t-transparent animate-spin" />
                <p className="text-xs text-[#b88364]">
                  {paso === 'validando' ? 'Comprobando el PIN…' : 'Entrando…'}
                </p>
              </div>
            )}

            {/* Aviso de sesión vencida: no es un error de la persona,
                es que pasó el tiempo. Va en ámbar, no en rojo. */}
            {avisoVencida && !error && (
              <p className="text-amber-300 text-xs mb-4">
                Tu sesión venció. Escribe tu PIN otra vez para continuar.
              </p>
            )}

            {error && (
              <p className="text-red-400 text-xs mb-4">{error}</p>
            )}

            {/* Numpad */}
            <div className="grid grid-cols-3 gap-2 max-w-[240px] mx-auto">
              {[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => (
                <button
                  key={n}
                  onClick={() => handlePinInput(String(n))}
                  disabled={pin.length >= 4}
                  className="aspect-square rounded-xl bg-white/5 border border-[#b88364]/10 hover:bg-white/10 hover:border-[#b88364]/30 text-[#f0ebe3] text-xl font-medium transition-all disabled:opacity-30"
                >
                  {n}
                </button>
              ))}
              <div />
              <button
                onClick={() => handlePinInput('0')}
                disabled={pin.length >= 4}
                className="aspect-square rounded-xl bg-white/5 border border-[#b88364]/10 hover:bg-white/10 hover:border-[#b88364]/30 text-[#f0ebe3] text-xl font-medium transition-all disabled:opacity-30"
              >
                0
              </button>
              <button
                onClick={() => { setPin(''); setError(''); setPaso('quieto'); }}
                className="aspect-square rounded-xl bg-white/5 border border-[#b88364]/10 hover:bg-white/10 hover:border-[#b88364]/30 text-[#b88364] text-xs font-medium transition-all"
              >
                ⌫
              </button>
            </div>
          </div>
        )}

        {/* Link to customer login */}
        <div className="mt-8 text-center">
          <a
            href="/ingresar"
            className="text-[#b88364]/50 hover:text-[#b88364] text-xs transition-colors"
          >
            ¿Eres cliente? Ingresa aquí →
          </a>
        </div>
      </div>
    </main>
  );
}
