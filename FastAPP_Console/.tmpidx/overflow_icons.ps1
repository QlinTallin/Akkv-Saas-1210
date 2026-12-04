Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$root = [System.Windows.Automation.AutomationElement]::RootElement
$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ClassNameProperty, "NotifyIconOverflowWindow")
$win = $root.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
if ($win -eq $null) { Write-Output "NO OVERFLOW"; exit }
$tbCond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ClassNameProperty, "ToolbarWindow32")
$tb = $win.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $tbCond)
Write-Output ("toolbar found: " + ($tb -ne $null))
$walker = [System.Windows.Automation.TreeWalker]::RawViewWalker
$c = $walker.GetFirstChild($tb)
$i = 0
while ($c -ne $null) {
  $legacy = $null
  try { $legacy = $c.GetCurrentPattern([System.Windows.Automation.LegacyIAccessiblePattern]::Pattern) } catch {}
  $lname = if ($legacy) { $legacy.Current.Name } else { "" }
  $ldef = if ($legacy) { $legacy.Current.DefaultAction } else { "" }
  Write-Output ("[{0}] cls={1} ct={2} name='{3}' legacy='{4}' default='{5}' rect={6}" -f $i, $c.Current.ClassName, $c.Current.ControlType.ProgrammaticName, $c.Current.Name, $lname, $ldef, $c.Current.BoundingRectangle)
  $i++
  $c = $walker.GetNextSibling($c)
}
