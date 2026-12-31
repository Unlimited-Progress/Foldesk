package main

import (
	"context"
	"embed"
	"io/fs"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/runtime"
	"golang.org/x/sys/windows"
)

//go:embed ui
var assets embed.FS

type App struct {
	ctx   context.Context
	busy  atomic.Bool
	files workspace
}

func (a *App) Run(r Request) (any, error) {
	if !a.busy.CompareAndSwap(false, true) {
		return nil, errBusy
	}
	defer a.busy.Store(false)
	switch r.Action {
	case "pickDocs":
		options := runtime.OpenDialogOptions{Title: "选择文件"}
		if len(r.Extensions) > 0 {
			options.Filters = []runtime.FileFilter{{DisplayName: "支持的文件", Pattern: "*." + strings.Join(r.Extensions, ";*.")}}
		}
		var paths []string
		var err error
		if r.Multi {
			paths, err = runtime.OpenMultipleFilesDialog(a.ctx, options)
		} else {
			var path string
			path, err = runtime.OpenFileDialog(a.ctx, options)
			if path != "" {
				paths = []string{path}
			}
		}
		if err != nil {
			return nil, err
		}
		return a.files.rememberDocs(paths, r.Extensions)
	case "cloud":
		url := map[string]string{
			"feishu": "https://www.feishu.cn/drive/home/",
			"baidu":  "https://pan.baidu.com/",
			"quark":  "https://pan.quark.cn/",
		}[r.Provider]
		if url == "" {
			return nil, errSelection
		}
		runtime.BrowserOpenURL(a.ctx, url)
		return true, nil
	case "choose":
		dir, err := runtime.OpenDirectoryDialog(a.ctx, runtime.OpenDialogOptions{Title: "选择文件夹"})
		if err != nil || dir == "" {
			return []string{}, err
		}
		return []string{filepath.ToSlash(dir)}, nil
	case "show":
		if len(r.Paths) == 0 {
			return nil, nil
		}
		cmd := exec.Command("explorer.exe", "/select,", filepath.FromSlash(r.Paths[0]))
		return nil, cmd.Run()
	}
	return a.files.process(r, func(done int, name string) { runtime.EventsEmit(a.ctx, "progress", []any{done, name}) })
}

func created(info os.FileInfo) int64 {
	return info.Sys().(*syscall.Win32FileAttributeData).CreationTime.Nanoseconds() / int64(time.Millisecond)
}

func hiddenFolder(entry os.DirEntry) bool {
	info, err := entry.Info()
	if err != nil {
		return true
	}
	attributes := info.Sys().(*syscall.Win32FileAttributeData).FileAttributes
	return attributes&(windows.FILE_ATTRIBUTE_HIDDEN|windows.FILE_ATTRIBUTE_REPARSE_POINT) != 0
}

// MoveFile refuses to replace a target created by another process.
func publish(from, to string) error {
	src, err := windows.UTF16PtrFromString(from)
	if err != nil {
		return err
	}
	dest, err := windows.UTF16PtrFromString(to)
	if err != nil {
		return err
	}
	return windows.MoveFile(src, dest)
}

func main() {
	ui, err := fs.Sub(assets, "ui")
	if err != nil {
		panic(err)
	}
	app := &App{}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /thumb/{generation}/{id}", app.files.thumbnail)
	err = wails.Run(&options.App{
		Title: "折页", Width: 1120, Height: 800, MinWidth: 840, MinHeight: 620,
		AssetServer:   &assetserver.Options{Assets: ui, Handler: mux},
		OnStartup:     func(ctx context.Context) { app.ctx = ctx },
		OnBeforeClose: func(context.Context) bool { return app.busy.Load() },
		OnShutdown:    func(context.Context) { app.files.abortDoc() },
		DragAndDrop:   &options.DragAndDrop{EnableFileDrop: true},
		Bind:          []any{app},
	})
	if err != nil {
		windows.MessageBox(0, windows.StringToUTF16Ptr(err.Error()), windows.StringToUTF16Ptr("折页"), windows.MB_ICONERROR)
	}
}
