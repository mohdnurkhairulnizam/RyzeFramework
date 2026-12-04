# Windows VM bootstrap evidence — 4 December 2026

## Scope

This record captures the owner's VirtualBox setup process for future Ryze testing. It is bootstrap evidence only. It does **not** establish that Ryze was installed, started, or accepted on Windows.

## VM configuration selected

- VirtualBox VM name: `Ryze Ecosystem`
- Guest OS selection: Microsoft Windows, Windows 11 (64-bit)
- Intended guest: clean Windows 11 64-bit
- Intended network: Adapter 1 = NAT, so the guest can use the laptop's internet connection without being directly exposed for inbound connections
- Intended test profile: 4 vCPUs, 8 GB RAM, and 80–120 GB dynamically allocated disk where the laptop permits
- Intended firmware/security: EFI/UEFI and Windows 11-compatible TPM/Secure Boot settings
- Unattended installation: the owner was shown the unattended setup screen; recommended project procedure is to disable unattended installation and perform a manual Windows setup for a controlled baseline

## Observed setup sequence

1. VirtualBox's New Virtual Machine screen was configured with `Ryze Ecosystem` and `Windows 11 (64-bit)`.
2. VirtualBox displayed **Set up unattended guest OS installation**, including username/password, product key, hostname, domain name, and optional Guest Additions.
3. The project procedure recommends going back and clearing **Proceed with Unattended Installation**. If unattended installation is used instead, the hostname must not contain an underscore; use `RyzeVM` or `Ryze-Ecosystem`.
4. On first boot, VirtualBox displayed:

   ```text
   Press any key to boot from CD or DVD.....
   BdsDxe: No bootable option or device was found.
   ```

   VirtualBox then reported that the VM failed to boot because no operating system or bootable device was available.

## Interpretation

The VM had no bootable operating system at that point. The likely cause is that a Windows ISO was not mounted, was not selected, or the virtual hard disk was still empty. This is not a Ryze failure and is not evidence of a Windows installer failure.

## Corrective procedure

1. Power off the VM if it is still running.
2. In VirtualBox Manager, open **Settings → Storage** for `Ryze Ecosystem`.
3. Select the optical drive's `Empty` entry and choose the official Windows 11 `.iso` file.
4. Confirm **Settings → System → Motherboard** has EFI enabled when required by the Windows image.
5. Start the VM.
6. When the screen says `Press any key to boot from CD or DVD.....`, press a key immediately.
7. Complete the normal Windows installation.
8. After Windows is installed and boots from the virtual disk, detach the ISO using **Devices → Optical Drives → Remove disk from virtual drive**.
9. Install Windows updates, verify NAT internet access, and create the clean baseline snapshot before installing Ryze.

## Internet verification after Windows setup

Run in Windows PowerShell:

```powershell
ipconfig
Test-NetConnection www.microsoft.com -Port 443
Resolve-DnsName open-meteo.com
```

The HTTPS test should report `TcpTestSucceeded : True`.

## Acceptance boundary

No Windows installer, Ryze runtime, FreeLLMAPI sidecar, OpenCode session, approval request, or controlled-script simulation was run in this recorded sequence. The updated Ryze package remains Linux/sandbox-validated only until the owner completes the Windows VM installation and records sanitized results.

Related documents:

- [`windows-vm-testing-guide-2026-12-04.md`](../windows-vm-testing-guide-2026-12-04.md)
- [`ryze-playbook.md`](../ryze-playbook.md)
- [`blueprint-implementation.md`](../blueprint-implementation.md)
