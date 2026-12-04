param([int]$ProcId = 15632, [int]$Downs = 1, [switch]$HideFirst)
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
using System.Collections.Generic;
public class MS {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
  [DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(IntPtr hWnd, out int pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int max);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder sb, int max);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] public struct NID { public uint cbSize; public IntPtr hWnd; public uint uID; public Guid guidItem; }
  [DllImport("shell32.dll", SetLastError=true)] public static extern int Shell_NotifyIconGetRect(ref NID id, out RECT rect);
  public static IntPtr ByClass(int pid, string cls) {
    IntPtr f = IntPtr.Zero;
    EnumWindows((h, l) => { int p; GetWindowThreadProcessId(h, out p);
      var c = new StringBuilder(256); GetClassName(h, c, 256);
      if (p == pid && c.ToString() == cls) { f = h; return false; } return true; }, IntPtr.Zero);
    return f;
  }
  public static IntPtr TauriMain(int pid) {
    IntPtr f = IntPtr.Zero;
    EnumWindows((h, l) => { int p; GetWindowThreadProcessId(h, out p);
      var c = new StringBuilder(256); GetClassName(h, c, 256);
      if (p == pid && c.ToString() == "Tauri Window" && IsWindowVisible(h)) { f = h; return false; } return true; }, IntPtr.Zero);
    return f;
  }
  public static IntPtr MenuHwnd(int pid) {
    IntPtr f = IntPtr.Zero;
    EnumWindows((h, l) => { int p; GetWindowThreadProcessId(h, out p);
      var c = new StringBuilder(256); GetClassName(h, c, 256);
      if (p == pid && c.ToString() == "#32768" && IsWindowVisible(h)) { f = h; return false; } return true; }, IntPtr.Zero);
    return f;
  }
  public static int[] IconRect(int pid, out int hr) {
    var h = ByClass(pid, "tray_icon_app");
    var nid = new NID();
    nid.cbSize = (uint)Marshal.SizeOf(typeof(NID));
    nid.hWnd = h; nid.uID = 2;
    var r = new RECT();
    hr = Shell_NotifyIconGetRect(ref nid, out r);
    return new int[] { r.L, r.T, r.R, r.B };
  }
  public static void Click(int x, int y, bool right) {
    SetCursorPos(x, y); System.Threading.Thread.Sleep(80);
    if (right) { mouse_event(0x0008,0,0,0,UIntPtr.Zero); System.Threading.Thread.Sleep(40); mouse_event(0x0010,0,0,0,UIntPtr.Zero); }
    else { mouse_event(0x0002,0,0,0,UIntPtr.Zero); System.Threading.Thread.Sleep(40); mouse_event(0x0004,0,0,0,UIntPtr.Zero); }
  }
  public static string State(int pid) {
    var v = TauriMain(pid);
    return (v == IntPtr.Zero) ? "HIDDEN" : ("VISIBLE " + v.ToInt64());
  }
  public static string Describe(IntPtr h) {
    var t = new StringBuilder(256); GetWindowText(h, t, 256);
    var c = new StringBuilder(256); GetClassName(h, c, 256);
    int pid; GetWindowThreadProcessId(h, out pid);
    RECT r; GetWindowRect(h, out r);
    return "hwnd=" + ((long)h) + " class=" + c + " title=" + t + " pid=" + pid + " visible=" + IsWindowVisible(h) + " rect=" + r.L + "," + r.T + "," + r.R + "," + r.B;
  }
}
"@
$wsh = New-Object -ComObject WScript.Shell
$fg = [MS]::GetForegroundWindow()
Write-Output ("fg=" + [MS]::Describe($fg))
Write-Output ("state_before=" + [MS]::State($ProcId))
if ($HideFirst) {
  $h = [MS]::TauriMain($ProcId)
  if ($h -ne [IntPtr]::Zero) {
    [void][MS]::PostMessage($h, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)
    Start-Sleep -Milliseconds 900
    Write-Output ("state_after_close=" + [MS]::State($ProcId))
  }
}
$hr = 0; $r = [MS]::IconRect($ProcId, [ref]$hr)
if ($hr -ne 0) { Write-Output "ICON_NOT_IN_TRAY hr=$hr"; exit 2 }
$cx = [int](($r[0] + $r[2]) / 2); $cy = [int](($r[1] + $r[3]) / 2)
[MS]::Click($cx, $cy, $true)
Start-Sleep -Milliseconds 500
$mh = [MS]::MenuHwnd($ProcId)
if ($mh -eq [IntPtr]::Zero) { Write-Output "MENU_NOT_OPEN"; exit 3 }
Write-Output ("menu_open=" + [MS]::Describe($mh))
for ($i = 0; $i -lt $Downs; $i++) { $wsh.SendKeys("{DOWN}"); Start-Sleep -Milliseconds 160 }
$wsh.SendKeys("{ENTER}")
Start-Sleep -Milliseconds 1500
Write-Output ("state_after=" + [MS]::State($ProcId))
Write-Output ("menu_after=" + ([MS]::MenuHwnd($ProcId) -ne [IntPtr]::Zero))
