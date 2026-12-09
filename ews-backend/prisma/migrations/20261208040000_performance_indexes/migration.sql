-- Performance indexes for large student & prediction datasets (~130k+ rows)

-- Schools lookup by kapanewon
CREATE INDEX IF NOT EXISTS "schools_kapanewon_idx" ON "schools"("kapanewon");

-- Students pagination, filtering, role-scoping, and heatmap aggregation
CREATE INDEX IF NOT EXISTS "students_status_nama_idx" ON "students"("status", "nama");
CREATE INDEX IF NOT EXISTS "students_schoolId_status_nama_idx" ON "students"("schoolId", "status", "nama");
CREATE INDEX IF NOT EXISTS "students_kecamatan_status_idx" ON "students"("kecamatan", "status");

-- Predictions latest-per-student (DISTINCT ON / lateral top-1) & risk filtering
CREATE INDEX IF NOT EXISTS "predictions_studentId_createdAt_idx" ON "predictions"("studentId", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS "predictions_riskCategory_createdAt_idx" ON "predictions"("riskCategory", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS "predictions_createdAt_idx" ON "predictions"("createdAt" DESC);

-- Cases list sorting & dashboard aggregations
CREATE INDEX IF NOT EXISTS "cases_createdAt_idx" ON "cases"("createdAt" DESC);
CREATE INDEX IF NOT EXISTS "cases_source_status_idx" ON "cases"("source", "status");

-- Referrals OPD scoping & DO student latest referral lookup
CREATE INDEX IF NOT EXISTS "referrals_opdId_status_idx" ON "referrals"("opdId", "status");
CREATE INDEX IF NOT EXISTS "referrals_studentId_origin_createdAt_idx" ON "referrals"("studentId", "origin", "createdAt" DESC);

-- Optional pg_trgm GIN indexes for fast case-insensitive ILIKE '%search%' on 130k+ rows.
-- Guarded in DO block so `prisma migrate deploy` still succeeds if DB user lacks superuser privilege for CREATE EXTENSION.
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_trgm;
  CREATE INDEX IF NOT EXISTS "students_nama_trgm_idx" ON "students" USING GIN ("nama" gin_trgm_ops);
  CREATE INDEX IF NOT EXISTS "students_nisn_trgm_idx" ON "students" USING GIN ("nisn" gin_trgm_ops);
  CREATE INDEX IF NOT EXISTS "cases_nomorKasus_trgm_idx" ON "cases" USING GIN ("nomorKasus" gin_trgm_ops);
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Skipping pg_trgm indexes (insufficient privilege or unavailable): %', SQLERRM;
END $$;
