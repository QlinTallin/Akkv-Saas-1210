Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$root = [System.Windows.Automation.AutomationElement]::RootElement
$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ClassNameProperty, "Shell_TrayWnd")
$tray = $root.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
$walker = [System.Windows.Automation.TreeWalker]::RawViewWalker
function Show($el, $d) {
  if ($d -gt 4) { return }
  $c = $walker.GetFirstChild($el)
  while ($c -ne $null) {
    Write-Output ("{0}cls={1} | ct={2} | name={3} | rect={4}" -f ("  "*$d), $c.Current.ClassName, $c.Current.ControlType.ProgrammaticName, $c.Current.Name, $c.Current.BoundingRectangle)
    Show $c ($d+1)
    $c = $walker.GetNextSibling($c)
  }
}
Show $tray 0
