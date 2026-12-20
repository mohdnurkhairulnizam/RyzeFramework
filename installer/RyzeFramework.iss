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

[Icons]
Name: "{userdesktop}\RyzeFramework - Installation folder"; Filename: "{sys}\explorer.exe"; Parameters: """{app}"""; WorkingDir: "{app}"

[Run]
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{tmp}\RyzeFramework\scripts\windows\Install-Ryze.ps1"" -InstallDirectory ""{app}"""; WorkingDir: "{tmp}\RyzeFramework"; Description: "Set up Ryze for a new installation"; Flags: waituntilterminated skipifsilent; Check: ShouldRunNewInstall
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{tmp}\RyzeFramework\scripts\windows\Update-Ryze.ps1"" -InstallDirectory ""{app}"""; WorkingDir: "{tmp}\RyzeFramework"; Description: "Update Ryze and preserve its configuration and data"; Flags: waituntilterminated skipifsilent; Check: ShouldRunUpdateInstall
Filename: "cmd.exe"; Parameters: "/C rmdir /S /Q ""{tmp}\RyzeFramework"""; WorkingDir: "{tmp}"; Flags: waituntilterminated skipifsilent runhidden

[UninstallDelete]
Type: dirifempty; Name: "{app}"

[Code]
var
  InstallModePage: TInputOptionWizardPage;

procedure InitializeWizard;
begin
  InstallModePage := CreateInputOptionPage(wpSelectDir,
    'Installation type', 'Choose how to install Ryze',
    'A new installation creates a fresh configuration. An update keeps your existing configuration and data.',
    True, False);
  InstallModePage.Add('New installation');
  InstallModePage.Add('Update existing installation');
  if FileExists(AddBackslash(ExpandConstant('{localappdata}\Programs\RyzeFramework')) + '.env') then
    InstallModePage.SelectedValueIndex := 1
  else
    InstallModePage.SelectedValueIndex := 0;
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  EnvFile: string;
begin
  Result := True;
  if CurPageID = InstallModePage.ID then
  begin
    EnvFile := AddBackslash(WizardDirValue) + '.env';
    if (InstallModePage.SelectedValueIndex = 0) and FileExists(EnvFile) then
    begin
      MsgBox('This folder already has a Ryze configuration. Choose Update existing installation to keep its settings and data.', mbError, MB_OK);
      Result := False;
    end
    else if (InstallModePage.SelectedValueIndex = 1) and not FileExists(EnvFile) then
    begin
      MsgBox('No Ryze configuration was found in this folder. Choose New installation, or select the folder containing your existing Ryze installation.', mbError, MB_OK);
      Result := False;
    end;
  end;
end;

function ShouldRunNewInstall: Boolean;
begin
  Result := InstallModePage.SelectedValueIndex = 0;
end;

function ShouldRunUpdateInstall: Boolean;
begin
  Result := InstallModePage.SelectedValueIndex = 1;
end;
