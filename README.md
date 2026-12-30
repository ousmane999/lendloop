# LendLoop

Neighborhood tool lending board with automated notifications and reminders (Next.js 16, Clerk, Convex, n8n).

## Quick Start (Development)

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env.local` and fill in your Clerk and Convex values.
3. Start the Convex dev sync in one terminal:
   ```bash
   npx convex dev
   ```
4. Set the Clerk JWT issuer domain in your Convex deployment:
   ```bash
   npx convex env set CLERK_JWT_ISSUER_DOMAIN https://<your-clerk-domain>.clerk.accounts.dev
   ```
5. Start the Next.js development server:
   ```bash
   npm run dev
   ```

## Quality Checks

```bash
npm run format:check
npm run lint
npm run typecheck
npm run test
npm run build
```
