import { getAccount } from "@/lib/data";
import { select } from "@/lib/db";
import { authed, fail } from "@/lib/http";

export const maxDuration = 120;

/** Tabla y columnas que dan un orden estable. Fuera quedan sesiones, enlaces de acceso y contadores. */
const TABLES: [string, string][] = [
  ["users", "id"],
  ["publications", "user_id"],
  ["writers", "id"],
  ["subscribers", "id"],
  ["newsletters", "id"],
  ["topics", "id"],
  ["sender_domains", "user_id"],
  ["premium_requests", "user_id"],
  ["deliveries", "id"],
  ["link_clicks", "newsletter_id.asc,url"],
];
const PAGE = 1000;

/** Solo administradores: descarga una copia de los datos en un archivo. */
export const GET = authed(async (_req, user) => {
  if (!(await getAccount(user.id)).is_admin) return fail("No tienes permiso.", 403);
  const data: Record<string, unknown[]> = {};
  for (const [table, order] of TABLES) {
    const rows: unknown[] = [];
    for (;;) {
      const page = await select<unknown>(table, { order: `${order}.asc`, limit: PAGE, offset: rows.length });
      rows.push(...page);
      if (page.length < PAGE) break;
    }
    data[table] = rows;
  }
  const at = new Date().toISOString();
  return new Response(JSON.stringify({ app: "automailx", at, data }), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="automailx-copia-${at.slice(0, 10)}.json"`,
      "cache-control": "no-store",
    },
  });
});
