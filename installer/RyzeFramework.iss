#define AppName "RyzeFramework"
#define AppVersion "0.1.0-phase0"
#define AppPublisher "RyzeFramework"
#define AppExeName "Start-Ryze.cmd"

[Setup]
AppId={{E7D2A0F0-6D4D-4CF1-A9B2-0D3A8D4A1E77}
AppName={#AppName}
AppVersion={#AppVersion}
AppPublisher={#AppPublisher}
DefaultDirName={localappdata}\Programs\RyzeFramework
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=output
OutputBaseFilename=RyzeFramework-Windows-x64-Phase0
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
Uninstallable=yes
UninstallDisplayIcon={sys}\cmd.exe

[Files]
Source: "..\build\staging\RyzeFramework\*"; DestDir: "{tmp}\RyzeFramework"; Flags: recursesubdirs createallsubdirs ignoreversion

[Run]
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{tmp}\RyzeFramework\scripts\windows\Install-Ryze.ps1"" -InstallDirectory ""{app}"""; WorkingDir: "{tmp}\RyzeFramework"; Description: "Run Ryze first-start dependency setup"; Flags: postinstall waituntilterminated skipifsilent
Filename: "cmd.exe"; Parameters: "/C rmdir /S /Q ""{tmp}\RyzeFramework"""; WorkingDir: "{tmp}"; Flags: postinstall waituntilterminated skipifsilent runhidden

[UninstallDelete]
Type: dirifempty; Name: "{app}"
