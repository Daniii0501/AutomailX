import "server-only";
import { alertOwner } from "./alert";
import { aiEnabled, suspiciousNumbers, writeNewsletter } from "./ai";
import { insert } from "./db";
import type { FormatId } from "./formats";
import { lookOf, type WriterProfile } from "./newsletter";
import { getAccount } from "./data";
import { limitsFor, nextPlan, planName } from "./plans";
import { hitWeek } from "./rate";

/** `upsell`: el error es por el límite del plan (la web ofrece el siguiente). */
export type DraftResult = { ok: true; id: string; source: "ai" | "simulated" } | { ok: false; error: string; status: number; upsell?: boolean };

/** Escribe un borrador con el redactor y lo guarda. Lo usan el panel, "Escribir ahora" y el cron. */
export async function createDraft(userId: string, writer: WriterProfile, brief: string, format: FormatId): Promise<DraftResult> {
  const { plan } = await getAccount(userId);
  if (!(await hitWeek(`write-week:${userId}`, limitsFor(plan).writesPerWeek))) {
    const next = nextPlan(plan);
    return next
      ? { ok: false, status: 429, upsell: true, error: `Has usado tus ${limitsFor(plan).writesPerWeek} newsletters de esta semana. El lunes se reinicia el contador; con ${planName(next)} puedes escribir más.` }
      : { ok: false, status: 429, error: "Has escrito muchísimas newsletters esta semana. El lunes se reinicia el contador." };
  }
  const fmt = format === "auto" ? writer.format : format;
  const w = await writeNewsletter(brief, writer, fmt);

  const warnings: string[] = [];
  if (w.source === "simulated") {
    if (aiEnabled()) await alertOwner("la IA no responde", w.error ?? "error desconocido");
    warnings.push(
      aiEnabled()
        ? `La IA ha fallado (${w.error ?? "error desconocido"}) y este borrador es un apaño automático. Prueba a escribirlo de nuevo.`
        : "Modo simulado: falta la clave de la IA (OPENAI_API_KEY o ANTHROPIC_API_KEY), así que este borrador solo reordena tus notas.",
    );
  } else {
    const sus = suspiciousNumbers(brief, w.newsletter);
    if (sus.length) warnings.push(`Revisa estas cifras: no aparecen en tus notas (${sus.join(", ")}).`);
  }

  const [row] = await insert<{ id: string }>("newsletters", {
    user_id: userId,
    writer_id: writer.id,
    look: lookOf(writer),
    brief,
    format: fmt,
    content: w.newsletter,
    warnings,
    source: w.source,
  });
  return { ok: true, id: row.id, source: w.source };
}
