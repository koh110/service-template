-- IF NOT EXISTS は手で足している。Prisma の migration で作られた既存の table を引き継ぐため。
-- 既存の table に列が欠けていてもこの文は成功するので、適用後に src/migrate.ts が検出する。
CREATE TABLE IF NOT EXISTS "user" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp (3) DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) NOT NULL
);
