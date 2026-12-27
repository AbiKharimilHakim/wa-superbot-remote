#!/usr/bin/env node
/**
 * Super-Bot Windows Laptop Bridge Agent (jalan diam-diam di background saat Windows menyala):
 * - Polling GET /api/laptop/pending setiap 3 detik ke server Railway
 * - Hanya mengeksekusi perintah aman berbasis whitelist (Chrome, YouTube, Spotify, Media Keys, App aman, Status, Lock Screen)
 * - Tidak ada eksekusi shell bebas dari input WA.
 */

import 'dotenv/config';
import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BASE_URL = (process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
const TOKEN = (process.env.LAPTOP_BRIDGE_TOKEN || process.env.IOS_BRIDGE_TOKEN || '').trim();
const POLL_MS = Math.max(1500, Number(process.env.LAPTOP_POLL_MS) || 3000);
const HOSTNAME = os.hostname();

if (!BASE_URL || !TOKEN) {
  console.error('❌ PUBLIC_BASE_URL dan LAPTOP_BRIDGE_TOKEN (atau IOS_BRIDGE_TOKEN) wajib ada di .env');
  process.exit(1);
}

const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe')
];

const SPOTIFY_CANDIDATES = [
  path.join(process.env.LOCALAPPDATA || '', 'Microsoft\\WindowsApps\\Spotify.exe'),
  path.join(process.env.APPDATA || '', 'Spotify\\Spotify.exe')
];

function findExisting(paths) {
  return paths.find((p) => p && fs.existsSync(p)) || null;
}

function runDetached(exe, args = []) {
  const child = spawn(exe, args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: false
  });
  child.unref();
}

function runPowerShell(script) {
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script],
      { timeout: 15_000 },
      (err, stdout, stderr) => {
        if (err) return reject(new Error(stderr?.trim() || err.message));
        resolve(String(stdout || '').trim());
      }
    );
  });
}

function openUrlInChrome(rawUrl) {
  const safeUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
  const chrome = findExisting(CHROME_CANDIDATES);
  if (chrome) {
    runDetached(chrome, [safeUrl]);
    return { browser: 'Google Chrome', url: safeUrl };
  }
  runDetached('cmd.exe', ['/c', 'start', '', safeUrl]);
  return { browser: 'Default Browser', url: safeUrl };
}

/**
 * Jika sudah ada jendela Chrome yang tab aktifnya YouTube, timpa URL langsung di tab yang sama (Ctrl+L -> Ctrl+V -> Enter).
 * Mengembalikan true jika berhasil menimpa tab YouTube, atau false jika tidak ditemukan tab YouTube aktif.
 */
async function replaceActiveYouTubeTab(url) {
  const safeEscaped = String(url || '').replace(/'/g, "''");
  const ps = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class ChromeWin {
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
}
"@
$ytWin = Get-Process chrome -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -match 'YouTube' } | Select-Object -First 1
if (-not $ytWin) { Write-Output 'NO_YT_TAB'; exit 0 }
if ([ChromeWin]::IsIconic($ytWin.MainWindowHandle) -or $${keepChromeMaximized ? 'true' : 'false'}) {
  [ChromeWin]::ShowWindow($ytWin.MainWindowHandle, 3) | Out-Null
}
[ChromeWin]::SetForegroundWindow($ytWin.MainWindowHandle) | Out-Null
Start-Sleep -Milliseconds 250
Set-Clipboard -Value '${safeEscaped}'
[System.Windows.Forms.SendKeys]::SendWait('^l')
Start-Sleep -Milliseconds 150
[System.Windows.Forms.SendKeys]::SendWait('^v')
Start-Sleep -Milliseconds 120
[System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
Write-Output 'REPLACED_OK'
`;
  try {
    const out = await runPowerShell(ps);
    return out.includes('REPLACED_OK');
  } catch {
    return false;
  }
}

let activeScrollJob = null;
let keepChromeMaximized = true;

function cancelActiveScrollJob() {
  if (!activeScrollJob) return false;
  activeScrollJob.cancelled = true;
  if (activeScrollJob.timerId) {
    clearTimeout(activeScrollJob.timerId);
  }
  activeScrollJob = null;
  return true;
}

async function controlChromeBrowser(command, count = 1, delaySeconds = 0) {
  if (command === 'stop_scroll') {
    const stopped = cancelActiveScrollJob();
    return {
      ok: true,
      message: stopped ? 'Auto-scroll berjeda dihentikan.' : 'Tidak ada auto-scroll yang sedang berjalan.'
    };
  }

  if (command === 'maximize' || command === 'minimize' || command === 'restore') {
    keepChromeMaximized = command === 'maximize';
    const swCode = command === 'maximize' ? 3 : command === 'minimize' ? 6 : 9;
    const labelMap = {
      maximize: 'Jendela Chrome diperbesar penuh (Maximize □)',
      minimize: 'Jendela Chrome dikecilkan ke taskbar (Minimize —)',
      restore: 'Jendela Chrome dikembalikan ke ukuran sedang (Restore)'
    };
    const psWin = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class ChromeResizeWin {
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
}
"@
$wins = Get-Process chrome -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }
$win = $wins | Where-Object { $_.MainWindowTitle -match 'TikTok|Instagram|YouTube' } | Select-Object -First 1
if (-not $win) { $win = $wins | Select-Object -First 1 }
if (-not $win) { Write-Output 'NO_CHROME'; exit 0 }
[ChromeResizeWin]::ShowWindow($win.MainWindowHandle, ${swCode}) | Out-Null
${command !== 'minimize' ? '[ChromeResizeWin]::SetForegroundWindow($win.MainWindowHandle) | Out-Null' : ''}
Write-Output "OK:$($win.MainWindowTitle)"
`;
    const out = await runPowerShell(psWin);
    if (out.includes('NO_CHROME')) {
      return { ok: false, message: 'Tidak ada jendela Google Chrome yang sedang terbuka.' };
    }
    return { ok: true, message: labelMap[command] };
  }

  const keyMap = {
    unmute_player: { key: 'm', label: 'Unmute/Mute player (M)' },
    next_video: { key: '{DOWN}', label: 'Video berikutnya (Down)' },
    prev_video: { key: '{UP}', label: 'Video sebelumnya (Up)' },
    scroll_down: { key: '{PGDN}', label: 'Scroll ke bawah (PageDown)' },
    scroll_up: { key: '{PGUP}', label: 'Scroll ke atas (PageUp)' },
    play_pause_player: { key: ' ', label: 'Play/Pause player (Space)' },
    fullscreen: { key: 'f', label: 'Fullscreen (F)' }
  };
  const cfg = keyMap[command];
  if (!cfg) throw new Error(`Perintah remote Chrome tidak dikenal: ${command}`);

  const safeDelay = Math.round(Number(delaySeconds) || 0);
  if (safeDelay >= 3) {
    const clampedDelay = Math.max(3, Math.min(120, safeDelay));
    const totalSteps = Math.max(1, Math.min(20, Math.round(Number(count) || 1)));
    cancelActiveScrollJob();
    const job = { cancelled: false, timerId: null, done: 0, total: totalSteps };
    activeScrollJob = job;

    const scheduleStep = () => {
      if (job.cancelled) return;
      job.timerId = setTimeout(async () => {
        if (job.cancelled) return;
        try {
          await controlChromeBrowser(command, 1, 0);
        } catch {
          // Abaikan error sementara
        }
        job.done += 1;
        if (job.cancelled) return;
        if (job.done < job.total) {
          scheduleStep();
        } else {
          if (activeScrollJob === job) activeScrollJob = null;
          await sendReport({
            action: 'browser_control',
            status: 'selesai',
            message: `Auto-scroll selesai (${job.total}x ${cfg.label}, jeda ${clampedDelay} detik).`
          });
        }
      }, clampedDelay * 1000);
    };

    scheduleStep();
    return {
      ok: true,
      message: `Auto-scroll dimulai: ${totalSteps}x ${cfg.label} setiap ${clampedDelay} detik (kirim "stop scroll" kapan saja untuk berhenti).`
    };
  }

  const safeCount = Math.max(1, Math.min(5, Math.round(Number(count) || 1)));

  const ps = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class ChromeCtrlWin {
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
}
"@
$wins = Get-Process chrome -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }
$win = $wins | Where-Object { $_.MainWindowTitle -match 'TikTok|Instagram|YouTube' } | Select-Object -First 1
if (-not $win) { $win = $wins | Select-Object -First 1 }
if (-not $win) { Write-Output 'NO_CHROME'; exit 0 }
if ([ChromeCtrlWin]::IsIconic($win.MainWindowHandle) -or $${keepChromeMaximized ? 'true' : 'false'}) {
  [ChromeCtrlWin]::ShowWindow($win.MainWindowHandle, 3) | Out-Null
}
[ChromeCtrlWin]::SetForegroundWindow($win.MainWindowHandle) | Out-Null
Start-Sleep -Milliseconds 250
for ($i = 0; $i -lt ${safeCount}; $i++) {
  [System.Windows.Forms.SendKeys]::SendWait('${cfg.key}')
  if (${safeCount} -gt 1) { Start-Sleep -Milliseconds 350 }
}
Write-Output "OK:$($win.MainWindowTitle)"
`;
  const out = await runPowerShell(ps);
  if (out.includes('NO_CHROME')) {
    return { ok: false, message: 'Tidak ada jendela Google Chrome yang sedang terbuka.' };
  }
  return { ok: true, message: `${cfg.label}${safeCount > 1 ? ` ${safeCount}x` : ''} dikirim ke Chrome.` };
}

/**
 * Tutup tab YouTube (aman: tidak menyentuh tab WhatsApp) atau tab Chrome aktif.
 */
async function closeChromeTab(target = 'youtube') {
  const onlyYt = target !== 'active';
  const filterExpr = onlyYt
    ? "$_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -match 'YouTube'"
    : "$_.MainWindowHandle -ne 0";
  const ps = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class ChromeCloseWin {
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
}
"@
$win = Get-Process chrome -ErrorAction SilentlyContinue | Where-Object { ${filterExpr} } | Select-Object -First 1
if (-not $win) { Write-Output 'NOT_FOUND'; exit 0 }
if ([ChromeCloseWin]::IsIconic($win.MainWindowHandle)) {
  [ChromeCloseWin]::ShowWindow($win.MainWindowHandle, 3) | Out-Null
}
[ChromeCloseWin]::SetForegroundWindow($win.MainWindowHandle) | Out-Null
Start-Sleep -Milliseconds 250
[System.Windows.Forms.SendKeys]::SendWait('^w')
Write-Output "CLOSED:$($win.MainWindowTitle)"
`;
  const out = await runPowerShell(ps);
  if (out.includes('NOT_FOUND')) {
    return { closed: false, message: 'Tidak ditemukan tab YouTube yang sedang aktif di jendela Chrome.' };
  }
  return { closed: true, message: `Tab ditutup (${out.replace(/^CLOSED:/, '').slice(0, 80)}).` };
}

async function resolveTopYouTubeUrl(query) {
  const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(searchUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8'
      },
      signal: controller.signal
    }).finally(() => clearTimeout(timer));
    if (res.ok) {
      const html = await res.text();
      const m = html.match(/"videoId":"([a-zA-Z0-9_-]{11})"/);
      if (m) {
        return `https://www.youtube.com/watch?v=${m[1]}`;
      }
    }
  } catch {
    // Fallback ke halaman hasil pencarian YouTube
  }
  return searchUrl;
}

async function sendMediaKey(command, level = null) {
  if (command === 'set_volume') {
    const pct = Math.max(0, Math.min(100, Math.round(Number(level ?? 50))));
    const upSteps = Math.round(pct / 2); // Setiap ketukan VK_VOLUME_UP di Windows = +2%
    const psSet = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class VolSetter {
  [DllImport("user32.dll")]
  public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  public static void Tap(byte vk, int count, int delayMs) {
    for (int i = 0; i < count; i++) {
      keybd_event(vk, 0, 0, UIntPtr.Zero);
      keybd_event(vk, 0, 2, UIntPtr.Zero);
      if (delayMs > 0) System.Threading.Thread.Sleep(delayMs);
    }
  }
}
"@
[VolSetter]::Tap(0xAE, 50, 3)
[VolSetter]::Tap(0xAF, ${upSteps}, 5)
`;
    await runPowerShell(psSet);
    return `Volume laptop diatur ke ${pct}%.`;
  }

  const vkMap = {
    play_pause: { vk: 0xB3, count: 1 },
    next: { vk: 0xB0, count: 1 },
    prev: { vk: 0xB1, count: 1 },
    mute: { vk: 0xAD, count: 1 },
    volume_up: { vk: 0xAF, count: 5 },
    volume_down: { vk: 0xAE, count: 5 }
  };
  const cfg = vkMap[command];
  if (!cfg) throw new Error(`Perintah media tidak dikenal: ${command}`);

  const ps = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class MediaKeySender {
  [DllImport("user32.dll")]
  public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  public static void Tap(byte vk, int count) {
    for (int i = 0; i < count; i++) {
      keybd_event(vk, 0, 0, UIntPtr.Zero);
      keybd_event(vk, 0, 2, UIntPtr.Zero);
      System.Threading.Thread.Sleep(40);
    }
  }
}
"@
[MediaKeySender]::Tap(${cfg.vk}, ${cfg.count})
`;
  await runPowerShell(ps);
  return `Tombol media "${command}" dijalankan.`;
}

async function getLaptopSystemInfo() {
  const totalGb = (os.totalmem() / (1024 ** 3)).toFixed(1);
  const usedGb = ((os.totalmem() - os.freemem()) / (1024 ** 3)).toFixed(1);
  const uptimeHours = (os.uptime() / 3600).toFixed(1);

  let battery = null;
  let charging = false;
  try {
    const out = await runPowerShell(
      'Get-CimInstance Win32_Battery | Select-Object -First 1 EstimatedChargeRemaining, BatteryStatus | ConvertTo-Json -Compress'
    );
    if (out) {
      const parsed = JSON.parse(out);
      if (parsed.EstimatedChargeRemaining !== undefined) {
        battery = Number(parsed.EstimatedChargeRemaining);
        charging = parsed.BatteryStatus === 2 || parsed.BatteryStatus === 6 || parsed.BatteryStatus === 7;
      }
    }
  } catch {
    // Desktop / baterai tidak terbaca
  }

  return {
    hostname: HOSTNAME,
    battery,
    charging,
    ramUsedGb: usedGb,
    ramTotalGb: totalGb,
    uptimeHours
  };
}

async function openWhitelistedApp(app) {
  const chrome = findExisting(CHROME_CANDIDATES);
  const spotify = findExisting(SPOTIFY_CANDIDATES);

  switch (app) {
    case 'chrome':
      if (chrome) runDetached(chrome);
      else runDetached('cmd.exe', ['/c', 'start', '', 'chrome']);
      return 'Google Chrome dibuka.';
    case 'edge':
      runDetached('cmd.exe', ['/c', 'start', '', 'msedge']);
      return 'Microsoft Edge dibuka.';
    case 'spotify':
      if (spotify) runDetached(spotify);
      else runDetached('cmd.exe', ['/c', 'start', '', 'spotify:']);
      return 'Spotify dibuka.';
    case 'vscode':
      runDetached('cmd.exe', ['/c', 'start', '', 'code']);
      return 'VS Code dibuka.';
    case 'notepad':
      runDetached('notepad.exe');
      return 'Notepad dibuka.';
    case 'calculator':
      runDetached('calc.exe');
      return 'Kalkulator dibuka.';
    case 'explorer':
      runDetached('explorer.exe');
      return 'File Explorer dibuka.';
    case 'whatsapp':
      runDetached('cmd.exe', ['/c', 'start', '', 'whatsapp:']);
      return 'WhatsApp dibuka.';
    case 'word':
      runDetached('cmd.exe', ['/c', 'start', '', 'winword']);
      return 'Microsoft Word dibuka.';
    case 'excel':
      runDetached('cmd.exe', ['/c', 'start', '', 'excel']);
      return 'Microsoft Excel dibuka.';
    case 'powerpoint':
      runDetached('cmd.exe', ['/c', 'start', '', 'powerpnt']);
      return 'Microsoft PowerPoint dibuka.';
    default:
      throw new Error(`Aplikasi "${app}" tidak didukung.`);
  }
}

async function sendReport(payload) {
  try {
    await fetch(`${BASE_URL}/api/laptop/report`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-laptop-token': TOKEN
      },
      body: JSON.stringify({ hostname: HOSTNAME, ...payload })
    });
  } catch (err) {
    console.warn('[LAPTOP-AGENT] Gagal kirim laporan:', err.message);
  }
}

async function executeCommand(cmd) {
  const { action, params = {} } = cmd;
  console.log(`[LAPTOP-AGENT] Eksekusi ${cmd.id}: ${action}`, JSON.stringify(params));

  if (action === 'open_url') {
    const res = openUrlInChrome(params.url);
    await sendReport({ action, status: 'berhasil', message: `Dibuka di ${res.browser}: ${res.url}` });
    return;
  }

  if (action === 'search_web') {
    const url = `https://www.google.com/search?q=${encodeURIComponent(params.query || '')}`;
    const res = openUrlInChrome(url);
    await sendReport({ action, status: 'berhasil', message: `Pencarian Google "${params.query}" dibuka di ${res.browser}.` });
    return;
  }

  if (action === 'play_youtube') {
    const targetUrl = params.url
      ? params.url
      : await resolveTopYouTubeUrl(params.query || '');
    const replaceTab = params.replaceTab !== false;
    if (replaceTab) {
      const replaced = await replaceActiveYouTubeTab(targetUrl);
      if (replaced) {
        await sendReport({
          action,
          status: 'berhasil',
          message: `Tab YouTube diganti langsung di tab yang sama: ${targetUrl}`
        });
        return;
      }
    }
    const res = openUrlInChrome(targetUrl);
    await sendReport({
      action,
      status: 'berhasil',
      message: `YouTube dibuka di ${res.browser}: ${res.url}`
    });
    return;
  }

  if (action === 'close_tab') {
    const res = await closeChromeTab(params.target || 'youtube');
    await sendReport({
      action,
      status: res.closed ? 'berhasil' : 'info',
      message: res.message
    });
    return;
  }

  if (action === 'browser_control') {
    const res = await controlChromeBrowser(params.command, params.count || 1, params.delaySeconds || 0);
    await sendReport({
      action,
      status: res.ok ? 'berhasil' : 'info',
      message: res.message
    });
    return;
  }

  if (action === 'play_spotify') {
    const q = String(params.query || '').trim();
    const rawUrl = String(params.url || '').trim();
    const spotifyExe = findExisting(SPOTIFY_CANDIDATES);

    if (params.preferWeb || !spotifyExe) {
      const webUrl = rawUrl || `https://open.spotify.com/search/${encodeURIComponent(q)}`;
      const res = openUrlInChrome(webUrl);
      await sendReport({
        action,
        status: 'berhasil',
        message: `Spotify Web dibuka di ${res.browser}: ${res.url}`
      });
      return;
    }

    // Ubah link open.spotify.com/track/<id> menjadi spotify:track:<id> agar langsung buka app Desktop
    const trackMatch = rawUrl.match(/spotify\.com\/(track|playlist|album|artist)\/([a-zA-Z0-9]+)/i);
    const spotifyUri = trackMatch
      ? `spotify:${trackMatch[1].toLowerCase()}:${trackMatch[2]}`
      : `spotify:search:${encodeURIComponent(q)}`;

    await runPowerShell(`
Start-Process "${spotifyUri}"
Start-Sleep -Milliseconds 1800
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class WinFocus {
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
}
"@
$sp = Get-Process Spotify -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if ($sp) {
  [WinFocus]::ShowWindow($sp.MainWindowHandle, 9) | Out-Null
  [WinFocus]::SetForegroundWindow($sp.MainWindowHandle) | Out-Null
}
`);
    await sendReport({
      action,
      status: 'berhasil',
      message: `Spotify Desktop dibuka ke depan layar (${q || spotifyUri}). Jika Spotify Free belum otomatis memutar, klik Play atau pakai \`/laptop yt ${q}\` biar langsung bunyi otomatis!`
    });
    return;
  }

  if (action === 'media_control') {
    const msg = await sendMediaKey(params.command, params.level);
    await sendReport({
      action,
      status: 'berhasil',
      message: msg
    });
    return;
  }

  if (action === 'open_app') {
    const msg = await openWhitelistedApp(params.app);
    await sendReport({ action, status: 'berhasil', message: msg });
    return;
  }

  if (action === 'get_status') {
    const info = await getLaptopSystemInfo();
    await sendReport({ action, status: 'online', ...info, message: 'Laptop menyala & terhubung ke Super-Bot.' });
    return;
  }

  if (action === 'lock_screen') {
    runDetached('rundll32.exe', ['user32.dll,LockWorkStation']);
    await sendReport({ action, status: 'berhasil', message: 'Layar laptop Windows telah dikunci.' });
    return;
  }
}

async function pollOnce() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const res = await fetch(`${BASE_URL}/api/laptop/pending`, {
      headers: {
        'x-laptop-token': TOKEN,
        'x-laptop-host': HOSTNAME,
        'x-laptop-platform': `${os.platform()}-${os.arch()}`
      },
      signal: controller.signal
    });
    if (!res.ok) return;
    const data = await res.json();
    if (data?.hasCommand && data.action && data.action !== 'none') {
      await executeCommand(data);
    }
  } catch (err) {
    // Diam-diam coba lagi di polling berikutnya saat jaringan sempat putus
    if (process.env.DEBUG_LAPTOP_AGENT === 'true') {
      console.warn('[LAPTOP-AGENT] Poll error:', err.message);
    }
  } finally {
    clearTimeout(timer);
  }
}

console.log(`💻 Super-Bot Laptop Agent aktif di ${HOSTNAME} -> ${BASE_URL} (poll ${POLL_MS}ms)`);
pollOnce();
setInterval(pollOnce, POLL_MS);
