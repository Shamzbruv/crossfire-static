# Operations

## Deploying
Railway deploys the site when the branch it follows is pushed. It waits for `/health` before switching over, so a broken build does not replace a working one. After merging to `main`, change the branch in Railway → *website* → *Settings* → *Source*. If a push does not start a deployment, check there that Railway's GitHub app may read this repository.

`.github/workflows/supabase.yml` applies new files in `supabase/migrations/` and the `staff-accounts` function. Add a new, higher-numbered file for each database change; never edit one that has been applied. `.github/workflows/test.yml` runs the tests.

To undo a deployment: Railway → *Deployments* → earlier one → *Rollback*. Database changes are not undone by this.

## Railway variables

| Name | What it is |
|---|---|
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` | The database address and its public key. Not secret. |
| `SERVER_KEY` | **Secret.** Proves to the database that a request is from this server. |
| `PUBLIC_URL` | The site's address, used in email links. Defaults to the Railway address. |
| `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET` | **Secret.** Email. |
| `MAIL_FROM` | Optional. Sender name and address. |
| `SETUP_TOKEN` | **Secret.** Creates the first account when there are none. Remove it after launch. |

GitHub holds one secret, `SUPABASE_TOKEN`, used only by the database workflow.

The repository is public. Never commit a key, an export or anyone's personal details.

**Changing `SERVER_KEY`:** make a new random value, put it in Railway, put its SHA-256 (`printf %s "$KEY" | sha256sum`) in `supabase/server-key.sha256` and push. The site shows its saved content, and forms and sign-in fail, until both sides match.

## Security in short
- The database enforces each role itself (row level security), so a fault in the portal cannot show membership records to an editor.
- The all-powerful Supabase service key is not on Railway. Only the `staff-accounts` function uses it, inside Supabase.
- Nobody can register themselves. Invitation and reset links are stored only as hashes and work once.
- Sign-in, reset and form requests are limited per address. Changes are recorded in a log that staff cannot edit.

## Backups
**Supabase's free plan has no automatic backups.** Until the church approves a plan that has them, take a copy each month and before every database change:

```bash
npx supabase db dump --db-url "<connection string>" -f crossfire-schema.sql
```

```bash
npx supabase db dump --db-url "<connection string>" --data-only -f crossfire-data.sql
```

The connection string is under *Connect* in Supabase. The files contain personal details: keep them encrypted and off GitHub. Also download the `media` bucket from *Storage*. Staff can export membership, visitors and messages as CSV.

## Recovery
1. Create a Supabase project. Put its reference in `supabase.yml` and run that workflow, or restore the schema copy.
2. Load the data copy and upload the images to the `media` bucket.
3. Update the two Supabase variables in Railway.
4. Staff use *Forgot your password?* if sign-in accounts were not restored.

Practise this once before relying on it.

## If something is wrong

| What you see | What to do |
|---|---|
| Forms and sign-in fail, but pages work | Open `/health`. If `database` is false, check that the Supabase project is not paused, and restore it. |
| Emails stay *Queued* | `RESEND_API_KEY` is missing or refused. See **Settings** in the portal. |
| Emails *Failed* | Open **Communications** for the reason. Usually the domain is not verified in Resend. |
| Everyone is locked out | Use *Forgot your password?*, or reset the user in Supabase → *Authentication*. |
| A page shows old wording | Someone saved a draft and did not publish it. |
