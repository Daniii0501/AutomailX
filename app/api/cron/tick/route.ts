import { cronGuard } from "@/lib/cron";
import { json } from "@/lib/http";
import { madridHour } from "@/lib/topics";
import { GET as nudge } from "../nudge/route";
import { GET as topics } from "../topics/route";

export const maxDuration = 300;

/** Hora de España a partir de la que sale el recordatorio semanal. */
const NUDGE_HOUR = 9;

/**
 * Una sola tarea para todo: se llama cada hora (Hostinger > Cron Jobs) y hace lo que toque.
 * Llamarla de más no repite nada: cada tema se reclama una vez y cada recordatorio sale una vez al día.
 */
export async function GET(req: Request): Promise<Response> {
  const denied = cronGuard(req);
  if (denied) return denied;
  const ctx = { params: Promise.resolve({}) };
  const t = await topics(req, ctx);
  const n = madridHour() >= NUDGE_HOUR ? await nudge(req, ctx) : null;
  const ok = t.ok && (n?.ok ?? true);
  return json({ ok, topics: await t.json(), nudge: n ? await n.json() : "aún no toca" }, ok ? 200 : 500);
}
