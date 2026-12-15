//go:build windows

package bgproc

import (
	"path/filepath"
	"sort"
	"strings"
	"unicode/utf16"
	"unsafe"

	"golang.org/x/sys/windows"
)

const (
	tcpTableOwnerPIDListener = 3
	afInet                   = 2
	afInet6                  = 23

	pebProcessParametersOffset = 0x20
	uppCurrentDirDosPathOffset = 0x38
	uppEnvironmentOffset       = 0x80
	uppEnvironmentSizeOffset   = 0x3F0

	maxUnicodePathBytes = 8192
	maxEnvReadBytes     = 256 * 1024
)

var (
	modIphlpapi             = windows.NewLazySystemDLL("iphlpapi.dll")
	procGetExtendedTcpTable = modIphlpapi.NewProc("GetExtendedTcpTable")
)

type mibTCPRowOwnerPID struct {
	State      uint32
	LocalAddr  uint32
	LocalPort  uint32
	RemoteAddr uint32
	RemotePort uint32
	OwningPid  uint32
}

type mibTCP6RowOwnerPID struct {
	LocalAddr     [16]byte
	LocalScopeId  uint32
	LocalPort     uint32
	RemoteAddr    [16]byte
	RemoteScopeId uint32
	RemotePort    uint32
	State         uint32
	OwningPid     uint32
}

type unicodeString64 struct {
	Length        uint16
	MaximumLength uint16
	_             uint32
	Buffer        uintptr
}

func readProcBasicMeta(pids []int) map[int]procBasicMeta {
	if len(pids) == 0 || unsafe.Sizeof(uintptr(0)) != 8 {
		return nil
	}
	out := make(map[int]procBasicMeta, len(pids))
	for _, pid := range pids {
		if pid <= 4 {
			continue
		}
		if meta, ok := readWinProcMeta(pid); ok {
			out[pid] = meta
		}
	}
	return out
}

func readWinProcMeta(pid int) (procBasicMeta, bool) {
	h, err := windows.OpenProcess(windows.PROCESS_QUERY_INFORMATION|windows.PROCESS_VM_READ, false, uint32(pid))
	if err != nil {
		return procBasicMeta{}, false
	}
	defer windows.CloseHandle(h)

	var wow64 bool
	if err := windows.IsWow64Process(h, &wow64); err != nil || wow64 {
		return procBasicMeta{}, false
	}

	var pbi windows.PROCESS_BASIC_INFORMATION
	var retLen uint32
	if err := windows.NtQueryInformationProcess(h, windows.ProcessBasicInformation, unsafe.Pointer(&pbi), uint32(unsafe.Sizeof(pbi)), &retLen); err != nil || pbi.PebBaseAddress == nil {
		return procBasicMeta{}, false
	}

	pebAddr := uintptr(unsafe.Pointer(pbi.PebBaseAddress))
	procParamsAddr, ok := readWinPtr(h, pebAddr+pebProcessParametersOffset)
	if !ok || procParamsAddr == 0 {
		return procBasicMeta{}, false
	}

	var meta procBasicMeta
	if cwd, ok := readWinUnicodeString(h, procParamsAddr+uppCurrentDirDosPathOffset); ok && cwd != "" {
		meta.cwd = filepath.Clean(cwd)
	}

	if envPtr, ok := readWinPtr(h, procParamsAddr+uppEnvironmentOffset); ok && envPtr != 0 {
		envSize, _ := readWinPtr(h, procParamsAddr+uppEnvironmentSizeOffset)
		readSize := resolveWinEnvReadSize(h, envPtr, envSize)
		if readSize >= 2 {
			buf := make([]byte, readSize)
			var n uintptr
			if windows.ReadProcessMemory(h, envPtr, &buf[0], uintptr(len(buf)), &n) == nil && n >= 2 {
				parseWinNomiEnv(buf[:n], &meta)
			}
		}
	}

	if meta.cwd == "" && meta.envTabID == "" && meta.envWorkspaceCwd == "" && meta.envSideTermID == "" {
		return procBasicMeta{}, false
	}
	return meta, true
}

func readWinPtr(h windows.Handle, addr uintptr) (uintptr, bool) {
	var val uintptr
	var n uintptr
	if err := windows.ReadProcessMemory(h, addr, (*byte)(unsafe.Pointer(&val)), unsafe.Sizeof(val), &n); err != nil || n != unsafe.Sizeof(val) {
		return 0, false
	}
	return val, true
}

func readWinUnicodeString(h windows.Handle, addr uintptr) (string, bool) {
	var us unicodeString64
	var n uintptr
	if err := windows.ReadProcessMemory(h, addr, (*byte)(unsafe.Pointer(&us)), unsafe.Sizeof(us), &n); err != nil || n != unsafe.Sizeof(us) {
		return "", false
	}
	if us.Length == 0 || us.Length > maxUnicodePathBytes || us.Buffer == 0 {
		return "", false
	}
	buf := make([]byte, us.Length)
	if err := windows.ReadProcessMemory(h, us.Buffer, &buf[0], uintptr(us.Length), &n); err != nil || n < 2 {
		return "", false
	}
	return decodeUTF16Bytes(buf[:n]), true
}

func resolveWinEnvReadSize(h windows.Handle, envPtr, envSize uintptr) int {
	if envSize >= 2 && envSize <= maxEnvReadBytes {
		return int(envSize)
	}
	var mbi windows.MemoryBasicInformation
	if err := windows.VirtualQueryEx(h, envPtr, &mbi, unsafe.Sizeof(mbi)); err == nil && mbi.RegionSize > 0 {
		if envPtr >= mbi.BaseAddress && envPtr < mbi.BaseAddress+mbi.RegionSize {
			avail := mbi.BaseAddress + mbi.RegionSize - envPtr
			if avail > maxEnvReadBytes {
				avail = maxEnvReadBytes
			}
			return int(avail)
		}
	}
	return 0
}

func decodeUTF16Bytes(b []byte) string {
	count := len(b) / 2
	if count == 0 {
		return ""
	}
	u16 := make([]uint16, count)
	for i := range count {
		u16[i] = uint16(b[2*i]) | uint16(b[2*i+1])<<8
	}
	return string(utf16.Decode(u16))
}

func parseWinNomiEnv(raw []byte, meta *procBasicMeta) {
	count := len(raw) / 2
	if count == 0 {
		return
	}
	u16 := make([]uint16, count)
	for i := range count {
		u16[i] = uint16(raw[2*i]) | uint16(raw[2*i+1])<<8
	}
	start := 0
	for i := range u16 {
		if u16[i] != 0 {
			continue
		}
		if i == start {
			break
		}
		entry := string(utf16.Decode(u16[start:i]))
		start = i + 1
		k, v, ok := strings.Cut(entry, "=")
		if !ok {
			continue
		}
		switch {
		case strings.EqualFold(k, "NOMI_TAB_ID"):
			meta.envTabID = v
		case strings.EqualFold(k, "NOMI_WORKSPACE_CWD"):
			meta.envWorkspaceCwd = v
		case strings.EqualFold(k, "NOMI_SIDE_TERMINAL_ID"):
			meta.envSideTermID = v
		}
	}
}

func readProcRuntimeExtras(pid int) (ports []int, logPath string) {
	if pid <= 4 {
		return nil, ""
	}
	portSet := map[int]struct{}{}
	collectWinListeningPorts(afInet, pid, portSet)
	collectWinListeningPorts(afInet6, pid, portSet)
	if len(portSet) == 0 {
		return nil, ""
	}
	ports = make([]int, 0, len(portSet))
	for p := range portSet {
		ports = append(ports, p)
	}
	sort.Ints(ports)
	return ports, ""
}

func collectWinListeningPorts(family uint32, pid int, out map[int]struct{}) {
	if err := procGetExtendedTcpTable.Find(); err != nil {
		return
	}
	var size uint32
	r1, _, _ := procGetExtendedTcpTable.Call(0, uintptr(unsafe.Pointer(&size)), 0, uintptr(family), tcpTableOwnerPIDListener, 0)
	if r1 != uintptr(windows.ERROR_INSUFFICIENT_BUFFER) || size < 4 {
		return
	}
	buf := make([]byte, size+256)
	bufSize := uint32(len(buf))
	r1, _, _ = procGetExtendedTcpTable.Call(uintptr(unsafe.Pointer(&buf[0])), uintptr(unsafe.Pointer(&bufSize)), 0, uintptr(family), tcpTableOwnerPIDListener, 0)
	if r1 != uintptr(windows.NO_ERROR) || bufSize < 4 {
		return
	}
	numEntries := *(*uint32)(unsafe.Pointer(&buf[0]))
	data := buf[4:bufSize]
	switch family {
	case afInet:
		rowSize := unsafe.Sizeof(mibTCPRowOwnerPID{})
		maxRows := uintptr(len(data)) / rowSize
		if uintptr(numEntries) > maxRows {
			numEntries = uint32(maxRows)
		}
		for i := uint32(0); i < numEntries; i++ {
			row := (*mibTCPRowOwnerPID)(unsafe.Pointer(&data[uintptr(i)*rowSize]))
			if int(row.OwningPid) != pid {
				continue
			}
			if p := decodeNetPort(row.LocalPort); p > 0 {
				out[p] = struct{}{}
			}
		}
	case afInet6:
		rowSize := unsafe.Sizeof(mibTCP6RowOwnerPID{})
		maxRows := uintptr(len(data)) / rowSize
		if uintptr(numEntries) > maxRows {
			numEntries = uint32(maxRows)
		}
		for i := uint32(0); i < numEntries; i++ {
			row := (*mibTCP6RowOwnerPID)(unsafe.Pointer(&data[uintptr(i)*rowSize]))
			if int(row.OwningPid) != pid {
				continue
			}
			if p := decodeNetPort(row.LocalPort); p > 0 {
				out[p] = struct{}{}
			}
		}
	}
}

func decodeNetPort(raw uint32) int {
	p := int(uint16(byte(raw))<<8 | uint16(byte(raw>>8)))
	if p > 0 && p <= 65535 {
		return p
	}
	return 0
}
