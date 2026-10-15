$FFMPEG = "C:\Users\renoa\AppData\Local\Microsoft\WinGet\Packages\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\ffmpeg-8.1.2-full_build\bin\ffmpeg.exe"
$SRC = "apps\web\public\assets\videos\hero.mp4"
$OUT = "artifacts\hero-encode-lab"

$files = @(
  @{ id='a'; f='a_x264_1080p_crf26.mp4';       scale=$null },
  @{ id='b'; f='b_x264_1080p_crf30.mp4';       scale=$null },
  @{ id='c'; f='c_x264_1080p_crf34.mp4';       scale=$null },
  @{ id='d'; f='d_x264_720p_crf28.mp4';        scale='scale=1280:720:flags=lanczos' },
  @{ id='e'; f='e_x264_720p_crf32.mp4';        scale='scale=1280:720:flags=lanczos' },
  @{ id='f'; f='f_vp9_1080p_crf34.webm';       scale=$null },
  @{ id='g'; f='g_vp9_720p_crf34.webm';        scale='scale=1280:720:flags=lanczos' },
  @{ id='h'; f='h_av1_1080p_crf34_p6.mp4';     scale=$null },
  @{ id='i'; f='i_av1_1080p_crf38_p8.mp4';     scale=$null },
  @{ id='j'; f='j_x264_1080p_crf30_t8.mp4';    scale=$null },
  @{ id='k'; f='k_x264_1080p_crf30_t10.mp4';   scale=$null }
)

$rows = @()
foreach ($e in $files) {
  $t = Join-Path $OUT $e.f
  if ($e.scale) { $pre = "[0:v]$($e.scale),fps=30,setpts=PTS-STARTPTS[ref];[1:v]$($e.scale),fps=30,setpts=PTS-STARTPTS[out]" }
  else          { $pre = "[0:v]fps=30,setpts=PTS-STARTPTS[ref];[1:v]fps=30,setpts=PTS-STARTPTS[out]" }

  $so = & $FFMPEG -hide_banner -v info -i $SRC -i $t -lavfi "$pre;[ref][out]ssim=shortest=1" -f null - 2>&1
  $po = & $FFMPEG -hide_banner -v info -i $SRC -i $t -lavfi "$pre;[ref][out]psnr=shortest=1" -f null - 2>&1

  $ssim = $null; $psnr = $null; $tbwarn = $false
  $sl = $so | Select-String 'All:' | Select-Object -Last 1
  if ($sl -and ("$sl" -match 'All:\s*([0-9.]+)')) { $ssim = [double]$matches[1] }
  $pl = $po | Select-String 'average:' | Select-Object -Last 1
  if ($pl -and ("$pl" -match 'average:\s*([0-9.]+|inf)')) { $psnr = $matches[1] }
  if (($so + $po) -match 'not matching timebases') { $tbwarn = $true }

  $rows += [pscustomobject]@{ id=$e.id; file=$e.f; ssim=$ssim; psnr=$psnr; timebase_warning=$tbwarn }
}
$rows | Format-Table -AutoSize
$rows | ConvertTo-Json -Depth 3 | Set-Content (Join-Path $OUT "verify.json") -Encoding UTF8
