import { getAccount, parseWriter } from "@/lib/data";
import { count, eq, insert } from "@/lib/db";
import { authed, fail, json, readBody } from "@/lib/http";
import { limitsFor, nextPlan, planName } from "@/lib/plans";

export const POST = authed(async (req, user) => {
  const n = await count("writers", { user_id: eq(user.id) });
  const { plan } = await getAccount(user.id);
  const max = limitsFor(plan).writers;
  if (n >= max) return fail(`Tu plan llega a ${max} redactores. Edita uno de los que ya tienes${nextPlan(plan) ? ` o pásate a ${planName(nextPlan(plan)!)}` : ""}.`, 403);
  const w = parseWriter(await readBody(req));
  if (typeof w === "string") return fail(w);
  const [row] = await insert<{ id: string }>("writers", { ...w, user_id: user.id });
  return json({ ok: true, id: row.id });
});
