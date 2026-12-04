Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class M {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f,uint dx,uint dy,uint d,IntPtr e);
  public static void Click(int x,int y,bool right){
    SetCursorPos(x,y); System.Threading.Thread.Sleep(120);
    if(right){ mouse_event(0x0008,0,0,0,IntPtr.Zero); System.Threading.Thread.Sleep(60); mouse_event(0x0010,0,0,0,IntPtr.Zero);}
    else { mouse_event(0x0002,0,0,0,IntPtr.Zero); System.Threading.Thread.Sleep(60); mouse_event(0x0004,0,0,0,IntPtr.Zero);}
  }
}
"@
[M]::Click(2248, 1420, $false)
Start-Sleep -Milliseconds 800
$root = [System.Windows.Automation.AutomationElement]::RootElement
$walker = [System.Windows.Automation.TreeWalker]::RawViewWalker
$c = $walker.GetFirstChild($root)
while ($c -ne $null) {
  if ($c.Current.ClassName -match "Overflow|Notify|Xaml") {
    Write-Output ("TOP: cls={0} name={1} rect={2}" -f $c.Current.ClassName, $c.Current.Name, $c.Current.BoundingRectangle)
    $cc = $walker.GetFirstChild($c)
    while ($cc -ne $null) {
      Write-Output ("  child: cls={0} name={1} rect={2}" -f $cc.Current.ClassName, $cc.Current.Name, $cc.Current.BoundingRectangle)
      $cc = $walker.GetNextSibling($cc)
    }
  }
  $c = $walker.GetNextSibling($c)
}
