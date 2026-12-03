package main

import (
	"bytes"
	"flag"
	"fmt"
	"go/ast"
	"go/format"
	"go/parser"
	"go/token"
	"os"
	"os/exec"
	"slices"
	"strings"
)

func main() {
	write := flag.Bool("write", false, "format Go files and add declaration spacing")
	flag.Parse()
	files, err := exec.Command("git", "ls-files", "-z", "--deduplicate", "--cached", "--others", "--exclude-standard", "--", "*.go").Output()
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	failed := false
	for _, path := range strings.Split(string(files), "\x00") {
		if path == "" {
			continue
		}
		ok, err := checkGoFile(path, *write)
		if err != nil {
			fmt.Fprintf(os.Stderr, "%s: %v\n", path, err)
		}
		failed = failed || !ok || err != nil
	}
	if failed {
		os.Exit(1)
	}
}

func checkGoFile(path string, write bool) (bool, error) {
	source, err := os.ReadFile(path)
	if os.IsNotExist(err) {
		// The Git index can still contain paths deleted from the working tree.
		return true, nil
	}
	if err != nil {
		return false, err
	}
	formatted, err := format.Source(source)
	if err != nil {
		return false, err
	}
	offsets, lines, err := spacingEdits(path, formatted)
	if err != nil {
		return false, err
	}
	gofmtChanged := !bytes.Equal(source, formatted)
	if !gofmtChanged && len(offsets) == 0 {
		return true, nil
	}
	if !write {
		if gofmtChanged {
			fmt.Fprintf(os.Stderr, "%s: Go formatting differs from gofmt.\n", path)
		}
		for _, line := range lines {
			fmt.Fprintf(os.Stderr, "%s:%d: Expected a blank line between top-level declarations.\n", path, line)
		}
		return false, nil
	}
	for _, offset := range slices.Backward(offsets) {
		formatted = slices.Insert(formatted, offset, '\n')
	}
	formatted, err = format.Source(formatted)
	if err != nil {
		return false, err
	}
	return true, os.WriteFile(path, formatted, 0o644)
}

func spacingEdits(path string, source []byte) (offsets, lines []int, err error) {
	positions := token.NewFileSet()
	file, err := parser.ParseFile(positions, path, source, parser.ParseComments|parser.SkipObjectResolution)
	if err != nil {
		return nil, nil, err
	}
	location := func(p token.Pos) token.Position {
		return positions.PositionFor(p, false)
	}
	commentIndex := 0
	for i := 1; i < len(file.Decls); i++ {
		previous, current := file.Decls[i-1], file.Decls[i]
		if isImport(previous) && isImport(current) {
			continue
		}
		left, right := location(previous.End()), location(current.Pos())
		for ; commentIndex < len(file.Comments); commentIndex++ {
			comment := file.Comments[commentIndex]
			if comment.Pos() >= current.Pos() {
				break
			}
			if comment.End() <= previous.End() {
				continue
			}
			start := location(comment.Pos())
			if start.Line > left.Line {
				right = start
				break
			}
			left = location(comment.End())
		}
		if right.Line-left.Line < 2 {
			offsets = append(offsets, right.Offset-right.Column+1)
			lines = append(lines, right.Line)
		}
	}
	return offsets, lines, nil
}

func isImport(decl ast.Decl) bool {
	generic, ok := decl.(*ast.GenDecl)
	return ok && generic.Tok == token.IMPORT
}
