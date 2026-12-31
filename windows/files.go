package main

import (
	"bytes"
	"encoding/base64"
	"errors"
	"fmt"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	"image/png"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	_ "golang.org/x/image/bmp"
	"golang.org/x/image/draw"
	_ "golang.org/x/image/tiff"
	_ "golang.org/x/image/webp"
	"golang.org/x/text/collate"
	"golang.org/x/text/language"
)

type Request struct {
	Action, Dest, Name   string
	Provider, Path, Data string
	Extensions           []string
	Multi, Done          bool
	Offset               int64
	ID                   int
	Paths, Keep          []string
	Order                []int
	Digits, Generation   int
}

var errBusy = errors.New("正在处理文件，请稍后再试")
var errSelection = errors.New("所选内容已变化，请重新选择文件夹")

type workspace struct {
	docs       map[string]os.FileInfo
	pending    *docOutput
	groups     map[string][]string
	archives   map[string]bool
	mu         sync.RWMutex
	photos     []string
	generation int
}

type progress func(done int, name string)

func (w *workspace) process(r Request, report progress) (any, error) {
	switch r.Action {
	case "docRead":
		return w.readDoc(r)
	case "galleryRead":
		return w.readPhoto(r)
	case "docSave":
		return w.saveDoc(r)
	case "docAbort":
		w.abortDoc()
		return "", nil
	}
	if len(r.Paths) == 0 && r.Action != "gallery" {
		return nil, errSelection
	}
	for _, path := range r.Paths {
		if !filepath.IsAbs(path) {
			return nil, errSelection
		}
	}
	switch r.Action {
	case "folders":
		parent := r.Paths[0]
		entries, err := children(parent)
		if err != nil {
			return nil, err
		}
		dirs := []string{}
		for _, entry := range entries {
			if entry.IsDir() && !hiddenFolder(entry) {
				dirs = append(dirs, filepath.ToSlash(filepath.Join(parent, entry.Name())))
			}
		}
		return dirs, nil
	case "scan":
		return w.scan(r)
	case "photos":
		files, err := collect(r.Paths[0])
		if err != nil {
			return nil, err
		}
		photos := make([]map[string]any, len(files))
		for id, path := range files {
			info, err := os.Stat(path)
			if err != nil {
				return nil, err
			}
			photos[id] = map[string]any{"id": id, "name": filepath.ToSlash(path), "created": created(info), "modified": info.ModTime().UnixMilli()}
		}
		if len(files) > 0 {
			w.mu.Lock()
			w.generation, w.photos = r.Generation, files
			w.mu.Unlock()
		}
		return photos, nil
	case "list":
		return w.list(r.Paths[0])
	}
	if len(r.Dest) == 2 && r.Dest[1] == ':' {
		r.Dest += "/"
	}
	if !filepath.IsAbs(r.Dest) {
		return nil, errors.New("请重新选择保存位置")
	}
	switch r.Action {
	case "merge":
		var files []string
		for _, dir := range r.Paths {
			if len(w.groups[dir]) == 0 {
				return nil, errSelection
			}
			files = append(files, w.groups[dir]...)
		}
		return merge(r, files, report)
	case "gallery":
		if r.Generation != w.generation || len(r.Order) == 0 || len(r.Order) > len(w.photos) {
			return nil, errSelection
		}
		seen := make([]bool, len(w.photos))
		files := make([]string, len(r.Order))
		for i, id := range r.Order {
			if id < 0 || id >= len(seen) || seen[id] {
				return nil, errSelection
			}
			seen[id] = true
			files[i] = w.photos[id]
		}
		return merge(r, files, report)
	case "unpack":
		paths, failures := []string{}, []string{}
		for i, path := range r.Paths {
			if !w.archives[path] {
				return nil, errSelection
			}
			report(i, filepath.Base(path))
			output, err := unpack(path, r.Dest)
			if err != nil {
				failures = append(failures, filepath.Base(path)+" · "+err.Error())
			} else {
				paths = append(paths, output)
			}
		}
		return map[string][]string{"paths": paths, "errors": failures}, nil
	case "pack":
		return pack(r.Paths[0], r.Dest)
	}
	return nil, errSelection
}

func children(dir string) ([]os.DirEntry, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	visible := entries[:0]
	for _, entry := range entries {
		if strings.HasPrefix(entry.Name(), ".") || entry.Name() == "__MACOSX" || entry.Type()&os.ModeSymlink != 0 {
			continue
		}
		visible = append(visible, entry)
	}
	order := collate.New(language.Chinese, collate.Numeric)
	sort.SliceStable(visible, func(i, j int) bool { return order.CompareString(visible[i].Name(), visible[j].Name()) < 0 })
	return visible, nil
}

func collect(dir string) ([]string, error) {
	files := []string{}
	var visit func(string) error
	visit = func(dir string) error {
		entries, err := children(dir)
		if err != nil {
			return err
		}
		for _, entry := range entries {
			path := filepath.Join(dir, entry.Name())
			if entry.IsDir() {
				if err := visit(path); err != nil {
					return err
				}
			} else if entry.Type().IsRegular() {
				switch strings.ToLower(filepath.Ext(path)) {
				case ".jpg", ".jpeg", ".jpe", ".jfif", ".gif", ".png", ".apng", ".bmp", ".dib", ".webp", ".tif", ".tiff",
					".ico", ".icns", ".svg", ".heic", ".heif", ".hif", ".avif", ".jp2", ".jxl", ".psd", ".tga", ".exr", ".hdr",
					".pbm", ".ppm", ".pgm", ".dng", ".cr2", ".cr3", ".arw", ".nef", ".orf", ".raf", ".rw2", ".raw":
					files = append(files, path)
				}
			}
		}
		return nil
	}
	err := visit(dir)
	return files, err
}

func (w *workspace) scan(r Request) (any, error) {
	groups := make(map[string][]string)
	for _, dir := range r.Keep {
		groups[dir] = w.groups[dir]
	}
	rows := []map[string]any{}
	for _, dir := range r.Paths {
		files, err := collect(dir)
		if err != nil {
			return nil, err
		}
		if len(files) == 0 {
			continue
		}
		groups[dir] = files
		rows = append(rows, map[string]any{"path": dir, "count": len(files), "first": filepath.Base(files[0]), "last": filepath.Base(files[len(files)-1]), "thumb": base64.StdEncoding.EncodeToString(preview(files[0], 144))})
	}
	w.groups = groups
	return rows, nil
}

var previewSlots = make(chan struct{}, 2)

func decodePhoto(path string) (image.Image, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	config, _, err := image.DecodeConfig(f)
	if err != nil {
		return nil, fmt.Errorf("无法解码图片 %s，请转换为 PNG 或 JPG", filepath.Base(path))
	}
	if config.Width <= 0 || config.Height <= 0 || config.Width > 64000000/config.Height {
		return nil, errors.New("图片尺寸无效或超过 6400 万像素")
	}
	if _, err = f.Seek(0, 0); err != nil {
		return nil, err
	}
	source, _, err := image.Decode(f)
	return source, err
}

func preview(path string, size int) []byte {
	source, err := decodePhoto(path)
	if err != nil {
		return nil
	}
	width, height := source.Bounds().Dx(), source.Bounds().Dy()
	scale := max(size, width, height)
	thumb := image.NewRGBA(image.Rect(0, 0, max(1, width*size/scale), max(1, height*size/scale)))
	draw.ApproxBiLinear.Scale(thumb, thumb.Bounds(), source, source.Bounds(), draw.Src, nil)
	var data bytes.Buffer
	if png.Encode(&data, thumb) != nil {
		return nil
	}
	return data.Bytes()
}

func (w *workspace) photoPath(generation, id int) (string, error) {
	w.mu.RLock()
	defer w.mu.RUnlock()
	if generation != w.generation || id < 0 || id >= len(w.photos) {
		return "", errSelection
	}
	return w.photos[id], nil
}

func (w *workspace) thumbnail(out http.ResponseWriter, req *http.Request) {
	generation, err := strconv.Atoi(req.PathValue("generation"))
	id, idErr := strconv.Atoi(req.PathValue("id"))
	select {
	case previewSlots <- struct{}{}:
		defer func() { <-previewSlots }()
	case <-req.Context().Done():
		return
	}
	path, pathErr := w.photoPath(generation, id)
	if err != nil || idErr != nil || pathErr != nil {
		http.NotFound(out, req)
		return
	}
	data := preview(path, 320)
	if len(data) == 0 {
		http.NotFound(out, req)
		return
	}
	out.Header().Set("Content-Type", "image/png")
	out.Write(data)
}

func validName(name string) bool {
	return name != "" && !strings.HasPrefix(name, ".") && !strings.HasSuffix(name, ".") && !strings.ContainsAny(name, "/\\:*?\"<>|\x00") && filepath.IsLocal(name)
}

func merge(r Request, files []string, report progress) (string, error) {
	name := strings.TrimSpace(r.Name)
	if !validName(name) {
		return "", errors.New("请输入有效的 Windows 文件夹名")
	}
	if len(files) == 0 || r.Digits < 1 || r.Digits > 6 {
		return "", errSelection
	}
	target := filepath.Join(r.Dest, name)
	if _, err := os.Lstat(target); !errors.Is(err, os.ErrNotExist) {
		return "", errors.New("目标已存在或无法读取，请更换名称或保存位置")
	}
	dir, err := os.MkdirTemp(r.Dest, ".tuxu-*")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(dir)
	width := max(r.Digits, len(strconv.Itoa(len(files))))
	var last time.Time
	for i, src := range files {
		filename := fmt.Sprintf("%0*d%s", width, i+1, filepath.Ext(src))
		if err := copyPhoto(src, filepath.Join(dir, filename)); err != nil {
			return "", err
		}
		if time.Since(last) > 100*time.Millisecond {
			report(i+1, "")
			last = time.Now()
		}
	}
	if err := publish(dir, target); err != nil {
		return "", err
	}
	return filepath.ToSlash(target), nil
}

func copyPhoto(path, dest string) error {
	info, err := os.Lstat(path)
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() {
		return errSelection
	}
	src, err := os.Open(path)
	if err != nil {
		return err
	}
	defer src.Close()
	dst, err := os.OpenFile(dest, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0644)
	if err != nil {
		return err
	}
	_, err = io.Copy(dst, src)
	if err = errors.Join(err, dst.Close()); err != nil {
		return err
	}
	return os.Chtimes(dest, info.ModTime(), info.ModTime())
}
