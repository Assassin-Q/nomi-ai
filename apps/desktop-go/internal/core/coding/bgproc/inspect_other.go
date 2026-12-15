//go:build (!darwin || !cgo) && !linux

package bgproc

func readProcBasicMeta(_ []int) map[int]procBasicMeta {
	return nil
}

func readProcRuntimeExtras(_ int) (ports []int, logPath string) {
	return nil, ""
}
