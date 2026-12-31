package main

import (
	"bytes"
	"encoding/base64"
	"errors"
	"fmt"
	"image/png"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

const chunkSize = 512 * 1024

func (w *workspace) rememberDocs(paths, extensions []string) ([]map[string]any, error) {
	rows := make([]map[string]any, 0, len(paths))
	if w.docs == nil {
		w.docs = make(map[string]os.FileInfo)
	}
	for _, path := range paths {
		info, err := os.Lstat(path)
		if err != nil {
			return nil, err
		}
		ext := strings.TrimPrefix(filepath.Ext(path), ".")
		if !info.Mode().IsRegular() || !filepath.IsAbs(path) || len(extensions) > 0 && !slices.ContainsFunc(extensions, func(s string) bool { return strings.EqualFold(s, ext) }) {
			return nil, fmt.Errorf("不支持此文件：%s", filepath.Base(path))
		}
		path = filepath.ToSlash(path)
		w.docs[path] = info
		rows = append(rows, map[string]any{"name": info.Name(), "path": path, "size": info.Size()})
	}
	return rows, nil
}

func (w *workspace) readDoc(r Request) (any, error) {
	info := w.docs[r.Path]
	if info == nil || r.Offset < 0 || r.Offset > info.Size() {
		return nil, errSelection
	}
	f, err := os.Open(r.Path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	current, err := f.Stat()
	if err != nil {
		return nil, err
	}
	if current.Size() != info.Size() || !current.ModTime().Equal(info.ModTime()) || !os.SameFile(current, info) {
		return nil, errSelection
	}
	data := make([]byte, min(chunkSize, info.Size()-r.Offset))
	if _, err := f.ReadAt(data, r.Offset); err != nil {
		return nil, err
	}
	return map[string]any{"data": base64.StdEncoding.EncodeToString(data), "done": r.Offset+int64(len(data)) == info.Size()}, nil
}

func (w *workspace) readPhoto(r Request) (any, error) {
	path, err := w.photoPath(r.Generation, r.ID)
	if err != nil {
		return nil, err
	}
	info, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, errSelection
	}
	name := filepath.Base(path)
	var data []byte
	switch strings.ToLower(filepath.Ext(name)) {
	case ".jpg", ".jpeg", ".jpe", ".jfif", ".png", ".apng", ".webp":
		data, err = os.ReadFile(path)
		if err != nil {
			return nil, err
		}
	default:
		source, err := decodePhoto(path)
		if err != nil {
			return nil, err
		}
		var buffer bytes.Buffer
		if err := png.Encode(&buffer, source); err != nil {
			return nil, err
		}
		data = buffer.Bytes()
		name = strings.TrimSuffix(name, filepath.Ext(name)) + ".png"
	}
	return map[string]string{"name": name, "data": base64.StdEncoding.EncodeToString(data)}, nil
}

type docOutput struct {
	file   *os.File
	target string
	offset int64
}

func (w *workspace) abortDoc() {
	if w.pending != nil {
		temp := w.pending.file
		w.pending = nil
		temp.Close()
		os.Remove(temp.Name())
	}
}

func (w *workspace) saveDoc(r Request) (result string, err error) {
	defer func() {
		if err != nil {
			w.abortDoc()
		}
	}()
	if !filepath.IsAbs(r.Dest) || !validName(r.Name) || strings.HasSuffix(r.Name, " ") {
		return "", errors.New("请选择保存目录并输入有效文件名")
	}
	target := filepath.Join(r.Dest, r.Name)
	if r.Offset == 0 {
		w.abortDoc()
		if _, err := os.Lstat(target); !errors.Is(err, os.ErrNotExist) {
			return "", errors.New("文件已存在或无法读取，请更换名称或保存位置")
		}
		file, err := os.CreateTemp(r.Dest, ".foldesk-*.tmp")
		if err != nil {
			return "", err
		}
		w.pending = &docOutput{file: file, target: target}
	}
	output := w.pending
	if output == nil || output.target != target || output.offset != r.Offset {
		return "", errors.New("写入顺序有误，请重新导出")
	}
	if len(r.Data) > base64.StdEncoding.EncodedLen(chunkSize) {
		return "", errors.New("文件分块过大")
	}
	data, err := base64.StdEncoding.DecodeString(r.Data)
	if err != nil || len(data) > chunkSize || len(data) == 0 && !r.Done {
		return "", errors.New("文件分块无效")
	}
	n, err := output.file.Write(data)
	if err != nil {
		return "", err
	}
	output.offset += int64(n)
	if !r.Done {
		return "", nil
	}
	if err := output.file.Close(); err != nil {
		return "", err
	}
	if err := publish(output.file.Name(), target); err != nil {
		return "", err
	}
	w.pending = nil
	return filepath.ToSlash(target), nil
}
