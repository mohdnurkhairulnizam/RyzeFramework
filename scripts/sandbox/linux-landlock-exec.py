#!/usr/bin/env python3
"""Ryze Linux sandbox filesystem helper.

Applies a Landlock ruleset that grants read/execute access only to explicitly
allowed read-only paths, read/write access only to explicitly allowed writable
paths, and a minimal runtime set (system libraries, /dev/null, /proc, /sys),
then execs the requested command. Everything else (home directories, SSH keys,
other users' files, /tmp outside granted roots) is denied by the kernel for the
process and every descendant.

This helper is the Linux evidence/development boundary. The Windows target uses
the AppContainer + Job Object launcher (scripts/sandbox/ryze-sandbox-launcher.ps1).
"""

import ctypes
import errno
import os
import stat
import sys

libc = ctypes.CDLL(None, use_errno=True)

SYS_landlock_create_ruleset = 444
SYS_landlock_add_rule = 445
SYS_landlock_restrict_self = 446
LANDLOCK_CREATE_RULESET_VERSION = 1
LANDLOCK_RULE_PATH_BENEATH = 1
PR_SET_NO_NEW_PRIVS = 38

FS_EXECUTE = 1 << 0
FS_WRITE_FILE = 1 << 1
FS_READ_FILE = 1 << 2
FS_READ_DIR = 1 << 3
FS_REMOVE_DIR = 1 << 4
FS_REMOVE_FILE = 1 << 5
FS_MAKE_CHAR = 1 << 6
FS_MAKE_DIR = 1 << 7
FS_MAKE_REG = 1 << 8
FS_MAKE_SOCK = 1 << 9
FS_MAKE_FIFO = 1 << 10
FS_MAKE_BLOCK = 1 << 11
FS_MAKE_SYM = 1 << 12
FS_REFER = 1 << 13
FS_TRUNCATE = 1 << 14
FS_IOCTL_DEV = 1 << 15

ALL_WRITE_DIR = (FS_WRITE_FILE | FS_REMOVE_DIR | FS_REMOVE_FILE | FS_MAKE_CHAR | FS_MAKE_DIR
                 | FS_MAKE_REG | FS_MAKE_SOCK | FS_MAKE_FIFO | FS_MAKE_BLOCK | FS_MAKE_SYM)


class RulesetAttr(ctypes.Structure):
    _fields_ = [("handled_access_fs", ctypes.c_uint64), ("handled_access_net", ctypes.c_uint64)]


class PathBeneathAttr(ctypes.Structure):
    _pack_ = 1
    _fields_ = [("allowed_access", ctypes.c_uint64), ("parent_fd", ctypes.c_int32)]


def fail(message, code=70):
    sys.stderr.write(f"ryze-sandbox: {message}\n")
    sys.exit(code)


def create_ruleset(fs_access, net_access):
    attr = RulesetAttr(fs_access, net_access)
    size = ctypes.sizeof(attr)
    res = libc.syscall(SYS_landlock_create_ruleset, ctypes.byref(attr), ctypes.c_size_t(size), ctypes.c_uint32(0))
    if res < 0:
        err = ctypes.get_errno()
        fail(f"landlock_create_ruleset failed: {os.strerror(err)}", 96)
    return res


def add_rule(fd, path, access):
    try:
        parent = os.open(path, os.O_PATH | os.O_CLOEXEC)
    except OSError:
        return False
    try:
        attr = PathBeneathAttr(access, parent)
        res = libc.syscall(SYS_landlock_add_rule, ctypes.c_int(fd), ctypes.c_int(LANDLOCK_RULE_PATH_BENEATH),
                           ctypes.byref(attr), ctypes.c_uint32(0))
        if res != 0:
            err = ctypes.get_errno()
            if err in (errno.ENOMSG, errno.EBADFD):  # unsupported object type (pipe, socket, ...)
                return False
            fail(f"landlock_add_rule failed for granted path {path!r}: {os.strerror(err)}", 95)
        return True
    finally:
        os.close(parent)


def restrict(fd):
    if libc.prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) != 0:
        fail("prctl(PR_SET_NO_NEW_PRIVS) failed", 94)
    if libc.syscall(SYS_landlock_restrict_self, ctypes.c_int(fd), ctypes.c_uint32(0)) != 0:
        fail(f"landlock_restrict_self failed: {os.strerror(ctypes.get_errno())}", 93)


def access_for(path, base_access, abi):
    """Return Landlock access bits valid for the object type at path."""
    try:
        mode = os.stat(path).st_mode
    except OSError:
        return None
    is_dir = stat.S_ISDIR(mode)
    access = 0
    for bit in [FS_EXECUTE, FS_READ_FILE, FS_READ_DIR, FS_WRITE_FILE, FS_REMOVE_DIR, FS_REMOVE_FILE,
                FS_MAKE_CHAR, FS_MAKE_DIR, FS_MAKE_REG, FS_MAKE_SOCK, FS_MAKE_FIFO, FS_MAKE_BLOCK, FS_MAKE_SYM,
                FS_REFER, FS_TRUNCATE, FS_IOCTL_DEV]:
        if not base_access & bit:
            continue
        if bit in (FS_READ_DIR, FS_REMOVE_DIR, FS_MAKE_CHAR, FS_MAKE_DIR, FS_MAKE_REG, FS_MAKE_SOCK, FS_MAKE_FIFO,
                   FS_MAKE_BLOCK, FS_MAKE_SYM, FS_REFER) and not is_dir:
            continue
        if bit == FS_EXECUTE and not (is_dir or mode & 0o111):
            continue
        if bit == FS_TRUNCATE and is_dir:
            continue
        if bit == FS_IOCTL_DEV and not (stat.S_ISCHR(mode) or stat.S_ISBLK(mode)):
            continue
        if bit == FS_IOCTL_DEV and abi < 5:
            continue
        access |= bit
    if is_dir:
        access |= FS_READ_FILE if base_access & (FS_READ_FILE | FS_READ_DIR) else 0
    return access


def main(argv):
    ro, rw, command = [], [], []
    i = 0
    while i < len(argv):
        arg = argv[i]
        if arg == "--ro":
            ro.append(argv[i + 1]); i += 2
        elif arg == "--rw":
            rw.append(argv[i + 1]); i += 2
        elif arg == "--":
            command = argv[i + 1:]; break
        else:
            fail(f"unexpected argument {arg}", 64)
    if not command:
        fail("no command given", 64)

    abi = libc.syscall(SYS_landlock_create_ruleset, None, ctypes.c_size_t(0), ctypes.c_uint32(LANDLOCK_CREATE_RULESET_VERSION))
    if abi < 1:
        fail("Landlock is not available on this kernel", 92)

    handled = (FS_EXECUTE | FS_READ_FILE | FS_READ_DIR | FS_WRITE_FILE | FS_REMOVE_DIR | FS_REMOVE_FILE
               | FS_MAKE_CHAR | FS_MAKE_DIR | FS_MAKE_REG | FS_MAKE_SOCK | FS_MAKE_FIFO | FS_MAKE_BLOCK | FS_MAKE_SYM)
    write_dir = ALL_WRITE_DIR
    read_file = FS_READ_FILE
    read_dir = FS_READ_FILE | FS_READ_DIR
    exec_access = FS_EXECUTE | FS_READ_FILE
    if abi >= 2:
        handled |= FS_REFER
    if abi >= 3:
        handled |= FS_TRUNCATE
    if abi >= 5:
        handled |= FS_IOCTL_DEV

    ruleset = create_ruleset(handled, 0)
    granted = [0]
    def add_typed_rule(path, base_access):
        access = access_for(path, base_access, abi)
        if access is None:
            return False
        if access == 0:
            return True
        ok = add_rule(ruleset, path, access)
        if ok:
            granted[0] += 1
        return ok

    # Minimal runtime surface (read/execute only) required by any Linux process.
    runtime_read_exec = ["/usr", "/bin", "/sbin", "/lib", "/lib64", "/lib32", "/etc/ld.so.cache",
                         "/etc/ld.so.preload", "/etc/localtime", "/etc/ssl", "/etc/ca-certificates",
                         "/etc/nsswitch.conf", "/etc/passwd", "/etc/group", "/etc/hosts", "/etc/resolv.conf",
                         "/etc/fonts", "/etc/locale.alias", "/etc/terminfo"]
    for path in runtime_read_exec:
        if os.path.exists(path):
            add_typed_rule(path, read_dir | exec_access)
    for path in ["/proc", "/sys"]:
        if os.path.exists(path):
            add_typed_rule(path, read_dir)
    for path in ["/dev/null", "/dev/zero", "/dev/urandom", "/dev/random", "/dev/full", "/dev/tty", "/dev/pts"]:
        if os.path.exists(path):
            add_typed_rule(path, read_dir | FS_WRITE_FILE | FS_IOCTL_DEV)
    # The running interpreter's own installation tree.
    for candidate in {os.path.dirname(os.path.realpath(sys.executable)), os.path.dirname(os.path.realpath(os.environ.get("RYZE_SANDBOX_RUNTIME_NODE", ""))) if os.environ.get("RYZE_SANDBOX_RUNTIME_NODE") else ""}:
        if candidate and os.path.exists(candidate):
            add_typed_rule(candidate, read_dir | exec_access)

    for path in ro:
        if not add_typed_rule(path, read_dir | exec_access):
            fail("a granted read-only path could not be added to the Landlock ruleset", 91)
    for path in rw:
        if not add_typed_rule(path, read_dir | write_dir | (FS_TRUNCATE if abi >= 3 else 0) | (FS_REFER if abi >= 2 else 0) | (FS_IOCTL_DEV if abi >= 5 else 0)):
            fail("a granted writable path could not be added to the Landlock ruleset", 90)
    if granted[0] == 0:
        fail("no rules were added", 89)

    restrict(ruleset)
    os.close(ruleset)
    try:
        os.execvpe(command[0], command, os.environ)
    except OSError as exc:
        fail(f"exec failed: {exc.strerror}", 127)


if __name__ == "__main__":
    main(sys.argv[1:])
