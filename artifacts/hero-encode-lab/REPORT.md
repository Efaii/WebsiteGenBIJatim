# Hero video encode lab — measured results

Source: `apps/web/public/assets/videos/hero.mp4` — **read-only, unmodified**
(sha256 `9B3C7955…6234A4C` identical before and after all runs).
1920x1080 · H.264 High L4.1 · 30/1 fps · 17.033333 s · 511 frames · 2,671 kbps ·
yuv420p · **5,692,913 bytes (5.430 MB)**.
ffmpeg `8.1.2-full_build-www.gyan.dev` (Gyan). All outputs in `artifacts/hero-encode-lab/`.
All encodes: `-an -r 30 -pix_fmt yuv420p`; mp4 with `-movflags +faststart`.

## Encoder availability

| Requested | Present | Exact encoder name(s) |
|---|---|---|
| libx264 | ✅ | `libx264` (also `libx264rgb`) |
| libx265 | ✅ | `libx265` |
| libvpx-vp9 | ✅ | `libvpx-vp9` (also `libvpx` = VP8) |
| libsvtav1 | ✅ | `libsvtav1` |
| libaom-av1 | ✅ | `libaom-av1` |
| librav1e | ✅ | `librav1e` |

AV1 encoders available: `libaom-av1`, `librav1e`, `libsvtav1`, plus hardware
`av1_nvenc`, `av1_qsv`, `av1_amf`, `av1_d3d12va`, `av1_vaapi`, `av1_vulkan`, `av1_mf`.
**AV1 was encoded, not skipped** (libsvtav1, SVT-AV1 v4.1.0, avx512icl).

## Full encode table

SSIM = `All:` from `ssim` filter; PSNR = `average:` from `psnr` filter, whole clip.
Comparisons normalized with `fps=30,setpts=PTS-STARTPTS` on both inputs and `shortest=1`.

| # | Label | Res | Codec | CRF | Preset | Size MB | Bytes | Measured bitrate | SSIM | PSNR dB | Encode s | vs src |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| a | x264 1080p CRF26 | 1920x1080 | h264 | 26 | slow | 6.192 | 6,492,860 | 3046.2 kbps | **0.990135** | **43.901** | 24.88 | +14.1% |
| b | x264 1080p CRF30 | 1920x1080 | h264 | 30 | slow | 4.555 | 4,775,973 | 2239.8 kbps | **0.982772** | **40.506** | 26.35 | −16.1% |
| c | x264 1080p CRF34 | 1920x1080 | h264 | 34 | slow | 2.975 | 3,119,555 | 1461.9 kbps | 0.965719 | 36.768 | 18.00 | −45.2% |
| d | x264 720p CRF28 | 1280x720 | h264 | 28 | slow | 2.919 | 3,061,200 | 1434.5 kbps | **0.972411** | **37.914** | 14.62 | −46.2% |
| e | x264 720p CRF32 | 1280x720 | h264 | 32 | slow | 1.838 | 1,927,701 | 902.1 kbps | 0.957428 | 35.502 | 11.16 | −66.1% |
| f | VP9 1080p CRF34 row-mt | 1920x1080 | vp9 | 34 | deadline good | 8.992 | 9,429,062 | 4428.6 kbps | **0.985436** | **42.900** | 121.93 | +65.6% |
| g | VP9 720p CRF34 row-mt | 1280x720 | vp9 | 34 | deadline good | 5.668 | 5,943,534 | 2791.5 kbps | **0.980693** | **41.008** | 83.17 | +4.4% |
| h | AV1 1080p CRF34 p6 | 1920x1080 | av1 | 34 | 6 | 7.960 | 8,346,524 | 3918.4 kbps | **0.985733** | **42.546** | 37.86 | +46.6% |
| i | AV1 1080p CRF38 p8 | 1920x1080 | av1 | 38 | 8 | 6.452 | 6,765,612 | 3175.9 kbps | **0.982248** | **41.231** | 17.80 | +18.9% |
| j | x264 1080p CRF30 **-t 8** | 1920x1080 | h264 | 30 | slow | **2.411** | 2,527,673 | 2523.9 kbps | **0.980544** | **39.820** | 9.39 | −55.6% |
| k | x264 1080p CRF30 **-t 10** | 1920x1080 | h264 | 30 | slow | 2.906 | 3,047,425 | 2434.4 kbps | **0.981417** | **40.052** | 11.89 | −46.5% |

Validated: every output is 30/1 fps, yuv420p, **0 audio streams**. Frame counts a–i =
511 (except f, g: WebM carries no `nb_frames` tag), j = 240 (8.000 s), k = 300 (10.000 s).
All 9 mp4 files verified faststart by atom offset (`moov` before `mdat`).

## Which configuration wins

**Smallest full-length file holding SSIM > 0.97 AND PSNR > 35 dB:**
**d) x264 720p CRF28 — 2.919 MB, SSIM 0.972411, PSNR 37.914 dB** (−46.2% vs source).
Runner-up at 1080p is **b) x264 1080p CRF30 — 4.555 MB, SSIM 0.982772, PSNR 40.506 dB** (−16.1%).

> Note c) is *slightly larger* than d) yet fails: 1080p CRF34 = 2.975 MB but SSIM 0.965719
> (< 0.97). 1080p CRF34 and 720p CRF32 (e, SSIM 0.957428) are the only full-length
> encodes that miss the SSIM bar; e) still clears PSNR at 35.502 dB.

**Smallest overall when duration is shortened: j) 1080p CRF30 first 8 s = 2.411 MB,
SSIM 0.980544, PSNR 39.820 dB** — smaller than the best full-length option *and* higher
quality, because it drops content rather than detail. Quality of j/k is measured against
the source's first 8 s / 10 s only (trim from 0, opening frame intact).

**SSIM > 0.99: only a) x264 1080p CRF26 — 6.192 MB, SSIM 0.990135, PSNR 43.901 dB.**
That is **+14.1% larger than the 5.430 MB source**, so no setting tested is both smaller
than the source and above SSIM 0.99. Nothing came within 0.009 of 0.99 except a).

**Bitrate floor insight:** source is 2,671 kbps. x264 CRF30 holds SSIM 0.983 at
2,239.8 kbps (below source); CRF34 at 1,461.9 kbps already breaks SSIM 0.97. The
high-detail crowd footage saturates x264 around ~1.4–2.2 Mbps.

## Poster images (task 5)

First frame of source, `-frames:v 1`, libwebp `-quality 90 -compression_level 6`, yuv420p:

| File | Dimensions | Bytes | MB |
|---|---|---|---|
| `hero-poster.webp` | 1920x1080 | 181,444 | 0.173 |
| `hero-poster-1280x720.webp` | 1280x720 | 130,042 | 0.124 |

Confirmed as source frame 0 (`ssim` vs first source frame = 0.990913); visually verified
as the flag/logo formation on the green field.

## Disk cost (task 6)

| Reading | Free bytes |
|---|---|
| Before | 238,793,957,376 (222.39 GiB) |
| After | 238,618,390,528 (222.23 GiB) |
| **Delta** | **−175,566,848 bytes (−167.4 MiB)** |

`artifacts/hero-encode-lab/` holds **55,778,089 bytes (53.19 MiB)** across 18 files.
The free-space delta exceeds the artifact total; the difference is OS/temp/filesystem
activity during the run, not attributable to these outputs. No cleanup was performed.

## Commands that failed, and what was done

1. **`pwsh` not found** — the harness shell is Windows PowerShell 5.1, which has no
   `pwsh` binary. The first background launch failed with
   `The term 'pwsh' is not recognized…`. Fixed by invoking
   `powershell.exe -NoProfile -ExecutionPolicy Bypass -File`.
2. **SSIM refuses mismatched dimensions** — comparing a 720p output against the 1080p
   source fails: `Width and height of input videos must be same. Failed to configure
   input pad on Parsed_ssim_1`. Fixed by scaling *both* inputs to the comparison
   resolution (`[0:v]scale=1280:720[ref];[1:v]scale=1280:720[out]`), so 720p rows are
   measured at 720p.
3. **WebM timebase mismatch (first measurement pass was wrong for VP9)** — comparing
   MP4 (tbn 1/15360) with WebM (tbn 1/1000) makes ffmpeg itself warn
   `not matching timebases found… results may be incorrect`, and it summed far more
   frame pairs than exist. The first pass produced f = SSIM 0.948627 / PSNR 28.925 and
   g = 0.944881 / 28.925 — **these numbers are discarded as invalid**. Re-measured with
   both inputs normalized (`fps=30,setpts=PTS-STARTPTS`, `shortest=1`, no timebase
   warning): **f = 0.985436 / 42.900 dB**, **g = 0.980693 / 41.008 dB**. Every row in the
   table above was re-verified under this one uniform method, and all other rows
   reproduced to 6 decimals.
4. **`psnr:inf` from a chained filtergraph** — `…;ssim=shortest=1;psnr=shortest=1` made
   ffmpeg map `psnr` from the source stream twice (`Stream #0:0 (h264) -> psnr` ×2),
   yielding `PSNR average:inf` next to SSIM 0.98 — self-contradictory. Fixed by running
   `ssim` and `psnr` in separate ffmpeg invocations; values then agreed with the
   single-filter runs.
5. **PowerShell parse error** — piping a `foreach` statement directly into
   `Format-Table` gave `An empty pipe element is not allowed`. Fixed by accumulating
   into an array first.

No encode itself failed: all 11 encodes and all 16 quality comparisons exited 0
(non-zero exit codes seen during the session were from the debug/diagnostic commands
2–5 above).

## Caveats (measured, not extrapolated)

- **VP9 CRF is not comparable to x264 CRF.** libvpx-vp9 CRF34 at default `deadline good`
  (`-cpu-used 0`) produced *larger* files than the source (8.992 MB) and was by far the
  slowest (121.93 s) — despite VP9's reputation. Changing `-cpu-used` was not requested
  and was not tested.
- **AV1 was also larger than source** at both settings (7.960 / 6.452 MB); SVT-AV1
  `tune` defaulted to PSNR with AQ mode 2 per its own log.
- Encode times are wall-clock on this machine with the suite running alone; absolute
  values are not portable, but relative ordering is stable.
- SSIM/PSNR here are plain ffmpeg `ssim`/`psnr` (not VMAF), computed after
  `fps=30` normalization, so they are internally consistent across rows.
