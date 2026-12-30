# STEP 14 평가 음성 생성(Windows 전용 — 생성 결과 FLAC는 저장소에 커밋되어 CI는 이 스크립트 없이 사용)
# 사용: powershell -File apps/ai-server/evaluation/stt/generate-tts.ps1
# 출력: apps/ai-server/evaluation/stt/audio/{sampleId}.wav (16 kHz mono PCM16, 이후 make_flac.py가 FLAC로 변환)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$manifest = Get-Content -Raw -Encoding UTF8 (Join-Path $here 'dataset.manifest.json') | ConvertFrom-Json
$outDir = Join-Path $here 'audio'
New-Item -ItemType Directory -Force $outDir | Out-Null
$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
foreach ($s in $manifest.samples) {
  $syn = New-Object System.Speech.Synthesis.SpeechSynthesizer
  $syn.SelectVoice('Microsoft Heami Desktop')
  $syn.Rate = 0
  $wav = Join-Path $outDir ($s.sampleId + '.wav')
  $syn.SetOutputToWaveFile($wav, $fmt)
  $syn.Speak($s.text)
  $syn.Dispose()
}
Write-Output ("generated " + $manifest.samples.Count)
