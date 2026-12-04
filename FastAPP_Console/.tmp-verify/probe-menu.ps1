param([int]$ProcId = 15632)
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
using System.Collections.Generic;
public class P {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
  [DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(IntPtr hWnd, out int pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int max);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder sb, int max);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr w, IntPtr l);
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
  public static void RClick(int x, int y) {
    SetCursorPos(x, y); System.Threading.Thread.Sleep(80);
    mouse_event(0x0008,0,0,0,UIntPtr.Zero); System.Threading.Thread.Sleep(40);
    mouse_event(0x0010,0,0,0,UIntPtr.Zero);
  }
  public static void Click(int x, int y) {
    SetCursorPos(x, y); System.Threading.Thread.Sleep(80);
    mouse_event(0x0002,0,0,0,UIntPtr.Zero); System.Threading.Thread.Sleep(40);
    mouse_event(0x0004,0,0,0,UIntPtr.Zero);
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
$fg = [P]::GetForegroundWindow()
Write-Output ("fg_before=" + [P]::Describe($fg))
function GetState([int]$pid) { if ([P]::TauriMain($pid) -ne [IntPtr]::Zero) { return "VISIBLE" } else { return "HIDDEN" } }
$h = [P]::TauriMain($ProcId)
Write-Output ("state=" + (GetState $ProcId))
if ($h -ne [IntPtr]::Zero) {
  [void][P]::PostMessage($h, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)
  Start-Sleep -Milliseconds 900
  Write-Output ("state_after_close=" + (GetState $ProcId))
}
$hr = 0; $r = [P]::IconRect($ProcId, [ref]$hr)
Write-Output ("icon hr=0x{0:X8} {1},{2},{3},{4}" -f $hr, $r[0], $r[1], $r[2], $r[3])
$cx = [int](($r[0] + $r[2]) / 2); $cy = [int](($r[1] + $r[3]) / 2)
[P]::RClick($cx, $cy)
for ($i = 0; $i -lt 20; $i++) {
  Start-Sleep -Milliseconds 150
  $m = [P]::MenuHwnd($ProcId)
  if ($m -ne [IntPtr]::Zero) { Write-Output ("menu at " + (($i+1)*150) + "ms " + [P]::Describe($m)); break }
}
if ([P]::MenuHwnd($ProcId) -eq [IntPtr]::Zero) { Write-Output "MENU_NEVER_OPENED" }
$fg2 = [P]::GetForegroundWindow()
Write-Output ("fg_after=" + [P]::Describe($fg2))
