ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "repositories" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
UPDATE "projects"
SET "repositories" = jsonb_build_array(
  jsonb_build_object(
    'repoFullName', "repo_full_name",
    'defaultBranch', COALESCE(NULLIF("default_branch", ''), 'main')
  )
)
WHERE "repo_full_name" IS NOT NULL
  AND "repo_full_name" <> ''
  AND jsonb_array_length("repositories") = 0;
