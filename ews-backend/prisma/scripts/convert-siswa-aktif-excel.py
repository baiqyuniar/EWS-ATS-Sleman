"""
Konversi Excel Dapodik "DATA_PESERTA_DIDIK_PENDIDIKAN_DASAR_part*.xlsx" -> NDJSON
(format sama dengan seed-data/students-aktif.json, nama master bukan kode).

  python prisma/scripts/convert-siswa-aktif-excel.py <folder_excel> <output.ndjson>

Lalu impor dengan: npx ts-node prisma/scripts/import-siswa-aktif-excel.ts <output.ndjson> [--apply]

Catatan: kolom penghasilan ortu SENGAJA tidak diimpor — kode Dapodik terbaru
(11-21, 99) tidak bisa dipetakan pasti ke master penghasilan_ortu.
"""
import glob, json, sys, os, datetime
import openpyxl

AGAMA = {1: "Islam", 2: "Kristen", 3: "Katholik", 4: "Hindu", 5: "Buddha", 6: "Konghucu"}
JENIS_TINGGAL = {1: "Bersama orang tua", 2: "Wali", 3: "Kost", 5: "Panti asuhan", 10: "Pesantren"}
ALAT = {1: "Jalan kaki", 3: "Angkutan umum/bus/pete-pete", 4: "Mobil/bus antar jemput", 6: "Ojek",
        12: "Sepeda", 13: "Sepeda motor", 14: "Mobil pribadi", 99: "Lainnya"}
PENDIDIKAN = {0: "Tidak sekolah", 1: "PAUD", 2: "PAUD", 3: "Putus SD", 4: "SD / sederajat", 5: "SMP / sederajat",
              6: "SMA / sederajat", 7: "SD / sederajat", 8: "SMP / sederajat", 9: "SMA / sederajat",
              20: "D1", 21: "D2", 22: "D3", 23: "D4", 30: "S1", 35: "S2", 40: "S3", 99: "Lainnya", 91: "Lainnya"}
PEKERJAAN = {1: "Tidak bekerja", 2: "Lainnya", 3: "Petani", 4: "Peternak", 5: "PNS/TNI/Polri", 6: "Karyawan Swasta",
             7: "Pedagang Kecil", 8: "Pedagang Besar", 9: "Wiraswasta", 10: "Wirausaha", 11: "Buruh",
             12: "Pensiunan", 90: "Tidak dapat diterapkan", 98: "Sudah Meninggal", 99: "Lainnya"}
# bitmask kebutuhan khusus Dapodik -> kode huruf master
KK_BITS = [(1, "A"), (2, "B"), (4, "C"), (8, "C"), (16, "D"), (32, "D"), (64, "E"), (128, "F"), (256, "H"),
           (512, "I"), (1024, "J"), (2048, "K"), (4096, "M"), (8192, "N"), (16384, "O"), (32768, "L")]


def s(v):
    if v is None:
        return None
    v = str(v).strip()
    return v or None


def i(v):
    try:
        return int(v)
    except (TypeError, ValueError):
        return None


def strip_prefix(v, *prefixes):
    v = s(v)
    if v:
        for p in prefixes:
            if v.startswith(p):
                return v[len(p):].strip()
    return v


def kk(code):
    """-> (namaMasterTunggal | None, keterangan | None)"""
    code = i(code)
    if not code:
        return ("Tidak ada", None) if code == 0 else (None, None)
    letters = []
    for bit, letter in KK_BITS:
        if code & bit and letter not in letters:
            letters.append(letter)
    if len(letters) == 1:
        return ("KODE:" + letters[0], None)
    return (None, ", ".join(letters) if letters else None)


def date(v):
    if isinstance(v, (datetime.datetime, datetime.date)):
        return v.strftime("%Y-%m-%d")
    return s(v)


def main(folder, out):
    n = 0
    with open(out, "w", encoding="utf-8") as fo:
        for f in sorted(glob.glob(os.path.join(folder, "DATA_PESERTA*.xlsx"))):
            ws = openpyxl.load_workbook(f, read_only=True)["Sheet1"]
            it = ws.iter_rows(values_only=True)
            h = next(it)
            ix = {k: j for j, k in enumerate(h)}
            g = lambda r, k: r[ix[k]] if k in ix else None
            for idx, r in enumerate(it, start=2):
                kk_nama, kk_ket = kk(g(r, "kebutuhan_khusus_id"))
                kka, _ = kk(g(r, "kebutuhan_khusus_id_ayah"))
                kki, _ = kk(g(r, "kebutuhan_khusus_id_ibu"))
                namaAyah, namaIbu = s(g(r, "nama_ayah")), s(g(r, "nama_ibu_kandung"))
                kec = strip_prefix(g(r, "kecamatan5"), "Kec. ") or strip_prefix(g(r, "kecamatan"), "Kec. ")
                row = {
                    "_src": f"{os.path.basename(f)}#{idx}",
                    "npsn": s(g(r, "npsn")),
                    "nisn": s(g(r, "nisn")),
                    "nik": s(g(r, "nik")),
                    "nama": s(g(r, "nama3")),
                    "jenisKelamin": s(g(r, "jenis_kelamin")),
                    "tanggalLahir": date(g(r, "tanggal_lahir")),
                    "tempatLahir": s(g(r, "tempat_lahir")),
                    "kelas": s(g(r, "Kelas")),
                    "agamaNama": AGAMA.get(i(g(r, "agama_id"))),
                    "kebutuhanKhususNama": kk_nama,
                    "kebutuhanKhususKeterangan": kk_ket,
                    "alamatJalan": s(g(r, "alamat_jalan")),
                    "rt": s(g(r, "rt")), "rw": s(g(r, "rw")),
                    "namaDusun": s(g(r, "nama_dusun")),
                    "desaKelurahan": s(g(r, "desa_kelurahan4")) or s(g(r, "desa_kelurahan")),
                    "kecamatan": kec,
                    "kabupaten": "Sleman",
                    "provinsi": "D.I. Yogyakarta",
                    "jenisTinggalNama": JENIS_TINGGAL.get(i(g(r, "jenis_tinggal_id"))),
                    "alatTransportasiNama": ALAT.get(i(g(r, "alat_transportasi_id"))),
                    "nikAyah": s(g(r, "nik_ayah")), "nikIbu": s(g(r, "nik_ibu")),
                    "anakKeberapa": i(g(r, "anak_keberapa")),
                    "penerimaKps": None if g(r, "penerima_KPS") is None else bool(i(g(r, "penerima_KPS"))),
                    "noKps": s(g(r, "no_KPS")),
                    "layakPip": None if g(r, "layak_PIP") is None else i(g(r, "layak_PIP")) == 1,
                    "penerimaKip": None if g(r, "penerima_KIP") is None else bool(i(g(r, "penerima_KIP"))),
                    "noKip": s(g(r, "no_KIP")), "namaKip": s(g(r, "nm_KIP")),
                    "noKks": s(g(r, "no_KKS")), "regAktaLahir": s(g(r, "reg_akta_lahir")),
                    "namaAyah": namaAyah, "tahunLahirAyah": i(g(r, "tahun_lahir_ayah")),
                    "pendidikanAyahNama": PENDIDIKAN.get(i(g(r, "jenjang_pendidikan_ayah"))),
                    "pekerjaanAyahNama": PEKERJAAN.get(i(g(r, "pekerjaan_id_ayah"))),
                    "kebutuhanKhususAyahNama": kka if kka == "Tidak ada" else None,
                    "namaIbu": namaIbu, "tahunLahirIbu": i(g(r, "tahun_lahir_ibu")),
                    "pendidikanIbuNama": PENDIDIKAN.get(i(g(r, "jenjang_pendidikan_ibu"))),
                    "pekerjaanIbuNama": PEKERJAAN.get(i(g(r, "pekerjaan_id_ibu"))),
                    "kebutuhanKhususIbuNama": kki if kki == "Tidak ada" else None,
                    "namaOrtu": namaAyah or namaIbu,
                }
                fo.write(json.dumps(row, ensure_ascii=False) + "\n")
                n += 1
            print(os.path.basename(f), n, flush=True)
    print("selesai", n, "baris ->", out)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
