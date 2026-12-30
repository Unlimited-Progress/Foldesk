<p align="center"><img src="logo.png" width="88" alt="图序"></p>

<h1 align="center">图序 · Tuxu</h1>

<p align="center">把散落在多个文件夹里的图片，按你想要的顺序排成一组。</p>
<p align="center"><a href="#下载与安装">下载与安装</a> · <a href="#使用方法">使用方法</a> · <a href="#从源码构建">从源码构建</a> · <a href="LICENSE">MIT</a></p>

图序是一款本地图片整理工具，支持批量解压、按文件夹合并、逐张排序和 ZIP 打包。四个功能都可以单独使用。整理时，图序把图片复制到新目录，按预览顺序连续编号，保留原文件、扩展名和图片内容。

![图序图片排序界面，三张选中的风景图按点击顺序排在最前面](docs/gallery.png)

## 下载与安装

| 平台 | 直接下载 | 安装方法 |
| --- | --- | --- |
| macOS 13+，Apple 芯片和 Intel | [Tuxu-macOS.dmg](https://github.com/Unlimited-Progress/Tuxu/releases/download/macos-v1.3/Tuxu-macOS.dmg) | 打开磁盘映像，把「图序」拖到 Applications。 |
| Windows x64 | [Tuxu-Windows.exe](https://github.com/Unlimited-Progress/Tuxu/releases/download/windows-v1.0/Tuxu-Windows.exe) | 双击运行，免安装。需要 Microsoft Edge WebView2 Runtime。 |
| Android 9+ | [Tuxu-Android.apk](https://github.com/Unlimited-Progress/Tuxu/releases/download/android-v1.2/Tuxu-Android.apk) | 在手机上打开 APK 安装，选择文件夹时授予读写权限。需要较新的系统 WebView。 |

每个平台都有独立的 [Release](https://github.com/Unlimited-Progress/Tuxu/releases)，可在对应页面核对 SHA-256。macOS 包采用本地签名，尚未经过 Apple 公证。Windows 程序未签名。Android 包已签名。

## 使用方法

### 合并多个同名图片序列

比如，三个文件夹里都有 `1.webp`、`2.webp`、`3.webp`。想把它们按 B、A、C 的顺序放入新目录 D，可以这样操作。

1. 打开「排序合并」，点「从父目录选择子文件夹」。可以逐项勾选、全选，或搜索名称后点「全选匹配项」。确认后才会递归读取所选目录的图片。
2. 用箭头或桌面端拖动把顺序调成 B、A、C。每组内按文件名自然排序，例如 1、2、10。
3. 把新文件夹名称设为 D，选择 4 位编号，检查保存位置，点「重命名并合并」。

| 文件夹 | 原文件 | 输出到 D |
| --- | --- | --- |
| B | 1.webp … 3.webp | 0001.webp … 0003.webp |
| A | 1.webp … 3.webp | 0004.webp … 0006.webp |
| C | 1.webp … 3.webp | 0007.webp … 0009.webp |

如果 D 已存在，请换一个名称或选择其他保存位置。再次导入父目录时，可取消勾选之前生成的结果目录。

### 挑选和调整单张图片

打开「图片排序」，选择一个目录。子目录中的图片也会加入列表。默认按文件修改时间从早到晚排序，可切换到倒序或文件名排序。桌面端还支持按文件创建时间排序。

- **点选排序**。依次点击 E、B、G，三张图片会排到最前面，其他图片保持相对顺序。编号随操作更新。
- **取消与补位**。选中 A、B、C 后取消 B。「保留空位」让 C 仍在第 3 位，下次点选补入第 2 位。「自动补位」让 C 直接移到第 2 位。「全部取消」可恢复本轮点选前的顺序。
- **批量移除**。长按图片约 0.35 秒，滑到目标图片，松手后点「移出排序」。也可以先点「批量选择」再逐项勾选。被移除的图片会留在原目录，重新导入即可恢复。
- **导出**。点「按顺序重命名」会导出列表里所有保留的图片，包括未选中的图片。编号从 1 开始，位数会按总张数自动扩展。

### 批量解压和压缩

在「批量解压」选择直接存放压缩包的目录，点「选择压缩包」筛选，再点「一键解压」。每个压缩包使用独立目录，完成后可直接添加到「排序合并」。

在「压缩打包」选择要打包的目录即可生成 ZIP，也可以在合并或图片排序完成后点「去压缩」。打包会处理所选文件夹中的其他文件，若只需要整理后的图片，请选择导出目录。

## 格式和平台差异

- 支持混合整理 JPG、PNG、WebP、GIF、BMP、HEIC、TIFF 等格式。缩略图取决于平台解码能力，部分格式可以排序和复制，即使无法显示预览。Windows 内置 JPG、PNG、WebP、GIF、BMP 和 TIFF 预览。
- macOS 和 Windows 支持解压 ZIP、CBZ、7z、RAR、TAR 等常见格式，Android 支持 ZIP 和 CBZ。建议使用无需密码的单卷压缩包。三个平台均可生成 ZIP。
- 图片处理在本机完成。Android 通过系统文件选择器访问授权目录，默认可保存到已授权的目录中。

## 从源码构建

`index.html`、`style.css` 和 `app.js` 是三个平台共用的界面。macOS 使用 Swift 和 WKWebView，Windows 使用 Go 和 Wails，Android 使用 Java 和 WebView。

以下命令从项目根目录运行。构建脚本把安装包写到项目的上一级目录下的 `图序安装包` 文件夹。

| 目标 | 构建环境 | 命令 |
| --- | --- | --- |
| macOS | macOS、Xcode 命令行工具、Swift 编译器 | `zsh build.sh --dmg` |
| Windows x64 | Go 1.27.5、POSIX Shell，首次构建需要下载 Go 模块 | `sh windows/build.sh` |
| Android | macOS、JDK 17+、Android SDK Platform 35、Build Tools 35.0.0、zip、OpenSSL | `bash android/build.sh` |

Android 构建前请设置 `JAVA_HOME` 和 `ANDROID_HOME`。首次构建会在 `~/.local/share/tuxu/` 生成自己的签名材料。请妥善保存并在后续更新时复用，避免将签名文件和密码提交到仓库。

## 反馈与许可

遇到问题时，可在 [Issues](https://github.com/Unlimited-Progress/Tuxu/issues) 提供平台、版本、文件格式和复现步骤。示例文件请使用可公开分享的内容。

项目代码采用 [MIT 许可证](LICENSE)。Windows 版本依赖的许可和归属见 [第三方声明](THIRD_PARTY_NOTICES.txt)。
