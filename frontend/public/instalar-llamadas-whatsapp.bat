@echo off
title Llamadas WhatsApp - ERP
set "SRC=%~f0"
set "PSI=%TEMP%\instalar_llamadas_erp.ps1"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$t=[IO.File]::ReadAllText($env:SRC); $a='#=='+'INSTALAR==#'; $b='#=='+'LLAMAR==#'; $i=$t.IndexOf($a); [IO.File]::WriteAllText($env:PSI,$t.Substring($i,$t.IndexOf($b)-$i))"
powershell -NoProfile -ExecutionPolicy Bypass -File "%PSI%"
echo.
pause
exit /b
#==INSTALAR==#
$ErrorActionPreference = 'Stop'
$inf = New-Object System.Collections.Generic.List[string]
function Add-Dato([string]$m) { $x = $m -replace '\d{7,}', '***'; $inf.Add($x); Write-Host $x }
try {
  Write-Host 'Paso 1 de 3: instalando...' -ForegroundColor Cyan
  $dest = Join-Path $env:LOCALAPPDATA 'LlamadasERP'
  $ps1 = Join-Path $dest 'llamar.ps1'
  [void](New-Item -ItemType Directory -Force -Path $dest)
  $t = [IO.File]::ReadAllText($env:SRC)
  $m = '#==' + 'LLAMAR==#'
  [IO.File]::WriteAllText($ps1, $t.Substring($t.IndexOf($m)))
  $k = 'HKCU:\Software\Classes\erpllamar'
  [void](New-Item -Path "$k\shell\open\command" -Force)
  Set-ItemProperty -Path $k -Name '(default)' -Value 'URL:Llamadas ERP'
  Set-ItemProperty -Path $k -Name 'URL Protocol' -Value ''
  Set-ItemProperty -Path "$k\shell\open\command" -Name '(default)' -Value "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$ps1`" `"%1`""

  # El programa viejo del piloto esconde WhatsApp: se cierra y su arranque se guarda aparte.
  $viejos = @(Get-Process AgenteVigilante, AgenteLlamadas -ErrorAction SilentlyContinue)
  $lnk = Join-Path ([Environment]::GetFolderPath('Startup')) 'AgenteLlamadas.lnk'
  if (Test-Path $lnk) { Move-Item $lnk (Join-Path $dest 'AgenteLlamadas.lnk') -Force }
  $viejos | Stop-Process -Force -ErrorAction SilentlyContinue
  # Se reinicia siempre: vuelve a la vista y arranca sin ningun chat abierto.
  Get-Process WhatsApp* -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep 2
  Add-Dato "v2 instalada / programa viejo abierto: $($viejos.Count)"

  Write-Host 'Paso 2 de 3: abriendo WhatsApp...' -ForegroundColor Cyan
  $app = Get-AppxPackage *WhatsAppDesktop* | Select-Object -First 1
  Add-Dato "WhatsApp: $($app.Version)"
  if (-not $app) { throw 'WhatsApp Desktop no esta instalado (Microsoft Store).' }
  Start-Process "shell:AppsFolder\$($app.PackageFamilyName)!App"

  Write-Host 'Paso 3 de 3: espera a que WhatsApp muestre tus chats.' -ForegroundColor Cyan
  $n = (Read-Host 'Escribe un celular para probar, que NO sea el de este WhatsApp (Enter vacio para saltar)') -replace '\D', ''
  if ($n) {
    Write-Host 'Probando. No toques nada por 30 segundos...'
    $env:LLAMAR_DETALLE = '1'
    $ErrorActionPreference = 'Continue'
    $log = Join-Path $dest 'llamar.log'
    $previas = if (Test-Path $log) { @(Get-Content $log).Count } else { 0 }
    $sal = (& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $ps1 "erpllamar:$n" 2>&1 | Out-String).Trim()
    if ($sal) { Add-Dato "salida: $sal" }
    if (Test-Path $log) { Get-Content $log | Select-Object -Skip $previas | ForEach-Object { Add-Dato $_ } }
  }
} catch { Add-Dato ('ERROR: ' + $_.Exception.Message) }
$inf -join [Environment]::NewLine | Set-Clipboard
Write-Host ''
Write-Host 'LISTO. El resultado quedo copiado: pulsa Ctrl + V en el chat de Claude.' -ForegroundColor Green
exit
#==LLAMAR==#
# Abre el chat en WhatsApp Desktop y pulsa el boton de llamar.
# Lo ejecuta Windows con los enlaces erpllamar:NUMERO que abre el ERP.
# Busca como el agente del piloto: UI Automation nativa y todas las ventanas
# de WhatsApp y de sus procesos hijos.
# Registro: %LOCALAPPDATA%\LlamadasERP\llamar.log (sin datos de clientes).
param([string]$Enlace)
$ErrorActionPreference = 'Stop'

function Get-Numero([string]$t) {
  if ($t -notmatch '^erpllamar:/{0,2}\+?(\d{9,15})/?$') { return $null }
  $n = $Matches[1]
  if ($n -match '^0\d{9}$') { return '593' + $n.Substring(1) }
  if ($n -match '^9\d{8}$') { return '593' + $n }
  return $n
}
function Test-TieneNumero([string]$texto, [string]$numero) {
  return ($texto -replace '\D', '').Contains($numero.Substring($numero.Length - 9))
}
$PAT_SI = 'llam|call'
$PAT_NO = 'video|llamadas|calls|perdid|missed|finaliz|rechaz|colgar|end call|decline|enlace|link|grup|group'
$PAT_DIRECTO = '^(llamada de voz|iniciar llamada de voz|voice call|start voice call|audio call)$'
$PAT_MENU = '^(voz|voice|llamar|llamada de voz|iniciar llamada de voz|voice call|start voice call|call)$'
$PAT_ESTADO = 'l.nea|online|escribiendo|typing|vez|last seen|clic|click|grabando|recording|llam|call|buscar|search|men|m.s opciones|more'
function Test-EsLlamar([string]$n) { return ($n.Trim() -match $PAT_SI) -and ($n -notmatch $PAT_NO) -and $n.Length -lt 60 }

$carpeta = Split-Path -Parent $PSCommandPath
$log = Join-Path $carpeta 'llamar.log'
$memoria = Join-Path $carpeta 'ultimo.txt'
function Write-Log([string]$m) {
  try {
    if ((Test-Path $log) -and (Get-Item $log).Length -gt 200KB) { Remove-Item $log }
    Add-Content -Path $log -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + ' ' + ($m -replace '\d{7,}', '***'))
  } catch { }
}
function Show-Aviso([string]$m) {
  Write-Log $m
  if ($env:LLAMAR_DETALLE) { return }
  $w = New-Object -ComObject WScript.Shell
  [void]$w.Popup($m + [Environment]::NewLine + 'Llama tu desde el chat.', 8, 'Llamadas ERP', 0x1030)
}
function Get-Huella([string]$t) {
  $s = [System.Security.Cryptography.SHA256]::Create()
  return [BitConverter]::ToString($s.ComputeHash([Text.Encoding]::UTF8.GetBytes($t)))
}

$codigo = @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
namespace LlamarWa {
  [ComImport, Guid("352ffba8-0973-437c-a61f-f64cafd81df9"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface ICond { }
  [ComImport, Guid("fb377fbe-8ea6-46d5-9c73-6499642d3059"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IInvocar { void Invoke(); }
  [ComImport, Guid("14314595-b4bc-4055-95f2-58f2e42c9855"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface ILista { int Largo(); IElem Item(int i); }
  [ComImport, Guid("4042c624-389c-4afc-a630-9df854a541fc"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IAndar { IElem Padre(IElem e); }
  [ComImport, Guid("d22108aa-8ac5-49a5-837b-37bbb3d7591e"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IElem {
    void SetFocus(); void n1(); void n2();
    ILista FindAll(int alcance, ICond c);
    void n3(); void n4(); void n5();
    [return: MarshalAs(UnmanagedType.Struct)] object Propiedad(int id);
    void n6(); void n7(); void n8(); void n9(); void n10();
    [return: MarshalAs(UnmanagedType.IUnknown)] object Patron(int id);
  }
  [ComImport, Guid("30cbe57d-d9d0-452a-ab13-7ac5ac4825ee"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IAuto {
    void n1(); void n2(); void n3();
    IElem DeVentana(IntPtr h);
    void n4(); void n5(); void n6(); void n7(); void n8(); void n9(); void n10();
    IAndar AndarControl();
    void n11(); void n12(); void n13(); void n14(); void n15(); void n16();
    ICond Todo();
    void n17();
    ICond PorPropiedad(int id, [MarshalAs(UnmanagedType.Struct)] object v);
  }
  public class Boton { public string Nombre; public double X, Y, Alto; public double DesdeArriba; public IElem E;
    public string Clave { get { return Nombre + "|" + (int)X + "|" + (int)Y; } } }
  public static class Wa {
    delegate bool Cb(IntPtr h, IntPtr p);
    [DllImport("user32.dll")] static extern bool EnumWindows(Cb cb, IntPtr p);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    static readonly IAuto A = (IAuto)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("ff48dba4-60ef-4201-aa87-54103eef594e")));
    public static IntPtr[] Ventanas(int[] pids) {
      var ok = new HashSet<uint>(); foreach (var p in pids) ok.Add((uint)p);
      var r = new List<IntPtr>();
      EnumWindows(delegate(IntPtr h, IntPtr x) {
        uint pid; GetWindowThreadProcessId(h, out pid);
        if (ok.Contains(pid) && IsWindowVisible(h)) r.Add(h);
        return true; }, IntPtr.Zero);
      return r.ToArray();
    }
    static string Nom(IElem e) { try { return (e.Propiedad(30005) as string) ?? ""; } catch { return ""; } }
    static double[] Rect(IElem e) { try { var a = e.Propiedad(30001) as double[]; if (a != null && a.Length == 4) return a; } catch { } return new double[] { 0, 0, 0, 0 }; }
    // Botones (50000), opciones de menu (50011) y botones con flecha (50031)
    public static Boton[] Botones(IntPtr h) {
      var r = new List<Boton>();
      try {
        var raiz = A.DeVentana(h); double arriba = Rect(raiz)[1];
        foreach (int tipo in new int[] { 50000, 50011, 50031 }) {
          var l = raiz.FindAll(4, A.PorPropiedad(30003, tipo));
          if (l == null) continue;
          int n = l.Largo();
          for (int i = 0; i < n; i++) {
            try { var e = l.Item(i); var q = Rect(e); r.Add(new Boton { Nombre = Nom(e), X = q[0], Y = q[1], Alto = q[3], DesdeArriba = q[1] - arriba, E = e }); } catch { }
          }
        }
      } catch { }
      return r.ToArray();
    }
    // Textos de la barra donde esta el boton: la barra mas grande de hasta 200 px de alto.
    public static string[] Cabecera(Boton b) {
      IElem barra = null; IElem e = b.E;
      try {
        var w = A.AndarControl();
        for (int i = 0; i < 12; i++) { e = w.Padre(e); if (e == null || Rect(e)[3] > 200) break; barra = e; }
      } catch { }
      var r = new List<string>();
      if (barra == null) return r.ToArray();
      try {
        r.Add(Nom(barra));
        var l = barra.FindAll(4, A.Todo()); int n = Math.Min(l.Largo(), 60);
        for (int i = 0; i < n; i++) r.Add(Nom(l.Item(i)));
      } catch { }
      return r.ToArray();
    }
    public static void Pulsar(Boton b) {
      object p = b.E.Patron(10000);
      if (p == null) throw new Exception("El boton no se deja pulsar");
      ((IInvocar)p).Invoke();
    }
  }
}
'@
if ($env:LLAMAR_SOLO_FUNCIONES) { return }

$numero = Get-Numero $Enlace
if (-not $numero) { Show-Aviso 'El numero no es valido.'; exit 1 }
$mutex = New-Object System.Threading.Mutex($false, 'Local\LlamadasERP')
try { $libre = $mutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $libre = $true }
if (-not $libre) { Write-Log 'Ya hay una llamada iniciando.'; exit 0 }

try {
  Add-Type -TypeDefinition $codigo

  # WhatsApp y todos sus procesos hijos (la pantalla la dibuja msedgewebview2).
  function Get-Pids {
    $todos = @(Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, Name)
    $ids = @($todos | Where-Object { $_.Name -like 'WhatsApp*' } | ForEach-Object { [int]$_.ProcessId })
    for ($i = 0; $i -lt 4; $i++) {
      $ids += @($todos | Where-Object { $ids -contains [int]$_.ParentProcessId -and $ids -notcontains [int]$_.ProcessId } | ForEach-Object { [int]$_.ProcessId })
    }
    return [int[]]$ids
  }
  function Get-Botones {
    if (-not $script:pids -or ((Get-Date) - $script:pidsHora).TotalSeconds -gt 3) { $script:pids = Get-Pids; $script:pidsHora = Get-Date }
    if (-not $script:pids) { return }
    $script:ventanas = [LlamarWa.Wa]::Ventanas($script:pids)
    foreach ($h in $script:ventanas) { [LlamarWa.Wa]::Botones($h) }
  }
  function Find-Llamar($lista) {
    $lista | Where-Object { $_.Alto -gt 0 -and $_.DesdeArriba -lt 300 -and (Test-EsLlamar $_.Nombre) } | Sort-Object Y | Select-Object -First 1
  }
  function Get-Titulo($textos) {
    return (@($textos | Where-Object { $_ -and $_ -notmatch $PAT_ESTADO } | Select-Object -Unique) -join '|')
  }

  $antes = ''
  $b0 = Find-Llamar @(Get-Botones)
  if ($b0) { $antes = Get-Titulo ([LlamarWa.Wa]::Cabecera($b0)) }

  Start-Process "whatsapp://send?phone=$numero"
  Start-Sleep -Seconds 2
  $boton = $null; $visto = $false; $previo = ''; $botones = @(); $titulo = ''
  $fin = (Get-Date).AddSeconds(22)
  while ((Get-Date) -lt $fin) {
    Start-Sleep -Milliseconds 350
    $botones = @(Get-Botones)
    $b = Find-Llamar $botones
    if (-not $b) { continue }
    $visto = $true
    $textos = [LlamarWa.Wa]::Cabecera($b)
    $titulo = Get-Titulo $textos
    # Solo llama si el chat abierto es el del cliente: se ve su numero, o la
    # cabecera cambio al abrir el enlace, o es el mismo chat ya confirmado antes.
    $esEl = Test-TieneNumero ($textos -join '|') $numero
    if (-not $esEl -and $titulo -and $titulo -eq $previo) {
      $huella = Get-Huella "$numero|$titulo"
      $esEl = ($titulo -ne $antes) -or ((Test-Path $memoria) -and (Get-Content $memoria -TotalCount 1) -eq $huella)
    }
    $previo = $titulo
    if ($esEl) { $boton = $b; break }
  }

  if (-not $boton) {
    Write-Log "Diagnostico: ventanas=$(@($script:ventanas).Count) botones=$($botones.Count) boton=$visto"
    if ($env:LLAMAR_DETALLE) {
      $n = @($botones | Where-Object { $_.Nombre } | ForEach-Object { $_.Nombre.Substring(0, [Math]::Min(40, $_.Nombre.Length)) + '@' + [int]$_.DesdeArriba } | Select-Object -Unique -First 45) -join ' ; '
      Write-Log "Botones: $n"
    }
    if ($visto) { Show-Aviso 'No pude confirmar que el chat abierto sea el del cliente.' }
    else { Show-Aviso 'No encontre el boton de llamar en WhatsApp.' }
    exit 1
  }

  if ($titulo) { Set-Content -Path $memoria -Value (Get-Huella "$numero|$titulo") }
  $nombre = $boton.Nombre.Trim()
  $habia = @($botones | ForEach-Object { $_.Clave })
  [LlamarWa.Wa]::Pulsar($boton)
  Write-Log "Boton pulsado: $nombre"
  # Algunas versiones abren despues un menu (Voz / Video) o piden confirmar.
  if ($nombre -notmatch $PAT_DIRECTO) {
    $fin = (Get-Date).AddSeconds(3)
    while ((Get-Date) -lt $fin) {
      Start-Sleep -Milliseconds 250
      $m = @(Get-Botones) | Where-Object { $_.Alto -gt 0 -and $habia -notcontains $_.Clave -and $_.Nombre.Trim() -match $PAT_MENU } | Select-Object -First 1
      if ($m) { [LlamarWa.Wa]::Pulsar($m); Write-Log "Menu pulsado: $($m.Nombre)"; break }
    }
  }
} catch {
  Show-Aviso ('Error: ' + $_.Exception.Message)
  exit 1
} finally {
  $mutex.ReleaseMutex()
}
