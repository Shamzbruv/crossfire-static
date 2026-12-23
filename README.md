# Crossfire Worship Center

The church website and its private admin portal.

- **Website**: the pages in `public/`. Staff edit the wording, events and images from the portal; the wording in each HTML file is what shows until then, and if the database is unreachable.
- **Admin portal**: `/admin`, in `admin/`. No build step.
- **Server**: Node 22 and Express, in `server/`, hosted on Railway.
- **Database, sign-in and images**: Supabase, described in `supabase/`.
- **Email**: Resend.

| Read this | For |
|---|---|
| [docs/admin-guide.md](docs/admin-guide.md) | Church staff using the portal |
| [docs/launch.md](docs/launch.md) | Connecting email and moving the domain |
| [docs/operations.md](docs/operations.md) | Deploying, keys, backups, recovery, problems |

## Run it locally

Needs Node 22 and Docker.

```bash
npm install
npx supabase start -x studio,imgproxy,logflare,vector,realtime,mailpit,postgres-meta
npm test
```

The tests only run against a local Supabase, because they create and delete data. For `npm run dev`, put the variables listed in [docs/operations.md](docs/operations.md) in a `.env` file. After changing Tailwind classes on the homepage, join, giving or 404 page, run `npm run build:css`.

To make a piece of a page editable, mark it up in the HTML with `data-cms` and describe its fields in `server/content-schema.js`.
