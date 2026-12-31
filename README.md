<p align="center"><img src="logo.png" width="88" alt="折页"></p>
<h1 align="center">折页 · Foldesk</h1>

折页（原图序）是一款本地文件工具。可以独立使用解压缩、图片排序和 PDF 转换，也可以把它们连起来用。例如，把多个压缩包里的图片按章节合并，选出封面，再导出一本 PDF。

![折页的 PDF 工具箱](docs/foldesk.png)

## 下载与安装

在 [Releases](https://github.com/Unlimited-Progress/Foldesk/releases) 按平台和版本选择安装包。1.x 使用原名「图序」，以下功能说明对应折页 2.0。

| 平台 | 安装与启动 |
| --- | --- |
| [macOS](https://github.com/Unlimited-Progress/Foldesk/releases/download/macos-v2.0/Foldesk-macOS.dmg) 13+，Apple 芯片和 Intel | 打开 DMG，把「折页」拖入 Applications。应用采用本地签名，尚未经过 Apple 公证。 |
| [Windows](https://github.com/Unlimited-Progress/Foldesk/releases/download/windows-v2.0/Foldesk-Windows.exe) x64 | 双击 EXE 直接运行。需要 Microsoft Edge WebView2 Runtime，程序未签名。 |
| [Android](https://github.com/Unlimited-Progress/Foldesk/releases/download/android-v2.0/Foldesk-Android.apk) 9+ | 打开 APK 安装。请使用较新的系统 WebView，选择文件夹时授予读写权限。 |

## 使用方法

### PDF 转换

选择工具后添加文件，设置文件名和保存位置，再点击转换。桌面端默认保存在第一个文件所在目录，Android 需选择输出目录。重名时请换一个文件名。

| 工具 | 输出与限制 |
| --- | --- |
| PDF 转 Word | 提取可编辑文字，保存为 DOCX。没有文字层的页面会嵌入为图片。没有 OCR，表格、分栏和图文位置可能变化。 |
| Word 转 PDF | 支持 DOCX，旧版 DOC 请先另存为 DOCX。按页面渲染为图像型 PDF，字体和分页可能与 Word 有差异。 |
| 合并 PDF | 添加两份或更多 PDF，用上下箭头调整顺序。 |
| 拆分 PDF | 留空逐页拆分，或输入 `1-3,5,7-9` 得到三份 PDF，统一打包为 ZIP。 |
| PDF 转 JPG | 单页直接保存 JPG，多页按页码编号并打包为 ZIP。 |
| 图片转 PDF | 选择 JPG、PNG、WebP，按列表顺序每张一页。 |
| HTML 转 PDF | 打开本地 UTF-8 静态 HTML，渲染为图像型 PDF。图片请用内嵌数据，脚本和远程资源不会加载。 |

转换引擎按需从安装包加载。请先解除 PDF 密码保护。转换时需要在内存中生成结果，大文件可分批处理。

### 云盘上传

在「云盘上传」选择飞书云空间、百度网盘或夸克网盘，系统打开对应网站。登录后自行选择文件和目标目录，点击上传。折页仅打开官方网盘入口，登录和上传均在外部完成。

### 合并多个同名图片序列

比如，三个文件夹里都有 `1.webp`、`2.webp`、`3.webp`。想把它们按 B、A、C 的顺序放入新目录 D，可以这样操作。

1. 打开「图片排序 → 按文件夹合并」，点「从父目录选择子文件夹」。可以逐项勾选、全选，或搜索名称后点「全选匹配项」。确认后才会递归读取所选目录的图片。
2. 用箭头或桌面端拖动把顺序调成 B、A、C。每组内按文件名自然排序，例如 1、2、10。
3. 把新文件夹名称设为 D，选择 4 位编号，检查保存位置，点「重命名并合并」。

| 文件夹 | 原文件 | 输出到 D |
| --- | --- | --- |
| B | 1.webp … 3.webp | 0001.webp … 0003.webp |
| A | 1.webp … 3.webp | 0004.webp … 0006.webp |
| C | 1.webp … 3.webp | 0007.webp … 0009.webp |

如果 D 已存在，请换一个名称或选择其他保存位置。再次导入父目录时，可取消勾选之前生成的结果目录。

### 挑选和调整单张图片

![折页图片排序](docs/gallery.png)

打开「图片排序 → 逐张排序」，选择一个目录。子目录中的图片也会加入列表。默认按文件修改时间从早到晚排序，可切换到倒序或文件名排序。桌面端还支持按文件创建时间排序。

- **点选排序**。依次点击 E、B、G，三张图片会排到最前面，其他图片保持相对顺序。编号随操作更新。
- **取消与补位**。选中 A、B、C 后取消 B。「保留空位」让 C 仍在第 3 位，下次点选补入第 2 位。「自动补位」让 C 直接移到第 2 位。「全部取消」可恢复本轮点选前的顺序。
- **批量移除**。长按图片约 0.35 秒，滑到目标图片，松手后点「移出排序」。也可以先点「批量选择」再逐项勾选。被移除的图片会留在原目录，重新导入即可恢复。
- **导出**。点「按顺序重命名」会导出列表里所有保留的图片，包括未选中的图片。编号从 1 开始，位数会按总张数自动扩展。

- **导出 PDF**。在「输出格式」选择「PDF 文档」，点击「导出 PDF」。所有保留图片按界面编号依次成页，移除的图片不参与输出。特殊格式取决于设备解码能力，Android 图库转 PDF 的单张源文件上限为 32 MiB。

### 批量解压和压缩

在「解压缩 → 批量解压」选择直接存放压缩包的目录，点「选择压缩包」筛选，再点「一键解压」。每个压缩包使用独立目录，完成后可直接添加到「排序合并」。

在「解压缩 → 压缩打包」选择要打包的目录即可生成 ZIP，也可以在合并或图片排序完成后点「去压缩」。打包会处理所选文件夹中的其他文件，若只需要整理后的图片，请选择导出目录。

## 格式和平台差异

- 支持混合整理 JPG、PNG、WebP、GIF、BMP、HEIC、TIFF 等格式。缩略图取决于平台解码能力，部分格式可以排序和复制，即使无法显示预览。Windows 内置 JPG、PNG、WebP、GIF、BMP 和 TIFF 预览。
- macOS 和 Windows 支持解压 ZIP、CBZ、7z、RAR、TAR 等常见格式，Android 支持 ZIP 和 CBZ。建议使用无需密码的单卷压缩包。三个平台均可生成 ZIP。
- 图片处理在本机完成。Android 通过系统文件选择器访问授权目录，默认可保存到已授权的目录中。

## 从源码构建

`index.html`、`style.css`、`app.js` 和 `tools.js` 是三个平台共用的界面。macOS 使用 Swift 和 WKWebView，Windows 使用 Go 和 Wails，Android 使用 Java 和 WebView。

项目包含离线引擎及其依赖许可。修改转换引擎后，在项目根目录执行以下命令重新生成资源。

```sh
npm --prefix engine ci
npm --prefix engine run build
```

以下命令从项目根目录运行。构建脚本把安装包写到项目的上一级目录下的 `折页安装包` 文件夹。

| 目标 | 构建环境 | 命令 |
| --- | --- | --- |
| macOS | macOS、Xcode 命令行工具、Swift 编译器 | `zsh build.sh --dmg` |
| Windows x64 | Go 1.27.5、POSIX Shell，首次构建需要下载 Go 模块 | `sh windows/build.sh` |
| Android | macOS、JDK 17+、Android SDK Platform 35、Build Tools 35.0.0、zip、OpenSSL | `bash android/build.sh` |

Android 构建前请设置 `JAVA_HOME` 和 `ANDROID_HOME`。首次构建会在 `~/.local/share/tuxu/` 生成自己的签名材料。请妥善保存并在后续更新时复用，避免将签名文件和密码提交到仓库。

## 反馈与许可

遇到问题时，可在 [Issues](https://github.com/Unlimited-Progress/Foldesk/issues) 提供平台、版本、文件格式和复现步骤。示例文件请使用可公开分享的内容。

文件夹动效和导航交互参考了 [LeiBox](https://leibox.pantoria.cn/components) 的 Glass Folder 和 Fluid Tooltip，使用原生 CSS 与 JavaScript 实现。转换依赖许可见 [引擎第三方声明](engine/LICENSES.txt)。

项目代码采用 [MIT 许可证](LICENSE)。Windows 版本依赖的许可和归属见 [第三方声明](THIRD_PARTY_NOTICES.txt)。
