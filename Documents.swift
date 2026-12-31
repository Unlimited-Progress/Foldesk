import Cocoa

private struct DocumentError: LocalizedError {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

// Only the serial file queue accesses the current selection and unfinished export.
final class Documents {
    private let chunkSize = 512 * 1024
    private var selected: [String: stat] = [:]
    private var output: (file: FileHandle, temp: URL, target: URL)?

    func select(_ urls: [URL], extensions: [String]) throws -> [[String:Any]] {
        let allowed = Set(extensions.map { $0.lowercased() })
        return try urls.map { url in
            guard allowed.isEmpty || allowed.contains(url.pathExtension.lowercased()) else {
                throw DocumentError("不支持此文件格式：\(url.lastPathComponent)")
            }
            var info = stat()
            guard lstat(url.path, &info) == 0, info.st_mode & S_IFMT == S_IFREG else {
                throw DocumentError("无法读取文件：\(url.lastPathComponent)")
            }
            selected[url.path] = info
            return ["path":url.path, "name":url.lastPathComponent, "size":info.st_size]
        }
    }

    func read(_ request: [String:Any]) throws -> [String:Any] {
        guard let path = request["path"] as? String, let original = selected[path],
              let offset = request["offset"] as? Int, offset >= 0, offset <= original.st_size else {
            throw DocumentError("请重新选择文档")
        }
        let fd = open(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
        guard fd >= 0 else { throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO) }
        let file = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        defer { try? file.close() }
        var current = stat()
        guard fstat(fd, &current) == 0, original.st_dev == current.st_dev, original.st_ino == current.st_ino,
              original.st_size == current.st_size, original.st_mtimespec.tv_sec == current.st_mtimespec.tv_sec,
              original.st_mtimespec.tv_nsec == current.st_mtimespec.tv_nsec else {
            throw DocumentError("文档已变化，请重新选择")
        }
        try file.seek(toOffset: UInt64(offset))
        let data = try file.read(upToCount: chunkSize) ?? Data()
        let done = offset + data.count == original.st_size
        guard done || !data.isEmpty else { throw DocumentError("读取文档中断，请重试") }
        return ["data":data.base64EncodedString(), "done":done]
    }

    func photo(_ url: URL) throws -> [String:String] {
        let data: Data
        var name = url.lastPathComponent
        switch url.pathExtension.lowercased() {
        case "jpg", "jpeg", "jpe", "jfif", "png", "apng", "webp":
            data = try Data(contentsOf: url, options: .mappedIfSafe)
        default:
            guard let image = NSImage(contentsOf: url), let tiff = image.tiffRepresentation,
                  let encoded = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:]) else {
                throw DocumentError("无法解码图片：\(name)")
            }
            data = encoded
            name = url.deletingPathExtension().lastPathComponent + ".png"
        }
        return ["data":data.base64EncodedString(), "name":name]
    }

    func abort() {
        guard let pending = output else { return }
        output = nil
        try? pending.file.close()
        try? FileManager.default.removeItem(at: pending.temp)
    }

    func save(_ request: [String:Any]) throws -> String {
        do {
            guard let dir = request["dest"] as? String, dir.hasPrefix("/"),
                  let name = request["name"] as? String, !name.isEmpty, !name.hasPrefix("."),
                  !name.contains("/"), !name.contains(":"), !name.contains("\0") else {
                throw DocumentError("请选择保存位置并输入有效文件名")
            }
            guard let offset = request["offset"] as? Int, offset >= 0, let done = request["done"] as? Bool,
                  let text = request["data"] as? String, text.utf8.count <= (chunkSize+2)/3*4,
                  let data = Data(base64Encoded: text), data.count <= chunkSize, !data.isEmpty || done else {
                throw DocumentError("文件分块无效")
            }
            let folder = URL(fileURLWithPath: dir, isDirectory: true)
            let target = folder.appendingPathComponent(name, isDirectory: false)
            if output == nil && offset == 0 {
                guard !FileManager.default.fileExists(atPath: target.path) else {
                    throw DocumentError("“\(name)”已存在，请更换文件名或保存位置")
                }
                let temp = folder.appendingPathComponent(".foldesk-\(UUID().uuidString).tmp")
                let fd = open(temp.path, O_WRONLY | O_CREAT | O_EXCL, 0o600)
                guard fd >= 0 else { throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO) }
                output = (FileHandle(fileDescriptor: fd, closeOnDealloc: true), temp, target)
            }
            guard let pending = output, pending.target == target, try pending.file.offset() == UInt64(offset) else {
                throw DocumentError("写入位置或文件名不匹配，请重新导出")
            }
            try pending.file.write(contentsOf: data)
            guard done else { return "" }
            try pending.file.close()
            if renamex_np(pending.temp.path, target.path, UInt32(RENAME_EXCL)) != 0 {
                throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO)
            }
            output = nil
            return target.path
        } catch {
            abort()
            throw error
        }
    }
}
