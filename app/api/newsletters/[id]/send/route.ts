import { after } from "next/server";
import { authed, baseUrl, fail, json, readBody } from "@/lib/http";
import { continueSend, deliverNewsletter, sendTest } from "@/lib/send";

export const maxDuration = 300;

type P = { id: string };

/** { test: true } -> prueba a tu correo. Si no, envío real a la lista. */
export const POST = authed<P>(async (req, user, { id }) => {
  const b = await readBody(req);
  const base = baseUrl(req);
  const r = b.test === true ? await sendTest(user, id, base) : await deliverNewsletter(user, id, base);
  if (!r.ok) return fail(r.error, r.status);
  // Lista grande: respondemos ya y el resto sale por detrás.
  if (r.pending) after(() => continueSend(user, id, base, 230_000));
  return json(r);
});
