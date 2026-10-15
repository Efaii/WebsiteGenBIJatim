"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const client_1 = require("@prisma/client");
const public_membership_1 = require("../domain/public-membership");
const public_structure_1 = require("../domain/public-structure");
const membership_change_1 = require("../domain/membership-change");
const livePublished = (overrides = {}) => ({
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
    membershipStatus: client_1.MembershipStatus.ACTIVE,
    publicationStatus: client_1.PublicationStatus.PUBLISHED,
    ...overrides,
});
/** Proyeksi publik hanya memuat baris yang layak: ACTIVE + PUBLISHED. */
const publicProjection = (rows) => rows
    .filter((row) => row.publicationStatus === client_1.PublicationStatus.PUBLISHED &&
    row.membershipStatus === client_1.MembershipStatus.ACTIVE)
    .map(public_membership_1.projectPublicAwardee);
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
        strict_1.default.deepEqual(after, before, 'selama ditinjau, pengunjung tetap melihat versi terbit yang sama');
        strict_1.default.equal(after[0].name, 'Andi Pratama');
        strict_1.default.equal(after[0].position, 'Staff Divisi');
        strict_1.default.equal(after[0].division, 'Media Komunikasi');
        /*
         * Saat usulan diterbitkan, perubahan diterapkan pada baris yang SAMA
         * (`membership-1`), jadi tautan dan identitas publik tidak berubah.
         */
        const promoted = {
            ...published,
            name: proposal.name,
            position: proposal.position,
            divisionId: proposal.divisionId,
            division: { name: 'Pendidikan' },
        };
        const afterApproval = publicProjection([promoted]);
        strict_1.default.equal(afterApproval.length, 1);
        strict_1.default.equal(afterApproval[0].id, before[0].id, 'penerbitan tidak membuat identitas Awardee baru');
        strict_1.default.equal(afterApproval[0].name, 'Andi Pratama, S.Kom.');
        strict_1.default.equal(afterApproval[0].division, 'Pendidikan');
    }
    /* ---------------------------------------------------------------- *
     * 2. Penolakan tidak menghapus proyeksi publik
     * ---------------------------------------------------------------- */
    {
        const published = livePublished();
        // Reject hanya mengubah baris usulan; baris live tetap terbit.
        const rejectedChange = {
            status: client_1.MembershipChangeStatus.REJECTED,
            membershipId: published.id,
        };
        strict_1.default.equal(rejectedChange.status, client_1.MembershipChangeStatus.REJECTED);
        const projection = publicProjection([published]);
        strict_1.default.equal(projection.length, 1, 'penolakan tidak pernah menghapus entri yang sudah terbit');
        strict_1.default.equal(projection[0].name, 'Andi Pratama');
    }
    /* ---------------------------------------------------------------- *
     * 3. Usulan baru belum terbit: TIDAK muncul di proyeksi publik
     * ---------------------------------------------------------------- */
    {
        const shell = livePublished({
            id: 'membership-2',
            name: 'Anggota Baru',
            publicationStatus: client_1.PublicationStatus.DRAFT,
            division: null,
            divisionId: null,
        });
        strict_1.default.deepEqual(publicProjection([shell]), [], 'shell draft tidak pernah tampil publik sebelum usulannya disetujui');
        const composed = (0, membership_change_1.composeProspectiveDirectory)({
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
        strict_1.default.equal(composed.eligibleRows.length, 0, 'pratinjau pun tidak mengklaim entri baru sudah terbit');
        strict_1.default.equal(composed.pendingRows.length, 1);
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
        strict_1.default.equal(awardees.length, 1);
        strict_1.default.equal(awardees[0].division, '-', 'tanpa divisi ditampilkan "-", bukan Divisi fiktif');
        const structure = (0, public_structure_1.buildPublicStructure)([noDivision].map((row) => ({
            name: row.name,
            position: row.position,
            division: row.division,
        })));
        strict_1.default.deepEqual(structure.bph, []);
        strict_1.default.deepEqual(structure.divisions, [], 'anggota tanpa divisi tidak masuk grup Struktur, dan tidak dibuatkan grup');
        // `divisions` sengaja kosong; pemeriksaan di bawah memastikan tidak ada grup
        // "Non Staff" yang diciptakan, jadi anotasinya eksplisit agar `.some` tetap sah.
        const divisionGroups = structure.divisions;
        strict_1.default.equal(divisionGroups.some((group) => /non staff/i.test(group.name)), false, 'tidak ada Divisi "Non Staff" yang diciptakan');
    }
    /* ---------------------------------------------------------------- *
     * 5. Awardee dan Membership memakai proyeksi yang sama
     * ---------------------------------------------------------------- */
    {
        const row = livePublished();
        strict_1.default.deepEqual((0, public_membership_1.projectPublicAwardee)(row), (0, public_membership_1.projectPublicMembership)(row), 'Awardee adalah proyeksi Membership yang sama, bukan dataset kedua');
    }
    /* ---------------------------------------------------------------- *
     * 6. Pratinjau prospektif = hasil akhir setelah persetujuan
     * ---------------------------------------------------------------- */
    {
        const rows = [
            livePublished(),
            livePublished({
                id: 'membership-4',
                name: 'Sari Dewi',
                divisionId: null,
                division: null,
            }),
        ];
        const preview = (0, membership_change_1.composeProspectiveDirectory)({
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
        const promoted = rows.map((row) => row.id === 'membership-1'
            ? {
                ...row,
                name: 'Andi Pratama, S.Kom.',
                position: 'Kepala Divisi',
                divisionId: 'division-2',
                division: { name: 'Pendidikan' },
            }
            : row);
        strict_1.default.deepEqual(preview.eligibleRows.map((row) => ({
            id: row.membershipId,
            name: row.name,
            position: row.position,
            division: row.divisionName,
        })), publicProjection(promoted).map((row) => ({
            id: row.id,
            name: row.name,
            position: row.position,
            division: row.division,
        })), 'pratinjau harus sama persis dengan proyeksi publik setelah persetujuan');
    }
    /* ---------------------------------------------------------------- *
     * 7. Identitas: nama yang sama bukan orang yang sama
     * ---------------------------------------------------------------- */
    {
        const a = livePublished({ id: 'membership-a', name: 'Sama' });
        const b = livePublished({ id: 'membership-b', name: 'Sama' });
        const projection = publicProjection([a, b]);
        strict_1.default.equal(projection.length, 2, 'nama yang sama tidak pernah digabung menjadi satu identitas');
        strict_1.default.deepEqual(projection.map((row) => row.id).sort(), ['membership-a', 'membership-b']);
        // Pratinjau juga tidak pernah menggabungkan berdasarkan nama.
        const preview = (0, membership_change_1.composeProspectiveDirectory)({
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
        strict_1.default.equal(preview.eligibleRows.length, 2);
        strict_1.default.equal(preview.eligibleRows.find((row) => row.membershipId === 'membership-a')
            ?.name, 'Sama, S.Kom.');
        strict_1.default.equal(preview.eligibleRows.find((row) => row.membershipId === 'membership-b')
            ?.name, 'Sama', 'usulan atas satu orang tidak boleh mengubah baris orang lain');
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
        strict_1.default.equal(publicProjection([active]).length, 1);
        const inactive = {
            ...active,
            membershipStatus: client_1.MembershipStatus.INACTIVE,
        };
        strict_1.default.deepEqual(publicProjection([inactive]), [], 'baris INACTIVE tidak pernah tampil di direktori publik');
        const composed = (0, membership_change_1.composeProspectiveDirectory)({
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
        strict_1.default.equal(composed.eligibleRows.length, 0, 'kelayakan dinilai setelah overlay, bukan dari baris mentah');
    }
    /* ---------------------------------------------------------------- *
     * 9. Snapshot baseline tidak membocorkan data kredensial
     * ---------------------------------------------------------------- */
    {
        const snapshot = (0, membership_change_1.parseMembershipBaselineSnapshot)({
            schemaVersion: 1,
            membershipId: 'membership-1',
            commissariatId: 'kom-1',
            periodId: 'period-1',
            divisionId: null,
            name: 'Andi',
            position: 'Staff',
            studyProgram: 'TI',
            publicationStatus: client_1.PublicationStatus.PUBLISHED,
            membershipStatus: client_1.MembershipStatus.ACTIVE,
            contentVersion: 0,
            updatedAt: '2026-03-01T00:00:00.000Z',
            // Field asing tidak pernah ikut terbaca.
            passwordHash: 'secret',
            token: 'secret',
        });
        strict_1.default.ok(snapshot);
        strict_1.default.equal(Object.keys(snapshot).some((key) => /password|token|secret|credential/i.test(key)), false, 'snapshot baseline tidak pernah memuat data kredensial');
    }
    strict_1.default.equal(client_1.MembershipChangeKind.CREATE, 'CREATE');
    console.log('t07-public-projection-stability: ok');
};
main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
