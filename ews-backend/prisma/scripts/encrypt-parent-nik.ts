/**
 * Backfill idempotent: enkripsi nikAyah / nikIbu siswa yang masih plaintext
 * (belum berprefix "v1:"). Aman dijalankan berulang.
 *
 *   cd ews-backend
 *   npx ts-node prisma/scripts/encrypt-parent-nik.ts
 */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { encryptSensitive } from "../../src/common/crypto.util";

const prisma = new PrismaClient();

async function main() {
  let lastId = 0;
  let migrated = 0;
  for (;;) {
    const rows = await prisma.student.findMany({
      where: { id: { gt: lastId }, OR: [{ nikAyah: { not: null } }, { nikIbu: { not: null } }] },
      select: { id: true, nikAyah: true, nikIbu: true },
      orderBy: { id: "asc" },
      take: 1000,
    });
    if (!rows.length) break;
    lastId = rows[rows.length - 1].id;

    const updates = rows
      .filter(
        (r) =>
          (r.nikAyah && !r.nikAyah.startsWith("v1:")) || (r.nikIbu && !r.nikIbu.startsWith("v1:")),
      )
      .map((r) =>
        prisma.student.update({
          where: { id: r.id },
          data: {
            ...(r.nikAyah && !r.nikAyah.startsWith("v1:")
              ? { nikAyah: encryptSensitive(r.nikAyah) }
              : {}),
            ...(r.nikIbu && !r.nikIbu.startsWith("v1:")
              ? { nikIbu: encryptSensitive(r.nikIbu) }
              : {}),
          },
        }),
      );
    if (updates.length) {
      await prisma.$transaction(updates);
      migrated += updates.length;
    }
    if (lastId % 20000 < 1000) console.log(`  ...id ${lastId}`);
  }
  console.log(`Selesai. ${migrated} siswa dienkripsi nikAyah/nikIbu-nya.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
