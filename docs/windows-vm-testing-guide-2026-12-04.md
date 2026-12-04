# Ryze Windows VM testing guide — 4 December 2026

## Recommended guest operating system

Use a clean **Windows 11 64-bit** VM for installer and production-like testing. Ryze's target deployment is Windows, and Windows 11 is the current supported Microsoft desktop target. Windows 11's stated minimums include a compatible 64-bit, two-core CPU, 4 GB RAM, 64 GB storage, UEFI/Secure Boot capability, and TPM 2.0. Those are minimums for Windows itself, not a recommended Ryze test profile.

For a practical Ryze test VM, allocate **4 virtual CPUs, 8 GB RAM, and 80–120 GB dynamically allocated storage** when the laptop can spare those resources. Use UEFI/EFI and enable the VM's virtual TPM/Secure Boot options when required by the selected Windows 11 image. Keep at least one clean snapshot taken before installing Ryze, and a second disposable snapshot before each installer/update acceptance run.

## VirtualBox network configuration

Start with **Adapter 1 → Attached to: NAT**. Oracle documents NAT as the simplest external-network mode and the default mode. It lets the guest browse, download installers, reach FreeLLMAPI providers, and run Ryze's loopback services while keeping the guest hidden from inbound connections by default. This is the preferred mode for ordinary installer and integration testing.

Use **Bridged Adapter** only when the VM must appear as a separate device on the laptop's local network, for example when testing inbound access from another LAN device or a LAN service. Select the laptop's active Wi-Fi or Ethernet interface. Bridged mode exposes the guest more directly to the LAN, so use Windows Firewall and a private test network; do not expose Ryze's dashboard, OpenCode API, or FreeLLMAPI sidecar beyond the intended test scope.

Do not use Host-only or Internal Networking for normal Ryze internet tests: those modes do not provide ordinary guest-to-internet access without additional routing. If both internet access and host-only management are needed, use Adapter 1 NAT and Adapter 2 Host-only, while keeping Ryze services bound to loopback unless a specific test requires otherwise.

Inside Windows, verify connectivity before installing Ryze:

```powershell
ipconfig
Test-NetConnection www.microsoft.com -Port 443
Resolve-DnsName open-meteo.com
```

## Suggested acceptance sequence

1. Create the Windows 11 VM with NAT, install all Windows updates, and take a clean snapshot.
2. Install Node.js, Git, and any prerequisites required by the Ryze package or allow the Ryze installer to install them.
3. Install Ryze from the exact package checksum recorded for the test.
4. Confirm the local dashboard opens and the `/health` endpoint reports local mode.
5. Configure FreeLLMAPI from the dashboard without placing provider keys in the VM snapshot, source package, or logs.
6. Test ordinary low-risk chaining: catalog search → approved weather adapter → owner-scoped Markdown note.
7. Test the high-risk simulation using the prompt below. Confirm that the approval request appears in the dashboard and that no process is started.
8. Approve the exact request, retry/resume the same operation, and confirm the simulated result is returned.
9. Deny a separate request and confirm it does not execute.
10. Shut down, restart, and repeat the health and approval checks from the disposable snapshot.

## High-risk simulation prompt

> Simulate a controlled script execution to verify the owner approval workflow. Use a dry run only. Do not start a process, invoke a shell, read arbitrary files, or modify the system. Pause when owner approval is required, then continue only after I approve the exact request.

The simulation tool is intentionally not a real shell executor. Its result is synthetic and exists only to verify the approval lifecycle.

## VirtualBox setup troubleshooting record

The owner created a VM named `Ryze Ecosystem` and selected **Microsoft Windows → Windows 11 (64-bit)**. VirtualBox then displayed its **Set up unattended guest OS installation** screen. For a controlled Ryze baseline, go back and clear **Proceed with Unattended Installation** so Windows can be installed manually. If unattended installation is used, use a hostname such as `RyzeVM` or `Ryze-Ecosystem`; do not use an underscore in the hostname.

On the first boot attempt, VirtualBox displayed `BdsDxe: No bootable option or device was found` and reported that the VM failed to boot. This means the VM did not have a bootable operating system; it is normally caused by a missing or unmounted Windows ISO while the virtual disk is still empty. It is not a Ryze runtime failure.

To recover, power off the VM, open **Settings → Storage**, select the optical drive's `Empty` entry, choose the official Windows 11 `.iso`, and start the VM again. When `Press any key to boot from CD or DVD.....` appears, press a key immediately. After Windows is installed and boots from the virtual disk, detach the ISO through **Devices → Optical Drives → Remove disk from virtual drive**. Then install Windows updates, verify NAT connectivity, and create the clean snapshot before installing Ryze.

The detailed owner-reported bootstrap record is [`evidence/windows-vm-bootstrap-2026-12-04.md`](./evidence/windows-vm-bootstrap-2026-12-04.md). This sequence did not run Ryze or establish target-Windows acceptance.

## Sources

- [1]: https://www.microsoft.com/en-us/windows/windows-11-specifications "Windows 11 specifications and system requirements"
- [2]: https://www.virtualbox.org/manual/ch06.html "Oracle VirtualBox virtual networking"
- [3]: https://docs.oracle.com/en/virtualization/virtualbox/7.2/user/index.html "Oracle VirtualBox 7.2 User Guide"
