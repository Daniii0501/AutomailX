import "server-only";
import { eq, select } from "./db";
import { mailEnabled, sendMail, simpleMail } from "./email";
import { baseUrl } from "./http";
import { hit } from "./rate";

/** Por si la base de datos está caída: qué se avisó ya hoy desde este proceso. */
const local = new Map<string, number>();
const MAX_PER_DAY = 10;

async function firstToday(where: string): Promise<boolean> {
  try {
    return (await hit(`alert:${where}`, 1)) && (await hit("alert:total", MAX_PER_DAY));
  } catch {
    const day = Math.floor(Date.now() / 86_400_000);
    if (local.get(where) === day) return false;
    local.set(where, day);
    return true;
  }
}

async function recipients(): Promise<string[]> {
  const fixed = process.env.ALERT_EMAIL?.trim();
  if (fixed) return [fixed];
  try {
    return (await select<{ email: string }>("users", { select: "email", is_admin: eq(true), limit: 5 })).map((u) => u.email);
  } catch {
    return [];
  }
}

/**
 * Avisa por correo al administrador de un fallo: una vez al día por cada sitio y diez en total.
 * Va a ALERT_EMAIL o, si no existe, a los administradores. Nunca lanza: avisar no puede romper nada más.
 */
export async function alertOwner(where: string, error: unknown): Promise<void> {
  try {
    if (!mailEnabled() || !(await firstToday(where))) return;
    const detail = (error instanceof Error ? error.message : String(error)).slice(0, 300);
    const m = simpleMail({
      heading: "Algo ha fallado en AutoMailX",
      body: `Dónde: ${where}. Qué ha pasado: ${detail}`,
      buttonText: "Ver el estado de la web",
      buttonUrl: `${baseUrl()}/api/health?deep=1`,
      foot: "Como mucho recibirás un aviso al día por cada tipo de fallo.",
    });
    for (const to of await recipients()) await sendMail({ to, subject: `Fallo en AutoMailX: ${where}`, ...m });
  } catch (e) {
    console.error("[aviso]", e);
  }
}
