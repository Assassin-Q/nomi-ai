package parse

import (
	"archive/zip"
	"bytes"
	"strings"
	"testing"
)

func TestOdtXMLToTextClampsHugeSpaceCount(t *testing.T) {
	got := OdtXMLToText(`<text:p>hello<text:s text:c="999999999"/>world</text:p>`)
	if !strings.HasPrefix(got, "hello") || !strings.HasSuffix(got, "world") || len(got) > 300 {
		t.Fatalf("unexpected ODT output len=%d: %q", len(got), got)
	}
}

func TestXlsxToTextClampsHugeColumnAndMaxRows(t *testing.T) {
	sheet := `<worksheet><sheetData>` +
		`<row r="1"><c r="A1" t="inlineStr"><is><t>ok</t></is></c><c r="ZZZZZZZ1" t="inlineStr"><is><t>far</t></is></c></row>` +
		`<row r="2"><c r="A2" t="inlineStr"><is><t>row2</t></is></c></row>` +
		`</sheetData></worksheet>`
	got := XlsxToText([]string{"xl/worksheets/sheet1.xml"}, map[string][]byte{
		"xl/worksheets/sheet1.xml": []byte(sheet),
	}, 1)
	if !strings.Contains(got, "ok\tfar") || strings.Contains(got, "row2") {
		t.Fatalf("unexpected XLSX output: %q", got)
	}
}

func TestUnzipSomeRejectsTotalSizeOverflow(t *testing.T) {
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for _, name := range []string{"a.txt", "b.txt", "c.txt"} {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write(bytes.Repeat([]byte("x"), 60)); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	defer func() {
		if r := recover(); r == nil {
			t.Fatal("expected panic when total decompressed bytes exceed 2*limit")
		}
	}()
	unzipSome(buf.Bytes(), func(string) bool { return true }, 70, "too big")
}
