import "server-only";
import { alertOwner } from "./alert";
import { getAccount, getNewsletter, getPublication } from "./data";
import { senderAddressFor } from "./domains";
import { count, eq, gt, gte, insert, lt, one, select, selectAll, update } from "./db";
import { renderNewsletter, sendBatch, sendMail, type Mail } from "./email";
import { DEFAULT_LOOK } from "./newsletter";
import { limitsFor, nextPlan, num, planName } from "./plans";
import { hit } from "./rate";

type Who = { id: string; email: string };
type Sub = { id: string; email: string; token: string };

export type SendOutcome =
  | { ok: true; demo: boolean; sent: number; partial?: string; /** Lista grande: el resto sigue saliendo solo. */ pending?: boolean }
  | { ok: false; status: number; error: string };

const BATCH = 100; // máximo de Resend por petición
const PAGE = 1000;
/** Sin señales de vida durante este tiempo, un envío se da por cortado y se reanuda. */
const STALE_MS = 10 * 60_000;

async function context(user: Who, newsletterId: string, base: string) {
  const n = await getNewsletter(user.id, newsletterId);
  if (!n) return null;
  const [pub, fromEmail] = await Promise.all([getPublication(user.id), senderAddressFor(user.id)]);
  const common = {
    look: n.look?.color ? n.look : DEFAULT_LOOK,
    senderName: pub.sender_name,
    publicationName: pub.name,
    replyTo: pub.reply_to ?? undefined,
    siteUrl: base,
  };
  return { n, pub, common, fromEmail: fromEmail ?? undefined };
}
type Context = NonNullable<Awaited<ReturnType<typeof context>>>;

/** HTML de vista previa (igual que el correo real). */
export async function previewHtml(user: Who, newsletterId: string, base: string): Promise<string | null> {
  const c = await context(user, newsletterId, base);
  if (!c) return null;
  return renderNewsletter(c.n.content, { ...c.common, unsubscribeUrl: `${base}/u/vista-previa` }).html;
}

/** Prueba: solo a tu correo. */
export async function sendTest(user: Who, newsletterId: string, base: string): Promise<SendOutcome> {
  const c = await context(user, newsletterId, base);
  if (!c) return { ok: false, status: 404, error: "No encontramos esta newsletter." };
  const { plan } = await getAccount(user.id);
  if (!(await hit(`test:${user.id}`, limitsFor(plan).testsPerDay))) return { ok: false, status: 429, error: "Demasiadas pruebas por hoy." };
  const { html, text } = renderNewsletter(c.n.content, { ...c.common, unsubscribeUrl: `${base}/u/vista-previa` });
  const r = await sendMail({ to: user.email, subject: `[Prueba] ${c.n.content.subject}`, html, text, fromName: c.pub.sender_name, fromEmail: c.fromEmail, replyTo: c.pub.reply_to ?? undefined });
  if (!r.ok) return { ok: false, status: 502, error: r.error ?? "No se pudo enviar la prueba." };
  return { ok: true, demo: r.demo, sent: r.sent };
}

/** Correos de newsletter enviados este mes (hora de España). */
export async function emailsThisMonth(userId: string): Promise<number> {
  const month = new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Madrid" }).slice(0, 7);
  return count("deliveries", { user_id: eq(userId), sent_at: gte(new Date(`${month}-01T00:00:00+01:00`).toISOString()) });
}

function mailFor(s: Sub, newsletterId: string, c: Context, base: string): Mail {
  const { html, text } = renderNewsletter(c.n.content, { ...c.common, unsubscribeUrl: `${base}/u/${s.token}?n=${newsletterId}` });
  return {
    to: s.email,
    subject: c.n.content.subject,
    html,
    text,
    fromName: c.pub.sender_name,
    fromEmail: c.fromEmail,
    replyTo: c.pub.reply_to ?? undefined,
    headers: {
      "List-Unsubscribe": `<${base}/api/public/unsubscribe?token=${s.token}&n=${newsletterId}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  };
}

/**
 * Manda la newsletter (ya reservada como "sending") a quien aún no la tenga, de 100 en 100.
 * Cada tanda queda apuntada en `deliveries` nada más salir, así un corte se reanuda sin repetir a nadie.
 */
async function run(user: Who, newsletterId: string, c: Context, base: string, budgetMs: number): Promise<SendOutcome> {
  const stop = Date.now() + budgetMs;
  const mine = { id: eq(newsletterId), user_id: eq(user.id) };
  const now = () => new Date().toISOString();
  const done = new Set(
    (await selectAll<{ subscriber_id: string | null }>("deliveries", { select: "id,subscriber_id", newsletter_id: eq(newsletterId) })).map((d) => d.subscriber_id),
  );
  let sent = done.size;
  let demo = false;
  let error: string | undefined;
  let cursor = "";

  pages: for (;;) {
    const page = await select<Sub>("subscribers", {
      select: "id,email,token",
      user_id: eq(user.id),
      status: eq("confirmed"),
      id: cursor ? gt(cursor) : undefined,
      order: "id.asc",
      limit: PAGE,
    });
    const todo = page.filter((s) => !done.has(s.id));
    for (let i = 0; i < todo.length; i += BATCH) {
      if (Date.now() > stop) {
        await update("newsletters", mine, { recipients: sent, updated_at: now() });
        return { ok: true, demo, sent, pending: true };
      }
      const chunk = todo.slice(i, i + BATCH);
      const r = await sendBatch(chunk.map((s) => mailFor(s, newsletterId, c, base)), `${newsletterId}/${chunk[0].id}/${chunk.length}`);
      if (!r.ok) {
        error = r.error ?? "No se pudo enviar.";
        break pages;
      }
      demo = r.demo;
      sent += chunk.length;
      const at = now();
      const rows = (r.ids ?? []).flatMap((id, k) =>
        id ? [{ id, user_id: user.id, newsletter_id: newsletterId, subscriber_id: chunk[k].id, email: chunk[k].email, sent_at: at }] : [],
      );
      if (rows.length) await insert("deliveries", rows, { onConflict: "id", ignoreDuplicates: true }).catch((e) => console.error("[send] deliveries", e));
      await update("newsletters", mine, { recipients: sent, updated_at: at });
    }
    if (page.length < PAGE) break;
    cursor = page[page.length - 1].id;
  }

  if (error && sent === 0) {
    await update("newsletters", mine, { status: "draft", updated_at: now() });
    return { ok: false, status: 502, error };
  }
  await update("newsletters", mine, { status: "sent", recipients: sent, delivery: demo ? "demo" : "resend", sent_at: now(), updated_at: now() });
  if (error) await alertOwner("envío a medias", error);
  return { ok: true, demo, sent, partial: error };
}

/** Envío real a todos los suscriptores confirmados. Si la lista es tan grande que no da tiempo, devuelve `pending`. */
export async function deliverNewsletter(user: Who, newsletterId: string, base: string, budgetMs = 50_000): Promise<SendOutcome> {
  const c = await context(user, newsletterId, base);
  if (!c) return { ok: false, status: 404, error: "No encontramos esta newsletter." };
  if (c.n.status !== "draft") return { ok: false, status: 409, error: "Esta newsletter ya está enviada o enviándose." };

  const { plan } = await getAccount(user.id);
  const limits = limitsFor(plan);
  const next = nextPlan(plan);
  const more = next ? ` Con ${planName(next)} tienes más.` : " Escríbenos y lo ampliamos.";
  const total = await count("subscribers", { user_id: eq(user.id), status: eq("confirmed") });
  if (total === 0) return { ok: false, status: 400, error: "Aún no tienes suscriptores confirmados. Añade alguno en Audiencia." };
  if (total > limits.subscribers) return { ok: false, status: 403, error: `Tu plan llega a ${num(limits.subscribers)} suscriptores y tienes ${num(total)}.${more}` };
  const month = await emailsThisMonth(user.id);
  if (month + total > limits.emailsPerMonth) {
    return { ok: false, status: 429, error: `Este envío pasa de los ${num(limits.emailsPerMonth)} correos al mes de tu plan (llevas ${num(month)} y son ${num(total)} más).${more}` };
  }
  if (!(await hit(`send:${user.id}`, limits.sendsPerDay))) return { ok: false, status: 429, error: `Has llegado al límite de ${limits.sendsPerDay} envíos de hoy.` };

  // Reserva atómica: un doble clic (o un doble cron) no puede mandar dos veces.
  const claimed = await update("newsletters", { id: eq(newsletterId), user_id: eq(user.id), status: eq("draft") }, { status: "sending", updated_at: new Date().toISOString() });
  if (claimed.length !== 1) return { ok: false, status: 409, error: "Ya se está enviando." };
  try {
    return await run(user, newsletterId, c, base, budgetMs);
  } catch (e) {
    // Si falló antes de salir nada, vuelve a ser un borrador; si ya había salido algo, lo reanuda la tarea horaria.
    await update("newsletters", { id: eq(newsletterId), user_id: eq(user.id), status: eq("sending"), recipients: eq(0) }, { status: "draft" }).catch(() => null);
    throw e;
  }
}

/** Sigue con un envío que devolvió `pending` (lo llama quien lo empezó, así que no hay otro en marcha). */
export async function continueSend(user: Who, newsletterId: string, base: string, budgetMs: number): Promise<void> {
  const c = await context(user, newsletterId, base);
  if (c?.n.status === "sending") await run(user, newsletterId, c, base, budgetMs);
}

/** Reanuda los envíos que se quedaron cortados. Lo llama la tarea de cada hora. */
export async function resumeSends(base: string, budgetMs: number): Promise<number> {
  const stop = Date.now() + budgetMs;
  const stale = lt(new Date(Date.now() - STALE_MS).toISOString());
  const stuck = await select<{ id: string; user_id: string }>("newsletters", {
    select: "id,user_id",
    status: eq("sending"),
    updated_at: stale,
    limit: 20,
  });
  let n = 0;
  for (const s of stuck) {
    if (Date.now() > stop) break;
    // Sin ningún correo apuntado no se sabe si llegó a salir algo: mejor avisar que arriesgarse a repetir.
    if (!(await count("deliveries", { newsletter_id: eq(s.id) }))) {
      await alertOwner("envío atascado", `La newsletter ${s.id} se quedó a medias antes de apuntar ningún correo. Revísala a mano.`);
      continue;
    }
    // Quien llega primero renueva la hora y el segundo ya no la encuentra caducada.
    const claimed = await update("newsletters", { id: eq(s.id), status: eq("sending"), updated_at: stale }, { updated_at: new Date().toISOString() });
    if (claimed.length !== 1) continue;
    const user = await one<Who>("users", { select: "id,email", id: eq(s.user_id) });
    if (!user) continue;
    await continueSend(user, s.id, base, Math.max(5_000, stop - Date.now()));
    n++;
  }
  return n;
}
