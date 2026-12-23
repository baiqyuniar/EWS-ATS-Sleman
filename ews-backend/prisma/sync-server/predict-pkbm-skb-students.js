/**
 * Prediksi risiko putus sekolah untuk siswa aktif dari PKBM & SKB yang belum
 * memiliki hasil prediksi (atau semua siswa aktif PKBM & SKB dengan flag --force).
 *
 * Jalankan dari direktori ews-backend di server:
 *   node prisma/sync-server/predict-pkbm-skb-students.js
 *   node prisma/sync-server/predict-pkbm-skb-students.js --force
 */
require("dotenv").config();
const { PrismaClient } = require("@prisma/client");

const prisma = new PrismaClient();
const ML_SERVICE_URL = process.env.ML_SERVICE_URL || "";
const DATASET_BATCH = "pkbm-skb-sync";

function fallbackScore(features) {
  let points = 0;
  if (features.num !== undefined && features.num !== null) {
    if (features.num < 40) points += 30;
    else if (features.num < 60) points += 15;
  }
  if (features.kodePendidikanAyah !== null && features.kodePendidikanAyah !== undefined && features.kodePendidikanAyah <= 2) {
    points += 15;
  }
  if (features.kodePendidikanIbu !== null && features.kodePendidikanIbu !== undefined && features.kodePendidikanIbu <= 2) {
    points += 15;
  }
  if (features.kodePenghasilanAyah !== null && features.kodePenghasilanAyah !== undefined && features.kodePenghasilanAyah <= 1) {
    points += 20;
  }
  if (features.kodePenghasilanIbu !== null && features.kodePenghasilanIbu !== undefined && features.kodePenghasilanIbu <= 1) {
    points += 10;
  }
  const probabilitas = Math.min(100, points);
  let riskCategory = "RENDAH";
  if (probabilitas >= 60) riskCategory = "TINGGI";
  else if (probabilitas >= 30) riskCategory = "SEDANG";
  return { probabilitas, riskCategory };
}

function bandToRiskCategory(band) {
  if (band === "TINGGI" || band === "SEDANG" || band === "RENDAH") return band;
  return "RENDAH";
}

async function callMlPredict(features) {
  if (!ML_SERVICE_URL) return null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`${ML_SERVICE_URL}/predict`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(features),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function main() {
  const force = process.argv.includes("--force");

  const students = await prisma.student.findMany({
    where: {
      status: "AKTIF",
      school: {
        jenjang: { in: ["PKBM", "SKB"] },
      },
      ...(force ? {} : { predictions: { none: {} } }),
    },
    include: {
      school: true,
      pendidikanAyah: { select: { kodeOrdinal: true } },
      pendidikanIbu: { select: { kodeOrdinal: true } },
      penghasilanAyah: { select: { kodeOrdinal: true } },
      penghasilanIbu: { select: { kodeOrdinal: true } },
    },
    orderBy: { id: "asc" },
  });

  console.log(`Ditemukan ${students.length} siswa aktif PKBM/SKB untuk diprediksi.`);
  if (students.length === 0) return;

  let mlCount = 0;
  let fallbackCount = 0;
  let failed = 0;

  for (let i = 0; i < students.length; i++) {
    const st = students[i];
    try {
      const kodePendidikanAyah = st.kodePendidikanAyah ?? st.pendidikanAyah?.kodeOrdinal ?? null;
      const kodePendidikanIbu = st.kodePendidikanIbu ?? st.pendidikanIbu?.kodeOrdinal ?? null;
      const kodePenghasilanAyah = st.kodePenghasilanAyah ?? st.penghasilanAyah?.kodeOrdinal ?? null;
      const kodePenghasilanIbu = st.kodePenghasilanIbu ?? st.penghasilanIbu?.kodeOrdinal ?? null;

      // Sinkronkan kodeOrdinal ke tabel students jika sebelumnya masih null
      if (
        (st.kodePendidikanAyah == null && kodePendidikanAyah !== null) ||
        (st.kodePendidikanIbu == null && kodePendidikanIbu !== null) ||
        (st.kodePenghasilanAyah == null && kodePenghasilanAyah !== null) ||
        (st.kodePenghasilanIbu == null && kodePenghasilanIbu !== null)
      ) {
        await prisma.student.update({
          where: { id: st.id },
          data: {
            kodePendidikanAyah,
            kodePendidikanIbu,
            kodePenghasilanAyah,
            kodePenghasilanIbu,
          },
        });
      }

      const mlFeatures = {
        nisn: st.nisn ?? undefined,
        jk_bin: st.jenisKelamin === "P" ? 0 : 1,
        num: st.numerasi ?? null,
        kode_pendidikan_ayah: kodePendidikanAyah,
        kode_pendidikan_ibu: kodePendidikanIbu,
        kode_penghasilan_ayah: kodePenghasilanAyah,
        kode_penghasilan_ibu: kodePenghasilanIbu,
        sulingjar: {
          kesiapsiagaan_bencana: st.school?.sulingjarKesiapsiagaanBencana ?? 3,
          kualitas_pembelajaran: st.school?.sulingjarKualitasPembelajaran ?? 3,
          refleksi_guru: st.school?.sulingjarRefleksiGuru ?? 3,
          iklim_kesetaraan_gender: st.school?.sulingjarIklimKesetaraanGender ?? 3,
        },
      };

      const mlResult = await callMlPredict(mlFeatures);

      let probabilitas;
      let riskCategory;
      let probDo = null;
      let risikoDoLabel = null;
      let alasanRisiko = [];
      let modelDipakai = null;

      if (mlResult && mlResult.risiko_do !== "Data Tidak Lengkap") {
        probDo = mlResult.prob_do;
        risikoDoLabel = mlResult.risiko_do;
        alasanRisiko = mlResult.alasan_risiko ?? [];
        modelDipakai = mlResult.model_dipakai;
        riskCategory = bandToRiskCategory(mlResult.risk_band);
        probabilitas = Math.round((mlResult.prob_do ?? 0) * 10000) / 100;
        mlCount++;
      } else {
        const fb = fallbackScore({
          num: st.numerasi ?? null,
          kodePendidikanAyah,
          kodePendidikanIbu,
          kodePenghasilanAyah,
          kodePenghasilanIbu,
        });
        probabilitas = fb.probabilitas;
        riskCategory = fb.riskCategory;
        modelDipakai = "fallback-rule-based";
        if (mlResult?.alasan_risiko?.length) {
          alasanRisiko = [`Data tidak lengkap untuk ML (${mlResult.alasan_risiko.join(", ")})`];
        }
        fallbackCount++;
      }

      await prisma.prediction.create({
        data: {
          studentId: st.id,
          probabilitas,
          riskCategory,
          probDo,
          risikoDoLabel,
          alasanRisiko,
          modelDipakai,
          source: "ML_BATCH",
          datasetBatch: DATASET_BATCH,
        },
      });

      if ((i + 1) % 200 === 0 || i + 1 === students.length) {
        console.log(
          `Progress ${i + 1}/${students.length} (ML: ${mlCount}, Fallback: ${fallbackCount}, Gagal: ${failed})`,
        );
      }
    } catch (err) {
      failed++;
      console.error(`Gagal memprediksi student id=${st.id} (${st.nama}): ${err.message}`);
    }
  }

  console.log(`Selesai! ML: ${mlCount}, Fallback: ${fallbackCount}, Gagal: ${failed}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
