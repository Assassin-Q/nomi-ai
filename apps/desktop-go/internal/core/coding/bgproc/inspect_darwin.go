//go:build darwin && cgo

package bgproc

/*
#include <libproc.h>
#include <sys/proc_info.h>
#include <sys/sysctl.h>
#include <sys/socket.h>
#include <netinet/in.h>
#include <arpa/inet.h>
#include <stdlib.h>
#include <string.h>

static int nomi_bg_proc_cwd(int pid, char *out, int outLen) {
	struct proc_vnodepathinfo vpi;
	out[0] = 0;
	if (proc_pidinfo(pid, PROC_PIDVNODEPATHINFO, 0, &vpi, sizeof(vpi)) != sizeof(vpi)) {
		return -1;
	}
	strlcpy(out, vpi.pvi_cdir.vip_path, outLen);
	return 0;
}

static int nomi_bg_argmax(void) {
	static int argmax = 0;
	if (argmax == 0) {
		int m[2] = {CTL_KERN, KERN_ARGMAX};
		size_t sz = sizeof(argmax);
		if (sysctl(m, 2, &argmax, &sz, NULL, 0) != 0 || argmax <= 0) {
			argmax = 1 << 18;
		}
	}
	return argmax;
}

// 读取 KERN_PROCARGS2 中 argv 之后紧邻的环境变量区（返回写入 out 的字节数，使用 \n 分隔 KV）。
// 注意仅抽取所需标记键前缀对应的键值，避免把敏感凭据环境暴露出来。
static int nomi_bg_proc_nomi_env(int pid, char *argBuf, int argBufSize,
                                 char *tabOut, int tabLen,
                                 char *cwdOut, int cwdLen,
                                 char *termOut, int termLen) {
	tabOut[0] = 0;
	cwdOut[0] = 0;
	termOut[0] = 0;
	int mib[3] = {CTL_KERN, KERN_PROCARGS2, pid};
	size_t size = (size_t)argBufSize;
	if (sysctl(mib, 3, argBuf, &size, NULL, 0) != 0 || size < sizeof(int)) {
		return -1;
	}
	int argc = 0;
	memcpy(&argc, argBuf, sizeof(int));
	char *p = argBuf + sizeof(int);
	char *end = argBuf + size;
	while (p < end && *p) p++;  // 可执行路径
	while (p < end && !*p) p++; // 对齐 \0
	for (int i = 0; i < argc && p < end; i++) {
		size_t l = strnlen(p, (size_t)(end - p));
		p += l + 1;
	}
	while (p < end) {
		if (*p == 0) {
			p++;
			continue;
		}
		size_t l = strnlen(p, (size_t)(end - p));
		if (strncmp(p, "NOMI_TAB_ID=", 12) == 0) {
			strlcpy(tabOut, p + 12, tabLen);
		} else if (strncmp(p, "NOMI_WORKSPACE_CWD=", 19) == 0) {
			strlcpy(cwdOut, p + 19, cwdLen);
		} else if (strncmp(p, "NOMI_SIDE_TERMINAL_ID=", 22) == 0) {
			strlcpy(termOut, p + 22, termLen);
		}
		p += l + 1;
	}
	return 0;
}

static int nomi_bg_proc_fd_vnode(int pid, int32_t fd, char *out, int outLen) {
	struct vnode_fdinfowithpath vi;
	out[0] = 0;
	if (proc_pidfdinfo(pid, fd, PROC_PIDFDVNODEPATHINFO, &vi, sizeof(vi)) != sizeof(vi)) {
		return -1;
	}
	strlcpy(out, vi.pvip.vip_path, outLen);
	return 0;
}

static int nomi_bg_proc_fd_listen_port(int pid, int32_t fd) {
	struct socket_fdinfo si;
	if (proc_pidfdinfo(pid, fd, PROC_PIDFDSOCKETINFO, &si, sizeof(si)) != sizeof(si)) {
		return 0;
	}
	if (si.psi.soi_kind != SOCKINFO_TCP) {
		return 0;
	}
	if (si.psi.soi_proto.pri_tcp.tcpsi_state != TSI_S_LISTEN) {
		return 0;
	}
	int port = ntohs((uint16_t)si.psi.soi_proto.pri_tcp.tcpsi_ini.insi_lport);
	return port > 0 ? port : 0;
}
*/
import "C"

import (
	"os"
	"sort"
	"strings"
	"unsafe"
)

func readProcBasicMeta(pids []int) map[int]procBasicMeta {
	out := make(map[int]procBasicMeta, len(pids))
	if len(pids) == 0 {
		return out
	}
	argMax := C.nomi_bg_argmax()
	argBuf := (*C.char)(C.malloc(C.size_t(argMax)))
	cwdBuf := (*C.char)(C.malloc(4096))
	tabBuf := (*C.char)(C.malloc(512))
	wsBuf := (*C.char)(C.malloc(4096))
	termBuf := (*C.char)(C.malloc(512))
	defer C.free(unsafe.Pointer(argBuf))
	defer C.free(unsafe.Pointer(cwdBuf))
	defer C.free(unsafe.Pointer(tabBuf))
	defer C.free(unsafe.Pointer(wsBuf))
	defer C.free(unsafe.Pointer(termBuf))

	for _, pid := range pids {
		if pid <= 1 {
			continue
		}
		var meta procBasicMeta
		if C.nomi_bg_proc_cwd(C.int(pid), cwdBuf, 4096) == 0 {
			meta.cwd = C.GoString(cwdBuf)
		}
		if C.nomi_bg_proc_nomi_env(C.int(pid), argBuf, argMax, tabBuf, 512, wsBuf, 4096, termBuf, 512) == 0 {
			meta.envTabID = C.GoString(tabBuf)
			meta.envWorkspaceCwd = C.GoString(wsBuf)
			meta.envSideTermID = C.GoString(termBuf)
		}
		if meta.cwd != "" || meta.envTabID != "" || meta.envWorkspaceCwd != "" || meta.envSideTermID != "" {
			out[pid] = meta
		}
	}
	return out
}

func readProcRuntimeExtras(pid int) (ports []int, logPath string) {
	if pid <= 1 {
		return nil, ""
	}
	bufSize := C.proc_pidinfo(C.int(pid), C.PROC_PIDLISTFDS, 0, nil, 0)
	if bufSize <= 0 {
		return nil, ""
	}
	fdSize := int(C.sizeof_struct_proc_fdinfo)
	capCount := int(bufSize)/fdSize + 16
	fds := make([]C.struct_proc_fdinfo, capCount)
	actual := C.proc_pidinfo(C.int(pid), C.PROC_PIDLISTFDS, 0, unsafe.Pointer(&fds[0]), C.int(len(fds)*fdSize))
	if actual <= 0 {
		return nil, ""
	}
	count := int(actual) / fdSize
	pathBuf := (*C.char)(C.malloc(4096))
	defer C.free(unsafe.Pointer(pathBuf))

	portSet := map[int]struct{}{}
	for i := 0; i < count; i++ {
		fi := fds[i]
		switch fi.proc_fdtype {
		case C.PROX_FDTYPE_SOCKET:
			if p := int(C.nomi_bg_proc_fd_listen_port(C.int(pid), fi.proc_fd)); p > 0 {
				portSet[p] = struct{}{}
			}
		case C.PROX_FDTYPE_VNODE:
			// 仅关注 stdout (1) 或 stderr (2) 重定向到的普通日志文件
			if (fi.proc_fd == 1 || fi.proc_fd == 2) && logPath == "" {
				if C.nomi_bg_proc_fd_vnode(C.int(pid), fi.proc_fd, pathBuf, 4096) == 0 {
					p := C.GoString(pathBuf)
					if isLikelyLogFile(p) {
						logPath = p
					}
				}
			}
		}
	}
	if len(portSet) > 0 {
		ports = make([]int, 0, len(portSet))
		for p := range portSet {
			ports = append(ports, p)
		}
		sort.Ints(ports)
	}
	return ports, logPath
}

func isLikelyLogFile(p string) bool {
	if p == "" || strings.HasPrefix(p, "/dev/") {
		return false
	}
	st, err := os.Stat(p)
	return err == nil && st.Mode().IsRegular()
}
