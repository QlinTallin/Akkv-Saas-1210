param(
  [Parameter(Mandatory=$true)][string]$Action,
  [int]$ProcId = 0,
  [string]$OutFile = "",
  [int]$X = 0, [int]$Y = 0, [int]$W = 0, [int]$H = 0,
  [string]$Keys = ""
)
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
using System.Collections.Generic;

public class Win {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
  [DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(IntPtr hWnd, out int pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int max);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder sb, int max);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }

  public static List<string> WindowsOf(int pid) {
    var res = new List<string>();
    EnumWindows((h, l) => {
      int p; GetWindowThreadProcessId(h, out p);
      if (p == pid) {
        var t = new StringBuilder(512); GetWindowText(h, t, 512);
        var c = new StringBuilder(256); GetClassName(h, c, 256);
        RECT r; GetWindowRect(h, out r);
        res.Add(h.ToInt64() + "|" + IsWindowVisible(h) + "|" + c.ToString() + "|" + t.ToString() + "|" + r.L + "," + r.T + "," + r.R + "," + r.B);
      }
      return true;
    }, IntPtr.Zero);
    return res;
  }

  public static IntPtr ByClass(int pid, string cls) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      int p; GetWindowThreadProcessId(h, out p);
      if (p == pid) {
        var c = new StringBuilder(256); GetClassName(h, c, 256);
        if (c.ToString() == cls) { found = h; return false; }
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }

  public static IntPtr MainHwnd(int pid) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      int p; GetWindowThreadProcessId(h, out p);
      if (p == pid && IsWindowVisible(h)) {
        var c = new StringBuilder(256); GetClassName(h, c, 256);
        if (c.ToString() == "Tauri Window") { found = h; return false; }
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
"@

Add-Type @"
using System;
using System.Runtime.InteropServices;
[StructLayout(LayoutKind.Sequential)]
public struct NidType {
  public uint cbSize; public IntPtr hWnd; public uint uID; public Guid guidItem;
}
[StructLayout(LayoutKind.Sequential)]
public struct NidRect { public int L, T, R, B; }
public class NidApi {
  [DllImport("shell32.dll", SetLastError=true)]
  public static extern int Shell_NotifyIconGetRect(ref NidType id, out NidRect rect);
}
"@

function Invoke-SendKeys([string]$s) {
  $wsh = New-Object -ComObject WScript.Shell
  $wsh.SendKeys($s)
}

switch ($Action) {
  "list" {
    [Win]::WindowsOf($ProcId) | ForEach-Object { Write-Output $_ }
  }
  "close" {
    $h = [Win]::MainHwnd($ProcId)
    if ($h -eq [IntPtr]::Zero) { Write-Output "NO_WINDOW"; exit 2 }
    [Win]::PostMessage($h, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null
    Write-Output ("SENT_WM_CLOSE " + [long]$h)
  }
  "show-state" {
    $h = [Win]::MainHwnd($ProcId)
    if ($h -eq [IntPtr]::Zero) { Write-Output "MAIN_WINDOW_NOT_VISIBLE"; exit 0 }
    Write-Output ("MAIN_WINDOW_VISIBLE " + [long]$h)
  }
  "fg" {
    $h = [Win]::GetForegroundWindow()
    $sb = New-Object Text.StringBuilder 512
    [Win]::GetWindowText($h, $sb, 512) | Out-Null
    Write-Output ("FG=" + [long]$h + " title=" + $sb.ToString())
  }
  "trayleft" {
    $h = [Win]::ByClass($ProcId, "tray_icon_app")
    if ($h -eq [IntPtr]::Zero) { Write-Output "NO_TRAY_WINDOW"; exit 2 }
    [Win]::PostMessage($h, 6002, [IntPtr]1, [IntPtr]0x0202) | Out-Null
    Write-Output ("POSTED_TRAY_LEFTCLICK " + [long]$h)
  }
  "trayright" {
    $h = [Win]::ByClass($ProcId, "tray_icon_app")
    if ($h -eq [IntPtr]::Zero) { Write-Output "NO_TRAY_WINDOW"; exit 2 }
    [Win]::SetCursorPos(700, 500) | Out-Null
    [Win]::PostMessage($h, 6002, [IntPtr]1, [IntPtr]0x0205) | Out-Null
    Write-Output ("POSTED_TRAY_RIGHTCLICK " + [long]$h)
  }
  "menus" {
    [Win]::WindowsOf($ProcId) | Where-Object { $_ -like '*|#32768|*' } | ForEach-Object { Write-Output $_ }
  }
  "keys" {
    Invoke-SendKeys $Keys
    Write-Output ("SENT_KEYS " + $Keys)
  }
  "click" {
    [Win]::SetCursorPos($X, $Y) | Out-Null
    Start-Sleep -Milliseconds 80
    [Win]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 40
    [Win]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
    Write-Output ("CLICKED " + $X + "," + $Y)
  }
  "rclick" {
    [Win]::SetCursorPos($X, $Y) | Out-Null
    Start-Sleep -Milliseconds 80
    [Win]::mouse_event(0x0008, 0, 0, 0, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 40
    [Win]::mouse_event(0x0010, 0, 0, 0, [UIntPtr]::Zero)
    Write-Output ("RIGHT_CLICKED " + $X + "," + $Y)
  }
  "mouse" {
    [Win]::SetCursorPos($X, $Y) | Out-Null
    Start-Sleep -Milliseconds 80
    if ($Keys -eq "right") {
      [Win]::mouse_event(0x0008, 0, 0, 0, [UIntPtr]::Zero)
      Start-Sleep -Milliseconds 40
      [Win]::mouse_event(0x0010, 0, 0, 0, [UIntPtr]::Zero)
    } else {
      [Win]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
      Start-Sleep -Milliseconds 40
      [Win]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
    }
    Write-Output ("MOUSE " + $Keys + " " + $X + "," + $Y)
  }
  "traytest" {
    # open overflow then click our icon; report state
    [Win]::SetCursorPos(2248, 1420) | Out-Null
    Start-Sleep -Milliseconds 100
    [Win]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 40
    [Win]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 700
    $h = [Win]::ByClass($ProcId, "tray_icon_app")
    $r = New-Object NidRect
    $nid = New-Object NidType
    $nid.cbSize = [System.Runtime.InteropServices.Marshal]::SizeOf([type]$nid.GetType())
    $nid.hWnd = $h
    $nid.uID = 2
    $hr = [NidApi]::Shell_NotifyIconGetRect([ref]$nid, [ref]$r)
    Write-Output ("ICONRECT hr=0x{0:X8} {1},{2},{3},{4}" -f $hr, $r.L, $r.T, $r.R, $r.B)
    if ($hr -eq 0) {
      $cx = [int](($r.L + $r.R) / 2); $cy = [int](($r.T + $r.B) / 2)
      [Win]::SetCursorPos($cx, $cy) | Out-Null
      Start-Sleep -Milliseconds 100
      [Win]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 40
      [Win]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
      Write-Output ("CLICKED_ICON " + $cx + "," + $cy)
    }
    Start-Sleep -Milliseconds 1500
    $vis = [Win]::MainHwnd($ProcId)
    if ($vis -eq [IntPtr]::Zero) { Write-Output "MAIN_WINDOW_NOT_VISIBLE" } else { Write-Output ("MAIN_WINDOW_VISIBLE " + [long]$vis) }
    $f = [Win]::GetForegroundWindow()
    $sb = New-Object Text.StringBuilder 512
    [Win]::GetWindowText($f, $sb, 512) | Out-Null
    Write-Output ("FG=" + [long]$f + " title=" + $sb.ToString())
  }
  "shot" {
    $b = New-Object System.Drawing.Bitmap($W, $H)
    $g = [System.Drawing.Graphics]::FromImage($b)
    $g.CopyFromScreen($X, $Y, 0, 0, (New-Object System.Drawing.Size($W, $H)))
    $b.Save($OutFile, [System.Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose(); $b.Dispose()
    Write-Output ("SAVED " + $OutFile + " " + $W + "x" + $H)
  }
  default { Write-Output "UNKNOWN_ACTION"; exit 3 }
}
