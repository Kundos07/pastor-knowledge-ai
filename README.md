# Pastor Knowledge AI

This is a Next.js App Router application that answers from approved teaching
sources. Gemini requests stay server-side; the browser never receives the
Gemini API key.

## Local setup

Install dependencies and copy `.env.example` to `.env.local`. Set
`GEMINI_API_KEY` and the Supabase variables described below. Keep `.env.local`
private; it is ignored by Git.

### Supabase administrator foundation

1. Create a Supabase project and configure its URL and publishable key as
   `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`.
   These are public client configuration values, not privileged credentials.
2. Create the initial administrator user from the Supabase Dashboard (invite
   or create the user directly). Disable public sign-ups in Supabase Auth.
   Never let a public sign-up or user-editable metadata grant administrator
   access.
3. Set `SUPABASE_ADMIN_USER_ID` to that user's Auth UUID. This variable must
   remain server-only and must match the administrator row seeded below.
4. Before applying anything, check the linked project's migration history with
   `supabase migration list --linked` and confirm which local migration versions
   are already recorded remotely. This command is read-only. Do not guess or
   rerun an already-applied migration. Apply missing migrations in order:
   `202610280001_admin_document_foundation.sql`,
   `202610280002_atomic_teaching_upload.sql`, then
   `202610280003_document_processing_pipeline.sql`.
5. In the Supabase SQL editor, add only the explicitly authorized Auth user:

   ```sql
   insert into public.document_admins (user_id)
   values ('YOUR_AUTH_USER_UUID');
   ```

   Replace the placeholder with the UUID of the administrator account you
   created. Keep this table unavailable to browser roles; the migration
   intentionally defines no client policies for it.
6. Configure the same environment variables in Vercel. Do not configure or
   expose a Supabase service-role/secret key to this application. The
   integration uses the publishable key with the signed-in user's session and
   database/storage row-level security.

The migrations create the private `teaching-originals` Storage bucket, admin
table, versioned document/revision tables, lifecycle constraints, and RLS
policies. Original document URLs are not public. The processing migration adds
private extracted text and passage records, guarded processing/review
transitions, and a public RPC that returns only passages from the active,
approved revision.

Administrators can upload PDF or DOCX files from `/admin`, start processing,
compare the extracted text with the original, and explicitly approve or reject
the latest revision. Approval activates that revision for public AI answers;
upload and extraction alone never publish it. Processing runs in the request
and is limited to 4 MiB originals, 300 PDF pages, 2 MiB extracted text, and
3,000 passages. Scanned PDFs requiring OCR are not supported. The deployment
platform must allow the document-processing route's 60-second maximum
execution time.

The public AI uses local manifest files in development by default. Set
`KNOWLEDGE_SOURCE=supabase` in a development environment to exercise the
published Supabase source path. Production always reads from the active,
approved Supabase passage RPC and fails closed if it is unavailable; it never
falls back to local knowledge files. Existing local sources remain available
for development and tests.

The `/admin` route requires a verified Supabase session for the single
`SUPABASE_ADMIN_USER_ID`. The `/api/admin/*` namespace is protected by the
Next.js Proxy and rejects cross-origin mutations. Future route handlers must
also wrap state-changing operations with
`createAdminApiHandler(handler, { authorize: authorizeCurrentAdministrator })`
as defense in depth. There is no public sign-up route.

## Development

```powershell
npm install
npm run dev
```

Run tests with `node --test`, lint with `npm run lint`, type-check with
`npx tsc --noEmit`, and build with `npm run build`.

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
