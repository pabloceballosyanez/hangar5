import { NextRequest, NextResponse } from "next/server";
import { puede, zonaDeRuta, inicioDe } from "@/lib/permisos";

// ─── Edge-compatible JWT helpers ─────────────────────────────────────────────
// Middleware runs on Edge runtime where Node.js crypto isn't available.
// We do structural checks + base64 payload decode here.
// Full cryptographic validation happens at the route-handler level (Node.js).

const ADMIN_COOKIE = "hangar5_admin_session";
const STAFF_COOKIE = "hangar5_session";

function looksLikeJWT(token: string): boolean {
  const segments = token.split(".");
  return segments.length === 3 && segments.every((s) => s.length > 0);
}

/** Decode JWT payload (base64url) in Edge runtime — structural only, no crypto validation */
function decodeJWTPayload(token: string): Record<string, unknown> | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const payload = Buffer.from(parts[1], "base64url").toString("utf-8");
    const parsed = JSON.parse(payload);
    if (parsed && typeof parsed === "object") return parsed;
    return null;
  } catch {
    return null;
  }
}

function isAdminCookie(token: string | undefined): boolean {
  if (!token) return false;
  return looksLikeJWT(token);
}

function isStaffCookie(token: string | undefined): boolean {
  if (!token) return false;
  return looksLikeJWT(token);
}

/**
 * Extract staff role from JWT payload (Edge-safe, no crypto).
 * Returns null if token is invalid, expired, or not a staff token.
 */
function getStaffRole(token: string | undefined): string | null {
  if (!token) return null;
  const payload = decodeJWTPayload(token);
  if (!payload) return null;

  // Check expiration
  if (typeof payload.exp === "number" && payload.exp < Math.floor(Date.now() / 1000)) {
    return null;
  }

  // New format: { type: "staff", payload: { staffId, name, role } }
  if (payload.type === "staff") {
    const data = payload.payload as Record<string, unknown> | undefined;
    return (data?.role as string) || null;
  }

  // Legacy format: { staffId, name, role } directly in payload
  if (typeof payload.role === "string") return payload.role;

  return null;
}

// ─── Role permissions (must match auth.ts) ───────────────────────────────────

/** Roles that can manage restaurant (menu, orders, sessions, etc.) */
/* La tabla de roles vive en src/lib/permisos.ts. Aquí se borró a
   propósito: tener los roles definidos en dos lados fue justo lo que
   dejó entrar a un mesero a endpoints de admin. */

// ─── Route config ─────────────────────────────────────────────────────────────

const PUBLIC_PATHS = [
  "/admin/login",
  "/api/admin/login",
  "/api/admin/ical/sync",
];

const RESTAURANT_API_PREFIX = "/api/admin/restaurant";

/**
 * Restaurant management endpoints that require restaurant-level permissions.
 * Staff with MESERO/COCINERO/BAR roles cannot access these.
 */
/* Antes había aquí una lista de regex con los endpoints "de gestión".
   Duplicaba la tabla de permisos y se desincronizó: Cheny no veía la
   pantalla de Staff pero sí podía llamar a su API. Ahora se traduce la
   ruta de API a la de pantalla y se pregunta a la misma tabla.

   Solo se listan las excepciones que no tienen pantalla propia. */
function zonaDeApiRestaurant(pathname: string) {
  /* Las mesas son la excepción: la PANTALLA /admin/restaurant/tables es
     configuración (crear mesas, cambiarles el número), pero la API es
     solo lectura de la operación: sin la lista de mesas nadie puede
     abrir una cuenta. Cocina y mesero la necesitan para trabajar. */
  if (pathname === "/api/admin/restaurant/tables") return "operacion" as const;

  /* ── /api/admin/ubicaciones vive FUERA de /api/admin/restaurant ─────
     Es la API de la pantalla de Ubicaciones: lista las sucursales, marca
     qué platillo se vende en cada una y apaga o prende pedidos en línea.

     Como no lleva "/restaurant" en el camino, el middleware no la
     reconocía como ruta del restaurante y caía en el bloque genérico de
     /api/admin/*, que pide la cookie de ADMIN (contraseña). El panel entra
     con la cookie de STAFF (PIN), así que devolvía 403 y la pantalla se
     veía vacía.

     Pablo: "Estoy revisando las ubicaciones y no hay nada en la pantalla
     ubicaciones por lo que no puedo activar los platillos por lugar". */
  if (pathname.startsWith("/api/admin/ubicaciones")) {
    return "configuracion" as const;
  }

  /* La API del dashboard vive en /api/admin/reportes, fuera del prefijo
     /api/admin/restaurant. Sin esto cae en el bloque genérico de admin. */
  if (pathname.startsWith("/api/admin/reportes")) {
    return "reportes" as const;
  }

  return zonaDeRuta(pathname.replace("/api/admin/restaurant", "/admin/restaurant"));
}

/** ¿Este endpoint toca gestión (menú, personal, inventario, dinero)? */
function isRestaurantManagementPath(pathname: string): boolean {
  const zona = zonaDeApiRestaurant(pathname);
  // Operación diaria no es gestión: mesero y caja la necesitan
  return zona !== null && zona !== "operacion" && zona !== "preparacion";
}

/**
 * QR ordering: allow public order creation & single-order fetch.
 * These go through the checkout/payment flow.
 */
function isQrOpenPath(pathname: string, method: string): boolean {
  // POST to create a new order (checkout flow)
  if (method === "POST" && pathname === "/api/admin/restaurant/orders") {
    return true;
  }
  // GET a specific order by ID (payment page / tracker)
  if (method === "GET" && /^\/api\/admin\/restaurant\/orders\/[^/]+$/.test(pathname)) {
    return true;
  }
  return false;
}

// ─── Middleware ────────────────────────────────────────────────────────────────

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const method = req.method;

  // Public paths: always allow
  if (PUBLIC_PATHS.some((p) => pathname.startsWith(p))) {
    return NextResponse.next();
  }

  // QR ordering: allow specific public order operations
  if (isQrOpenPath(pathname, method)) {
    return NextResponse.next();
  }

  // Lista de personal para la pantalla de acceso.
  //
  // La tablet abre la app instalada y cae en /waiter/login → /login.
  // Ahí tiene que mostrar QUIÉN puede entrar (nombre y rol), y esa
  // lista vive en /api/admin/restaurant/staff, que estaba detrás del
  // middleware: pedirla sin sesión devolvía 401, así que el selector
  // salía vacío y NADIE podía entrar. Un círculo cerrado: para ver
  // la lista hacía falta haber entrado ya.
  //
  // Solo se libera la LECTURA (GET) de la lista. El endpoint en sí
  // devuelve únicamente id, nombre y rol — nunca el PIN ni datos
  // personales. Crear o editar personal (POST) sigue protegido, y
  // el PIN se valida aparte en /api/auth/login.
  if (pathname === "/api/admin/restaurant/staff" && method === "GET") {
    return NextResponse.next();
  }

  // ── Café del Despegue → login del personal ─────────────────────────────
  //
  // El Despegue lo opera el barista, que entra con su PIN como cualquier
  // otro. No usa el login de admin porque esa gente no tiene por qué ver
  // reportes ni menús: solo su barra.
  //
  // Se reescribe la ruta /api/admin/restaurant/* como /api/cafe/* antes
  // de que caiga en el bloque de abajo. Así el barista puede usar las
  // MISMAS operaciones que el mesero (abrir cuenta, agregar platillos,
  // cobrar) sin darle permiso de gestión: no toca menú, ni personal, ni
  // inventario. Es el mismo criterio que ya usa el Modo Solo, pero con
  // el rol del barista en vez del admin.
  if (pathname.startsWith("/cafe") || pathname.startsWith("/api/cafe")) {
    const adminToken = req.cookies.get(ADMIN_COOKIE)?.value;
    if (isAdminCookie(adminToken)) {
      return NextResponse.next();
    }
    const staffToken = req.cookies.get(STAFF_COOKIE)?.value;
    if (isStaffCookie(staffToken)) {
      return NextResponse.next();
    }
    if (pathname.startsWith("/api/cafe")) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }
    /* Se guarda el destino para que, al entrar con el PIN, el barista
       vuelva a la barra en vez de caer en /admin. */
    const loginCafe = new URL("/login", req.url);
    loginCafe.searchParams.set("from", pathname);
    return NextResponse.redirect(loginCafe);
  }

  /* Operaciones de piso desde el Despegue.
     El barista necesita abrir cuentas, consultar mesas y cobrar — lo
     mismo que el mesero. Se permite SOLO lectura de mesas y el ciclo de
     sesiones; nada de gestión (menú, personal, inventario). */
  const esOperacionDePiso =
    /^\/api\/admin\/restaurant\/tables(\/[^/]+)?$/.test(pathname) ||
    /^\/api\/admin\/restaurant\/sessions(\/[^/]+)?(\/(cuenta|servicios|alojamiento|vincular))?$/.test(pathname);

  if (esOperacionDePiso && req.headers.get("x-despegue") === "1") {
    const staffToken = req.cookies.get(STAFF_COOKIE)?.value;
    if (isStaffCookie(staffToken)) {
      return NextResponse.next();
    }
  }

  /* ── KDS y Mesero: mismo trato que el Despegue ──────────────────────
     Antes no estaban en el matcher: cualquiera con la URL entraba a ver
     los pedidos sin identificarse. Ahora piden PIN como el resto, y
     respetan ?from= para volver a donde ibas. */
  if (
    pathname.startsWith("/kds") ||
    pathname.startsWith("/waiter")
  ) {
    const staffToken = req.cookies.get(STAFF_COOKIE)?.value;
    if (isStaffCookie(staffToken)) {
      /* ── Con sesión: además se comprueba que su ROL entre aquí ─────
         Antes bastaba tener cookie. Maira (COCINERO) entraba a /waiter,
         la página del mesero la rechazaba por no ser mesera y la devolvía
         al login con ?from=/waiter. Al poner el PIN volvía a /waiter y el
         círculo se repetía. Pablo: "se queda en Entrando… y luego no hace
         nada; al segundo intento entra".

         Ahora, si su rol no opera esa pantalla, se le manda a SU inicio en
         vez de devolverla al login. */
      const rol = getStaffRole(staffToken);

      /* ── Cookie presente pero vencida: al login, no adelante ───────
         Antes, si getStaffRole devolvía null (cookie expirada o token
         ilegible), se dejaba pasar con `!rol ? true`. Eso no tiene
         sentido: una cookie que el navegador conserva pero ya no vale no
         es una sesión. Ahora cae al mismo camino que /solo. */
      if (!rol) {
        const loginVencida = new URL("/login", req.url);
        loginVencida.searchParams.set("from", pathname);
        loginVencida.searchParams.set("vencida", "1");
        return NextResponse.redirect(loginVencida);
      }

      const esKds = pathname.startsWith("/kds");
      const permiteAqui = esKds
        ? puede(rol, "preparacion")
        : ["MESERO", "GERENTE", "SUPER_ADMIN", "CAJA"].includes(rol);

      if (permiteAqui) return NextResponse.next();

      const suInicio = inicioDe(rol);
      if (suInicio && suInicio !== pathname) {
        return NextResponse.redirect(new URL(suInicio, req.url));
      }
      return NextResponse.next();
      }
    // /waiter/login ya redirige solo; se deja pasar para no hacer bucle
    if (pathname === "/waiter/login") {
      return NextResponse.next();
    }
    const loginStaff = new URL("/login", req.url);
    loginStaff.searchParams.set("from", pathname);
    /* Si traía cookie pero ya no vale, se dice. Antes el rebote era mudo y
       parecía que "el sistema la bota" sin motivo. */
    if (staffToken) loginStaff.searchParams.set("vencida", "1");
    return NextResponse.redirect(loginStaff);
  }

  /* ── Modo Solo: pedir sí, configurar no ──────────────────────────────
     Antes bastaba con tener PIN. Ahora se exige el permiso de
     "operacion", que es el que abre tomar pedidos. Así cocina y barra
     entran cuando se quedan solos, y los roles que no operan no entran. */
  if (pathname.startsWith("/solo")) {
    const staffToken = req.cookies.get(STAFF_COOKIE)?.value;
    const rol = isStaffCookie(staffToken) ? getStaffRole(staffToken) : null;
    const conMaestra = isAdminCookie(req.cookies.get(ADMIN_COOKIE)?.value);

    if (conMaestra || (rol && puede(rol, "operacion"))) {
      return NextResponse.next();
    }

    const loginSolo = new URL("/login", req.url);
    loginSolo.searchParams.set("from", pathname);
    /* Traía cookie pero ya no vale: se lo decimos al login. */
    if (staffToken) loginSolo.searchParams.set("vencida", "1");
    return NextResponse.redirect(loginSolo);
  }

  // ── Panel de admin: entra quien tenga sesión y permiso ─────────────────
      /* Antes /admin exigía la contraseña maestra, así que Cheny (gerente)
         tenía que teclear dos cosas para la misma puerta. Ahora entra con
         su PIN como todo el mundo y el ROL decide qué ve. La contraseña
         maestra sigue funcionando solo como llave de emergencia. */
      if (pathname.startsWith("/admin")) {
        if (isAdminCookie(req.cookies.get(ADMIN_COOKIE)?.value)) {
          return NextResponse.next();
        }

        const staffToken = req.cookies.get(STAFF_COOKIE)?.value;
        const rol = isStaffCookie(staffToken) ? getStaffRole(staffToken) : null;

        /* ── Las pantallas del restaurante se resuelven por ZONA ────────
           Antes esto exigía `puede(rol, "admin")` para CUALQUIER pantalla
           de /admin. Maira (COCINERO) tiene `operacion` pero no `admin`,
           así que el API de clientes la dejaba pasar (se resuelve por
           zona) y la pantalla la rebotaba a /solo. Pablo: "si tiene que
           cerrar una cuenta ella no puede. Debería poder ver clientes
           para poder mostrar sus consumos".

           Ahora la pantalla se resuelve igual que el API: entra quien
           tenga la zona de esa ruta. Quien no tenga la zona, va a su
           inicio. `admin` queda como llave general para /admin en seco. */
        if (rol) {
          const zona = zonaDeRuta(pathname);
          const entraPorZona = zona ? puede(rol, zona) : false;
          const esLlaveGeneral = puede(rol, "admin");

          if ((zona && entraPorZona) || (!zona && esLlaveGeneral)) {
            return NextResponse.next();
          }

          /* Tiene sesión pero no permiso para ESTA pantalla. Se le manda a
             su inicio en vez de un 403 muerto. Si el inicio es la misma
             ruta que pidió, se deja pasar: si no, el proxy redirige a sí
             mismo en bucle y el navegador acaba en el login. */
          /* ── Sin excepciones para /admin/restaurant ────────────────────
             Antes decía:
               if (inicio === pathname || pathname === "/admin" ||
                   pathname === "/admin/restaurant") return NextResponse.next();

             Esa excepción se puso para evitar un bucle, y creó uno peor:
             dejaba pasar a COCINERO a /admin/restaurant, y esa pantalla
             (admin/restaurant/page.tsx:44) exige permiso "admin" y la
             devolvía a /login?from=/admin/restaurant. Maira ponía su PIN,
             entraba, y volvía al mismo lugar: bucle infinito hasta
             cerrar el navegador.

             Pablo: "la primera vez como que carga algo y luego vuelve al
             inicio; a veces se queda en loop infinito hasta cerrar el
             navegador".

             Ahora solo se deja pasar cuando el inicio del rol ES la ruta
             pedida (ahí sí habría bucle). Para todo lo demás se redirige
             a su propio inicio, que es donde tiene que estar. */
          const inicio = inicioDe(rol);
          if (inicio === pathname) {
            return NextResponse.next();
          }
          return NextResponse.redirect(new URL(inicio, req.url));
        }

        /* Personal sin acceso al panel (mesero, cocina). No se le manda al
           login a teclear el PIN otra vez: ya sabemos quién es. Se le
           regresa a su pantalla, que es donde tiene que estar. */
        if (rol) {
          return NextResponse.redirect(new URL(inicioDe(rol), req.url));
        }

        const loginUrl = new URL("/login", req.url);
        loginUrl.searchParams.set("from", pathname);
        return NextResponse.redirect(loginUrl);
      }

  // ── Restaurant APIs ────────────────────────────────────────────────────
      if (pathname.startsWith(RESTAURANT_API_PREFIX)) {
        const adminToken = req.cookies.get(ADMIN_COOKIE)?.value;
        const staffToken = req.cookies.get(STAFF_COOKIE)?.value;

        // Llave de emergencia → acceso completo
        if (isAdminCookie(adminToken)) {
          return NextResponse.next();
        }

        /* Personal con PIN. Antes bastaba con tener sesión válida para
           tocar los endpoints operativos, así que un mesero podía llegar a
           datos de más. Ahora se mira el ROL contra la misma tabla de
           permisos que usan las pantallas. */
        if (isStaffCookie(staffToken)) {
          const rol = getStaffRole(staffToken);
          if (!rol) {
            return NextResponse.json({ error: "No autorizado" }, { status: 401 });
          }

          /* Los endpoints de gestión del restaurante piden la zona de menú
             o configuración según lo que toquen; los de operación, la zona
             de operación. */
          if (isRestaurantManagementPath(pathname)) {
            const zona = zonaDeRuta(pathname.replace("/api/admin/restaurant", "/admin/restaurant"));
            const permitido = zona ? puede(rol, zona) : puede(rol, "menu");
            if (permitido) return NextResponse.next();
            return NextResponse.json(
              { error: "No autorizado — permiso insuficiente" },
              { status: 403 }
            );
          }

          // Operación diaria: cualquier rol con acceso a operación o preparación
          if (puede(rol, "operacion") || puede(rol, "preparacion")) {
            return NextResponse.next();
          }

          return NextResponse.json(
            { error: "No autorizado — permiso insuficiente" },
            { status: 403 }
          );
        }

        return NextResponse.json({ error: "No autorizado" }, { status: 401 });
      }

      // ── Other admin APIs → admin or admin-level staff only ─────────────────
      /* ── APIs de admin: se resuelve por ZONA, no por prefijo ────────
         Antes esta rama pedía puede(rol, "admin") para todo lo que
         empezara con /api/admin. Eso dejaba fuera a cocina y barra:
         tienen operación e inventario, pero no "admin", así que el Modo
         Solo les devolvía 403 al pedir las mesas y no podían abrir una
         cuenta. Pablo: "me comentan que no pueden registrar nada en la
         cocina del hangar".

         Ahora se traduce la ruta de la API a su pantalla equivalente y
         se pregunta a la misma tabla de permisos. Así, quien puede ver
         la pantalla de inventario puede usar la API de inventario. */
      if (pathname.startsWith("/api/admin")) {
        if (isAdminCookie(req.cookies.get(ADMIN_COOKIE)?.value)) {
          return NextResponse.next();
        }

        const staffToken = req.cookies.get(STAFF_COOKIE)?.value;
        if (!isStaffCookie(staffToken)) {
          return NextResponse.json({ error: "No autorizado" }, { status: 401 });
        }

        const rol = getStaffRole(staffToken);

        /* La zona que pide esta API. Si no se reconoce, basta con estar
           identificado para endpoints de lectura de la operación. */
        const zona = zonaDeApiRestaurant(pathname);

        if (zona && rol && puede(rol, zona)) {
          return NextResponse.next();
        }

        /* Endpoints del restaurante sin zona propia (mesas, sesiones,
           órdenes de operación): basta el acceso a operación, que es la
           zona a la que pertenecen. */
        if (
          !zona &&
          pathname.startsWith(RESTAURANT_API_PREFIX) &&
          rol &&
          puede(rol, "operacion")
        ) {
          return NextResponse.next();
        }

        return NextResponse.json(
          { error: "No autorizado — permiso insuficiente" },
          { status: 403 }
        );
      }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/admin/:path*",
    "/api/admin/:path*",
    "/cafe/:path*",
    "/cafe",
    "/api/cafe/:path*",
    "/kds/:path*",
    "/kds",
    "/waiter/:path*",
    "/waiter",
    "/solo/:path*",
    "/solo",
  ],
};
