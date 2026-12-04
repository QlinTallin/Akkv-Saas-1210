Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$root = [System.Windows.Automation.AutomationElement]::RootElement
function Walk($el, $depth) {
  if ($depth -gt 6) { return }
  $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
  $child = $walker.GetFirstChild($el)
  while ($child -ne $null) {
    $name = $child.Current.Name
    $cls = $child.Current.ClassName
    $ct = $child.Current.ControlType.ProgrammaticName
    $r = $child.Current.BoundingRectangle
    if ($name -or $cls -match "Tray|Notify|Taskbar") {
      Write-Output ("{0}{1} | cls={2} | name={3} | rect={4}" -f ("  " * $depth), $ct, $cls, $name, $r.ToString())
    }
    Walk $child ($depth + 1)
    $child = $walker.GetNextSibling($child)
  }
}
Walk $root 0
