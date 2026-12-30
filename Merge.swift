import Foundation
import ImageIO
import UniformTypeIdentifiers

struct ImageGroup {
    let folder: URL
    let images: [URL]
}

private let imageExtensions: Set<String> = {
    var extensions: Set<String> = ["jfif", "apng", "svg"]
    for identifier in CGImageSourceCopyTypeIdentifiers() as! [String] {
        guard let type = UTType(identifier), type.conforms(to: .image) else { continue }
        extensions.formUnion(type.tags[.filenameExtension] ?? [])
    }
    return extensions
}()

func naturalOrder(_ files: [URL]) -> [URL] {
    files.map { (url: $0, name: $0.lastPathComponent) }
        .sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
        .map(\.url)
}

private func sortedChildren(_ folder: URL) throws -> [URL] {
    let files = try FileManager.default.contentsOfDirectory(
        at: folder, includingPropertiesForKeys: [.fileResourceTypeKey, .creationDateKey, .contentModificationDateKey],
        options: .skipsHiddenFiles
    )
    return naturalOrder(files.filter { $0.lastPathComponent != "__MACOSX" })
}

private func collectImages(in folder: URL, into images: inout [URL]) throws {
    for item in try sortedChildren(folder) {
        switch try item.resourceValues(forKeys: [.fileResourceTypeKey]).fileResourceType {
        case .directory:
            try collectImages(in: item, into: &images)
        case .regular where imageExtensions.contains(item.pathExtension.lowercased()):
            images.append(item)
        default:
            continue
        }
    }
}

func childFolders(in folder: URL) throws -> [URL] {
    let entries = try FileManager.default.contentsOfDirectory(at: folder,
        includingPropertiesForKeys: [.fileResourceTypeKey], options: .skipsHiddenFiles)
    return naturalOrder(try entries.filter { entry in
        guard entry.lastPathComponent != "__MACOSX" else { return false }
        return try entry.resourceValues(forKeys: [.fileResourceTypeKey]).fileResourceType == .directory
    })
}

func scanGroups(_ folders: [URL]) throws -> [ImageGroup] {
    var groups: [ImageGroup] = []
    for folder in folders {
        guard try folder.resourceValues(forKeys: [.fileResourceTypeKey]).fileResourceType == .directory else { continue }
        var images: [URL] = []
        try collectImages(in: folder, into: &images)
        if !images.isEmpty {
            groups.append(ImageGroup(folder: folder, images: images))
        }
    }
    return groups
}

private func mergeError(_ message: String) -> NSError {
    NSError(domain: "ImageMerge", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
}

func merge(_ groups: [ImageGroup], into folder: URL, name: String, digits: Int,
           progress: (Int) -> Void) throws -> URL {
    let title = name.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !title.isEmpty, !title.hasPrefix("."), !title.contains("/"), !title.contains(":"),
          !title.contains("\0") else {
        throw mergeError("请输入有效的文件夹名，不能以点开头或包含斜杠、冒号。")
    }
    let total = groups.reduce(0) { $0 + $1.images.count }
    guard total > 0 else { throw mergeError("请先添加含图片的文件夹。") }
    let width = max(digits, String(total).count)
    let destination = folder.appendingPathComponent(title, isDirectory: true)
    let files = FileManager.default
    guard !files.fileExists(atPath: destination.path) else {
        throw mergeError("“\(title)”已存在，请更换文件夹名或保存位置。")
    }

    // 在同一卷完成所有复制后再发布，避免中途失败留下半成品。
    let staging = folder.appendingPathComponent(".merge-\(UUID().uuidString)", isDirectory: true)
    try files.createDirectory(at: staging, withIntermediateDirectories: false)
    do {
        var number = 0
        for group in groups {
            for image in group.images {
                number += 1
                try autoreleasepool {
                    let filename = String(format: "%0*d", width, number) + "." + image.pathExtension
                    try files.copyItem(at: image, to: staging.appendingPathComponent(filename, isDirectory: false))
                }
                progress(number)
            }
        }
        if renamex_np(staging.path, destination.path, UInt32(RENAME_EXCL)) != 0 {
            throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO)
        }
        return destination
    } catch {
        try? files.removeItem(at: staging)
        throw error
    }
}
