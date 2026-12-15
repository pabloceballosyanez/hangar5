import nodemailer from "nodemailer";

/**
 * Correo de registro de la limpieza de auditoría.
 *
 * Pablo: "mándame un correo con el detalle de lo que se está limpiando para
 * tener el registro por escrito" — y añadió que "el dinero inflado es un
 * problema también porque se les exige a las niñas de cocina cuadrar la
 * caja y ellas terminaron poniendo dinero de su bolsa".
 *
 * Va ANTES de correr la limpieza. Es el documento de lo que se hizo.
 */

const HTML = `
<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;max-width:680px;margin:0 auto;color:#1C1917;line-height:1.55">

  <div style="border-bottom:2px solid #3A5A44;padding-bottom:12px;margin-bottom:22px">
    <h1 style="margin:0;font-size:22px;color:#3A5A44">Limpieza de cuentas — registro</h1>
    <p style="margin:6px 0 0;color:#57534E;font-size:14px">Hangar 5 · 15 de diciembre de 2026</p>
  </div>

  <p>Este correo registra por escrito lo que se va a limpiar en la base de
  cuentas de clientes. Son <b>registros duplicados</b> que inflaban los
  reportes de cobrado y la cartera. <b>Nadie pierde dinero con esto</b>: el
  dinero real cobrado no cambia.</p>

  <div style="background:#FAF7F2;border-left:4px solid #3A5A44;padding:14px 18px;margin:20px 0">
    <p style="margin:0 0 6px"><b>Por qué importa</b></p>
    <p style="margin:0;font-size:14px;color:#57534E">El sistema registraba algunos
    pagos más de una vez. Como a las niñas de cocina se les pide cuadrar la
    caja contra el sistema, esos registros inflados las obligaban a poner
    dinero de su bolsa para "cuadrar". Ya se corrigió el código que lo
    causaba.</p>
  </div>

  <h2 style="font-size:17px;color:#3A5A44;margin:26px 0 10px">1 · Cargos duplicados en cuentas de clientes</h2>
  <p style="font-size:14px;color:#57534E;margin:0 0 10px">11 cargos repetidos
  en 10 sesiones de 9 clientes. Al cobrar a cuenta una sesión con platillos sin
  entregar, la sesión volvía a quedar abierta y se volvía a cobrar.</p>
  <table style="width:100%;border-collapse:collapse;font-size:13px">
    <tr style="background:#F4F1EC">
      <th style="text-align:left;padding:7px 8px">Cliente</th>
      <th style="text-align:right;padding:7px 8px">Cargo sobrante</th>
      <th style="text-align:left;padding:7px 8px">Saldo actual → real</th>
    </tr>
    <tr><td style="padding:6px 8px;border-top:1px solid #EDE8E0">Miguel y Sonia</td><td style="text-align:right;padding:6px 8px;border-top:1px solid #EDE8E0">$455</td><td style="padding:6px 8px;border-top:1px solid #EDE8E0">$1,000 → $545</td></tr>
    <tr><td style="padding:6px 8px;border-top:1px solid #EDE8E0">Alexander Vallancourt</td><td style="text-align:right;padding:6px 8px;border-top:1px solid #EDE8E0">$55</td><td style="padding:6px 8px;border-top:1px solid #EDE8E0">$1,235 → $1,180</td></tr>
    <tr><td style="padding:6px 8px;border-top:1px solid #EDE8E0">Reynaldo Martínez Cano</td><td style="text-align:right;padding:6px 8px;border-top:1px solid #EDE8E0">$695</td><td style="padding:6px 8px;border-top:1px solid #EDE8E0">$0 → −$695 (a favor)</td></tr>
    <tr><td style="padding:6px 8px;border-top:1px solid #EDE8E0">Pablo Ceballos</td><td style="text-align:right;padding:6px 8px;border-top:1px solid #EDE8E0">$40</td><td style="padding:6px 8px;border-top:1px solid #EDE8E0">−$1,089.81 → −$1,129.81</td></tr>
    <tr><td style="padding:6px 8px;border-top:1px solid #EDE8E0">Matt Jenci glamping</td><td style="text-align:right;padding:6px 8px;border-top:1px solid #EDE8E0">$320</td><td style="padding:6px 8px;border-top:1px solid #EDE8E0">$1,225 → $905</td></tr>
    <tr><td style="padding:6px 8px;border-top:1px solid #EDE8E0">Eduardo Hugo Porter</td><td style="text-align:right;padding:6px 8px;border-top:1px solid #EDE8E0">$205</td><td style="padding:6px 8px;border-top:1px solid #EDE8E0">$570 → $365</td></tr>
    <tr><td style="padding:6px 8px;border-top:1px solid #EDE8E0">Eli Maly</td><td style="text-align:right;padding:6px 8px;border-top:1px solid #EDE8E0">$120</td><td style="padding:6px 8px;border-top:1px solid #EDE8E0">$4,380 → $4,260</td></tr>
    <tr><td style="padding:6px 8px;border-top:1px solid #EDE8E0">Kenji Hochuli Ueda</td><td style="text-align:right;padding:6px 8px;border-top:1px solid #EDE8E0">$40</td><td style="padding:6px 8px;border-top:1px solid #EDE8E0">$480 → $440</td></tr>
    <tr><td style="padding:6px 8px;border-top:1px solid #EDE8E0">Joaquín Hubbard</td><td style="text-align:right;padding:6px 8px;border-top:1px solid #EDE8E0">$15</td><td style="padding:6px 8px;border-top:1px solid #EDE8E0">$2,080 → $2,065</td></tr>
    <tr style="background:#F4F1EC"><td style="padding:7px 8px;font-weight:bold">Total</td><td style="text-align:right;padding:7px 8px;font-weight:bold">$1,945</td><td></td></tr>
  </table>

  <h2 style="font-size:17px;color:#3A5A44;margin:26px 0 10px">2 · Pagos duplicados en caja</h2>
  <p style="font-size:14px;color:#57534E;margin:0 0 10px"><b>37 pagos sobrantes
  en 23 órdenes.</b> Cada vez que alguien volvía a dar "Cobrar" en una sesión
  que seguía abierta, se escribía otro pago más.</p>
  <p style="font-size:13px;color:#57534E;margin:0 0 10px">El caso más grave:
  Mesa Barra2, una cuenta de $110 cobrada <b>8 veces</b> en 79 segundos
  ($880 registrados por $110 reales).</p>
  <p style="font-size:14px;margin:0"><b>$3,455</b> inflados en el registro de
  cobrado.</p>

  <h2 style="font-size:17px;color:#3A5A44;margin:26px 0 10px">3 · Pagos fantasma de noviembre</h2>
  <p style="font-size:14px;color:#57534E;margin:0 0 10px"><b>23 registros</b>
  del 22 al 25 de noviembre que ya no corresponden a nada: el código viejo
  cobraba la sesión <i>y</i> cada orden por separado, escribiendo el mismo
  dinero dos veces.</p>
  <p style="font-size:14px;margin:0"><b>$3,885</b> inflados.</p>

  <div style="background:#FAF7F2;border:1px solid #EDE8E0;padding:16px 18px;margin:26px 0;border-radius:6px">
    <p style="margin:0 0 8px;font-size:15px"><b>Total que se limpia</b></p>
    <p style="margin:0;font-size:26px;color:#3A5A44;font-weight:600">$7,340</p>
    <p style="margin:6px 0 0;font-size:13px;color:#57534E">60 pagos fantasma + 11 cargos duplicados</p>
  </div>

  <p style="font-size:14px;color:#57534E">Después de la limpieza, la cartera de
  clientes queda en <b>29 deudores por $30,705</b>, dos con saldo a favor
  (Pablo Ceballos −$1,129.81 y Reynaldo Martínez Cano −$695.00) y un neto de
  <b>$28,880.19</b>. El "cobrado" real de la base baja de $200,884.81 a
  $193,544.81, que es el dinero que de verdad entró.</p>

  <p style="font-size:14px;color:#57534E">También quedó arreglado el código
  para que no vuelva a pasar: el sistema ya no puede cobrar dos veces la
  misma cuenta.</p>

  <hr style="border:0;border-top:1px solid #EDE8E0;margin:28px 0 14px">
  <p style="font-size:12px;color:#706964;margin:0">Hangar 5 · El Peñón,
  Temascaltepec · Registro automático del sistema</p>
</div>
`;

async function main() {
  const user = process.env.EMAIL_USER;
  const pass = process.env.EMAIL_PASS;
  if (!user || !pass) {
    console.error("  faltan EMAIL_USER y EMAIL_PASS");
    process.exit(1);
  }

  const transporter = nodemailer.createTransport({
    service: "gmail",
    auth: { user, pass },
  });

  await transporter.sendMail({
    from: `Hangar 5 <${user}>`,
    to: "pabloceballosy@gmail.com",
    subject: "Limpieza de cuentas — $7,340 en registros duplicados",
    html: HTML,
  });

  console.log("  ✓ correo enviado a pabloceballosy@gmail.com");
}

main().catch((e) => { console.error("  Error:", e.message); process.exit(1); });
