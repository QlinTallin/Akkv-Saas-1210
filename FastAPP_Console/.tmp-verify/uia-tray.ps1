param([string]$Action = "dump", [string]$NameMatch = "")
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

function Dump-Element($el, $depth, $maxDepth) {
  if ($depth -gt $maxDepth) { return }
  try {
    $r = $el.Current.BoundingRectangle
    $line = ("{0}{1} | class={2} | aid={3} | rect={4},{5},{6},{7} | ctrl={8}" -f ("  " * $depth), $el.Current.Name, $el.Current.ClassName, $el.Current.AutomationId, [int]$r.X, [int]$r.Y, [int]$r.Width, [int]$r.Height, $el.Current.ControlType.ProgrammaticName)
    Write-Output $line
    $walk = [System.Windows.Automation.TreeWalker]::ControlViewWalker
    $c = $walk.GetFirstChild($el)
    while ($c -ne $null) {
      Dump-Element $c ($depth+1) $maxDepth
      $c = $walk.GetNextSibling($c)
    }
  } catch { }
}

$root = [System.Windows.Automation.AutomationElement]::RootElement
$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ClassNameProperty, "Shell_TrayWnd")
$tray = $root.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
if ($tray -eq $null) { Write-Output "NO_SHELL_TRAY"; exit 1 }

switch ($Action) {
  "dump" {
    Write-Output "=== Shell_TrayWnd ==="
    Dump-Element $tray 0 4
  }
  "overflow" {
    $cond2 = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ClassNameProperty, "NotifyIconOverflowWindow")
    $ov = $root.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond2)
    if ($ov -eq $null) { Write-Output "NO_OVERFLOW_WINDOW" } else {
      Write-Output "=== Overflow ==="
      Dump-Element $ov 0 4
    }
  }
  "find" {
    # find all elements of any depth whose name contains NameMatch
    $all = $tray.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
    foreach ($e in $all) {
      try {
        if ($e.Current.Name -like "*$NameMatch*") {
          $r = $e.Current.BoundingRectangle
          Write-Output ("MATCH name={0} class={1} rect={2},{3},{4},{5}" -f $e.Current.Name, $e.Current.ClassName, [int]$r.X, [int]$r.Y, [int]$r.Width, [int]$r.Height)
        }
      } catch { }
    }
  }
  default { Write-Output "UNKNOWN" }
}
