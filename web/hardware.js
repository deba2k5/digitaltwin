// Checks a browser is not allowed to make. The person runs one read-only Windows command and pastes back what it copied.
export const COMMAND = String.raw`& {
$ErrorActionPreference='SilentlyContinue'; $ProgressPreference='SilentlyContinue'
Write-Host 'Reading this computer. Nothing is changed or sent.'
$since=(Get-Date).AddDays(-30)
function Log($from,$ids){ $e=@(); foreach($p in $from){ try{ $e+=@(Get-WinEvent -FilterHashtable @{LogName='System';ProviderName=$p;Id=$ids;StartTime=$since} -ErrorAction Stop) }catch{} }
 $l=$e | Sort-Object TimeCreated -Descending | Select-Object -First 1; $t=$null; if($l){$t=$l.TimeCreated.ToString('yyyy-MM-dd HH:mm')}; @{n=$e.Count;last=$t} }
$r=@{v=1}
$r.log=$false; try{ $null=Get-WinEvent -LogName System -MaxEvents 1 -ErrorAction Stop; $r.log=$true }catch{}
$r.reset=Log @('Display') @(4101); $r.nvidia=Log @('nvlddmkm') @(13,14,153); $r.whea=Log @('Microsoft-Windows-WHEA-Logger') @(1,18,20)
$r.off=Log @('Microsoft-Windows-Kernel-Power') @(41); $r.hot=Log @('Microsoft-Windows-Kernel-Power') @(86)
$r.disk=Log @('disk','Microsoft-Windows-Ntfs','Ntfs') @(7,11,51,55)
$bad=Get-CimInstance Win32_PnPEntity -Filter 'ConfigManagerErrorCode<>0' -ErrorVariable pe
if(-not $pe){ $r.devices=@($bad | Where-Object {$_.ConfigManagerErrorCode -notin 22,45} | ForEach-Object {@{name=$_.Name;code=$_.ConfigManagerErrorCode}}) }
$z=(Get-CimInstance Win32_PerfFormattedData_Counters_ThermalZoneInformation | Measure-Object Temperature -Maximum).Maximum
if($z -gt 273){ $r.zone=[double]$z-273.15 }
$smi=(Get-Command nvidia-smi).Source
if($smi){ $r.gpu="$(& $smi --query-gpu=temperature.gpu,fan.speed,name --format=csv,noheader,nounits | Select-Object -First 1)"
 $r.heat="$(& $smi --query-gpu=clocks_event_reasons_counters.sw_thermal_slowdown,clocks_event_reasons_counters.hw_thermal_slowdown --format=csv,noheader,nounits | Select-Object -First 1)" }
$r.disks=@(Get-PhysicalDisk | ForEach-Object { $c=$_ | Get-StorageReliabilityCounter; @{name=$_.FriendlyName;health="$($_.HealthStatus)";wear=$c.Wear;temp=$c.Temperature;errors=$c.ReadErrorsUncorrected} })
$s=Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='$env:SystemDrive'"; if($s){ $r.free=[double]$s.FreeSpace; $r.size=[double]$s.Size }
$f=Join-Path $env:TEMP 'twinge-battery.xml'; $null=powercfg /batteryreport /xml /output $f
if(Test-Path $f){ $x=[xml](Get-Content $f -Raw); $r.battery=@($x.BatteryReport.Batteries.Battery | Where-Object {$_} | ForEach-Object {@{design=[double]$_.DesignCapacity;full=[double]$_.FullChargeCapacity;cycles=[double]$_.CycleCount}}); Remove-Item $f }
Set-Clipboard ('TWINGE ' + ($r | ConvertTo-Json -Compress -Depth 4))
Write-Host 'Done and copied. Go back to Twinge and press Paste result.'
}
`;

const list = v => v == null ? [] : Array.isArray(v) ? v : [v], num = v => { const n = typeof v === 'number' ? v : parseFloat(v); return Number.isFinite(n) ? n : null; };

export function read(text, laptop = true) {
  const at = text.indexOf('TWINGE {'), end = text.lastIndexOf('}'); if (at < 0 || end < at) return null;
  let d; try { d = JSON.parse(text.slice(at + 7, end + 1)); } catch { return null; } if (d?.v !== 1) return null;
  const R = [], add = (name, status, text, fix = '') => R.push({ group: 'PC', name, status, text, fix: status === 'ok' ? '' : fix });
  const clean = 'Clear the vents and check that the fans spin. If it stays, clean the inside or renew the thermal paste.';
  const [gt, fan] = (d.gpu || '').split(',').map(num), zone = num(d.zone);
  if (gt != null) add('GPU temperature', gt >= 85 ? 'bad' : 'ok', `${Math.round(gt)} °C when the command ran.`, clean);
  if (zone != null) add('System temperature', zone >= 95 ? 'note' : 'ok', `${Math.round(zone)} °C in the warmest zone Windows reports, when the command ran.`, clean);
  if (gt == null && zone == null) add('Temperature', 'unknown', 'Windows gave no temperature reading on this computer.', 'The Twinge program can read more sensors.');
  const h = (d.heat || '').split(',').map(num).filter(v => v != null), hs = h.length ? Math.max(...h) / 1e6 : null;
  if (hs != null) add('GPU slowed by heat', hs >= 60 ? 'note' : 'ok', hs < 1 ? 'Not since the graphics driver started.' : `For ${hs < 90 ? Math.round(hs) + ' seconds' : Math.round(hs / 60) + ' minutes'} since the graphics driver started.`, clean);
  if (fan != null) add('Fans', 'ok', `The GPU fan reports ${Math.round(fan)}%.${fan === 0 ? ' Many fans stop when the GPU is cool.' : ''}`);
  const logs = [['hot', 'Shutdowns caused by heat', 'bad', clean],
    ['reset', 'Graphics driver resets', 'bad', 'Update the GPU driver. If resets go on at stock settings, suspect the GPU or its power.'],
    ['nvidia', 'NVIDIA driver errors', 'note', 'A few can come from one app. Many of them, with crashes, point to the driver or GPU.'],
    ['whea', 'Hardware errors (WHEA)', 'bad', 'Remove any overclock or undervolt, update the BIOS, then run Windows Memory Diagnostic.'],
    ['off', 'Sudden power-offs', 'note', 'Expected if you held the power button or the battery ran out. Otherwise check heat and the charger.'],
    ['disk', 'Drive errors', 'bad', "Back up your files now, then check the drive with its maker's tool."]];
  if (!d.log) add('Windows error log', 'unknown', 'The log could not be read.');
  else for (const [k, name, level, fix] of logs) { const e = d[k]; if (!e) add(name, 'unknown', 'The log did not answer.'); else add(name, e.n ? level : 'ok', e.n ? `${e.n} in the last 30 days, latest ${e.last}.` : 'None in the last 30 days.', fix); }
  if (d.devices !== undefined) { const b = list(d.devices); add('Device drivers', b.length ? 'bad' : 'ok', b.length ? b.slice(0, 4).map(x => `${x.name || 'Unknown device'} (code ${x.code})`).join(', ') : 'Every device reports that it works.', 'Open Device Manager and reinstall the driver for the listed device.'); }
  else add('Device drivers', 'unknown', 'Windows did not answer the device query.');
  const D = list(d.disks); if (!D.length) add('Drive health', 'unknown', 'Windows did not list a drive.');
  D.forEach((x, i) => {
    const wear = num(x.wear), err = num(x.errors), known = x.health && x.health !== 'Unknown', sick = known && x.health !== 'Healthy';
    add(D.length > 1 ? `Drive ${i + 1} health` : 'Drive health', sick || err ? 'bad' : wear >= 80 ? 'note' : known ? 'ok' : 'unknown',
      `${x.name || 'Drive'}: ${known ? x.health.toLowerCase() : 'no health status'}${wear != null ? `, ${wear}% of its rated life used` : ''}${num(x.temp) ? `, ${x.temp} °C` : ''}${err ? `, ${err} unreadable reads` : ''}.`, known ? 'Back up your files now and plan to replace this drive.' : 'Use the drive maker\'s tool to read its health.');
  });
  if (num(d.size)) { const p = d.free / d.size * 100; add('Free space', p < 10 ? 'note' : 'ok', `${Math.round(d.free / 1e9)} GB free of ${Math.round(d.size / 1e9)} GB on the Windows drive.`, 'Free some space. Windows and SSDs slow down when nearly full.'); }
  const B = list(d.battery).filter(b => num(b.design) > 0 && num(b.full) > 0);
  if (B.length) { const de = B.reduce((a, b) => a + b.design, 0), fu = B.reduce((a, b) => a + b.full, 0), p = Math.round(Math.min(1, fu / de) * 100), c = Math.max(...B.map(b => num(b.cycles) || 0)); add('Battery wear', p < 50 ? 'bad' : p < 80 ? 'note' : 'ok', `Holds ${p}% of its original charge (${(fu / 1000).toFixed(0)} of ${(de / 1000).toFixed(0)} Wh)${c ? ` after ${c} cycles` : ''}.`, p < 50 ? 'Replace the battery.' : 'Expect shorter time away from the charger.'); }
  else if (laptop) add('Battery wear', 'unknown', 'Windows returned no battery report.');
  return R;
}
