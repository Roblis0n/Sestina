param([int]$ownerId)
$ErrorActionPreference='Stop'
if($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted'){throw 'hosted worker required'}
$exe=Join-Path $env:GITHUB_WORKSPACE '.tmp\desktop-platform\installed\Sestina.exe'
$owner=Get-Process -Id $ownerId
if($owner.Path -cne $exe){throw 'wrong owner'}
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class OwnedDialog {
 public delegate bool Each(IntPtr hwnd,IntPtr l);
 [DllImport("user32.dll")] static extern bool EnumWindows(Each e,IntPtr l);
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint pid);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,StringBuilder s,int len);
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h,uint m,IntPtr w,IntPtr v);
 public static IntPtr find(uint pid){IntPtr target=IntPtr.Zero;EnumWindows((h,l)=>{uint p;GetWindowThreadProcessId(h,out p);if(p==pid&&IsWindowVisible(h)){var s=new StringBuilder(80);GetClassName(h,s,80);if(s.ToString()=="#32770"){target=h;return false;}}return true;},IntPtr.Zero);return target;}
}
"@
$limit=[DateTime]::UtcNow.AddSeconds(25)
while([DateTime]::UtcNow -lt $limit){
 if($owner.HasExited){throw 'exited'}
 $h=[OwnedDialog]::find($ownerId)
 if($h -ne [IntPtr]::Zero){
  $d=[Windows.Automation.AutomationElement]::FromHandle($h)
  $controls=$d.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition)
  $b=@($controls|Where-Object {$_.Current.AutomationId -eq 'CommandButton_101' -and $_.Current.Name -match '另存为|Save As'})
  if($b.Count -eq 1 -and $d.Current.Name -eq 'Sestina' -and ($controls.Current.Name -join '') -match '已有同名文件|already in use'){
   if(![OwnedDialog]::PostMessage($h,0x466,[IntPtr]101,[IntPtr]::Zero)){throw 'activation'}
   'verified native Save As';exit 0
  }
 }
 Start-Sleep -Milliseconds 150
}
throw 'missing native prompt'
