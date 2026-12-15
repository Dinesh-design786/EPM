# EPM Referral Community

Use Node.js 24 and run `npm ci` on a fresh checkout. Double-click **Start EPM.cmd** or run
`npm start`. Open [candidate login](http://127.0.0.1:4173/) or the
[admin workspace](http://127.0.0.1:4173/admin). Restart the server after editing server modules.

Keep the existing local `.env` private. See `.env.example` for configuration names.
Use Git to push changes so the directory structure and ignore rules are preserved.
Before committing, check `git status --short` for private files or debug logs.
Without cloud settings, the launcher uses local SQLite and generates a missing admin password in
`.env`. Run `npm test` to check listing validation and skill matching without connecting to live data.

## Confirmation emails

Supabase registration and confirmation resends are paused by default. Existing confirmed accounts
can sign in with a password. Google sign-in remains available when configured. For development,
use local SQLite without Supabase settings. Local registration sends no mail.

Before enabling public email registration, configure [custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp)
in Supabase Auth, verify your sender, and enable bounce suppression with your provider.
Keep email confirmations enabled. Set `EPM_AUTH_EMAILS=true` in the private server environment
and restart EPM. Use a controlled inbox to verify delivery. Set the flag back to false and restart
to pause sending again.

EPM allows one confirmation attempt per address and ten total per server process per hour.
These counters reset on restart. Requests made directly to Supabase bypass EPM, so configure
provider-side rate limits and monitor delivery events as well.

## Where to make changes

| Folder | Responsibility |
| --- | --- |
| public/pages | Login, job board, résumé checker and admin markup |
| public/styles and public/assets | Page styles and shared Sketchbook theme resources |
| public/scripts | Page modules, shared DOM helpers and job fetching in shared.js |
| server/auth | Candidate sessions, Firebase verification and admin sign-in |
| server/db | SQLite, sample data and Supabase access |
| server | Listing validation, HTTP helpers and public URL mapping |
| supabase/migrations | Database schema changes |
| docs | Product requirements and implementation plan |
| data | Local database, previews and logs |

For a new page, add its name to the page list in `server/static.mjs`. JavaScript and CSS files
directly inside the public scripts and styles folders are served at root URLs. Keep secrets outside
these folders. Use `publishedJobs()` for candidate listings. Résumé parsing lives in `extract.mjs`
and skill scoring in `matching.mjs`.
