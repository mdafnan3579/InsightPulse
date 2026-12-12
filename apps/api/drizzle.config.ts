// WHY: tells drizzle-kit where the schema is and where to write SQL migrations.
// Run `npm run db:generate` after changing src/db/schema.ts.
import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
});
