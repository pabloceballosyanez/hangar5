import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  ADMIN_COOKIE,
  STAFF_COOKIE,
  leerStaffDesdeToken,
  validateAdminSession,
} from "@/lib/auth";
import { puede } from "@/lib/permisos";
import {
  obtenerDashboardCorte1,
  resolverRangosFechas,
} from "@/lib/dashboard-reportes";
import DashboardReportesClient from "./DashboardReportesClient";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Dashboard financiero · Hangar 5",
};

export default async function DashboardReportesPage({
  searchParams,
}: {
  searchParams: Promise<{
    preset?: string;
    desde?: string;
    hasta?: string;
  }>;
}) {
  const cookieStore = await cookies();
  const adminToken = cookieStore.get(ADMIN_COOKIE)?.value;
  const llaveMaestra =
    !!adminToken && (adminToken === "true" || validateAdminSession(adminToken));

  let tienePermiso = llaveMaestra;
  if (!tienePermiso) {
    const staff = leerStaffDesdeToken(cookieStore.get(STAFF_COOKIE)?.value);
    if (staff && puede(staff.role, "reportes")) {
      tienePermiso = true;
    }
  }

  if (!tienePermiso) {
    redirect("/login?from=/admin/reportes/dashboard");
  }

  const sp = await searchParams;
  const rangosIniciales = resolverRangosFechas({
    preset: sp.preset,
    desde: sp.desde,
    hasta: sp.hasta,
  });

  const inicial = await obtenerDashboardCorte1({
    preset: rangosIniciales.actual.preset,
    desde: rangosIniciales.actual.desde,
    hasta: rangosIniciales.actual.hasta,
  });

  return (
    <DashboardReportesClient
      inicial={inicial}
      presetInicial={rangosIniciales.actual.preset}
      desdeInicial={rangosIniciales.actual.desde}
      hastaInicial={rangosIniciales.actual.hasta}
    />
  );
}
