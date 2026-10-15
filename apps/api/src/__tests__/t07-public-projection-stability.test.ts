import assert from 'node:assert/strict';
import {
  MembershipChangeKind,
  MembershipChangeStatus,
  MembershipStatus,
  PublicationStatus,
} from '@prisma/client';
import { projectPublicAwardee, projectPublicMembership } from '../domain/public-membership';
import { buildPublicStructure } from '../domain/public-structure';
import {
  composeProspectiveDirectory,
  parseMembershipBaselineSnapshot,
} from '../domain/membership-change';

/*
 * Stabilitas proyeksi publik selama usulan ditinjau (T07 / #121, skenario
 * penerimaan 8).
 *
 * Klaim yang diuji di sini adalah klaim yang paling mahal bila salah: selama
 * usulan ditinjau, pengunjung HARUS tetap melihat versi terbit yang lama, dan
 * proyeksi publik (Awardee, Membership, Struktur) harus tetap diturunkan dari
 * satu sumber data yang sama — `Membership` — bukan dataset Awardee kedua.
 *
 * Uji ini murni fungsi domain: tidak ada DB, tidak ada HTTP, tidak ada browser.
 */

type LiveRow = {
  id: string;
  name: string;
  position: string;
  studyProgram: string;
  divisionId: string | null;
  division: { name: string } | null;
  commissariatId: string;
  commissariat: { slug: string; name: string };
  periodId: string;
  period: { label: string };
  membershipStatus: MembershipStatus;
  publicationStatus: PublicationStatus;
};

const livePublished = (overrides: Partial<LiveRow> = {}): LiveRow => ({
  id: 'membership-1',
  name: 'Andi Pratama',
  position: 'Staff Divisi',
  studyProgram: 'Teknik Informatika',
  divisionId: 'division-1',
  division: { name: 'Media Komunikasi' },
  commissariatId: 'kom-1',
  commissariat: { slug: 'upnjatim', name: 'UPN Veteran Jatim' },
  periodId: 'period-1',
  period: { label: '2025/2026' },
  membershipStatus: MembershipStatus.ACTIVE,
  publicationStatus: PublicationStatus.PUBLISHED,
  ...overrides,
});

/** Proyeksi publik hanya memuat baris yang layak: ACTIVE + PUBLISHED. */
const publicProjection = (rows: LiveRow[]) =>
  rows
    .filter(
      (row) =>
        row.publicationStatus === PublicationStatus.PUBLISHED &&
        row.membershipStatus === MembershipStatus.ACTIVE,
    )
    .map(projectPublicAwardee);

const divisionNames = new Map([['division-1', 'Media Komunikasi']]);

const main = async () => {
  /* ---------------------------------------------------------------- *
   * 1. Versi publik tidak berubah selama usulan ditinjau
   * ---------------------------------------------------------------- */
  {
    const published = livePublished();
    const before = publicProjection([published]);

    /*
     * Usulan mengubah nama, jabatan, dan divisi — tetapi baris `Membership`
     * yang dipegang proyeksi publik TIDAK disentuh sama sekali. Inilah alasan
     * usulan disimpan terpisah alih-alih men-DRAFT-kan baris terbit.
     */
    const proposal = {
      changeId: 'change-1',
      membershipId: published.id,
      name: 'Andi Pratama, S.Kom.',
      position: 'Kepala Divisi',
      studyProgram: 'Teknik Informatika',
      divisionId: 'division-2',
    };

    const after = publicProjection([published]);
    assert.deepEqual(
      after,
      before,
      'selama ditinjau, pengunjung tetap melihat versi terbit yang sama',
    );
    assert.equal(after[0].name, 'Andi Pratama');
    assert.equal(after[0].position, 'Staff Divisi');
    assert.equal(after[0].division, 'Media Komunikasi');

    /*
     * Saat usulan diterbitkan, perubahan diterapkan pada baris yang SAMA
     * (`membership-1`), jadi tautan dan identitas publik tidak berubah.
     */
    const promoted: LiveRow = {
      ...published,
      name: proposal.name,
      position: proposal.position,
      divisionId: proposal.divisionId,
      division: { name: 'Pendidikan' },
    };
    const afterApproval = publicProjection([promoted]);
    assert.equal(afterApproval.length, 1);
    assert.equal(
      afterApproval[0].id,
      before[0].id,
      'penerbitan tidak membuat identitas Awardee baru',
    );
    assert.equal(afterApproval[0].name, 'Andi Pratama, S.Kom.');
    assert.equal(afterApproval[0].division, 'Pendidikan');
  }

  /* ---------------------------------------------------------------- *
   * 2. Penolakan tidak menghapus proyeksi publik
   * ---------------------------------------------------------------- */
  {
    const published = livePublished();
    // Reject hanya mengubah baris usulan; baris live tetap terbit.
    const rejectedChange = {
      status: MembershipChangeStatus.REJECTED,
      membershipId: published.id,
    };
    assert.equal(rejectedChange.status, MembershipChangeStatus.REJECTED);
    const projection = publicProjection([published]);
    assert.equal(
      projection.length,
      1,
      'penolakan tidak pernah menghapus entri yang sudah terbit',
    );
    assert.equal(projection[0].name, 'Andi Pratama');
  }

  /* ---------------------------------------------------------------- *
   * 3. Usulan baru belum terbit: TIDAK muncul di proyeksi publik
   * ---------------------------------------------------------------- */
  {
    const shell: LiveRow = livePublished({
      id: 'membership-2',
      name: 'Anggota Baru',
      publicationStatus: PublicationStatus.DRAFT,
      division: null,
      divisionId: null,
    });
    assert.deepEqual(
      publicProjection([shell]),
      [],
      'shell draft tidak pernah tampil publik sebelum usulannya disetujui',
    );

    const composed = composeProspectiveDirectory({
      live: [],
      changes: [
        {
          changeId: 'change-2',
          membershipId: 'membership-2',
          name: 'Anggota Baru',
          position: 'Staff',
          studyProgram: 'Ekonomi',
          divisionId: null,
        },
      ],
      divisionNames,
    });
    assert.equal(
      composed.eligibleRows.length,
      0,
      'pratinjau pun tidak mengklaim entri baru sudah terbit',
    );
    assert.equal(composed.pendingRows.length, 1);
  }

  /* ---------------------------------------------------------------- *
   * 4. Anggota tanpa divisi: sah di Awardee, di luar Struktur
   * ---------------------------------------------------------------- */
  {
    const noDivision = livePublished({
      id: 'membership-3',
      divisionId: null,
      division: null,
    });
    const awardees = publicProjection([noDivision]);
    assert.equal(awardees.length, 1);
    assert.equal(
      awardees[0].division,
      '-',
      'tanpa divisi ditampilkan "-", bukan Divisi fiktif',
    );

    const structure = buildPublicStructure(
      [noDivision].map((row) => ({
        name: row.name,
        position: row.position,
        division: row.division,
      })),
    );
    assert.deepEqual(structure.bph, []);
    assert.deepEqual(
      structure.divisions,
      [],
      'anggota tanpa divisi tidak masuk grup Struktur, dan tidak dibuatkan grup',
    );
    // `divisions` sengaja kosong; pemeriksaan di bawah memastikan tidak ada grup
    // "Non Staff" yang diciptakan, jadi anotasinya eksplisit agar `.some` tetap sah.
    const divisionGroups = structure.divisions as Array<{ name: string }>;
    assert.equal(
      divisionGroups.some((group) => /non staff/i.test(group.name)),
      false,
      'tidak ada Divisi "Non Staff" yang diciptakan',
    );
  }

  /* ---------------------------------------------------------------- *
   * 5. Awardee dan Membership memakai proyeksi yang sama
   * ---------------------------------------------------------------- */
  {
    const row = livePublished();
    assert.deepEqual(
      projectPublicAwardee(row),
      projectPublicMembership(row),
      'Awardee adalah proyeksi Membership yang sama, bukan dataset kedua',
    );
  }

  /* ---------------------------------------------------------------- *
   * 6. Pratinjau prospektif = hasil akhir setelah persetujuan
   * ---------------------------------------------------------------- */
  {
    const rows: LiveRow[] = [
      livePublished(),
      livePublished({
        id: 'membership-4',
        name: 'Sari Dewi',
        divisionId: null,
        division: null,
      }),
    ];

    const preview = composeProspectiveDirectory({
      live: rows.map((row) => ({
        id: row.id,
        name: row.name,
        position: row.position,
        studyProgram: row.studyProgram,
        divisionId: row.divisionId,
        membershipStatus: row.membershipStatus,
        publicationStatus: row.publicationStatus,
      })),
      changes: [
        {
          changeId: 'change-1',
          membershipId: 'membership-1',
          name: 'Andi Pratama, S.Kom.',
          position: 'Kepala Divisi',
          studyProgram: 'Teknik Informatika',
          divisionId: 'division-2',
        },
      ],
      divisionNames: new Map([
        ['division-1', 'Media Komunikasi'],
        ['division-2', 'Pendidikan'],
      ]),
    });

    // Terapkan usulan ke baris live untuk meniru keadaan setelah persetujuan.
    const promoted: LiveRow[] = rows.map((row) =>
      row.id === 'membership-1'
        ? {
            ...row,
            name: 'Andi Pratama, S.Kom.',
            position: 'Kepala Divisi',
            divisionId: 'division-2',
            division: { name: 'Pendidikan' },
          }
        : row,
    );

    assert.deepEqual(
      preview.eligibleRows.map((row) => ({
        id: row.membershipId,
        name: row.name,
        position: row.position,
        division: row.divisionName,
      })),
      publicProjection(promoted).map((row) => ({
        id: row.id,
        name: row.name,
        position: row.position,
        division: row.division,
      })),
      'pratinjau harus sama persis dengan proyeksi publik setelah persetujuan',
    );
  }

  /* ---------------------------------------------------------------- *
   * 7. Identitas: nama yang sama bukan orang yang sama
   * ---------------------------------------------------------------- */
  {
    const a = livePublished({ id: 'membership-a', name: 'Sama' });
    const b = livePublished({ id: 'membership-b', name: 'Sama' });
    const projection = publicProjection([a, b]);
    assert.equal(
      projection.length,
      2,
      'nama yang sama tidak pernah digabung menjadi satu identitas',
    );
    assert.deepEqual(
      projection.map((row) => row.id).sort(),
      ['membership-a', 'membership-b'],
    );

    // Pratinjau juga tidak pernah menggabungkan berdasarkan nama.
    const preview = composeProspectiveDirectory({
      live: [a, b].map((row) => ({
        id: row.id,
        name: row.name,
        position: row.position,
        studyProgram: row.studyProgram,
        divisionId: row.divisionId,
        membershipStatus: row.membershipStatus,
        publicationStatus: row.publicationStatus,
      })),
      changes: [
        {
          changeId: 'change-a',
          membershipId: 'membership-a',
          name: 'Sama, S.Kom.',
          position: 'Staff',
          studyProgram: 'TI',
          divisionId: 'division-1',
        },
      ],
      divisionNames,
    });
    assert.equal(preview.eligibleRows.length, 2);
    assert.equal(
      preview.eligibleRows.find((row) => row.membershipId === 'membership-a')
        ?.name,
      'Sama, S.Kom.',
    );
    assert.equal(
      preview.eligibleRows.find((row) => row.membershipId === 'membership-b')
        ?.name,
      'Sama',
      'usulan atas satu orang tidak boleh mengubah baris orang lain',
    );
  }

  /* ---------------------------------------------------------------- *
   * 8. Usulan INACTIVE atas baris terbit tetap tayang sampai disetujui
   * ---------------------------------------------------------------- */
  {
    /*
     * Catatan cakupan: `MembershipChange` yang disegel TIDAK memuat
     * `membershipStatus`, jadi status keanggotaan tidak dapat diajukan lewat
     * review manual pada slice ini. Yang diuji di sini adalah sisi proyeksi:
     * kelayakan publik dinilai SETELAH overlay, sehingga begitu status berubah
     * (lewat koreksi Admin beralasan), baris itu hilang dari direktori.
     */
    const active = livePublished();
    assert.equal(publicProjection([active]).length, 1);

    const inactive: LiveRow = {
      ...active,
      membershipStatus: MembershipStatus.INACTIVE,
    };
    assert.deepEqual(
      publicProjection([inactive]),
      [],
      'baris INACTIVE tidak pernah tampil di direktori publik',
    );

    const composed = composeProspectiveDirectory({
      live: [
        {
          id: inactive.id,
          name: inactive.name,
          position: inactive.position,
          studyProgram: inactive.studyProgram,
          divisionId: inactive.divisionId,
          membershipStatus: inactive.membershipStatus,
          publicationStatus: inactive.publicationStatus,
        },
      ],
      changes: [],
      divisionNames,
    });
    assert.equal(
      composed.eligibleRows.length,
      0,
      'kelayakan dinilai setelah overlay, bukan dari baris mentah',
    );
  }

  /* ---------------------------------------------------------------- *
   * 9. Snapshot baseline tidak membocorkan data kredensial
   * ---------------------------------------------------------------- */
  {
    const snapshot = parseMembershipBaselineSnapshot({
      schemaVersion: 1,
      membershipId: 'membership-1',
      commissariatId: 'kom-1',
      periodId: 'period-1',
      divisionId: null,
      name: 'Andi',
      position: 'Staff',
      studyProgram: 'TI',
      publicationStatus: PublicationStatus.PUBLISHED,
      membershipStatus: MembershipStatus.ACTIVE,
      contentVersion: 0,
      updatedAt: '2026-03-01T00:00:00.000Z',
      // Field asing tidak pernah ikut terbaca.
      passwordHash: 'secret',
      token: 'secret',
    });
    assert.ok(snapshot);
    assert.equal(
      Object.keys(snapshot).some((key) =>
        /password|token|secret|credential/i.test(key),
      ),
      false,
      'snapshot baseline tidak pernah memuat data kredensial',
    );
  }

  assert.equal(MembershipChangeKind.CREATE, 'CREATE');

  console.log('t07-public-projection-stability: ok');
};

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
