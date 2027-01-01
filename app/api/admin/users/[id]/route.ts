import { businessReady, getAccount } from "@/lib/data";
import { eq, isNull, update } from "@/lib/db";
import { authed, fail, json, readBody } from "@/lib/http";
import { isPaid, isPlan } from "@/lib/plans";
import { isUuid } from "@/lib/util";

type P = { id: string };

/** Solo administradores: cambia el plan de un usuario (gratis, Premium o Empresa). */
export const PATCH = authed<P>(async (req, user, { id }) => {
  if (!(await getAccount(user.id)).is_admin) return fail("No tienes permiso.", 403);
  if (!isUuid(id)) return fail("No encontrado.", 404);
  const b = await readBody(req);
  if (!isPlan(b.plan)) return fail("Plan no válido.");
  if (b.plan === "business" && !(await businessReady())) return fail("Falta aplicar la migración del plan Empresa en Supabase.", 503);
  const rows = await update("users", { id: eq(id) }, { plan: b.plan });
  if (!rows.length) return fail("No encontrado.", 404);
  if (isPaid(b.plan)) await update("premium_requests", { user_id: eq(id), handled_at: isNull }, { handled_at: new Date().toISOString() });
  return json({ ok: true });
});
