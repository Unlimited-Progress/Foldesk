package main

import (
	"archive/tar"
	"archive/zip"
	"compress/bzip2"
	"compress/gzip"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/bodgit/sevenzip"
	"github.com/nwaples/rardecode/v2"
	"github.com/ulikunitz/xz"
	"golang.org/x/text/encoding/simplifiedchinese"
)

func suffix(path string) string {
	lower := strings.ToLower(path)
	for _, ext := range []string{".zip", ".cbz", ".7z", ".cb7", ".rar", ".cbr", ".tar", ".tar.gz", ".tgz", ".tar.xz", ".txz", ".tar.bz2", ".tbz2"} {
		if strings.HasSuffix(lower, ext) {
			return ext
		}
	}
	return ""
}

func (w *workspace) list(dir string) (any, error) {
	entries, err := children(dir)
	if err != nil {
		return nil, err
	}
	archives := map[string]bool{}
	rows := []map[string]string{}
	for _, entry := range entries {
		if !entry.Type().IsRegular() || suffix(entry.Name()) == "" {
			continue
		}
		info, err := entry.Info()
		if err != nil {
			return nil, err
		}
		path := filepath.ToSlash(filepath.Join(dir, entry.Name()))
		archives[path] = true
		rows = append(rows, map[string]string{"path": path, "size": fmt.Sprintf("%.2f MB", float64(info.Size())/1048576)})
	}
	if len(rows) > 0 {
		w.archives = archives
	}
	return rows, nil
}

func unique(path, dir, name, ext string) (string, error) {
	for i := 1; ; i++ {
		label := name
		if i > 1 {
			label = fmt.Sprintf("%s (%d)", name, i)
		}
		target := filepath.Join(dir, label+ext)
		if _, err := os.Lstat(target); err == nil {
			continue
		} else if !errors.Is(err, os.ErrNotExist) {
			return "", err
		}
		err := publish(path, target)
		if !errors.Is(err, os.ErrExist) {
			return filepath.ToSlash(target), err
		}
	}
}

func pack(src, dest string) (string, error) {
	src = filepath.Clean(src)
	name := filepath.Base(src)
	if !validName(name) {
		return "", errors.New("请选择具体文件夹")
	}
	dir, err := os.MkdirTemp(dest, ".tuxu-*")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(dir)
	path := filepath.Join(dir, "output.zip")
	file, err := os.Create(path)
	if err != nil {
		return "", err
	}
	archive := zip.NewWriter(file)
	err = filepath.WalkDir(src, func(path string, entry os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if entry.IsDir() && strings.EqualFold(entry.Name(), filepath.Base(dir)) {
			return filepath.SkipDir
		}
		if entry.Type()&os.ModeSymlink != 0 || entry.Name() == ".DS_Store" {
			return nil
		}
		info, err := entry.Info()
		if err != nil {
			return err
		}
		header, err := zip.FileInfoHeader(info)
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(filepath.Dir(src), path)
		if err != nil {
			return err
		}
		header.Name = filepath.ToSlash(rel)
		if entry.IsDir() {
			header.Name += "/"
		} else {
			switch strings.ToLower(filepath.Ext(path)) {
			case ".webp", ".jpg", ".jpeg", ".png", ".heic", ".avif", ".gif", ".zip":
				header.Method = zip.Store
			default:
				header.Method = zip.Deflate
			}
		}
		dst, err := archive.CreateHeader(header)
		if err != nil || entry.IsDir() {
			return err
		}
		input, err := os.Open(path)
		if err != nil {
			return err
		}
		defer input.Close()
		_, err = io.Copy(dst, input)
		return err
	})
	if err = errors.Join(err, archive.Close(), file.Close()); err != nil {
		return "", err
	}
	return unique(path, dest, name, ".zip")
}

func unpack(src, dest string) (string, error) {
	ext := suffix(src)
	base := filepath.Base(src)
	name := strings.TrimSpace(base[:len(base)-len(ext)])
	if !validName(name) {
		return "", errors.New("请修改压缩包名称")
	}
	dir, err := os.MkdirTemp(dest, ".tuxu-*")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(dir)
	root, err := os.OpenRoot(dir)
	if err != nil {
		return "", err
	}
	err = extract(root, src, ext)
	if err = errors.Join(err, root.Close()); err != nil {
		return "", err
	}
	return unique(dir, dest, name, "")
}

// All formats write through the same confined root and never follow archive links.
func save(root *os.Root, name string, mode os.FileMode, modified time.Time, input io.Reader) error {
	name = strings.ReplaceAll(name, "\\", "/")
	if !filepath.IsLocal(name) || strings.Contains(name, ":") || strings.Contains("/"+name+"/", "/../") {
		return fmt.Errorf("不安全的压缩包路径 %q", name)
	}
	if strings.HasPrefix(name, "__MACOSX/") {
		return nil
	}
	name = filepath.FromSlash(name)
	if mode.IsDir() {
		return root.MkdirAll(name, 0755)
	}
	if !mode.IsRegular() {
		return fmt.Errorf("压缩包中包含链接或特殊文件 %q", name)
	}
	if err := root.MkdirAll(filepath.Dir(name), 0755); err != nil {
		return err
	}
	file, err := root.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0644)
	if err != nil {
		return err
	}
	_, err = io.Copy(file, input)
	if err = errors.Join(err, file.Close()); err != nil {
		return err
	}
	if !modified.IsZero() {
		return root.Chtimes(name, modified, modified)
	}
	return nil
}

func extract(root *os.Root, src, ext string) error {
	switch ext {
	case ".zip", ".cbz":
		archive, err := zip.OpenReader(src)
		if err != nil {
			return err
		}
		defer archive.Close()
		for _, f := range archive.File {
			name := f.Name
			if !utf8.ValidString(name) {
				name, err = simplifiedchinese.GB18030.NewDecoder().String(name)
				if err != nil {
					return err
				}
			}
			input, err := f.Open()
			if err != nil {
				return err
			}
			err = save(root, name, f.Mode(), f.Modified, input)
			if err = errors.Join(err, input.Close()); err != nil {
				return err
			}
		}
		return nil
	case ".7z", ".cb7":
		archive, err := sevenzip.OpenReader(src)
		if err != nil {
			return err
		}
		defer archive.Close()
		for _, f := range archive.File {
			input, err := f.Open()
			if err != nil {
				return err
			}
			err = save(root, f.Name, f.Mode(), f.Modified, input)
			if err = errors.Join(err, input.Close()); err != nil {
				return err
			}
		}
		return nil
	case ".rar", ".cbr":
		archive, err := rardecode.OpenReader(src)
		if err != nil {
			return err
		}
		defer archive.Close()
		for {
			h, err := archive.Next()
			if err == io.EOF {
				return nil
			}
			if err != nil {
				return err
			}
			if h.LinkType != 0 {
				return errors.New("不支持压缩包中的链接")
			}
			if err := save(root, h.Name, h.Mode(), h.ModificationTime, archive); err != nil {
				return err
			}
		}
	}
	file, err := os.Open(src)
	if err != nil {
		return err
	}
	defer file.Close()
	var input io.Reader = file
	switch ext {
	case ".tar.gz", ".tgz":
		gz, err := gzip.NewReader(file)
		if err != nil {
			return err
		}
		defer gz.Close()
		input = gz
	case ".tar.bz2", ".tbz2":
		input = bzip2.NewReader(file)
	case ".tar.xz", ".txz":
		input, err = xz.NewReader(file)
		if err != nil {
			return err
		}
	}
	archive := tar.NewReader(input)
	for {
		h, err := archive.Next()
		if err == io.EOF {
			_, err = io.Copy(io.Discard, input)
			return err
		}
		if err != nil {
			return err
		}
		if h.Linkname != "" {
			return errors.New("不支持压缩包中的链接")
		}
		if err := save(root, h.Name, h.FileInfo().Mode(), h.ModTime, archive); err != nil {
			return err
		}
	}
}
