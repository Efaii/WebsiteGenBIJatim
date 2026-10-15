import { open, rename, rm, stat } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Setelan encode hero yang sudah diukur dan disetujui; angkanya ada di
 * `docs/optimization/04-kompresi-video-hero.md`.
 *
 * CRF 36 menggantikan encode 2-pass ~2650 kbps sebelumnya. Alasannya bukan
 * selera: pada footage drone kerumunan ini, durasi 17 detik penuh tidak bisa
 * turun ke ~2,4 MB lewat penurunan resolusi (720p penuh justru lebih besar dan
 * lebih lembut daripada 1080p yang dipotong) maupun lewat codec lain (VP9 dan
 * AV1 terukur LEBIH BESAR daripada sumber), sementara mempercepat video juga
 * memperbesar berkas. Jadi menurunkan kualitas adalah satu-satunya tuas yang
 * menyisakan durasi utuh dan kecepatan putar normal.
 */
export const HERO_VIDEO_ENCODE = Object.freeze({
  input: 'apps/web/public/assets/videos/hero.mp4',
  fps: 30,
  crf: 36,
  preset: 'slow',
  profile: 'high',
  level: '4.1',
});

/**
 * Poster frame pertama tidak dipasang: `HeroVideo` sengaja tidak merender
 * lapisan poster selama video aktif, dan elemen <video> baru terlihat setelah
 * `loadeddata` — atribut `poster` karena itu tidak akan pernah terlihat pada
 * periode ia dibutuhkan. Lihat catatan di `apps/web/content/home.ts`.
 */
const FASTSTART_SCAN_BYTES = 262144;

function run(command, args, { cwd = root } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    const stdout = [];
    const stderr = [];
    child.stdout.on('data', (chunk) => stdout.push(chunk));
    child.stderr.on('data', (chunk) => stderr.push(chunk));
    child.on('error', (error) => reject(new Error(`Tidak bisa menjalankan ${command}: ${error.message}`)));
    child.on('close', (code) => (code === 0
      ? resolve(Buffer.concat(stdout).toString('utf8'))
      : reject(new Error(`${path.basename(command)} keluar dengan kode ${code}: ${Buffer.concat(stderr).toString('utf8').trim().slice(0, 400)}`))));
  });
}

async function probe(ffprobe, file) {
  const json = await run(ffprobe, [
    '-v', 'error',
    '-print_format', 'json',
    '-show_format',
    '-show_streams',
    file,
  ]);
  return JSON.parse(json);
}

/** `moov` harus mendahului `mdat`, kalau tidak browser menunggu seluruh berkas sebelum frame pertama. */
async function isFastStart(file) {
  const handle = await open(file, 'r');
  try {
    const buffer = Buffer.alloc(FASTSTART_SCAN_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, FASTSTART_SCAN_BYTES, 0);
    const head = buffer.subarray(0, bytesRead);
    const moov = head.indexOf('moov');
    const mdat = head.indexOf('mdat');
    if (moov === -1 || mdat === -1) return false;
    return moov < mdat;
  } finally {
    await handle.close();
  }
}

/**
 * Menolak hasil encode yang tidak memenuhi kontrak aset hero. Dipisah dari
 * proses encode supaya bisa dipakai ulang sebagai pemeriksa berkas yang sudah
 * ada di repo, bukan hanya pada hasil yang baru dibuat.
 */
export async function verifyHeroVideo(file, { ffprobe = 'ffprobe', expectedDuration } = {}) {
  const info = await probe(ffprobe, file);
  const video = info.streams.find((stream) => stream.codec_type === 'video');
  const audio = info.streams.filter((stream) => stream.codec_type === 'audio');
  const problems = [];

  if (!video) problems.push('tidak ada stream video');
  else {
    if (video.codec_name !== 'h264') problems.push(`codec ${video.codec_name}, diharapkan h264`);
    if (video.width !== 1920 || video.height !== 1080) problems.push(`resolusi ${video.width}x${video.height}, diharapkan 1920x1080`);
    if (video.pix_fmt !== 'yuv420p') problems.push(`pix_fmt ${video.pix_fmt}, diharapkan yuv420p`);
    if (!/^30(\/1)?$/.test(video.r_frame_rate)) problems.push(`fps ${video.r_frame_rate}, diharapkan 30`);
  }
  if (audio.length > 0) problems.push(`${audio.length} stream audio, diharapkan tanpa audio`);

  const duration = Number(info.format.duration);
  if (expectedDuration !== undefined && Math.abs(duration - expectedDuration) > 0.5) {
    problems.push(`durasi ${duration.toFixed(3)}s menyimpang dari sumber ${expectedDuration.toFixed(3)}s`);
  }
  if (!(await isFastStart(file))) problems.push('moov tidak mendahului mdat (faststart tidak aktif)');

  if (problems.length > 0) throw new Error(`Hasil encode ditolak:\n- ${problems.join('\n- ')}`);

  return {
    bytes: Number(info.format.size),
    duration,
    bitrate: Number(info.format.bit_rate),
    frames: Number(video.nb_frames ?? 0),
    codec: `${video.codec_name} ${video.profile}/${video.level}`,
    resolution: `${video.width}x${video.height}`,
  };
}

/**
 * Encode hero ke berkas sementara, periksa, baru ganti berkas tujuan. Sumber
 * tidak pernah ditimpa sebelum hasilnya lolos verifikasi, jadi kegagalan di
 * tengah jalan meninggalkan aset lama tetap utuh.
 */
export async function optimizeHeroVideo({
  input = path.join(root, HERO_VIDEO_ENCODE.input),
  output = input,
  crf = HERO_VIDEO_ENCODE.crf,
  ffmpeg = process.env.FFMPEG ?? 'ffmpeg',
  ffprobe = process.env.FFPROBE ?? 'ffprobe',
  log = console.log,
} = {}) {
  const sourceBefore = await stat(input).catch(() => null);
  if (!sourceBefore) throw new Error(`Berkas sumber tidak ditemukan: ${input}`);

  const sourceProbe = await probe(ffprobe, input);
  const sourceDuration = Number(sourceProbe.format.duration);
  const sourceBitrate = Number(sourceProbe.format.bit_rate);

  // Berkas hero di repo SUDAH hasil optimasi. Menjalankan skrip ini tanpa
  // argumen pada berkas itu menambah satu generasi kehilangan kualitas, jadi
  // keadaannya diperingatkan alih-alih dibiarkan lewat tanpa suara.
  if (sourceBitrate > 0 && sourceBitrate < 1_600_000) {
    log(`Peringatan: sumber sudah ${Math.round(sourceBitrate / 1000)} kbps — kemungkinan hasil optimasi sebelumnya. `
      + 'Meng-encode ulang berkas yang sudah dikompres menambah generasi kehilangan kualitas; '
      + 'jalankan pada master asli bila masih ada.');
  }

  const temporary = `${output}.encoding.mp4`;
  await rm(temporary, { force: true });

  try {
    await run(ffmpeg, [
      '-hide_banner', '-v', 'error', '-y',
      '-i', input,
      '-vf', `fps=${HERO_VIDEO_ENCODE.fps}`,
      '-an',
      '-c:v', 'libx264',
      '-preset', HERO_VIDEO_ENCODE.preset,
      '-crf', String(crf),
      '-pix_fmt', 'yuv420p',
      '-profile:v', HERO_VIDEO_ENCODE.profile,
      '-level', HERO_VIDEO_ENCODE.level,
      '-movflags', '+faststart',
      temporary,
    ]);

    const result = await verifyHeroVideo(temporary, { ffprobe, expectedDuration: sourceDuration });
    await rename(temporary, output);

    const savedBytes = sourceBefore.size - result.bytes;
    const savedPercent = (savedBytes / sourceBefore.size) * 100;
    log(`hero.mp4: ${sourceBefore.size.toLocaleString('en-US')} -> ${result.bytes.toLocaleString('en-US')} byte `
      + `(hemat ${savedPercent.toFixed(1)}%)`);
    log(`  ${result.resolution} ${result.codec} ${result.frames} frame, ${result.duration.toFixed(3)}s, `
      + `${Math.round(result.bitrate / 1000)} kbps, tanpa audio, faststart aktif`);

    return { ...result, previousBytes: sourceBefore.size, savedBytes, savedPercent };
  } finally {
    await rm(temporary, { force: true });
  }
}

function parseArguments(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (flag === '--input') { options.input = path.resolve(root, value); index += 1; }
    else if (flag === '--output') { options.output = path.resolve(root, value); index += 1; }
    else if (flag === '--crf') { options.crf = Number(value); index += 1; }
    else if (flag === '--check') { options.checkOnly = value; index += 1; }
    else if (flag === '--help' || flag === '-h') options.help = true;
    else throw new Error(`Argumen tidak dikenal: ${flag}`);
  }
  return options;
}

const USAGE = `Optimasi video hero (default: ${HERO_VIDEO_ENCODE.input})

  node scripts/optimize-hero-video.mjs [--input <berkas>] [--output <berkas>] [--crf <n>]
  node scripts/optimize-hero-video.mjs --check <berkas>

Tanpa argumen, berkas hero di apps/web/public/assets/videos/hero.mp4 di-encode
ulang di tempat dengan setelan yang sudah disetujui (CRF ${HERO_VIDEO_ENCODE.crf}).
Berkas sumber tidak ditimpa sebelum hasilnya lolos verifikasi.

Pakai --input untuk meng-encode master asli. Meng-encode ulang berkas hero yang
sudah terpasang hanya menambah generasi kehilangan kualitas tanpa menghemat
banyak, dan keadaannya diperingatkan saat dijalankan.`;

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    console.log(USAGE);
  } else if (options.checkOnly) {
    const report = await verifyHeroVideo(path.resolve(root, options.checkOnly), { ffprobe: process.env.FFPROBE ?? 'ffprobe' });
    console.log(`OK: ${report.resolution} ${report.codec}, ${report.duration.toFixed(3)}s, `
      + `${report.bytes.toLocaleString('en-US')} byte, ${Math.round(report.bitrate / 1000)} kbps`);
  } else {
    await optimizeHeroVideo(options);
  }
}
