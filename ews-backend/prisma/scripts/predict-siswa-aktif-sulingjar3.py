"""
Hitung prediksi risiko putus sekolah (model XGBoost asli `ews-ml-service/models/tanpa_aspd_*`
+ TreeSHAP native `pred_contribs=True`) untuk SELURUH siswa aktif dari 12 file Excel Dapodik
dengan seluruh indikator Sulingjar = 3 (D.18=3, D.1=3, D.2=3, D.6=3).

Output:
  SQL bulk `COPY` terkompresi gzip (`prediksi-siswa-aktif-sulingjar3.sql.gz`, ~2 MB) yang:
    1. Melengkapi `penghasilanAyahId`, `penghasilanIbuId`, `kodePenghasilanAyah`,
       `kodePenghasilanIbu` pada tabel `students` dari data Excel,
    2. Menghapus prediksi batch lama siswa `AKTIF` (yang tidak dipakai Case),
    3. Memasukkan hasil prediksi risiko baru ke tabel `predictions` dalam 1 transaksi
       atomik `psql` (~5 detik).

Cara pakai:
  python prisma/scripts/predict-siswa-aktif-sulingjar3.py <folder_excel> <output.sql.gz>
"""
import collections
import concurrent.futures
import datetime
import glob
import gzip
import json
import math
import os
import sys

import numpy as np
import openpyxl
import xgboost as xgb

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
MODELS_DIR = os.path.join(REPO_ROOT, "ews-ml-service", "models")

FEATURE_LABELS = {
    "jk_bin": "Jenis kelamin",
    "num": "Skor numerasi (asesmen standar)",
    "kode_pendidikan_ayah": "Tingkat pendidikan ayah",
    "kode_pendidikan_ibu": "Tingkat pendidikan ibu",
    "kode_penghasilan_ayah": "Tingkat penghasilan ayah",
    "kode_penghasilan_ibu": "Tingkat penghasilan ibu",
    "sulingjar_D.18": "Mutu sekolah: kesiapsiagaan bencana",
    "sulingjar_D.1": "Mutu sekolah: kualitas pembelajaran",
    "sulingjar_D.2": "Mutu sekolah: refleksi & perbaikan pembelajaran guru",
    "sulingjar_D.6": "Mutu sekolah: iklim kesetaraan gender",
}

PEND_ORDINAL = {
    0: 0, 1: 0, 2: 0,
    3: 1,
    4: 2, 7: 2,
    5: 3, 8: 3,
    6: 4, 9: 4, 90: 4, 91: 4, 99: 4,
    20: 5, 21: 5, 22: 5,
    23: 6, 30: 6,
    31: 7, 32: 7, 35: 7, 36: 7,
    37: 8, 40: 8, 41: 8,
}

PENG_MAP = {
    0: (0, "Tidak Berpenghasilan"),
    99: (0, "Tidak Berpenghasilan"),
    1: (1, "Kurang dari Rp. 500,000"),
    11: (1, "Kurang dari Rp. 500,000"),
    2: (2, "Rp. 500,000 - Rp. 999,999"),
    12: (2, "Rp. 500,000 - Rp. 999,999"),
    17: (2, "Rp. 500,000 - Rp. 999,999"),
    3: (3, "Rp. 1,000,000 - Rp. 1,999,999"),
    13: (3, "Rp. 1,000,000 - Rp. 1,999,999"),
    18: (3, "Rp. 1,000,000 - Rp. 1,999,999"),
    4: (4, "Rp. 2,000,000 - Rp. 4,999,999"),
    14: (4, "Rp. 2,000,000 - Rp. 4,999,999"),
    5: (5, "Rp. 5,000,000 - Rp. 20,000,000"),
    15: (5, "Rp. 5,000,000 - Rp. 20,000,000"),
    19: (5, "Rp. 5,000,000 - Rp. 20,000,000"),
    20: (5, "Rp. 5,000,000 - Rp. 20,000,000"),
    6: (6, "Lebih dari Rp. 20,000,000"),
    16: (6, "Lebih dari Rp. 20,000,000"),
    21: (6, "Lebih dari Rp. 20,000,000"),
}


def s(v):
    if v is None:
        return None
    t = str(v).strip()
    return t or None


def to_int(v):
    try:
        return int(v)
    except (TypeError, ValueError):
        return None


def fmt_date(v):
    if isinstance(v, (datetime.datetime, datetime.date)):
        return v.strftime("%Y-%m-%d")
    return s(v)


def copy_cell(v):
    if v is None:
        return "\\N"
    return (
        str(v)
        .replace("\\", "\\\\")
        .replace("\t", "\\t")
        .replace("\r", "\\r")
        .replace("\n", "\\n")
    )


def pg_text_array(items):
    escaped = ['"' + x.replace("\\", "\\\\").replace('"', '\\"') + '"' for x in items]
    return "{" + ",".join(escaped) + "}"


def read_one_excel(path: str):
    ws = openpyxl.load_workbook(path, read_only=True)["Sheet1"]
    it = ws.iter_rows(values_only=True)
    header = next(it)
    ix = {k: idx for idx, k in enumerate(header)}
    out = []
    for r in it:
        out.append(
            (
                s(r[ix["nik"]]),
                s(r[ix["nisn"]]),
                s(r[ix["npsn"]]),
                s(r[ix["nama3"]]) or "-",
                fmt_date(r[ix["tanggal_lahir"]]),
                s(r[ix["jenis_kelamin"]]),
                to_int(r[ix["jenjang_pendidikan_ayah"]]),
                to_int(r[ix["penghasilan_id_ayah"]]),
                to_int(r[ix["penghasilan_id_ibu"]]),
            )
        )
    return os.path.basename(path), out


def main(folder: str, out_gz: str):
    with open(os.path.join(MODELS_DIR, "tanpa_aspd_spec.json"), encoding="utf-8") as f:
        spec = json.load(f)
    booster = xgb.Booster()
    booster.load_model(os.path.join(MODELS_DIR, "tanpa_aspd_booster.json"))

    features = spec["features"]
    cal = spec["calibration"]
    pi_pop = float(spec["pi_pop"])
    pi_train = float(spec["pi_train"])
    threshold = float(spec["threshold"])

    excel_files = sorted(glob.glob(os.path.join(folder, "DATA_PESERTA*.xlsx")))
    if not excel_files:
        raise FileNotFoundError(f"Tidak ditemukan DATA_PESERTA*.xlsx di {folder}")

    raw_rows = []
    nik_counts = collections.Counter()

    with concurrent.futures.ProcessPoolExecutor(max_workers=min(6, len(excel_files))) as pool:
        for fname, rows in pool.map(read_one_excel, excel_files):
            for rec in rows:
                if rec[0]:
                    nik_counts[rec[0]] += 1
            raw_rows.extend(rows)
            print(f"Terbaca {fname} -> kumulatif {len(raw_rows)} baris", flush=True)

    valid_records = []
    seen_nisn = set()
    no_nisn_count = 0

    for rec in raw_rows:
        nik, nisn, npsn, nama, tgl, jk, eda_raw, pa_raw, pi_raw = rec
        if not nik or nik_counts[nik] > 1:
            continue
        if nisn:
            if nisn in seen_nisn:
                continue
            seen_nisn.add(nisn)
        else:
            no_nisn_count += 1
        valid_records.append(rec)

    print(f"Kandidat valid: {len(valid_records)} (tanpa NISN: {no_nisn_count})", flush=True)

    sulingjar_vals = {
        "sulingjar_D.18": 3.0,
        "sulingjar_D.1": 3.0,
        "sulingjar_D.2": 3.0,
        "sulingjar_D.6": 3.0,
    }

    X = np.empty((len(valid_records), len(features)), dtype=np.float32)
    meta_income = []
    for idx, rec in enumerate(valid_records):
        _, _, _, _, _, jk, eda_raw, pa_raw, pi_raw = rec
        jk_bin = 1.0 if jk == "L" else (0.0 if jk == "P" else 1.0)
        eda = float(PEND_ORDINAL[eda_raw]) if eda_raw in PEND_ORDINAL else np.nan
        pa_tup = PENG_MAP.get(pa_raw)
        pi_tup = PENG_MAP.get(pi_raw)
        pa_ord = float(pa_tup[0]) if pa_tup else np.nan
        pi_ord = float(pi_tup[0]) if pi_tup else np.nan
        meta_income.append(
            (
                pa_tup[0] if pa_tup else None,
                pa_tup[1] if pa_tup else None,
                pi_tup[0] if pi_tup else None,
                pi_tup[1] if pi_tup else None,
            )
        )

        fmap = {
            "jk_bin": jk_bin,
            "kode_pendidikan_ayah": eda,
            "kode_penghasilan_ayah": pa_ord,
            "kode_penghasilan_ibu": pi_ord,
            **sulingjar_vals,
        }
        for col_i, fname in enumerate(features):
            X[idx, col_i] = fmap[fname]

    print("Menjalankan inferensi XGBoost + TreeSHAP (semua Sulingjar = 3)...", flush=True)
    dmatrix = xgb.DMatrix(X, feature_names=features)
    p_raw = booster.predict(dmatrix)
    contribs = booster.predict(dmatrix, pred_contribs=True)

    if cal["method"] == "sigmoid":
        p_clip = np.clip(p_raw, 1e-6, 1 - 1e-6)
        p_cal = 1.0 / (1.0 + np.exp(-(cal["a"] * np.log(p_clip / (1.0 - p_clip)) + cal["b"])))
    else:
        p_cal = np.interp(p_raw, np.array(cal["x"], dtype=float), np.array(cal["y"], dtype=float))

    p_cal_clip = np.clip(p_cal, 1e-6, 1.0 - 1e-6)
    offset = math.log(pi_pop / (1.0 - pi_pop)) - math.log(pi_train / (1.0 - pi_train))
    p_adj = 1.0 / (1.0 + np.exp(-(np.log(p_cal_clip / (1.0 - p_cal_clip)) + offset)))

    band_counts = collections.Counter()
    label_counts = collections.Counter()
    feature_labels_list = [FEATURE_LABELS.get(f, f) for f in features]

    os.makedirs(os.path.dirname(os.path.abspath(out_gz)), exist_ok=True)
    with gzip.open(out_gz, "wt", encoding="utf-8", newline="\n", compresslevel=6) as gz:
        gz.write(
            """\\set ON_ERROR_STOP on
BEGIN;

CREATE TEMP TABLE _stg_preds (
  "nisn" TEXT,
  "npsn" TEXT,
  "nama" TEXT NOT NULL,
  "tanggalLahir" TIMESTAMP(3),
  "kodePenghasilanAyah" INTEGER,
  "penghasilanAyahNama" TEXT,
  "kodePenghasilanIbu" INTEGER,
  "penghasilanIbuNama" TEXT,
  "probDo" DOUBLE PRECISION NOT NULL,
  "probabilitas" DOUBLE PRECISION NOT NULL,
  "risikoDoLabel" TEXT NOT NULL,
  "riskCategory" TEXT NOT NULL,
  "alasanRisiko" TEXT NOT NULL
) ON COMMIT DROP;

COPY _stg_preds FROM STDIN;
"""
        )

        for idx, rec in enumerate(valid_records):
            _, nisn, npsn, nama, tgl, _, _, _, _ = rec
            pa_ord, pa_nama, pi_ord, pi_nama = meta_income[idx]

            prob_do = round(float(p_adj[idx]), 4)
            risiko_label = "BERISIKO" if prob_do >= threshold else "Tidak"
            if risiko_label == "BERISIKO":
                band = "TINGGI"
            elif prob_do >= threshold * 0.5:
                band = "SEDANG"
            else:
                band = "RENDAH"
            band_counts[band] += 1
            label_counts[risiko_label] += 1
            prob_pct = round(prob_do * 10000.0) / 100.0

            shap_row = contribs[idx, :-1]
            pos_pairs = [
                (feature_labels_list[j], float(shap_row[j]))
                for j in range(len(features))
                if shap_row[j] > 0
            ]
            pos_pairs.sort(key=lambda t: t[1], reverse=True)
            reasons = [lbl for lbl, _ in pos_pairs[:3]]

            line = "\t".join(
                map(
                    copy_cell,
                    [
                        nisn,
                        npsn,
                        nama,
                        f"{tgl} 00:00:00" if tgl else None,
                        pa_ord,
                        pa_nama,
                        pi_ord,
                        pi_nama,
                        prob_do,
                        prob_pct,
                        risiko_label,
                        band,
                        pg_text_array(reasons),
                    ],
                )
            )
            gz.write(line + "\n")

        gz.write(
            """\\.

-- Pisahkan cabang Hash Join NISN dan cabang fallback non-NISN agar eksekusi < 1 detik
CREATE TEMP TABLE _matched_preds ON COMMIT DROP AS
SELECT DISTINCT ON ("studentId") *
FROM (
  SELECT
    s."id" AS "studentId",
    st."kodePenghasilanAyah",
    pa."id" AS "penghasilanAyahId",
    st."kodePenghasilanIbu",
    pi."id" AS "penghasilanIbuId",
    st."probDo",
    st."probabilitas",
    st."risikoDoLabel",
    st."riskCategory"::"RiskCategory" AS "riskCategory",
    st."alasanRisiko"::TEXT[] AS "alasanRisiko"
  FROM _stg_preds st
  JOIN "students" s ON s."nisn" = st."nisn" AND s."status" = 'AKTIF'
  LEFT JOIN "penghasilan_ortu" pa ON pa."nama" = st."penghasilanAyahNama"
  LEFT JOIN "penghasilan_ortu" pi ON pi."nama" = st."penghasilanIbuNama"
  WHERE st."nisn" IS NOT NULL

  UNION ALL

  SELECT
    s."id" AS "studentId",
    st."kodePenghasilanAyah",
    pa."id" AS "penghasilanAyahId",
    st."kodePenghasilanIbu",
    pi."id" AS "penghasilanIbuId",
    st."probDo",
    st."probabilitas",
    st."risikoDoLabel",
    st."riskCategory"::"RiskCategory" AS "riskCategory",
    st."alasanRisiko"::TEXT[] AS "alasanRisiko"
  FROM _stg_preds st
  JOIN "students" s
    ON s."nisn" IS NULL
   AND s."status" = 'AKTIF'
   AND s."nama" = st."nama"
   AND s."tanggalLahir" IS NOT DISTINCT FROM st."tanggalLahir"
  LEFT JOIN "schools" sch ON sch."id" = s."schoolId"
  LEFT JOIN "penghasilan_ortu" pa ON pa."nama" = st."penghasilanAyahNama"
  LEFT JOIN "penghasilan_ortu" pi ON pi."nama" = st."penghasilanIbuNama"
  WHERE st."nisn" IS NULL
    AND (st."npsn" IS NULL OR sch."npsn" IS NULL OR sch."npsn" = st."npsn")
) u
ORDER BY "studentId";

-- 1. Lengkapi kolom penghasilan orang tua pada siswa aktif dari data Excel
UPDATE "students" s
SET
  "kodePenghasilanAyah" = COALESCE(m."kodePenghasilanAyah", s."kodePenghasilanAyah"),
  "penghasilanAyahId"   = COALESCE(m."penghasilanAyahId", s."penghasilanAyahId"),
  "kodePenghasilanIbu"  = COALESCE(m."kodePenghasilanIbu", s."kodePenghasilanIbu"),
  "penghasilanIbuId"    = COALESCE(m."penghasilanIbuId", s."penghasilanIbuId")
FROM _matched_preds m
WHERE s."id" = m."studentId";

-- 2. Set default indikator Sulingjar = 3 pada sekolah yang belum memiliki nilai Sulingjar
UPDATE "schools"
SET
  "sulingjarKesiapsiagaanBencana"  = COALESCE("sulingjarKesiapsiagaanBencana", 3),
  "sulingjarKualitasPembelajaran"  = COALESCE("sulingjarKualitasPembelajaran", 3),
  "sulingjarRefleksiGuru"          = COALESCE("sulingjarRefleksiGuru", 3),
  "sulingjarIklimKesetaraanGender" = COALESCE("sulingjarIklimKesetaraanGender", 3)
WHERE "sulingjarKesiapsiagaanBencana" IS NULL
   OR "sulingjarKualitasPembelajaran" IS NULL
   OR "sulingjarRefleksiGuru" IS NULL
   OR "sulingjarIklimKesetaraanGender" IS NULL;

-- 3. Bersihkan prediksi lama pada siswa AKTIF yang tidak dirujuk oleh Case
DELETE FROM "predictions" p
WHERE p."studentId" IN (SELECT "studentId" FROM _matched_preds)
  AND NOT EXISTS (SELECT 1 FROM "cases" c WHERE c."predictionId" = p."id");

-- 4. Masukkan hasil prediksi baru (Sulingjar = 3)
WITH ins AS (
  INSERT INTO "predictions" (
    "studentId",
    "probabilitas",
    "riskCategory",
    "probDo",
    "risikoDoLabel",
    "alasanRisiko",
    "modelDipakai",
    "source",
    "datasetBatch",
    "createdAt"
  )
  SELECT
    m."studentId",
    m."probabilitas",
    m."riskCategory",
    m."probDo",
    m."risikoDoLabel",
    m."alasanRisiko",
    'tanpa_aspd',
    'ML_BATCH'::"PredictionSource",
    'DAPODIK-AKTIF-SULINGJAR-3',
    NOW()
  FROM _matched_preds m
  RETURNING "riskCategory"
)
SELECT
  COUNT(*)::int AS total_prediksi_tersimpan,
  COUNT(*) FILTER (WHERE "riskCategory" = 'TINGGI')::int AS risiko_tinggi,
  COUNT(*) FILTER (WHERE "riskCategory" = 'SEDANG')::int AS risiko_sedang,
  COUNT(*) FILTER (WHERE "riskCategory" = 'RENDAH')::int AS risiko_rendah
FROM ins;

COMMIT;
"""
        )

    size_mb = os.path.getsize(out_gz) / (1024 * 1024)
    print(f"\nSelesai! File SQL terkompresi: {out_gz} ({size_mb:.2f} MB)")
    print("Sebaran risiko_do:", dict(label_counts))
    print("Sebaran riskCategory (Sulingjar = 3):", dict(band_counts))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
