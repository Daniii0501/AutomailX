import { headers } from "next/headers";
import AudienceManager from "@/components/AudienceManager";
import { requireUser } from "@/lib/auth";
import { getAccount, getPublication } from "@/lib/data";
import { count, eq, select } from "@/lib/db";
import { mailEnabled } from "@/lib/email";
import { limitsFor } from "@/lib/plans";
import { SUB_STATUSES, type SubStatus } from "@/lib/sub-status";
import type { Subscriber } from "@/lib/subscribers";

/** Cuántas personas se enseñan de una vez. Para el resto está el buscador. */
const SHOWN = 200;

type SP = Promise<{ q?: string; estado?: string }>;

export default async function AudiencePage({ searchParams }: { searchParams: SP }) {
  const user = await requireUser();
  const sp = await searchParams;
  const q = (typeof sp.q === "string" ? sp.q : "").trim().toLowerCase().replace(/[%*\\]/g, "").slice(0, 100);
  const filter = SUB_STATUSES.find((s) => s === sp.estado) ?? "all";
  const mine = { user_id: eq(user.id) };
  const [pub, account, subs, byStatus, h] = await Promise.all([
    getPublication(user.id),
    getAccount(user.id),
    select<Subscriber>("subscribers", {
      select: "id,email,name,status,source,created_at",
      ...mine,
      status: filter === "all" ? undefined : eq(filter),
      email: q ? `ilike.%${q}%` : undefined,
      order: "created_at.desc",
      limit: SHOWN,
    }),
    Promise.all(SUB_STATUSES.map((s) => count("subscribers", { ...mine, status: eq(s) }))),
    headers(),
  ]);
  const counts = Object.fromEntries(SUB_STATUSES.map((s, i) => [s, byStatus[i]])) as Record<SubStatus, number>;
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const site = process.env.APP_URL || `${host.startsWith("localhost") ? "http" : "https"}://${host}`;
  return (
    <div>
      <h1 className="text-3xl font-bold">Audiencia</h1>
      <p className="mt-1 mb-6 text-muted">Las personas que reciben {pub.name}. Solo los confirmados reciben tus envíos.</p>
      <AudienceManager subs={subs} counts={counts} q={q} filter={filter} publicUrl={`${site}/s/${pub.slug}`} limit={limitsFor(account.plan).subscribers} mailOn={mailEnabled()} />
    </div>
  );
}
