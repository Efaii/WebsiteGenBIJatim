$ErrorActionPreference = 'Continue'

$FFMPEG = "C:\Users\renoa\AppData\Local\Microsoft\WinGet\Packages\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\ffmpeg-8.1.2-full_build\bin\ffmpeg.exe"
$FFPROBE = "C:\Users\renoa\AppData\Local\Microsoft\WinGet\Packages\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\ffmpeg-8.1.2-full_build\bin\ffprobe.exe"
$SRC = "apps\web\public\assets\videos\hero.mp4"
$OUT = "artifacts\hero-encode-lab"
$LOG = Join-Path $OUT "encode-log.txt"
$JSON = Join-Path $OUT "results.json"

if (Test-Path $LOG) { Remove-Item $LOG -Force }

function Log($m) {
    $line = "$m"
    Write-Output $line
    Add-Content -Path $LOG -Value $line
}

& $FFMPEG -hide_banner -version 2>&1 | Select-Object -First 1 | ForEach-Object { Log "FFMPEG: $_" }
Log "SRC: $SRC"
Log "START: $(Get-Date -Format o)"

# ---- encode spec table -------------------------------------------------
# scale: null for 1080p, 'scale=1280:720:flags=lanczos' for 720p
$specs = @(
    [pscustomobject]@{ id='a'; label='x264 1080p CRF26 slow'; res='1920x1080'; codec='libx264'; crf='26'; preset='slow'
        out='a_x264_1080p_crf26.mp4';          scale=$null; trim=$null; codecArgs=@('-c:v','libx264','-preset','slow','-crf','26','-movflags','+faststart') },
    [pscustomobject]@{ id='b'; label='x264 1080p CRF30 slow'; res='1920x1080'; codec='libx264'; crf='30'; preset='slow'
        out='b_x264_1080p_crf30.mp4';          scale=$null; trim=$null; codecArgs=@('-c:v','libx264','-preset','slow','-crf','30','-movflags','+faststart') },
    [pscustomobject]@{ id='c'; label='x264 1080p CRF34 slow'; res='1920x1080'; codec='libx264'; crf='34'; preset='slow'
        out='c_x264_1080p_crf34.mp4';          scale=$null; trim=$null; codecArgs=@('-c:v','libx264','-preset','slow','-crf','34','-movflags','+faststart') },
    [pscustomobject]@{ id='d'; label='x264 720p CRF28 slow';  res='1280x720';  codec='libx264'; crf='28'; preset='slow'
        out='d_x264_720p_crf28.mp4';           scale='scale=1280:720:flags=lanczos'; trim=$null; codecArgs=@('-c:v','libx264','-preset','slow','-crf','28','-movflags','+faststart') },
    [pscustomobject]@{ id='e'; label='x264 720p CRF32 slow';  res='1280x720';  codec='libx264'; crf='32'; preset='slow'
        out='e_x264_720p_crf32.mp4';           scale='scale=1280:720:flags=lanczos'; trim=$null; codecArgs=@('-c:v','libx264','-preset','slow','-crf','32','-movflags','+faststart') },
    [pscustomobject]@{ id='f'; label='VP9 1080p CRF34 row-mt'; res='1920x1080'; codec='libvpx-vp9'; crf='34'; preset='deadline good (default)'
        out='f_vp9_1080p_crf34.webm';          scale=$null; trim=$null; codecArgs=@('-c:v','libvpx-vp9','-crf','34','-b:v','0','-row-mt','1') },
    [pscustomobject]@{ id='g'; label='VP9 720p CRF34 row-mt';  res='1280x720';  codec='libvpx-vp9'; crf='34'; preset='deadline good (default)'
        out='g_vp9_720p_crf34.webm';           scale='scale=1280:720:flags=lanczos'; trim=$null; codecArgs=@('-c:v','libvpx-vp9','-crf','34','-b:v','0','-row-mt','1') },
    [pscustomobject]@{ id='h'; label='AV1 1080p CRF34 preset6'; res='1920x1080'; codec='libsvtav1'; crf='34'; preset='6'
        out='h_av1_1080p_crf34_p6.mp4';        scale=$null; trim=$null; codecArgs=@('-c:v','libsvtav1','-crf','34','-preset','6','-movflags','+faststart') },
    [pscustomobject]@{ id='i'; label='AV1 1080p CRF38 preset8'; res='1920x1080'; codec='libsvtav1'; crf='38'; preset='8'
        out='i_av1_1080p_crf38_p8.mp4';        scale=$null; trim=$null; codecArgs=@('-c:v','libsvtav1','-crf','38','-preset','8','-movflags','+faststart') },
    [pscustomobject]@{ id='j'; label='x264 1080p CRF30 slow -t 8';  res='1920x1080'; codec='libx264'; crf='30'; preset='slow'
        out='j_x264_1080p_crf30_t8.mp4';       scale=$null; trim='8';  codecArgs=@('-c:v','libx264','-preset','slow','-crf','30','-movflags','+faststart') },
    [pscustomobject]@{ id='k'; label='x264 1080p CRF30 slow -t 10'; res='1920x1080'; codec='libx264'; crf='30'; preset='slow'
        out='k_x264_1080p_crf30_t10.mp4';      scale=$null; trim='10'; codecArgs=@('-c:v','libx264','-preset','slow','-crf','30','-movflags','+faststart') }
)

$results = New-Object System.Collections.Generic.List[object]

foreach ($s in $specs) {
    $target = Join-Path $OUT $s.out
    Log ""
    Log "==== [$($s.id)] $($s.label) -> $($s.out) ===="

    $args = @('-hide_banner','-v','error','-y','-i',$SRC)
    if ($s.trim) { $args += @('-t', $s.trim) }
    $args += @('-an','-r','30','-pix_fmt','yuv420p')
    if ($s.scale) { $args += @('-vf', $s.scale) }
    $args += $s.codecArgs
    $args += $target

    Log ("CMD: ffmpeg " + ($args -join ' '))

    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $encOut = & $FFMPEG @args 2>&1
    $encExit = $LASTEXITCODE
    $sw.Stop()
    $encodeSec = [math]::Round($sw.Elapsed.TotalSeconds, 2)

    if ($encExit -ne 0) {
        Log "ENCODE FAILED exit=$encExit after ${encodeSec}s"
        Log ("STDERR: " + ($encOut -join "`n"))
        $results.Add([pscustomobject]@{
            id=$s.id; label=$s.label; res=$s.res; codec=$s.codec; crf=$s.crf; preset=$s.preset
            out=$s.out; bytes=$null; mb=$null; bitrate_kbps=$null; ssim=$null; psnr=$null
            encode_sec=$encodeSec; frames=$null; status="ENCODE FAILED exit=$encExit"; error=($encOut -join ' | ')
        })
        continue
    }
    if ($encOut) { Log ("STDERR(non-fatal): " + ($encOut -join "`n")) }

    if (-not (Test-Path $target)) {
        Log "OUTPUT MISSING"
        $results.Add([pscustomobject]@{ id=$s.id; label=$s.label; res=$s.res; codec=$s.codec; crf=$s.crf; preset=$s.preset
            out=$s.out; bytes=$null; mb=$null; bitrate_kbps=$null; ssim=$null; psnr=$null
            encode_sec=$encodeSec; frames=$null; status="OUTPUT MISSING"; error='' })
        continue
    }

    $bytes = (Get-Item $target).Length
    $mb = [math]::Round($bytes / 1MB, 3)

    # ---- ffprobe measured bitrate + frames + real resolution
    $pj = & $FFPROBE -hide_banner -v error -show_format -show_streams -of json $target 2>&1
    $probe = $pj | ConvertFrom-Json
    $fmtBr = $probe.format.bit_rate
    $st = $probe.streams | Where-Object { $_.codec_type -eq 'video' } | Select-Object -First 1
    $stBr = $st.bit_rate
    $measured = if ($stBr -and $stBr -ne 'N/A') { [int]$stBr } else { [int]$fmtBr }
    $frames = $st.nb_frames
    $realRes = "$($st.width)x$($st.height)"
    $dur = $st.duration
    $encName = $st.codec_name

    Log "SIZE: $bytes bytes ($mb MB)"
    Log "BITRATE: stream=$stBr format=$fmtBr measured_used=$measured bps"
    Log "STREAM: $realRes $encName frames=$frames duration=$dur"

    # ---- SSIM + PSNR vs source (whole clip; shortest=1 so shortened outputs compare on their length)
    $vf = $s.scale
    if ($vf) {
        $lavfiSsim = "[0:v]$vf[ref];[1:v]$vf[out];[ref][out]ssim=shortest=1"
        $lavfiPsnr = "[0:v]$vf[ref];[1:v]$vf[out];[ref][out]psnr=shortest=1"
    } else {
        $lavfiSsim = "ssim=shortest=1"
        $lavfiPsnr = "psnr=shortest=1"
    }

    Log "SSIM compare (view comparison resolution: $(if($vf){'1280x720'}else{'1920x1080'}))"
    $sw2 = [System.Diagnostics.Stopwatch]::StartNew()
    $ssimOut = & $FFMPEG -hide_banner -v info -i $SRC -i $target -lavfi $lavfiSsim -f null - 2>&1
    $ssimExit = $LASTEXITCODE
    $sw2.Stop()
    $ssimSec = [math]::Round($sw2.Elapsed.TotalSeconds, 2)

    $ssim = $null
    $ssimLine = $ssimOut | Select-String -Pattern 'SSIM' | Select-Object -Last 1
    if ($ssimLine -and ("$ssimLine" -match 'All:\s*([0-9.]+)')) { $ssim = [double]$matches[1] }
    if ($ssimExit -ne 0 -or -not $ssim) { Log ("SSIM FAILED exit=$ssimExit out=" + ($ssimOut -join ' | ')) }

    Log "PSNR compare"
    $sw3 = [System.Diagnostics.Stopwatch]::StartNew()
    $psnrOut = & $FFMPEG -hide_banner -v info -i $SRC -i $target -lavfi $lavfiPsnr -f null - 2>&1
    $psnrExit = $LASTEXITCODE
    $sw3.Stop()
    $psnrSec = [math]::Round($sw3.Elapsed.TotalSeconds, 2)

    $psnr = $null
    $psnrLine = $psnrOut | Select-String -Pattern 'average:' | Select-Object -Last 1
    if ($psnrLine -and ("$psnrLine" -match 'average:\s*([0-9.]+|inf)')) { $psnr = $matches[1] }
    if ($psnrExit -ne 0 -or -not $psnr) { Log ("PSNR FAILED exit=$psnrExit out=" + ($psnrOut -join ' | ')) }

    Log "SSIM All: $ssim   PSNR average: $psnr"
    Log "compare time: ssim=${ssimSec}s psnr=${psnrSec}s"

    $results.Add([pscustomobject]@{
        id=$s.id; label=$s.label; res=$s.res; codec=$s.codec; crf=$s.crf; preset=$s.preset; out=$s.out
        bytes=$bytes; mb=$mb; bitrate_kbps=[math]::Round($measured/1000, 1); bitrate_bps=$measured
        ssim=$ssim; psnr=$psnr; encode_sec=$encodeSec; frames=$frames; actual_res=$realRes
        ssim_compare_sec=$ssimSec; psnr_compare_sec=$psnrSec; status='OK'; error=''
    })
}

# ---- disk before/after ------------------------------------------------
$drive = Get-PSDrive C
Log ""
Log "DISK: used=$($drive.Used) free=$($drive.Free)"

$results | ConvertTo-Json -Depth 5 | Set-Content -Path $JSON -Encoding UTF8
Log "WROTE: $JSON"
Log "DONE: $(Get-Date -Format o)"
