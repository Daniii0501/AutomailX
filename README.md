# AutoMailX

Contrata a un redactor de IA con personalidad, cuéntale tu semana y envía a tu lista una newsletter que la gente sí abre.

## Cómo está hecho

- **Next.js 16** (App Router, TypeScript, Tailwind 4), **Node 22** fijado en `package.json`.
- **Supabase** como base de datos, usada **por HTTP** (su API REST) con la clave secreta del servidor.
  No hay conexiones Postgres que mantener abiertas: cada consulta es una petición corta con timeout.
- **El esquema vive en `supabase/migrations/`** y se aplica una vez. La web nunca crea ni cambia tablas.
- **IA para redactar**: Claude (SDK oficial `@anthropic-ai/sdk`) u OpenAI (SDK oficial `openai`), según
  qué clave haya en Vercel. Si están las dos, manda Claude. Un pase de redactor y otro de editor jefe,
  con salida JSON validada.
- **Resend** para el correo. Doble confirmación de suscriptores y baja en un clic.
- Entrada sin contraseñas: enlace mágico (15 min, un solo uso, se canjea con un botón para que los
  antivirus del correo no lo gasten). Los formularios de entrada, suscripción y baja funcionan aunque
  falle el JavaScript.

## Métricas

Al enviar, se guarda el id de Resend de cada correo (`deliveries`). Resend avisa de cada entrega,
apertura, clic, rebote y queja en `/api/webhooks/resend` (firma Svix comprobada con
`RESEND_WEBHOOK_SECRET`) y la función SQL `amx_track` lo apunta. Un rebote permanente marca al
suscriptor como `bounced`; una queja de spam lo da de baja. El enlace de baja lleva la campaña (`?n=`).
La página es `/panel/estadisticas`.

## Planes y dominios propios

`users.plan` es `free` o `pro`; `users.is_admin` da acceso a `/panel/admin`, donde se cambia el plan
a mano (hasta que haya pagos). Un usuario Premium puede dar de alta su dominio en Ajustes: se crea en
la cuenta de Resend de AutoMailX (`POST /domains`, región eu-west-1, con seguimiento de aperturas y
clics), se le muestran los registros DNS y, cuando Resend lo verifica, sus envíos salen desde
`<dirección>@<su dominio>`. Si deja de ser Premium, vuelve al remitente compartido (`MAIL_FROM`).
Requiere que `RESEND_API_KEY` tenga permiso «Full access».

## Premium

Límites, precio y ventajas en `lib/plans.ts` (gratis: 8 newsletters por semana; Premium: sin límite
práctico, dominio propio). Páginas: `/premium` (pública) y `/panel/premium`. Mientras
`CHECKOUT_ENABLED` sea `false`, «Quiero Premium» guarda una solicitud (`premium_requests`) y avisa
por correo a los administradores, que activan el plan en `/panel/admin`.

## Cobros (Stripe)

`STRIPE_SECRET_KEY` y `STRIPE_WEBHOOK_SECRET`. El producto y el precio (`lib/plans.ts`, 19,70 €/mes IVA
incluido) se crean solos en Stripe la primera vez, buscados por `lookup_key`. «Pagar con tarjeta» abre
Stripe Checkout; `/api/webhooks/stripe` (eventos `checkout.session.completed`,
`customer.subscription.updated|deleted`, `invoice.payment_failed`) da o quita Premium. «Gestionar mi
suscripción» abre el portal de Stripe (facturas, tarjeta, cancelar al final del periodo).
`/api/health?deep=1` comprueba que la clave funciona.

## Carpetas

```
app/            páginas y rutas de la API
components/     piezas de interfaz
lib/            lógica: db, auth, ai, email, send, topics...
supabase/       migraciones SQL
dev/            servidor de pruebas local (no se despliega)
```

## Variables

Mira `.env.example`. `GET /api/health` te dice qué está conectado y qué falta.

## Probar en local

Con un Postgres local con la migración aplicada:

```bash
DATABASE_URL=postgres://postgres:pg@127.0.0.1/amx node dev/mock-postgrest.mjs &
SUPABASE_URL=http://localhost:3999 SUPABASE_SERVICE_ROLE_KEY=local-secret ALLOW_DEMO_LOGIN=1 CRON_SECRET=x npm run dev
```

`dev/mock-postgrest.mjs` imita la parte de la API de Supabase que usa la app.

## Alojamiento en Hostinger

App Node.js normal: Node 22, `npm ci`, `npm run build`, `npm run start` (lee `PORT`). Hay que copiar todas las
variables de `.env.example`, con `APP_URL` obligatoria.

**Un plan de Hostinger solo admite una cuenta de GitHub a la vez.** Si el plan ya tiene otros proyectos
conectados con otra cuenta, no pulses «Switch account»: sus despliegues se pararían.

## Temas a una hora exacta

Una sola tarea cada hora (`0 * * * *`) hace todo: temas programados y recordatorio semanal. En Hostinger > Cron Jobs:

```bash
curl -s -H "Authorization: Bearer TU_CRON_SECRET" https://TU-WEB/api/cron/tick
```

Repetirla no duplica nada. En Vercel Hobby los crons de `vercel.json` son diarios y siguen valiendo mientras la web esté allí.

## Avisos de fallos y copias

Los errores llegan por correo a `ALERT_EMAIL` o a los administradores (uno al día por tipo de fallo).
En Administración > Copia de seguridad se descargan los datos en un archivo.
