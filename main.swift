import Cocoa
import WebKit
import ImageIO
import UniformTypeIdentifiers

func thumbnail(_ url: URL, size: Int) -> Data? {
    if url.pathExtension.lowercased() == "svg" {
        guard let vector = NSImage(contentsOf: url), vector.size.width > 0, vector.size.height > 0 else { return nil }
        let scale = CGFloat(size) / max(vector.size.width, vector.size.height)
        let bounds = NSRect(x: 0, y: 0, width: (vector.size.width * scale).rounded(.up),
                            height: (vector.size.height * scale).rounded(.up))
        let preview = NSImage(size: bounds.size, flipped: false) { rect in
            vector.draw(in: rect)
            return true
        }
        guard let tiff = preview.tiffRepresentation else { return nil }
        return NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:])
    }
    guard let source = CGImageSourceCreateWithURL(url as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary),
          let image = CGImageSourceCreateThumbnailAtIndex(source, 0, [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: size
          ] as CFDictionary) else { return nil }
    return NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])
}

final class GalleryThumbnails: NSObject, WKURLSchemeHandler {
    var generation = 0
    var images = [URL]()
    private let queue = OperationQueue()
    private let cache = NSCache<NSURL, NSData>()
    private var tasks = [ObjectIdentifier: Operation]()

    override init() {
        super.init()
        queue.maxConcurrentOperationCount = 2
        cache.totalCostLimit = 32 * 1024 * 1024
        cache.countLimit = 512
    }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, url.host == "thumb", url.pathComponents.count == 3,
              let version = Int(url.pathComponents[1]), version == generation,
              let id = Int(url.lastPathComponent), images.indices.contains(id) else {
            task.didFailWithError(URLError(.fileDoesNotExist))
            return
        }
        func respond(_ data: Data) {
            task.didReceive(URLResponse(url: url, mimeType: "image/png",
                                        expectedContentLength: data.count, textEncodingName: nil))
            task.didReceive(data)
            task.didFinish()
        }
        if let cached = cache.object(forKey: url as NSURL) {
            respond(cached as Data)
            return
        }
        let file = images[id]
        let key = ObjectIdentifier(task)
        let operation = BlockOperation {
            let data = autoreleasepool { thumbnail(file, size: 320) }
            DispatchQueue.main.async {
                // WebKit 取消请求后不能再向该任务发送数据。
                guard self.tasks.removeValue(forKey: key) != nil else { return }
                guard version == self.generation, let data else {
                    task.didFailWithError(URLError(.cannotDecodeContentData))
                    return
                }
                self.cache.setObject(data as NSData, forKey: url as NSURL, cost: data.count)
                respond(data)
            }
        }
        tasks[key] = operation
        queue.addOperation(operation)
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {
        tasks.removeValue(forKey: ObjectIdentifier(task))?.cancel()
    }
}

class Workspace: WKWebView {
    var drop: (([URL]) -> Void)?
    func folders(_ sender: NSDraggingInfo) -> [URL] {
        let files = sender.draggingPasteboard.readObjects(forClasses: [NSURL.self],
                        options: [.urlReadingFileURLsOnly: true]) as? [URL] ?? []
        return files.filter { $0.hasDirectoryPath || (try? $0.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true }
    }
    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation {
        sender.draggingSource != nil ? super.draggingEntered(sender) : (folders(sender).isEmpty ? [] : .copy)
    }
    override func draggingUpdated(_ sender: NSDraggingInfo) -> NSDragOperation {
        sender.draggingSource != nil ? super.draggingUpdated(sender) : .copy
    }
    override func prepareForDragOperation(_ sender: NSDraggingInfo) -> Bool {
        sender.draggingSource != nil ? super.prepareForDragOperation(sender) : true
    }
    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        if sender.draggingSource != nil { return super.performDragOperation(sender) }
        let urls = folders(sender)
        if urls.isEmpty { return false }
        drop?(urls)
        return true
    }
}

class App: NSObject, NSApplicationDelegate, WKScriptMessageHandler {
    var window: NSWindow!
    var web: Workspace!
    let worker = DispatchQueue(label: "Foldesk.files", qos: .userInitiated)
    let documents = Documents()
    var groups = [String: ImageGroup]()
    var gallery: (generation: Int, group: ImageGroup)?
    let thumbnails = GalleryThumbnails()
    var packages = [String: URL]()
    var busy = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        let menu = NSMenu()
        NSApp.mainMenu = menu
        let appMenu = NSMenu()
        menu.addItem(withTitle: "折页", action: nil, keyEquivalent: "").submenu = appMenu
        appMenu.addItem(withTitle: "退出折页", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let edit = NSMenu()
        menu.addItem(withTitle: "编辑", action: nil, keyEquivalent: "").submenu = edit
        for (title, action, key) in [("撤销","undo:","z"),("剪切","cut:","x"),("复制","copy:","c"),("粘贴","paste:","v"),("全选","selectAll:","a")] {
            edit.addItem(withTitle: title, action: Selector(action), keyEquivalent: key)
        }
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(thumbnails, forURLScheme: "tuxu")
        var icons = [String:String]()
        for symbol in ["square.stack", "archivebox", "shippingbox", "folder.badge.plus", "folder", "arrow.up", "arrow.down", "xmark", "plus", "lock", "arrow.up.arrow.down", "checkmark.circle.fill", "slider.horizontal.3", "photo.stack", "chevron.right", "arrow.down.to.line", "doc.zipper", "arrow.triangle.2.circlepath", "checkmark", "exclamationmark.circle", "list.bullet"] {
            guard let image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)?
                .withSymbolConfiguration(.init(pointSize: 36, weight: .medium)),
                  let tiff = image.tiffRepresentation,
                  let data = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:]) else { continue }
            icons[symbol] = data.base64EncodedString()
        }
        let json = try! JSONSerialization.data(withJSONObject: icons)
        let script = "window.icons = " + String(decoding: json, as: UTF8.self)
        config.userContentController.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        config.userContentController.add(self, name: "files")
        web = Workspace(frame: .zero, configuration: config)
        web.registerForDraggedTypes([.fileURL])
        web.drop = { [weak self] urls in self?.send("drop", urls.map(\.path)) }
        window = NSWindow(contentRect: NSRect(x: 0,y: 0,width: 1080,height: 720),
                          styleMask: [.titled,.closable,.miniaturizable,.resizable], backing: .buffered, defer: false)
        window.title = "折页"
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.backgroundColor = .white
        window.appearance = NSAppearance(named: .aqua)
        window.contentMinSize = NSSize(width: 820,height: 560)
        window.contentView = web
        window.center()
        let file = Bundle.main.url(forResource: "index", withExtension: "html")!
        web.loadFileURL(file, allowingReadAccessTo: file.deletingLastPathComponent())
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ notification: Notification) {
        worker.sync { documents.abort() }
    }
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if busy {
            NSSound.beep()
            return .terminateCancel
        }
        return .terminateNow
    }
    func send(_ event: String, _ value: Any) {
        DispatchQueue.main.async {
            if event == "done" || event == "error" {
                self.busy = false
                self.window.standardWindowButton(.closeButton)?.isEnabled = true
            }
            self.web.callAsyncJavaScript("receive(eventName, value)", arguments: ["eventName":event,"value":value],
                                         in: nil, in: .page, completionHandler: nil)
        }
    }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard !busy, message.frameInfo.isMainFrame, message.frameInfo.request.url?.isFileURL == true,
              let request = message.body as? [String:Any], let action = request["action"] as? String else { return }
        if action == "cloud" {
            let links = ["feishu":"https://www.feishu.cn/drive/home/",
                         "baidu":"https://pan.baidu.com/", "quark":"https://pan.quark.cn/"]
            guard let provider = request["provider"] as? String, let link = links[provider],
                  let url = URL(string: link), NSWorkspace.shared.open(url) else {
                send("error", "无法打开网盘")
                return
            }
            send("done", true)
            return
        }
        if action == "choose" || action == "pickDocs" {
            let pickingFiles = action == "pickDocs"
            let panel = NSOpenPanel()
            panel.canChooseDirectories = !pickingFiles
            panel.canChooseFiles = pickingFiles
            panel.canCreateDirectories = !pickingFiles
            if pickingFiles, let extensions = request["extensions"] as? [String], !extensions.isEmpty {
                panel.allowedContentTypes = extensions.compactMap { UTType(filenameExtension: $0) }
            }
            panel.allowsMultipleSelection = request["multi"] as? Bool == true
            panel.prompt = "选择"
            panel.beginSheetModal(for: window) { result in
                let urls = result == .OK ? panel.urls : []
                if pickingFiles {
                    self.run(action, urls, request)
                } else {
                    self.send("chosen", urls.map(\.path))
                }
            }
            return
        }
        let paths = request["paths"] as? [String] ?? []
        let urls = paths.map { URL(fileURLWithPath: $0, isDirectory: action != "unpack" && action != "show") }
        if action == "show" {
            NSWorkspace.shared.activateFileViewerSelecting(urls)
            return
        }
        run(action, urls, request)
    }
    func run(_ action: String, _ urls: [URL], _ request: [String:Any]) {
        busy = true
        window.standardWindowButton(.closeButton)?.isEnabled = false
        worker.async {
            do {
                let result = try self.process(action, urls, request)
                self.send("done", result)
            } catch {
                self.send("error", error.localizedDescription)
            }
        }
    }
    func process(_ action: String, _ urls: [URL], _ request: [String:Any]) throws -> Any {
        let output = URL(fileURLWithPath: request["dest"] as? String ?? "", isDirectory: true)
        switch action {
        case "pickDocs":
            return try documents.select(urls, extensions: request["extensions"] as? [String] ?? [])
        case "docRead":
            return try documents.read(request)
        case "docSave":
            return try documents.save(request)
        case "docAbort":
            documents.abort()
            return ""
        case "galleryRead":
            guard let gallery, gallery.generation == request["generation"] as? Int,
                  let id = request["id"] as? Int, gallery.group.images.indices.contains(id) else {
                throw CocoaError(.fileNoSuchFile)
            }
            return try autoreleasepool { try documents.photo(gallery.group.images[id]) }
        case "folders":
            guard let folder = urls.first else { throw CocoaError(.fileNoSuchFile) }
            return try childFolders(in: folder).map(\.path)
        case "photos":
            guard let generation = request["generation"] as? Int, generation > 0,
                  let group = try scanGroups(urls).first else { return [] }
            let photos = try group.images.enumerated().map { id, file -> [String:Any] in
                let dates = try file.resourceValues(forKeys: [.creationDateKey, .contentModificationDateKey])
                let modified = dates.contentModificationDate ?? dates.creationDate ?? Date(timeIntervalSince1970: 0)
                return ["id":id, "name":file.path,
                        "created":(dates.creationDate ?? modified).timeIntervalSince1970 * 1000,
                        "modified":modified.timeIntervalSince1970 * 1000]
            }
            gallery = (generation, group)
            DispatchQueue.main.async {
                self.thumbnails.generation = generation
                self.thumbnails.images = group.images
            }
            return photos
        case "scan":
            let found = try scanGroups(urls)
            let keep = Set(request["keep"] as? [String] ?? [])
            groups = groups.filter { keep.contains($0.key) }
            return found.map { group -> [String:Any] in
                groups[group.folder.path] = group
                return ["path":group.folder.path, "count":group.images.count,
                        "first": group.images.first!.lastPathComponent, "last": group.images.last!.lastPathComponent,
                        "thumb":autoreleasepool { thumbnail(group.images[0], size: 144)?.base64EncodedString() ?? "" }]
            }
        case "list":
            guard let folder = urls.first else { throw CocoaError(.fileNoSuchFile) }
            let files = try archives(in: folder)
            guard !files.isEmpty else { return [] }
            packages = Dictionary(uniqueKeysWithValues: files.map { ($0.path, $0) })
            return files.map { ["path":$0.path,"size":ByteCountFormatter.string(fromByteCount: Int64((try? $0.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0), countStyle: .file)] }
        case "unpack":
            var results = [String]()
            var failures = [String]()
            for (index, url) in urls.enumerated() {
                self.send("progress", [index, url.lastPathComponent] as [Any])
                do {
                    guard let archive = packages[url.path] else { throw CocoaError(.fileNoSuchFile) }
                    let path = try autoreleasepool { try unpack(archive, into: output).path }
                    results.append(path)
                } catch { failures.append(url.lastPathComponent + " · " + error.localizedDescription) }
            }
            return ["paths":results, "errors":failures]
        case "merge", "gallery":
            let ordered: [ImageGroup]
            if action == "gallery" {
                guard let gallery, let order = request["order"] as? [Int],
                      gallery.generation == request["generation"] as? Int,
                      !order.isEmpty, order.count <= gallery.group.images.count,
                      order.allSatisfy(gallery.group.images.indices.contains),
                      Set(order).count == order.count else {
                    throw NSError(domain: "Gallery", code: 1, userInfo: [
                        NSLocalizedDescriptionKey: "图片列表已变化，请重新选择文件夹。"
                    ])
                }
                ordered = [ImageGroup(folder: gallery.group.folder, images: order.map { gallery.group.images[$0] })]
            } else {
                ordered = try urls.map { url -> ImageGroup in
                    guard let group = groups[url.path] else { throw CocoaError(.fileNoSuchFile) }
                    return group
                }
            }
            guard let name = request["name"] as? String, let digits = request["digits"] as? Int,
                  (1...6).contains(digits) else { throw CocoaError(.fileWriteInvalidFileName) }
            var lastUpdate = Date.distantPast
            return try merge(ordered, into: output, name: name, digits: digits) { count in
                if Date().timeIntervalSince(lastUpdate) > 0.1 {
                    self.send("progress", [count])
                    lastUpdate = Date()
                }
            }.path
        case "pack":
            guard let folder = urls.first else { throw CocoaError(.fileNoSuchFile) }
            return try pack(folder, into: output).path
        default: throw CocoaError(.fileReadUnknown)
        }
    }
}

let app = NSApplication.shared
let delegate = App()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
