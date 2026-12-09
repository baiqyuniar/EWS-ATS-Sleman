import { ForbiddenException, Injectable } from '@nestjs/common';
import { CaseSource, CaseStatus, Prisma, UserRole } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CurrentUserPayload } from '../auth/current-user.decorator';
import { decryptSensitive } from '../common/crypto.util';

interface CacheEntry<T> {
  expiresAt: number;
  value?: T;
  inflight?: Promise<T>;
}

@Injectable()
export class DashboardService {
  private cache = new Map<string, CacheEntry<any>>();

  constructor(private prisma: PrismaService) {}

  /**
   * Short-lived TTL + in-flight deduplication cache untuk agregasi berat dashboard
   * agar beberapa widget / user yang membuka dashboard bersamaan tidak membanjiri
   * connection pool PostgreSQL.
   */
  private async cached<T>(key: string, ttlMs: number, loader: () => Promise<T>): Promise<T> {
    const now = Date.now();
    const hit = this.cache.get(key);
    if (hit) {
      if (hit.value !== undefined && hit.expiresAt > now) return hit.value;
      if (hit.inflight) return hit.inflight;
    }
    const inflight = loader()
      .then((val) => {
        this.cache.set(key, { value: val, expiresAt: Date.now() + ttlMs });
        return val;
      })
      .catch((err) => {
        this.cache.delete(key);
        throw err;
      });
    this.cache.set(key, { expiresAt: now + ttlMs, inflight });
    return inflight;
  }

  async getDashboard(user: CurrentUserPayload) {
    switch (user.role) {
      case UserRole.SEKOLAH:
        return this.cached(`dash:sekolah:${user.schoolId ?? 'none'}`, 15_000, () =>
          this.sekolahDashboard(user.schoolId),
        );
      case UserRole.KAPANEWON:
        return this.cached(`dash:kapanewon:${user.wilayahId ?? 'none'}`, 15_000, () =>
          this.kapanewonDashboard(user.wilayahId),
        );
      case UserRole.OPD:
        return this.cached(`dash:opd:${user.opdId ?? 'none'}`, 15_000, () =>
          this.opdDashboard(user.opdId),
        );
      case UserRole.DINAS_PENDIDIKAN:
      case UserRole.ADMIN:
      default:
        return this.cached('dash:dinas', 15_000, () => this.dinasDashboard());
    }
  }

  // Dipakai komponen "ReportTable" di keempat dashboard — daftar kasus terbaru,
  // scoped otomatis sesuai role (sama seperti getDashboard).
  async getRecentCases(user: CurrentUserPayload, take = 6) {
    const caseWhere = await this.caseWhereForUser(user);
    const cases = await this.prisma.case.findMany({
      where: caseWhere,
      orderBy: { createdAt: 'desc' },
      take,
      include: {
        student: {
          select: {
            nama: true,
            nik: true,
            desaKelurahan: true,
            kecamatan: true,
            school: { select: { nama: true, kapanewon: true } },
          },
        },
      },
    });

    const statusLabel: Record<string, string> = {
      DRAFT: 'Draft',
      CASE_CREATED: 'Kasus Dibuat',
      VERIFIKASI_NIK: 'Verifikasi NIK',
      HOME_VISIT: 'Kunjungan Rumah',
      SELESAI_PENCEGAHAN: 'Selesai (Kembali Sekolah)',
      MENUNGGU_RUJUKAN: 'Menunggu Rujukan',
      DIRUJUK_OPD: 'Dirujuk ke OPD',
      INTERVENSI_BERJALAN: 'Intervensi Berjalan',
      VERIFIKASI_PENYELESAIAN: 'Verifikasi Penyelesaian',
      MONITORING: 'Monitoring',
      CLOSED_CASE: 'Tuntas',
    };
    const statusColor: Record<string, 'red' | 'yellow' | 'blue' | 'green' | 'slate'> = {
      DRAFT: 'slate',
      CASE_CREATED: 'yellow',
      VERIFIKASI_NIK: 'yellow',
      HOME_VISIT: 'blue',
      SELESAI_PENCEGAHAN: 'green',
      MENUNGGU_RUJUKAN: 'yellow',
      DIRUJUK_OPD: 'blue',
      INTERVENSI_BERJALAN: 'blue',
      VERIFIKASI_PENYELESAIAN: 'blue',
      MONITORING: 'blue',
      CLOSED_CASE: 'green',
    };
    const categoryLabel: Record<string, string> = {
      PELAPORAN_SEKOLAH: 'Pelaporan Sekolah',
      PENGADUAN_MASYARAKAT: 'Pengaduan Masyarakat',
    };

    return cases.map((c) => {
      const nik = decryptSensitive(c.student.nik) ?? '';
      const nikMasked = nik.length > 6 ? nik.slice(0, 6) + 'X'.repeat(nik.length - 6) : nik;
      const wilayah =
        c.student.desaKelurahan ??
        c.student.school?.kapanewon ??
        c.student.kecamatan ??
        c.student.school?.nama ??
        '-';
      return {
        id: c.id,
        nomorKasus: c.nomorKasus,
        studentName: c.student.nama,
        nikMasked,
        wilayah,
        category: categoryLabel[c.source] ?? c.source,
        status: statusLabel[c.status] ?? c.status,
        statusColor: statusColor[c.status] ?? 'slate',
      };
    });
  }

  // Dipakai komponen "DashboardChart" di keempat dashboard — jumlah kasus baru per
  // bulan (6 bulan terakhir), scoped otomatis sesuai role.
  async getMonthlyTrend(user: CurrentUserPayload, months = 6) {
    const caseWhere = await this.caseWhereForUser(user);
    const since = new Date();
    since.setMonth(since.getMonth() - (months - 1));
    since.setDate(1);
    since.setHours(0, 0, 0, 0);

    const cases = await this.prisma.case.findMany({
      where: { ...caseWhere, createdAt: { gte: since } },
      select: { createdAt: true, status: true },
    });

    const bulanLabel = [
      'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des',
    ];
    const buckets: { key: string; label: string; kasusBaru: number; kasusSelesai: number }[] = [];
    const cursor = new Date(since);
    for (let i = 0; i < months; i++) {
      const key = `${cursor.getFullYear()}-${cursor.getMonth()}`;
      buckets.push({ key, label: bulanLabel[cursor.getMonth()], kasusBaru: 0, kasusSelesai: 0 });
      cursor.setMonth(cursor.getMonth() + 1);
    }
    const bucketByKey = new Map(buckets.map((b) => [b.key, b]));

    for (const c of cases) {
      const key = `${c.createdAt.getFullYear()}-${c.createdAt.getMonth()}`;
      const bucket = bucketByKey.get(key);
      if (!bucket) continue;
      bucket.kasusBaru++;
      if (c.status === CaseStatus.CLOSED_CASE || c.status === CaseStatus.SELESAI_PENCEGAHAN) {
        bucket.kasusSelesai++;
      }
    }
    return buckets.map(({ label, kasusBaru, kasusSelesai }) => ({ label, kasusBaru, kasusSelesai }));
  }

  // Dipakai komponen "DashboardChart" (varian sekolah) — tren risiko per
  // minggu/bulan/tahun, dihitung langsung di PostgreSQL agar tidak menarik semua baris prediksi.
  async getSchoolRiskTrend(schoolId: number | null | undefined, period: 'week' | 'month' | 'year') {
    const now = new Date();
    let since: Date;
    let bucketCount: number;
    let bucketOf: (d: Date) => string;
    let labelOf: (bucketKey: string) => string;
    let truncUnit: 'day' | 'month' | 'year';

    if (period === 'week') {
      bucketCount = 7;
      since = new Date(now);
      since.setDate(since.getDate() - 6);
      since.setHours(0, 0, 0, 0);
      const hariLabel = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
      bucketOf = (d) => d.toISOString().slice(0, 10);
      labelOf = (key) => hariLabel[new Date(key).getDay()];
      truncUnit = 'day';
    } else if (period === 'year') {
      bucketCount = 5;
      since = new Date(now.getFullYear() - 4, 0, 1);
      bucketOf = (d) => String(d.getFullYear());
      labelOf = (key) => key;
      truncUnit = 'year';
    } else {
      bucketCount = 6;
      since = new Date(now.getFullYear(), now.getMonth() - 5, 1);
      const bulanLabel = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
      bucketOf = (d) => `${d.getFullYear()}-${d.getMonth()}`;
      labelOf = (key) => bulanLabel[Number(key.split('-')[1])];
      truncUnit = 'month';
    }

    const schoolFilter = schoolId ? Prisma.sql`AND s."schoolId" = ${schoolId}` : Prisma.empty;
    const rows = await this.prisma.$queryRaw<
      { bucket_ts: Date; tinggi: number; sedang: number }[]
    >`
      SELECT
        DATE_TRUNC(${truncUnit}, p."createdAt") AS bucket_ts,
        COUNT(*) FILTER (WHERE p."riskCategory" = 'TINGGI')::int AS tinggi,
        COUNT(*) FILTER (WHERE p."riskCategory" = 'SEDANG')::int AS sedang
      FROM "predictions" p
      JOIN "students" s ON s."id" = p."studentId"
      WHERE p."createdAt" >= ${since} ${schoolFilter}
      GROUP BY 1
    `;

    const buckets: { key: string; tinggi: number; sedang: number }[] = [];
    const cursor = new Date(since);
    for (let i = 0; i < bucketCount; i++) {
      buckets.push({ key: bucketOf(cursor), tinggi: 0, sedang: 0 });
      if (period === 'week') cursor.setDate(cursor.getDate() + 1);
      else if (period === 'year') cursor.setFullYear(cursor.getFullYear() + 1);
      else cursor.setMonth(cursor.getMonth() + 1);
    }
    const bucketByKey = new Map(buckets.map((b) => [b.key, b]));

    for (const r of rows) {
      const key = bucketOf(new Date(r.bucket_ts));
      const bucket = bucketByKey.get(key);
      if (!bucket) continue;
      bucket.tinggi += r.tinggi;
      bucket.sedang += r.sedang;
    }

    return buckets.map((b) => ({ name: labelOf(b.key), tinggi: b.tinggi, sedang: b.sedang }));
  }

  // Dipakai komponen "VillageHeatmap" (peta risiko per kapanewon).
  // Dioptimasi dari 34 query terpisah menjadi 1 query SQL agregasi tunggal + cache 20 detik.
  async getKapanewonHeatmap(mode: 'residence' | 'school' = 'residence') {
    return this.cached(`heatmap:${mode}`, 20_000, async () => {
      if (mode === 'school') {
        return this.prisma.$queryRaw<
          { name: string; totalStudents: number; highRisk: number }[]
        >`
          WITH latest_pred AS (
            SELECT DISTINCT ON (p."studentId") p."studentId", p."riskCategory"
            FROM "predictions" p
            ORDER BY p."studentId", p."createdAt" DESC
          ),
          agg AS (
            SELECT
              LOWER(TRIM(sch."kapanewon")) AS kap_key,
              COUNT(s."id")::int AS total_students,
              COUNT(s."id") FILTER (WHERE lp."riskCategory" = 'TINGGI')::int AS high_risk
            FROM "schools" sch
            JOIN "students" s ON s."schoolId" = sch."id" AND s."status" = 'AKTIF'
            LEFT JOIN latest_pred lp ON lp."studentId" = s."id"
            WHERE sch."kapanewon" IS NOT NULL
            GROUP BY LOWER(TRIM(sch."kapanewon"))
          )
          SELECT
            w."kapanewon" AS name,
            COALESCE(a.total_students, 0)::int AS "totalStudents",
            COALESCE(a.high_risk, 0)::int AS "highRisk"
          FROM (SELECT DISTINCT "kapanewon" FROM "wilayah") w
          LEFT JOIN agg a ON a.kap_key = LOWER(TRIM(w."kapanewon"))
          ORDER BY w."kapanewon" ASC
        `;
      }

      return this.prisma.$queryRaw<
        { name: string; totalStudents: number; highRisk: number }[]
      >`
        WITH latest_pred AS (
          SELECT DISTINCT ON (p."studentId") p."studentId", p."riskCategory"
          FROM "predictions" p
          ORDER BY p."studentId", p."createdAt" DESC
        ),
        agg AS (
          SELECT
            LOWER(TRIM(s."kecamatan")) AS kap_key,
            COUNT(*)::int AS total_students,
            COUNT(*) FILTER (WHERE lp."riskCategory" = 'TINGGI')::int AS high_risk
          FROM "students" s
          LEFT JOIN latest_pred lp ON lp."studentId" = s."id"
          WHERE s."status" = 'AKTIF' AND s."kecamatan" IS NOT NULL
          GROUP BY LOWER(TRIM(s."kecamatan"))
        )
        SELECT
          w."kapanewon" AS name,
          COALESCE(a.total_students, 0)::int AS "totalStudents",
          COALESCE(a.high_risk, 0)::int AS "highRisk"
        FROM (SELECT DISTINCT "kapanewon" FROM "wilayah") w
        LEFT JOIN agg a ON a.kap_key = LOWER(TRIM(w."kapanewon"))
        ORDER BY w."kapanewon" ASC
      `;
    });
  }

  // Dipakai komponen "ReportTable" di Dashboard Sekolah — siswa dengan risiko
  // tertinggi (dari prediksi ML terbaru), diurutkan & di-LIMIT langsung di PostgreSQL.
  async getTopRiskStudents(schoolId?: number | null, take = 6) {
    const schoolFilter = schoolId ? Prisma.sql`AND s."schoolId" = ${schoolId}` : Prisma.empty;
    const top = await this.prisma.$queryRaw<
      {
        studentId: number;
        probabilitas: number;
        riskCategory: string;
        alasanRisiko: string[] | null;
        nama: string;
        nisn: string | null;
        kelas: string | null;
      }[]
    >`
      WITH latest AS (
        SELECT DISTINCT ON (p."studentId")
          p."studentId",
          p."probabilitas",
          p."riskCategory"::text AS "riskCategory",
          p."alasanRisiko",
          s."nama",
          s."nisn",
          s."kelas"
        FROM "predictions" p
        JOIN "students" s ON s."id" = p."studentId"
        WHERE s."status" = 'AKTIF' ${schoolFilter}
        ORDER BY p."studentId", p."createdAt" DESC
      )
      SELECT *
      FROM latest
      ORDER BY "probabilitas" DESC
      LIMIT ${take}
    `;

    if (!top.length) return [];

    const studentIds = top.map((p) => p.studentId);
    const openCases = await this.prisma.case.findMany({
      where: { studentId: { in: studentIds } },
      orderBy: { createdAt: 'desc' },
      distinct: ['studentId'],
      select: { studentId: true, status: true },
    });
    const caseByStudent = new Map(openCases.map((c) => [c.studentId, c.status]));

    const statusLabel: Record<string, string> = {
      CLOSED_CASE: 'Selesai',
      SELESAI_PENCEGAHAN: 'Selesai',
      MONITORING: 'Dalam Pendampingan',
      INTERVENSI_BERJALAN: 'Dalam Pendampingan',
      HOME_VISIT: 'Dalam Pendampingan',
    };

    return top.map((p) => {
      const caseStatus = caseByStudent.get(p.studentId);
      const status = caseStatus ? statusLabel[caseStatus] ?? 'Dalam Pendampingan' : 'Belum Ditindak';
      return {
        studentId: p.studentId,
        name: p.nama,
        nisn: p.nisn,
        kelas: p.kelas ?? '-',
        risiko: Math.round(p.probabilitas),
        riskCategory: p.riskCategory,
        factor: p.alasanRisiko?.[0] ?? '-',
        status,
      };
    });
  }

  private async caseWhereForUser(user: CurrentUserPayload): Promise<Prisma.CaseWhereInput> {
    switch (user.role) {
      case UserRole.SEKOLAH:
        return user.schoolId ? { student: { schoolId: user.schoolId } } : {};
      case UserRole.KAPANEWON: {
        if (!user.wilayahId) return { id: -1 };
        const wilayah = await this.prisma.wilayah.findUnique({ where: { id: user.wilayahId } });
        if (!wilayah) return { id: -1 };
        const schools = await this.prisma.school.findMany({
          where: { kapanewon: wilayah.kapanewon },
          select: { id: true },
        });
        return { student: { schoolId: { in: schools.map((s) => s.id) } } };
      }
      case UserRole.OPD:
        return user.opdId ? { referrals: { some: { opdId: user.opdId } } } : { id: -1 };
      case UserRole.DINAS_PENDIDIKAN:
      case UserRole.ADMIN:
      default:
        return {};
    }
  }

  /**
   * Agregasi risiko prediksi ML terbaru langsung di PostgreSQL (mengembalikan maks 3 baris,
   * bukan menarik ratusan ribu baris prediksi ke memori Node.js).
   */
  private async latestRiskCountsSql(studentCondition: Prisma.Sql) {
    const rows = await this.prisma.$queryRaw<{ cat: string; cnt: number }[]>`
      SELECT lp."riskCategory"::text AS cat, COUNT(*)::int AS cnt
      FROM (
        SELECT DISTINCT ON (p."studentId") p."studentId", p."riskCategory"
        FROM "predictions" p
        JOIN "students" s ON s."id" = p."studentId"
        WHERE ${studentCondition}
        ORDER BY p."studentId", p."createdAt" DESC
      ) lp
      GROUP BY lp."riskCategory"
    `;
    const counts = { RENDAH: 0, SEDANG: 0, TINGGI: 0 };
    let total = 0;
    for (const r of rows) {
      if (r.cat in counts) counts[r.cat as keyof typeof counts] = r.cnt;
      total += r.cnt;
    }
    return { rendah: counts.RENDAH, sedang: counts.SEDANG, tinggi: counts.TINGGI, total };
  }

  // SRS Package 7 — Sekolah
  private async sekolahDashboard(schoolId?: number | null) {
    const studentCond = schoolId
      ? Prisma.sql`s."schoolId" = ${schoolId} AND s."status" = 'AKTIF'`
      : Prisma.sql`s."status" = 'AKTIF'`;
    const predStudentCond = schoolId ? Prisma.sql`s."schoolId" = ${schoolId}` : Prisma.sql`TRUE`;
    const caseStudentCond = schoolId ? Prisma.sql`WHERE s."schoolId" = ${schoolId}` : Prisma.empty;

    const [countsRow, riskStats] = await Promise.all([
      this.prisma.$queryRaw<
        {
          jumlah_prediksi: number;
          total_siswa: number;
          jumlah_pelaporan: number;
          jumlah_home_visit: number;
          jumlah_selesai: number;
          sedang_dipantau: number;
          intervensi_berjalan: number;
          case_terverifikasi: number;
          case_dengan_hv: number;
        }[]
      >`
        SELECT
          (SELECT COUNT(*)::int FROM "predictions" p JOIN "students" s ON s."id" = p."studentId" WHERE ${predStudentCond}) AS jumlah_prediksi,
          (SELECT COUNT(*)::int FROM "students" s WHERE ${studentCond}) AS total_siswa,
          COUNT(c."id") FILTER (WHERE c."source" = 'PELAPORAN_SEKOLAH')::int AS jumlah_pelaporan,
          (SELECT COUNT(*)::int FROM "home_visits" hv JOIN "cases" c2 ON c2."id" = hv."caseId" JOIN "students" s ON s."id" = c2."studentId" ${caseStudentCond}) AS jumlah_home_visit,
          COUNT(c."id") FILTER (WHERE c."status" = 'SELESAI_PENCEGAHAN')::int AS jumlah_selesai,
          COUNT(c."id") FILTER (WHERE c."status" = 'MONITORING')::int AS sedang_dipantau,
          COUNT(c."id") FILTER (WHERE c."status" = 'INTERVENSI_BERJALAN')::int AS intervensi_berjalan,
          COUNT(c."id") FILTER (
            WHERE c."source" = 'PELAPORAN_SEKOLAH'
              AND EXISTS (SELECT 1 FROM "case_reports" cr WHERE cr."caseId" = c."id" AND cr."nikVerified" = TRUE)
          )::int AS case_terverifikasi,
          COUNT(c."id") FILTER (
            WHERE EXISTS (SELECT 1 FROM "home_visits" hv WHERE hv."caseId" = c."id")
          )::int AS case_dengan_hv
        FROM "cases" c
        JOIN "students" s ON s."id" = c."studentId"
        ${caseStudentCond}
      `,
      this.latestRiskCountsSql(studentCond),
    ]);

    const m = countsRow[0];
    const totalCaseSekolah = m.jumlah_pelaporan;
    const intervensiSelesai = m.jumlah_selesai;
    const pct = (n: number, total: number) => (total > 0 ? Math.round((n / total) * 100) : 0);

    return {
      role: 'SEKOLAH',
      jumlahPrediksi: m.jumlah_prediksi,
      jumlahPelaporan: m.jumlah_pelaporan,
      jumlahHomeVisit: m.jumlah_home_visit,
      jumlahSelesai: m.jumlah_selesai,
      totalSiswa: m.total_siswa,
      risikoTinggi: riskStats.tinggi,
      sedangDipantau: m.sedang_dipantau,
      intervensiSelesai,
      intervensiBerjalan: m.intervensi_berjalan,
      progress: [
        { label: 'Verifikasi Kasus', value: pct(m.case_terverifikasi, totalCaseSekolah) },
        { label: 'Home Visit', value: pct(m.case_dengan_hv, totalCaseSekolah) },
        { label: 'Intervensi Berjalan', value: pct(m.intervensi_berjalan, totalCaseSekolah) },
        { label: 'Kasus Selesai', value: pct(intervensiSelesai, totalCaseSekolah) },
      ],
    };
  }

  // Kapanewon
  private async kapanewonDashboard(wilayahId?: number | null) {
    const wilayah = wilayahId ? await this.prisma.wilayah.findUnique({ where: { id: wilayahId } }) : null;
    const kapanewon = wilayah?.kapanewon;
    const schools = kapanewon
      ? await this.prisma.school.findMany({ where: { kapanewon }, select: { id: true } })
      : [];
    const schoolIds = schools.map((s) => s.id);

    const studentCond = kapanewon
      ? schoolIds.length
        ? Prisma.sql`s."schoolId" IN (${Prisma.join(schoolIds)}) AND s."status" = 'AKTIF'`
        : Prisma.sql`FALSE`
      : Prisma.sql`TRUE`;
    const caseWhereSql = kapanewon
      ? schoolIds.length
        ? Prisma.sql`WHERE s."schoolId" IN (${Prisma.join(schoolIds)})`
        : Prisma.sql`WHERE FALSE`
      : Prisma.empty;

    const [countsRow, riwayat, riskStats] = await Promise.all([
      this.prisma.$queryRaw<
        {
          pengaduan_baru: number;
          menunggu_verifikasi: number;
          menunggu_rujukan: number;
          total_case: number;
          kunjungan_aktif: number;
          case_terverifikasi: number;
          case_dengan_rujukan: number;
          case_selesai: number;
          case_menunggu: number;
        }[]
      >`
        SELECT
          COUNT(c."id") FILTER (WHERE c."source" = 'PENGADUAN_MASYARAKAT' AND c."status" = 'CASE_CREATED')::int AS pengaduan_baru,
          COUNT(c."id") FILTER (WHERE c."status" = 'VERIFIKASI_NIK')::int AS menunggu_verifikasi,
          COUNT(c."id") FILTER (WHERE c."status" = 'MENUNGGU_RUJUKAN')::int AS menunggu_rujukan,
          COUNT(c."id")::int AS total_case,
          COUNT(c."id") FILTER (WHERE c."status" = 'HOME_VISIT')::int AS kunjungan_aktif,
          COUNT(c."id") FILTER (
            WHERE EXISTS (SELECT 1 FROM "case_reports" cr WHERE cr."caseId" = c."id" AND cr."nikVerified" = TRUE)
          )::int AS case_terverifikasi,
          COUNT(c."id") FILTER (
            WHERE EXISTS (SELECT 1 FROM "referrals" r WHERE r."caseId" = c."id")
          )::int AS case_dengan_rujukan,
          COUNT(c."id") FILTER (WHERE c."status" = 'CLOSED_CASE')::int AS case_selesai,
          COUNT(c."id") FILTER (WHERE c."status" IN ('CASE_CREATED', 'VERIFIKASI_NIK'))::int AS case_menunggu
        FROM "cases" c
        JOIN "students" s ON s."id" = c."studentId"
        ${caseWhereSql}
      `,
      this.prisma.referral.count({
        where: kapanewon ? { case: { student: { schoolId: { in: schoolIds } } } } : {},
      }),
      this.latestRiskCountsSql(studentCond),
    ]);

    const m = countsRow[0];
    const pct = (n: number, total: number) => (total > 0 ? Math.round((n / total) * 100) : 0);

    return {
      role: 'KAPANEWON',
      kapanewon: kapanewon ?? null,
      pengaduanBaru: m.pengaduan_baru,
      menungguVerifikasi: m.menunggu_verifikasi,
      menungguRujukan: m.menunggu_rujukan,
      riwayat,
      totalSiswaAps: m.total_case,
      kasusBerisikoTinggi: riskStats.tinggi,
      kunjunganRumahAktif: m.kunjungan_aktif,
      progress: [
        { label: 'Verifikasi Kasus', value: pct(m.case_terverifikasi, m.total_case) },
        { label: 'Dirujuk ke OPD', value: pct(m.case_dengan_rujukan, m.total_case) },
      ],
      status: {
        completed: m.case_selesai,
        completedLocation: kapanewon ? `Kapanewon ${kapanewon}` : '-',
        pending: m.case_menunggu,
        pendingText: 'Perlu verifikasi segera',
      },
    };
  }

  // OPD
  private async opdDashboard(opdId?: number | null) {
    if (!opdId) {
      return {
        role: 'OPD',
        kasusBaru: 0,
        intervensiAktif: 0,
        intervensiSelesai: 0,
        totalSiswaAps: 0,
        kasusBerisikoTinggi: 0,
        intervensiBerjalan: 0,
        progress: [
          { label: 'Rujukan Diterima', value: 0 },
          { label: 'Intervensi Selesai', value: 0 },
        ],
        status: { completed: 0, completedLocation: '-', pending: 0, pendingText: 'Perlu verifikasi segera' },
      };
    }

    const [aggRows, referralStudentIds] = await Promise.all([
      this.prisma.$queryRaw<
        {
          kasus_baru: number;
          intervensi_aktif: number;
          intervensi_selesai: number;
          total_rujukan: number;
          rujukan_diterima: number;
        }[]
      >`
        SELECT
          COUNT(*) FILTER (WHERE "status" = 'MENUNGGU')::int AS kasus_baru,
          COUNT(*) FILTER (WHERE "status" = 'INTERVENSI_BERJALAN')::int AS intervensi_aktif,
          COUNT(*) FILTER (WHERE "status" = 'SELESAI_DISETUJUI')::int AS intervensi_selesai,
          COUNT(*)::int AS total_rujukan,
          COUNT(*) FILTER (WHERE "status" IN ('DITERIMA', 'INTERVENSI_BERJALAN', 'SELESAI_DIAJUKAN', 'SELESAI_DISETUJUI'))::int AS rujukan_diterima
        FROM "referrals"
        WHERE "opdId" = ${opdId}
      `,
      this.prisma.referral.findMany({
        where: { opdId },
        select: { studentId: true, case: { select: { studentId: true } } },
      }),
    ]);

    const m = aggRows[0];
    const studentIds = Array.from(
      new Set(referralStudentIds.map((r) => r.studentId ?? r.case?.studentId).filter((x): x is number => !!x)),
    );
    const riskStats = studentIds.length
      ? await this.latestRiskCountsSql(Prisma.sql`s."id" IN (${Prisma.join(studentIds)})`)
      : { rendah: 0, sedang: 0, tinggi: 0, total: 0 };
    const pct = (n: number, total: number) => (total > 0 ? Math.round((n / total) * 100) : 0);

    return {
      role: 'OPD',
      kasusBaru: m.kasus_baru,
      intervensiAktif: m.intervensi_aktif,
      intervensiSelesai: m.intervensi_selesai,
      totalSiswaAps: m.total_rujukan,
      kasusBerisikoTinggi: riskStats.tinggi,
      intervensiBerjalan: m.intervensi_aktif,
      progress: [
        { label: 'Rujukan Diterima', value: pct(m.rujukan_diterima, m.total_rujukan) },
        { label: 'Intervensi Selesai', value: pct(m.intervensi_selesai, m.total_rujukan) },
      ],
      status: {
        completed: m.intervensi_selesai,
        completedLocation: 'Seluruh wilayah tugas',
        pending: m.kasus_baru,
        pendingText: 'Rujukan baru menunggu diterima',
      },
    };
  }

  // Dinas / Admin: dari 12 query menjadi 3 query ringan paralel.
  private async dinasDashboard() {
    const [countsRow, byStatus, riskStats] = await Promise.all([
      this.prisma.$queryRaw<
        {
          semua_case: number;
          kasus_pencegahan: number;
          kasus_penanganan: number;
          closed: number;
          monitoring: number;
          kunjungan_aktif: number;
          case_terverifikasi: number;
          case_dengan_rujukan: number;
          case_menunggu: number;
        }[]
      >`
        SELECT
          COUNT(*)::int AS semua_case,
          COUNT(*) FILTER (WHERE c."source" = 'PELAPORAN_SEKOLAH')::int AS kasus_pencegahan,
          COUNT(*) FILTER (WHERE c."source" = 'PENGADUAN_MASYARAKAT')::int AS kasus_penanganan,
          COUNT(*) FILTER (WHERE c."status" = 'CLOSED_CASE')::int AS closed,
          COUNT(*) FILTER (WHERE c."status" = 'MONITORING')::int AS monitoring,
          COUNT(*) FILTER (WHERE c."status" = 'HOME_VISIT')::int AS kunjungan_aktif,
          COUNT(*) FILTER (
            WHERE EXISTS (SELECT 1 FROM "case_reports" cr WHERE cr."caseId" = c."id" AND cr."nikVerified" = TRUE)
          )::int AS case_terverifikasi,
          COUNT(*) FILTER (
            WHERE EXISTS (SELECT 1 FROM "referrals" r WHERE r."caseId" = c."id")
          )::int AS case_dengan_rujukan,
          COUNT(*) FILTER (WHERE c."status" IN ('CASE_CREATED', 'VERIFIKASI_NIK'))::int AS case_menunggu
        FROM "cases" c
      `,
      this.prisma.case.groupBy({ by: ['status'], _count: true }),
      this.latestRiskCountsSql(Prisma.sql`s."status" = 'AKTIF'`),
    ]);

    const m = countsRow[0];
    const pct = (n: number, total: number) => (total > 0 ? Math.round((n / total) * 100) : 0);

    return {
      role: 'DINAS_PENDIDIKAN',
      semuaCase: m.semua_case,
      kasusPencegahan: m.kasus_pencegahan,
      kasusPenanganan: m.kasus_penanganan,
      closed: m.closed,
      monitoring: m.monitoring,
      byStatus,
      totalSiswaAps: m.semua_case,
      kasusBerisikoTinggi: riskStats.tinggi,
      kunjunganRumahAktif: m.kunjungan_aktif,
      progress: [
        { label: 'Verifikasi Kasus', value: pct(m.case_terverifikasi, m.semua_case) },
        { label: 'Dirujuk ke OPD', value: pct(m.case_dengan_rujukan, m.semua_case) },
      ],
      status: {
        completed: m.closed,
        completedLocation: 'Kabupaten Sleman',
        pending: m.case_menunggu,
        pendingText: 'Perlu verifikasi segera',
      },
    };
  }

  private getMasterLookups() {
    return this.cached('master:lookups', 60_000, () =>
      Promise.all([
        this.prisma.agama.findMany(),
        this.prisma.jenisTinggal.findMany(),
        this.prisma.alatTransportasi.findMany(),
        this.prisma.kebutuhanKhusus.findMany(),
        this.prisma.pekerjaanOrtu.findMany(),
        this.prisma.penghasilanOrtu.findMany(),
        this.prisma.pendidikanOrtu.findMany(),
      ]),
    );
  }

  // ANALISIS OTOMATIS (mastering data) — dioptimasi dengan batch terkontrol & SQL latestRiskCounts
  // agar tidak memicu connection pool timeout saat dijalankan pada ratusan ribu siswa.
  private async studentAnalytics(studentWhere: any, studentSqlCond: Prisma.Sql) {
    const [
      totalSiswa,
      penerimaKps,
      penerimaKip,
      layakPip,
      riskStats,
      masters,
    ] = await Promise.all([
      this.prisma.student.count({ where: studentWhere }),
      this.prisma.student.count({ where: { ...studentWhere, penerimaKps: true } }),
      this.prisma.student.count({ where: { ...studentWhere, penerimaKip: true } }),
      this.prisma.student.count({ where: { ...studentWhere, layakPip: true } }),
      this.latestRiskCountsSql(studentSqlCond),
      this.getMasterLookups(),
    ]);

    const [
      byGender,
      byAgama,
      byJenisTinggal,
      byAlatTransportasi,
      byKebutuhanKhusus,
      byPekerjaanAyah,
    ] = await Promise.all([
      this.prisma.student.groupBy({ by: ['jenisKelamin'], where: studentWhere, _count: true }),
      this.prisma.student.groupBy({ by: ['agamaId'], where: studentWhere, _count: true }),
      this.prisma.student.groupBy({ by: ['jenisTinggalId'], where: studentWhere, _count: true }),
      this.prisma.student.groupBy({ by: ['alatTransportasiId'], where: studentWhere, _count: true }),
      this.prisma.student.groupBy({ by: ['kebutuhanKhususId'], where: studentWhere, _count: true }),
      this.prisma.student.groupBy({ by: ['pekerjaanAyahId'], where: studentWhere, _count: true }),
    ]);

    const [
      byPekerjaanIbu,
      byPenghasilanAyah,
      byPenghasilanIbu,
      byPendidikanAyah,
      byPendidikanIbu,
    ] = await Promise.all([
      this.prisma.student.groupBy({ by: ['pekerjaanIbuId'], where: studentWhere, _count: true }),
      this.prisma.student.groupBy({ by: ['penghasilanAyahId'], where: studentWhere, _count: true }),
      this.prisma.student.groupBy({ by: ['penghasilanIbuId'], where: studentWhere, _count: true }),
      this.prisma.student.groupBy({ by: ['pendidikanAyahId'], where: studentWhere, _count: true }),
      this.prisma.student.groupBy({ by: ['pendidikanIbuId'], where: studentWhere, _count: true }),
    ]);

    const [agamaList, jenisTinggalList, alatList, kebutuhanList, pekerjaanList, penghasilanList, pendidikanList] =
      masters;
    const nameOf = (list: { id: number; nama: string }[], id: number | null) =>
      id === null ? 'Tidak diketahui' : list.find((x) => x.id === id)?.nama ?? 'Tidak diketahui';

    const labelize = (rows: { _count: number; [k: string]: any }[], key: string, list: any[]) =>
      rows
        .map((r) => ({ label: nameOf(list, r[key]), jumlah: r._count }))
        .sort((a, b) => b.jumlah - a.jumlah);

    return {
      totalSiswa,
      sebaranJenisKelamin: byGender.map((r) => ({ label: r.jenisKelamin ?? 'Tidak diketahui', jumlah: r._count })),
      sebaranRisiko: {
        rendah: riskStats.rendah,
        sedang: riskStats.sedang,
        tinggi: riskStats.tinggi,
        belumDiprediksi: Math.max(0, totalSiswa - riskStats.total),
      },
      sebaranAgama: labelize(byAgama, 'agamaId', agamaList),
      sebaranJenisTinggal: labelize(byJenisTinggal, 'jenisTinggalId', jenisTinggalList),
      sebaranAlatTransportasi: labelize(byAlatTransportasi, 'alatTransportasiId', alatList),
      sebaranKebutuhanKhusus: labelize(byKebutuhanKhusus, 'kebutuhanKhususId', kebutuhanList).filter(
        (x) => x.label !== 'Tidak ada',
      ),
      sebaranPekerjaanAyah: labelize(byPekerjaanAyah, 'pekerjaanAyahId', pekerjaanList),
      sebaranPekerjaanIbu: labelize(byPekerjaanIbu, 'pekerjaanIbuId', pekerjaanList),
      sebaranPenghasilanAyah: labelize(byPenghasilanAyah, 'penghasilanAyahId', penghasilanList),
      sebaranPenghasilanIbu: labelize(byPenghasilanIbu, 'penghasilanIbuId', penghasilanList),
      sebaranPendidikanAyah: labelize(byPendidikanAyah, 'pendidikanAyahId', pendidikanList),
      sebaranPendidikanIbu: labelize(byPendidikanIbu, 'pendidikanIbuId', pendidikanList),
      bantuanSosial: { penerimaKps, penerimaKip, layakPip },
    };
  }

  async assertKapanewonAccess(wilayahId: number | null | undefined, kapanewon: string) {
    if (!wilayahId) throw new ForbiddenException('Akun kapanewon tidak terhubung ke wilayah manapun');
    const wilayah = await this.prisma.wilayah.findUnique({ where: { id: wilayahId } });
    if (!wilayah || wilayah.kapanewon !== kapanewon) {
      throw new ForbiddenException('Tidak berwenang mengakses dashboard kapanewon lain');
    }
  }

  // Analisis untuk satu sekolah (Dashboard Sekolah)
  async schoolAnalytics(schoolId: number) {
    return this.cached(`analytics:school:${schoolId}`, 20_000, async () => {
      const school = await this.prisma.school.findUnique({ where: { id: schoolId } });
      if (!school) return null;
      const analytics = await this.studentAnalytics(
        { schoolId, status: 'AKTIF' },
        Prisma.sql`s."schoolId" = ${schoolId} AND s."status" = 'AKTIF'`,
      );
      return {
        school: { id: school.id, nama: school.nama, npsn: school.npsn, kapanewon: school.kapanewon },
        ...analytics,
      };
    });
  }

  // Analisis gabungan seluruh sekolah dalam satu kapanewon (Dashboard Kapanewon)
  async kapanewonAnalytics(kapanewon: string) {
    return this.cached(`analytics:kapanewon:${kapanewon}`, 20_000, async () => {
      const schools = await this.prisma.school.findMany({
        where: { kapanewon },
        select: { id: true, nama: true },
      });
      const schoolIds = schools.map((s) => s.id);
      const studentWhere = { schoolId: { in: schoolIds }, status: 'AKTIF' as const };
      const sqlCond = schoolIds.length
        ? Prisma.sql`s."schoolId" IN (${Prisma.join(schoolIds)}) AND s."status" = 'AKTIF'`
        : Prisma.sql`FALSE`;

      const [analytics, countsBySchool] = await Promise.all([
        this.studentAnalytics(studentWhere, sqlCond),
        schoolIds.length
          ? this.prisma.student.groupBy({
              by: ['schoolId'],
              where: studentWhere,
              _count: true,
            })
          : Promise.resolve([]),
      ]);

      const countMap = new Map<number | null, number>(
        countsBySchool.map(
          (r: { schoolId: number | null; _count: number }) =>
            [r.schoolId, r._count] as const,
        ),
      );
      const perSekolah = schools.map((s) => ({
        schoolId: s.id,
        nama: s.nama,
        jumlahSiswa: countMap.get(s.id) ?? 0,
      }));
      return { kapanewon, jumlahSekolah: schools.length, perSekolah, ...analytics };
    });
  }
}
