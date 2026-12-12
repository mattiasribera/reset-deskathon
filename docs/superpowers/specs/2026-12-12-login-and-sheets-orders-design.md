# Login and Google Sheets orders for reset — design

Date: 2026-12-12. Branch: `mattias/login-pedidos-sheets`. Owner: Mattias (backend). Visual work on reset.stupdsscz.com belongs to Alexis.

## Intent

1. **Login (Google or GitHub)** on reset.stupdsscz.com so each person can see their previous missions.
2. **Orders on the landing.** Today the generated landing shows a WhatsApp button only. A customer must be able to place a cash-on-delivery order on the landing itself. Each order lands in a Google Sheet that lives in the business owner's own Google Drive.
3. **Easy for the owner.** Connecting Google is one button on the request form, with no scripts and no URLs to copy. The previous idea was the owner copying a template Sheet that carries an Apps Script; it was rejected because of the manual steps and the "Google hasn't verified this app" warning.
4. **Multi-country.** The hackathon is presented in Mexico, so nothing may be hardcoded to Bolivia (`+591`, `Bs`). Mexico and Bolivia come first, and adding a country means adding one table row.

## Goals

- Optional login with Google or GitHub. Logged-in users see "Mis campañas". Results stay public by link.
- "Conectar con Google" on the request form creates a spreadsheet `Pedidos <negocio>` in the owner's Drive, then shows its link.
- When the business connected Google, the generated landing has an order form. Each submitted order becomes one new row in the owner's Sheet.
- Form fields, phone validation and price format follow `negocio.pais` and `moneda`.

## Non-goals (this design)

- **The visual redesign of the landing** (product gallery first, like `~/Proyectos/plantillas/producto.html`). That is the next design and uses the order endpoint defined here.
- **Online payments.**
- **Emails.**
  - Sending from the owner's Gmail needs the sensitive `gmail.send` scope and a Google review.
  - Sending from reset needs an email provider account that does not exist yet.
  - Customer confirmation email is a later step.

## Anti-goals

- Creating a mission must never require login. The Deska campaign panel posts `/api/trabajos` from inside Deska and cannot do OAuth.
- No OAuth secret or user token may ever be readable by agents, written to the vault, logged, committed, or shown in API responses.
- No fake social proof. Ratings, buyer counts and testimonials appear only if the owner provides them.
- No hardcoded country.
- When the OAuth config files are missing, everything degrades silently: no login buttons, no Google connection, a WhatsApp-only landing. The demo keeps working.

## Approaches considered

| Approach | Trade-off | Decision |
|---|---|---|
| Owner copies a template Sheet with a bound Apps Script; the landing posts to its `/exec` URL | No server work, and data never touches reset. But it takes about 4 manual steps plus the unverified-app warning, and every owner runs a different script version. | Rejected (too hard for the owner) |
| **Sign in with Google from reset (`drive.file`); reset appends rows through the Sheets API** | One click for the owner, and the data stays in their Drive. Reset stores one refresh token per owner, a credential that must be protected. `drive.file` is non-sensitive, so the app can be published without Google review. | **Chosen** |
| One team-owned Sheet per business, shared with the owner | Zero setup for the owner. But the team holds every customer's data and the quota is shared. | Rejected |

## Decided parts of the how

### OAuth configuration (done by Mattias)

- `~/.reset-deska/google-oauth.json` is the Google "web" client JSON. Its redirect URI is `https://reset.stupdsscz.com/api/auth/google/callback`.
- `~/.reset-deska/github-oauth.json` holds `{client_id, client_secret}`. Its callback is `https://reset.stupdsscz.com/api/auth/github/callback`.
- Both files are mode 600 and read only by the server process. Their values are never logged or returned.

### Routes

| Route | Purpose |
|---|---|
| `GET /api/auth/estado` | Says which providers are configured, plus the current user and Google connection status, if any. |
| `GET /api/auth/:proveedor/iniciar?proposito=login\|sheets&volver=<path>` | Redirects to the provider. Uses a random `state` (CSRF) in a short-lived signed cookie, PKCE for Google, and `volver` only as a same-origin relative path. |
| `GET /api/auth/:proveedor/callback` | Exchanges the code, creates or updates the user, sets the session cookie and redirects to `volver`. |
| `POST /api/auth/salir` | Clears the session. |
| `POST /api/auth/google/desconectar` | Revokes the refresh token at Google and deletes the stored connection. The spreadsheet stays in the owner's Drive. |
| `GET /api/mis-trabajos` | Lists the logged-in user's missions. |
| `POST /api/pedidos/:trabajo_id` | Receives an order from a landing (form-urlencoded, works without JS). |

### Scopes

- **Google login:** `openid email profile`.
- **Google Sheets connection:** also `drive.file`, requested incrementally with `include_granted_scopes=true`, `access_type=offline` and `prompt=consent` so a refresh token is returned.
- **GitHub:** `read:user user:email`.

### Sessions and users

- **Session:** a signed cookie (HMAC-SHA256 with a server key generated on first use), `HttpOnly; Secure; SameSite=Lax`, valid for 30 days.
- **User:** a file per user with provider, provider subject id, email and name. Missions created while logged in record `usuario_id`.

### Secret storage

- **Location:** every secret moves to `~/.reset-deska/secretos/` (mode 700):
  - the two OAuth client files;
  - the session HMAC key and the token-encryption key (generated on first use);
  - the encrypted refresh tokens (AES-256-GCM).
- **The agent sandbox must hide that directory.** Today `sandboxSpawn` (`src/main/reset/procesos.ts`) runs agents with `--dev-bind / /` as the same OS user, so file modes do not stop them. This work adds `--tmpfs <secretos>` to the bwrap arguments, so agents see an empty directory.
  - A test asserts the argument is present.
  - A live check confirms an agent cannot list the directory.
- **Unsandboxed runs:** when `RESET_AGENTES_SOLO_LECTURA` is unset, agents run unsandboxed and nothing is hidden. Login and Google connection therefore stay disabled unless the sandbox is active, and the server logs why. The demo sets the variable.
- **Out of scope:** the existing `~/.reset-deska/llm-key` exposure is a separate follow-up, recorded but not fixed here.

### Connection ownership and missions

- **Connecting Google signs the owner in.** `proposito=sheets` is a Google login plus `drive.file`, so a connection always belongs to a user. Creating a mission without login stays possible: no connection, WhatsApp-only landing.
- **Spreadsheets:** one per business per user, keyed by `empresa_id` when the form has one, otherwise by business name. On connect, reset creates `Pedidos <negocio>` with a header row. A user with several businesses gets several sheets under one Google connection.
- **Linking a mission:** `POST /api/trabajos` reads the session cookie. When the user is logged in and connected, the mission records `usuario_id` and the spreadsheet id server-side. Nothing about the sheet travels in the form body.
- **Disconnecting** deletes the token. The sheets and existing landings stay. New orders then take the fallback path below.

### Orders

- **What is ordered:** the single product of the mission, with a quantity of 1–5. No variants and no delivery fee in this version.
- **Total:** the server recomputes it from the mission's approved price (`brief.precio_aprobado`, `brief.moneda`). Posted prices are ignored.
- **Validation:** required fields, a phone rule per country, and a honeypot field.
- **Rate limit:** per IP and per mission.
- **Writing:** one row is appended through `spreadsheets.values.append`.
- **Order number:** a per-mission sequence, for example `AUR-0001`.
- **Response:** an HTML page "Pedido recibido #AUR-0001" with a "Confirmar por WhatsApp" link to the business. The link uses `wa.me` and the message carries the order number, product, quantity and total. This also notifies the owner instantly, at no cost and without an email provider.
- **No business WhatsApp** (`negocio.whatsapp` is optional): the success page shows the order number only. The failure page asks the customer to try again.
- **Failure:** when Sheets is unavailable or the connection was revoked, the customer sees a page with the WhatsApp link pre-filled with the order, so the sale is not lost. The error is logged without personal data.

### Country table (single source, shared by landing and endpoint)

| | MX | BO |
|---|---|---|
| Phone | `+52`, 10 digits | `+591`, 8 digits |
| Address fields | Calle y número, Colonia, Municipio, Estado, Código postal | Dirección, Zona o barrio, Ciudad, Departamento |
| Price | `Intl` for `MXN` | the existing `Bs` rule for `BOB` |

The business WhatsApp rule (today `+59170000000`, 8–15 digits) also moves to this table.

The sheet columns are fixed across countries (country-specific address parts map to generic columns) so one header works everywhere.

### UI touch points (minimal, unstyled; Alexis styles them)

- Login buttons and "Mis campañas" on reset.stupdsscz.com.
- On the request form: "¿Dónde quieres recibir los pedidos?" with "Conectar con Google", the connected state with the sheet link, or "Solo por WhatsApp".

### Existing landings

- The form is rendered at build time when the mission had a connection.
- At post time the endpoint decides: it writes to the sheet when the connection is live, and shows the WhatsApp fallback otherwise.
- No regeneration is needed when the owner connects or disconnects later.

### Public exposure

- `/api/auth/*`, `/api/mis-trabajos` and `/api/pedidos/*` must be reachable without Cloudflare Access, like `/api/trabajos*`. Mattias updates the edge rules.
- The rate limit keys on `CF-Connecting-IP` only when the request came through the tunnel, otherwise on the socket address.
- **Local development:** add `http://localhost:<port>/api/auth/google/callback` to the Google client. The cookie drops `Secure` only for `localhost`.

## Left to the builder

- The file layout inside `src/main/reset/`. The routes join the existing `crearManejadorTrabajos` dispatch.
- The exact sheet columns and the per-mission order-number prefix.
- How the landing template renders the form (the visual redesign comes later; a plain form is enough now).
- Tests use injected `fetch` with fake Google/GitHub endpoints. Nothing calls real Google in tests.

## Delivery

Mattias touches all files in separate PRs, so each owner reviews only theirs (decided 2026-12-12):

1. **Server (Mattias):** sandbox secrets fix, auth, sessions, Google connection, `/api/pedidos`.
2. **Contract (review: Samuel):** only the shared country table `reset/contratos/paises.mjs`. The brief needs no change: `pedido.json` already carries `negocio.pais` (any ISO code) and `negocio.whatsapp`, and the order-form flag is a server-written `formulario-pedidos.json` in the mission folder.
3. **Landing and reset web (review: i9b; coordinate with Alexis's blue restyle):** the order form in the landing template, and the minimal login and connect touch points on reset.stupdsscz.com.

## Risk

Item 2 (auth, credentials, secrets). Gets an independent verifier after its own checks.
