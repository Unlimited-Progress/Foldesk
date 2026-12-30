import Foundation

// macOS 提供 libarchive 动态库，系统 SDK 不含对应的 Swift 模块。
private typealias Handle = OpaquePointer
@_silgen_name("archive_read_new") private func reader() -> Handle
@_silgen_name("archive_read_free") private func releaseReader(_ a: Handle) -> Int32
@_silgen_name("archive_read_support_filter_all") private func filters(_ a: Handle) -> Int32
@_silgen_name("archive_read_support_format_zip") private func zipFormat(_ a: Handle) -> Int32
@_silgen_name("archive_read_support_format_tar") private func tarFormat(_ a: Handle) -> Int32
@_silgen_name("archive_read_support_format_7zip") private func sevenZipFormat(_ a: Handle) -> Int32
@_silgen_name("archive_read_support_format_rar") private func rarFormat(_ a: Handle) -> Int32
@_silgen_name("archive_read_support_format_rar5") private func rar5Format(_ a: Handle) -> Int32
@_silgen_name("archive_read_open_filename") private func readFile(_ a: Handle, _ path: UnsafePointer<CChar>, _ block: Int) -> Int32
@_silgen_name("archive_read_next_header") private func nextEntry(_ a: Handle, _ entry: UnsafeMutablePointer<Handle?>) -> Int32
@_silgen_name("archive_entry_pathname_utf8") private func entryName(_ e: Handle) -> UnsafePointer<CChar>?
@_silgen_name("archive_entry_filetype") private func entryType(_ e: Handle) -> UInt16
@_silgen_name("archive_entry_hardlink") private func hardLink(_ e: Handle) -> UnsafePointer<CChar>?
@_silgen_name("archive_entry_is_encrypted") private func encrypted(_ e: Handle) -> Int32
@_silgen_name("archive_entry_mtime_is_set") private func hasModificationTime(_ e: Handle) -> Int32
@_silgen_name("archive_entry_mtime") private func modificationTime(_ e: Handle) -> time_t
@_silgen_name("archive_entry_mtime_nsec") private func modificationNanos(_ e: Handle) -> Int
@_silgen_name("archive_read_data_into_fd") private func extractData(_ a: Handle, _ fd: Int32) -> Int32
@_silgen_name("archive_error_string") private func errorMessage(_ a: Handle) -> UnsafePointer<CChar>?

private let suffixes = [".tar.gz", ".tar.bz2", ".tar.xz", ".tar", ".tgz", ".tbz2", ".txz",
                        ".zip", ".cbz", ".rar", ".cbr", ".7z", ".cb7"]

private func archiveSuffix(_ url: URL) -> String? {
    let name = url.lastPathComponent.lowercased()
    return suffixes.first { name.hasSuffix($0) && name.count > $0.count }
}

func archives(in folder: URL) throws -> [URL] {
    let files = try FileManager.default.contentsOfDirectory(at: folder,
        includingPropertiesForKeys: [.isRegularFileKey, .fileSizeKey], options: [.skipsHiddenFiles])
    return naturalOrder(try files.filter {
        guard archiveSuffix($0) != nil else { return false }
        return try $0.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true
    })
}

private struct ArchiveError: LocalizedError {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

// 同一卷内一次性发布完成的文件或目录，并发任务也不能覆盖已有结果。
private func publish(_ staged: URL, in folder: URL, name: String, suffix: String = "") throws -> URL {
    var index = 1
    while true {
        let numbered = index == 1 ? name : "\(name) (\(index))"
        let destination = folder.appendingPathComponent(numbered + suffix)
        if renamex_np(staged.path, destination.path, UInt32(RENAME_EXCL)) == 0 { return destination }
        guard errno == EEXIST else { throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO) }
        index += 1
    }
}

private func stagingDirectory(in folder: URL) throws -> URL {
    let temp = folder.appendingPathComponent(".tuxu-" + UUID().uuidString, isDirectory: true)
    try FileManager.default.createDirectory(at: temp, withIntermediateDirectories: true,
                                            attributes: [.posixPermissions: 0o700])
    return temp
}

func unpack(_ source: URL, into folder: URL) throws -> URL {
    guard let suffix = archiveSuffix(source) else { throw ArchiveError("不支持此压缩格式") }
    let name = String(source.lastPathComponent.dropLast(suffix.count))
    guard name != ".", name != ".." else { throw ArchiveError("请修改压缩包名称") }
    let temp = try stagingDirectory(in: folder)
    let manager = FileManager.default
    defer { try? manager.removeItem(at: temp) }
    let archive = reader()
    defer { _ = releaseReader(archive) }
    func check(_ status: Int32) throws {
        if status != 0 {
            throw ArchiveError(errorMessage(archive).map { String(cString: $0) } ?? "压缩包损坏或格式不支持")
        }
    }
    _ = filters(archive)
    _ = zipFormat(archive)
    _ = tarFormat(archive)
    _ = sevenZipFormat(archive)
    _ = rarFormat(archive)
    _ = rar5Format(archive)
    try check(source.path.withCString { readFile(archive, $0, 65536) })
    var lastDirectory = temp
    while true {
        var header: Handle?
        let status = nextEntry(archive, &header)
        if status == 1 { break } // ARCHIVE_EOF
        try check(status)
        guard let entry = header, let raw = entryName(entry) else { throw ArchiveError("无法识别包内文件名") }
        if encrypted(entry) != 0 { throw ArchiveError("请先解除压缩包密码") }
        let path = String(cString: raw).replacingOccurrences(of: "\\", with: "/")
        let parts = path.split(separator: "/").filter { $0 != "." }
        guard !path.hasPrefix("/"), !parts.contains(".."), hardLink(entry) == nil,
              entryType(entry) == S_IFREG || entryType(entry) == S_IFDIR else {
            throw ArchiveError("包内包含链接、特殊文件或不安全路径：\(path)")
        }
        if parts.isEmpty || parts.first == "__MACOSX" { continue }
        let isDirectory = entryType(entry) == S_IFDIR
        let target = temp.appendingPathComponent(parts.joined(separator: "/"), isDirectory: isDirectory)
        if isDirectory {
            try manager.createDirectory(at: target, withIntermediateDirectories: true)
            lastDirectory = target
            continue
        }
        let parent = target.deletingLastPathComponent()
        if parent != lastDirectory {
            try manager.createDirectory(at: parent, withIntermediateDirectories: true)
            lastDirectory = parent
        }
        let fd = open(target.path, O_WRONLY | O_CREAT | O_EXCL, 0o644)
        guard fd >= 0 else { throw ArchiveError("无法写入 \(path)：\(String(cString: strerror(errno)))") }
        let result = extractData(archive, fd)
        // 解压后按原始修改时间排序。磁盘不支持写时间时仍保留成功解出的内容。
        if result == 0 && hasModificationTime(entry) != 0 {
            let time = timeval(tv_sec: modificationTime(entry), tv_usec: suseconds_t(modificationNanos(entry) / 1000))
            _ = futimes(fd, [time, time])
        }
        let closed = close(fd)
        try check(result)
        if closed != 0 { throw ArchiveError("文件写入失败：\(path)") }
    }
    return try publish(temp, in: folder, name: name)
}

func pack(_ source: URL, into folder: URL) throws -> URL {
    let name = source.lastPathComponent
    guard name != "/", !name.isEmpty else { throw ArchiveError("请选择具体文件夹进行压缩") }
    let temp = try stagingDirectory(in: folder)
    defer { try? FileManager.default.removeItem(at: temp) }
    let output = temp.appendingPathComponent("output.zip")
    let process = Process()
    process.executableURL = URL(fileURLWithPath: "/usr/bin/tar")
    process.currentDirectoryURL = source.deletingLastPathComponent()
    process.arguments = ["-cf", output.path, "--format=zip", "--no-mac-metadata",
                         "--exclude=.DS_Store", "--exclude=" + temp.lastPathComponent,
                         "--", name.hasPrefix("@") ? "./" + name : name]
    let errors = Pipe()
    process.standardError = errors
    try process.run()
    let details = errors.fileHandleForReading.readDataToEndOfFile()
    process.waitUntilExit()
    guard process.terminationStatus == 0 else {
        throw ArchiveError("压缩失败 " + String(decoding: details, as: UTF8.self))
    }
    return try publish(output, in: folder, name: name, suffix: ".zip")
}
