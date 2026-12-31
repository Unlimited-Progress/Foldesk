package local.tuxu.images;

import android.content.ContentResolver;
import android.content.Context;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.ImageDecoder;
import android.icu.text.RuleBasedCollator;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;
import android.provider.OpenableColumns;
import android.text.format.Formatter;
import android.util.Base64;
import android.util.Base64OutputStream;
import android.util.LruCache;
import android.webkit.MimeTypeMap;
import org.json.JSONArray;
import org.json.JSONObject;

import java.io.*;
import java.util.*;
import java.util.function.BiConsumer;
import java.util.regex.Pattern;
import java.util.zip.*;

final class Library {
    private final Context context;
    private final ContentResolver resolver;
    private final BiConsumer<String,Object> emit;
    private final RuleBasedCollator names = (RuleBasedCollator) RuleBasedCollator.getInstance(Locale.CHINA);
    private final Map<Uri,String> roots = new HashMap<>();
    private final Map<String,Uri> paths = new HashMap<>();
    private final Map<String,List<Doc>> groups = new HashMap<>();
    private static final int CHUNK = 512 * 1024;
    private static final int MAX_IMAGE = 32 * 1024 * 1024;
    private final Map<String,Uri> documents = new HashMap<>();
    private InputStream documentInput;
    private Uri reading;
    private long readOffset;
    private File staged;
    private String stagedFolder, stagedName;
    private final LruCache<Uri,byte[]> previews = new LruCache<Uri,byte[]>(8*1024*1024) {
        @Override protected int sizeOf(Uri key, byte[] data) { return data.length; }
    };
    private List<Doc> gallery = Collections.emptyList();
    private int generation;

    Library(Context context, BiConsumer<String,Object> emit) {
        this.context = context;
        resolver = context.getContentResolver();
        this.emit = emit;
        names.setNumericCollation(true);
    }

    private static final String[] COLUMNS = {Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME,
            Document.COLUMN_MIME_TYPE, Document.COLUMN_LAST_MODIFIED, Document.COLUMN_SIZE};

    private static final class Doc {
        final Uri uri;
        final String name, type;
        final long modified, size;
        Doc(Uri tree, Cursor cursor) {
            uri = DocumentsContract.buildDocumentUriUsingTree(tree, cursor.getString(0));
            name = cursor.getString(1);
            type = cursor.getString(2);
            modified = cursor.getLong(3);
            size = cursor.getLong(4);
        }
        boolean directory() { return Document.MIME_TYPE_DIR.equals(type); }
    }

    private Doc metadata(Uri uri) throws IOException {
        try (Cursor cursor = resolver.query(uri,COLUMNS,null,null,null)) {
            if (cursor == null || !cursor.moveToFirst()) throw new IOException("无法读取文件信息");
            return new Doc(uri,cursor);
        }
    }

    String register(Uri tree) throws IOException {
        Uri uri = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
        if (roots.containsKey(uri)) return roots.get(uri);
        String path = "/" + (roots.size()+1) + "/" + metadata(uri).name;
        roots.put(uri,path);
        paths.put(path,uri);
        return path;
    }

    Uri lookup(String path) throws IOException {
        Uri uri = paths.get(path);
        if (uri == null) throw new IOException("请重新选择文件夹");
        return uri;
    }

    private List<Doc> children(Uri folder) throws IOException {
        Uri query = DocumentsContract.buildChildDocumentsUriUsingTree(folder,DocumentsContract.getDocumentId(folder));
        List<Doc> result = new ArrayList<>();
        try (Cursor cursor = resolver.query(query,COLUMNS,null,null,null)) {
            if (cursor == null) throw new IOException("无法读取文件夹，请检查访问权限");
            while (cursor.moveToNext()) {
                Doc child = new Doc(folder,cursor);
                if (!child.name.startsWith(".") && !child.name.equals("__MACOSX")) result.add(child);
            }
        }
        result.sort((a,b) -> names.compare(a.name,b.name));
        return result;
    }

    private static String extension(String name) {
        int dot = name.lastIndexOf('.');
        return dot < 0 ? "" : name.substring(dot+1);
    }

    JSONArray pickDocs(Set<Uri> uris, Set<String> extensions) throws Exception {
        String[] columns = {OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE};
        JSONArray result = new JSONArray();
        for (Uri uri : uris) {
            if (uri == null || !"content".equals(uri.getScheme())) throw new IOException("请选择本地文档");
            try (Cursor cursor = resolver.query(uri,columns,null,null,null)) {
                if (cursor == null || !cursor.moveToFirst()) throw new IOException("无法读取文档信息");
                String name = cursor.getString(0);
                if (!extensions.isEmpty() && !extensions.contains(extension(name).toLowerCase(Locale.ROOT)))
                    throw new IOException("不支持此文件格式：" + name);
                String path = uri.toString();
                documents.put(path,uri);
                result.put(new JSONObject().put("path",path).put("name",name)
                        .put("size",cursor.isNull(1) ? -1 : cursor.getLong(1)));
            }
        }
        return result;
    }

    private void finishReading() throws IOException {
        InputStream in = documentInput;
        documentInput = null;
        if (in != null) in.close();
    }

    private JSONObject readDocument(String path, long offset) throws Exception {
        Uri uri = documents.get(path);
        if (uri == null || offset < 0) throw new IOException("请重新选择文档");
        try {
            // SAF 可能返回不可定位的管道。顺序读取时复用同一个流，避免反复下载前面的内容。
            if (documentInput == null || !uri.equals(reading) || offset < readOffset) {
                finishReading();
                documentInput = read(uri);
                reading = uri;
                readOffset = 0;
            }
            while (readOffset < offset) {
                long skipped = documentInput.skip(offset-readOffset);
                if (skipped == 0) {
                    if (documentInput.read() < 0) throw new EOFException("读取位置超出文件长度");
                    skipped = 1;
                }
                readOffset += skipped;
            }
            byte[] block = new byte[CHUNK];
            int count = 0;
            while (count < block.length) {
                int n = documentInput.read(block,count,block.length-count);
                if (n < 0) break;
                count += n;
            }
            readOffset += count;
            documentInput.mark(1);
            boolean done = documentInput.read() < 0;
            if (done) finishReading();
            else documentInput.reset();
            return new JSONObject().put("data",Base64.encodeToString(block,0,count,Base64.NO_WRAP)).put("done",done);
        } catch (Exception e) {
            finishReading();
            throw e;
        }
    }

    private JSONObject galleryRead(int version, int id) throws Exception {
        if (version != generation || id < 0 || id >= gallery.size()) throw new IOException("图片列表已变化，请重新选择");
        Doc doc = gallery.get(id);
        if (doc.size > MAX_IMAGE) throw new IOException("单张图片大小不能超过 32 MiB：" + doc.name);
        String name = doc.name;
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (Base64OutputStream encoded = new Base64OutputStream(bytes,Base64.NO_WRAP)) {
            if (extension(name).matches("(?i)jpe?g|jpe|jfif|png|apng|webp")) {
                try (InputStream input = read(doc.uri)) {
                    copy(input,encoded,MAX_IMAGE);
                }
            } else {
                Bitmap image = ImageDecoder.decodeBitmap(ImageDecoder.createSource(resolver,doc.uri),
                        (decoder,info,source) -> {
                            long pixels = (long)info.getSize().getWidth() * info.getSize().getHeight();
                            if (pixels > Runtime.getRuntime().maxMemory()/8)
                                throw new IllegalArgumentException("图片分辨率过高，设备无法解码：" + doc.name);
                            decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
                        });
                try {
                    if (!image.compress(Bitmap.CompressFormat.PNG,100,encoded)) throw new IOException("图片转换失败：" + name);
                    name = name + ".png";
                } finally { image.recycle(); }
            }
        }
        return new JSONObject().put("name",name).put("data",bytes.toString("US-ASCII"));
    }

    private String saveDocument(JSONObject request) throws Exception {
        boolean keepStaged = false;
        try {
            String dest = request.getString("dest");
            String name = request.getString("name");
            long offset = request.getLong("offset");
            if (staged == null && offset == 0) {
                lookup(dest);
                checkName(name);
                staged = File.createTempFile("foldesk-", ".part", context.getCacheDir());
                stagedFolder = dest;
                stagedName = name;
            }
            if (staged == null || !dest.equals(stagedFolder) || !name.equals(stagedName) || staged.length()!=offset)
                throw new IOException("写入位置或文件名不匹配，请重新导出");
            byte[] block = Base64.decode(request.getString("data"),Base64.DEFAULT);
            if (block.length > CHUNK) throw new IOException("文档分块超过 512 KiB");
            try (FileOutputStream out = new FileOutputStream(staged,true)) {
                out.write(block);
            }
            if (!request.getBoolean("done")) {
                keepStaged = true;
                return "";
            }
            String type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension(name).toLowerCase(Locale.ROOT));
            Uri result = createResult(dest,type == null ? "application/octet-stream" : type,name,existingIds(dest,name));
            try {
                try (InputStream in = new FileInputStream(staged); OutputStream out = write(result)) {
                    copy(in,out);
                }
                return registerResult(dest,result);
            } catch (Exception e) {
                rollback(result);
                throw e;
            }
        } finally {
            if (!keepStaged) clearStaged();
        }
    }

    private void clearStaged() {
        if (staged != null) {
            staged.delete();
            staged = null;
        }
    }

    void close() {
        clearStaged();
        try { finishReading(); } catch (IOException ignored) { /* 输入流已从会话移除。 */ }
    }

    private static final Pattern IMAGE = Pattern.compile(
            "jpe?g|jpe|jfif|png|apng|webp|gif|bmp|heic|heif|avif|tiff?|jxl|jp2|dng|nef|cr[23]|arw|raf|raw|psd|svg|ico|tga|exr|hdr|orf|rw2",
            Pattern.CASE_INSENSITIVE);

    private void collect(Uri folder, List<Doc> images, int depth) throws IOException {
        if (depth > 100) throw new IOException("子目录层级过多");
        for (Doc child : children(folder)) {
            if (child.directory()) collect(child.uri,images,depth+1);
            else if (child.type.startsWith("image/") || IMAGE.matcher(extension(child.name)).matches())
                images.add(child);
        }
    }

    private byte[] thumbnail(Doc file, int size) throws IOException {
        Bitmap bitmap = ImageDecoder.decodeBitmap(ImageDecoder.createSource(resolver,file.uri),
                (decoder,info,source) -> {
                    int width = info.getSize().getWidth(), height = info.getSize().getHeight();
                    float factor = (float)size / Math.max(width,height);
                    if (factor < 1) decoder.setTargetSize(Math.max(1,Math.round(width*factor)),Math.max(1,Math.round(height*factor)));
                    decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
                });
        try {
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            bitmap.compress(Bitmap.CompressFormat.PNG,100,bytes);
            return bytes.toByteArray();
        } finally { bitmap.recycle(); }
    }

    synchronized byte[] preview(List<String> parts) throws IOException {
        if (parts.size() != 3 || Integer.parseInt(parts.get(1)) != generation) throw new IOException("图片列表已变化");
        Doc file = gallery.get(Integer.parseInt(parts.get(2)));
        byte[] data = previews.get(file.uri);
        if (data == null) {
            data = thumbnail(file,320);
            previews.put(file.uri,data);
        }
        return data;
    }

    private JSONArray photos(String path, int version) throws Exception {
        List<Doc> files = new ArrayList<>();
        collect(lookup(path),files,0);
        JSONArray result = new JSONArray();
        for (int id=0; id<files.size(); id++) {
            Doc file = files.get(id);
            result.put(new JSONObject().put("id",id).put("name",file.name).put("modified",file.modified).put("created",file.modified));
        }
        if (!files.isEmpty()) synchronized (this) {
            previews.evictAll();
            gallery = files;
            generation = version;
        }
        return result;
    }

    private JSONArray folders(String parent) throws IOException {
        JSONArray result = new JSONArray();
        for (Doc child : children(lookup(parent))) {
            if (!child.directory()) continue;
            String path = parent + "/" + child.name;
            paths.put(path,child.uri);
            result.put(path);
        }
        return result;
    }

    private JSONArray scan(JSONObject request) throws Exception {
        JSONArray folders = request.getJSONArray("paths");
        JSONArray result = new JSONArray();
        Map<String,List<Doc>> found = new HashMap<>();
        for (int i=0; i<folders.length(); i++) {
            String path = folders.getString(i);
            if (found.containsKey(path)) continue;
            List<Doc> files = new ArrayList<>();
            collect(lookup(path),files,0);
            if (files.isEmpty()) continue;
            String thumb = "";
            try { thumb = Base64.encodeToString(thumbnail(files.get(0),144),Base64.NO_WRAP); }
            catch (IOException | RuntimeException ignored) { /* 系统无法解码时，仍允许复制原文件。 */ }
            found.put(path,files);
            result.put(new JSONObject().put("path",path).put("count",files.size()).put("first",files.get(0).name)
                    .put("last",files.get(files.size()-1).name).put("thumb",thumb));
        }
        JSONArray keep = request.getJSONArray("keep");
        for (int i=0; i<keep.length(); i++) {
            String path = keep.getString(i);
            if (groups.containsKey(path)) found.putIfAbsent(path,groups.get(path));
        }
        groups.clear();
        groups.putAll(found);
        return result;
    }

    private static void checkName(String name) throws IOException {
        if (name.isEmpty() || name.equals(".") || name.equals("..") || name.contains("/") ||
                name.contains("\\") || name.contains(":") || name.contains("\0"))
            throw new IOException("无效的文件名或路径：" + name);
    }

    private Uri create(Uri parent, String type, String name) throws IOException {
        checkName(name);
        Uri output = DocumentsContract.createDocument(resolver,parent,type,name);
        if (output == null) throw new IOException("无法创建 " + name);
        return output;
    }

    // 顶层输出可能位于有用户文件的目录，清理失败任务之前必须确认它是新建的。
    private Set<String> existingIds(String dest, String exactName) throws IOException {
        Uri parent = lookup(dest);
        Set<String> existing = new HashSet<>();
        Uri query = DocumentsContract.buildChildDocumentsUriUsingTree(parent,DocumentsContract.getDocumentId(parent));
        String[] columns = {Document.COLUMN_DOCUMENT_ID,Document.COLUMN_DISPLAY_NAME};
        try (Cursor cursor = resolver.query(query,columns,null,null,null)) {
            if (cursor == null) throw new IOException("无法读取输出目录");
            while (cursor.moveToNext()) {
                existing.add(cursor.getString(0));
                if (exactName != null && exactName.equals(cursor.getString(1))) throw new IOException("目标名称已存在，请改名");
            }
        }
        return existing;
    }

    private Uri createResult(String dest, String type, String name, Set<String> existing) throws IOException {
        Uri output = create(lookup(dest),type,name);
        if (!existing.add(DocumentsContract.getDocumentId(output))) throw new IOException("输出名称冲突，请改名");
        return output;
    }

    private String registerResult(String parent, Uri output) throws IOException {
        String path = parent + "/" + metadata(output).name;
        paths.put(path,output);
        return path;
    }

    private void rollback(Uri output) throws IOException {
        if (!DocumentsContract.deleteDocument(resolver,output)) throw new IOException("未能清理未完成的输出，请检查目标目录");
    }

    private InputStream read(Uri uri) throws IOException {
        InputStream stream = resolver.openInputStream(uri);
        if (stream == null) throw new IOException("读取失败");
        return new BufferedInputStream(stream);
    }

    private OutputStream write(Uri uri) throws IOException {
        OutputStream stream = resolver.openOutputStream(uri,"w");
        if (stream == null) throw new IOException("写入失败");
        return new BufferedOutputStream(stream);
    }

    private final byte[] buffer = new byte[65536];
    private void copy(InputStream in, OutputStream out) throws IOException {
        copy(in,out,Long.MAX_VALUE);
    }

    private void copy(InputStream in, OutputStream out, long remaining) throws IOException {
        for (int n; (n=in.read(buffer))!=-1;) {
            if (Thread.currentThread().isInterrupted()) throw new IOException("操作已中止");
            remaining -= n;
            if (remaining < 0) throw new IOException("单张图片大小不能超过 32 MiB");
            out.write(buffer,0,n);
        }
    }

    private String merge(JSONObject request, boolean photos) throws Exception {
        String dest = request.getString("dest");
        String name = request.getString("name").trim();
        if (name.startsWith(".")) throw new IOException("文件夹名不能以点开头");
        List<Doc> files = new ArrayList<>();
        if (photos) {
            JSONArray order = request.getJSONArray("order");
            if (request.getInt("generation") != generation || order.length() > gallery.size())
                throw new IOException("图片列表已变化，请重新选择");
            BitSet used = new BitSet(gallery.size());
            for (int i=0; i<order.length(); i++) {
                int id = order.getInt(i);
                if (id<0 || id>=gallery.size() || used.get(id)) throw new IOException("排序编号无效");
                used.set(id);
                files.add(gallery.get(id));
            }
        } else {
            JSONArray folders = request.getJSONArray("paths");
            for (int i=0; i<folders.length(); i++) {
                List<Doc> group = groups.get(folders.getString(i));
                if (group == null) throw new IOException("请重新选择图片文件夹");
                files.addAll(group);
            }
        }
        if (files.isEmpty()) throw new IOException("没有可合并的图片");
        int width = Math.max(request.getInt("digits"),String.valueOf(files.size()).length());
        Uri folder = createResult(dest,Document.MIME_TYPE_DIR,name,existingIds(dest,name));
        try {
            if (!name.equals(metadata(folder).name)) throw new IOException("目标文件夹名称已存在或无效，请改名");
            long lastUpdate = 0;
            for (int i=0; i<files.size(); i++) {
                Doc source = files.get(i);
                String suffix = extension(source.name);
                String target = String.format(Locale.ROOT,"%0"+width+"d",i+1) + (suffix.isEmpty() ? "" : "." + suffix);
                Uri file = create(folder,source.type,target);
                try (InputStream in = read(source.uri); OutputStream out = write(file)) { copy(in,out); }
                long now = android.os.SystemClock.elapsedRealtime();
                if (now-lastUpdate >= 100 || i+1==files.size()) {
                    emit.accept("progress",new JSONArray().put(i+1));
                    lastUpdate = now;
                }
            }
            return registerResult(dest,folder);
        } catch (Exception e) {
            rollback(folder);
            throw e;
        }
    }

    private JSONArray archives(String parent) throws Exception {
        JSONArray result = new JSONArray();
        for (Doc file : children(lookup(parent))) {
            if (file.directory() || !extension(file.name).matches("(?i)zip|cbz")) continue;
            String path = parent + "/" + file.name;
            paths.put(path,file.uri);
            result.put(new JSONObject().put("path",path).put("size",Formatter.formatFileSize(context,file.size)));
        }
        return result;
    }

    private String extract(String path, String dest, Set<String> existing) throws Exception {
        String title = path.substring(path.lastIndexOf('/')+1,path.lastIndexOf('.'));
        File temp = File.createTempFile("tuxu-", ".zip", context.getCacheDir());
        try {
            try (InputStream input = read(lookup(path)); OutputStream out = new BufferedOutputStream(new FileOutputStream(temp))) {
                copy(input,out);
            }
            try (ZipFile zip = new ZipFile(temp)) {
                Uri folder = createResult(dest,Document.MIME_TYPE_DIR,title,existing);
                try {
                    Map<String,Uri> dirs = new HashMap<>();
                    Set<String> seen = new HashSet<>();
                    Enumeration<? extends ZipEntry> entries = zip.entries();
                    while (entries.hasMoreElements()) {
                        ZipEntry entry = entries.nextElement();
                        String key = entry.getName().replace('\\','/');
                        if (key.startsWith("__MACOSX/")) continue;
                        if (key.startsWith("/") || !seen.add(key)) throw new IOException("重复或无效的 ZIP 路径");
                        String[] parts = key.split("/");
                        if (parts.length == 0 || parts.length > 100) throw new IOException("压缩路径异常");
                        Uri parent = folder;
                        String prefix = "";
                        for (int i=0; i<parts.length; i++) {
                            String part = parts[i];
                            if (part.equals(".")) continue;
                            checkName(part);
                            if (i < parts.length-1 || entry.isDirectory()) {
                                prefix += "/" + part;
                                if (!dirs.containsKey(prefix)) dirs.put(prefix, create(parent,Document.MIME_TYPE_DIR,part));
                                parent = dirs.get(prefix);
                            } else {
                                String type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension(part).toLowerCase(Locale.ROOT));
                                Uri file = create(parent,type==null ? "application/octet-stream" : type,part);
                                CRC32 crc = new CRC32();
                                try (InputStream in = new CheckedInputStream(zip.getInputStream(entry),crc); OutputStream out = write(file)) {
                                    copy(in,out);
                                }
                                if (crc.getValue() != entry.getCrc()) throw new IOException("ZIP 文件校验失败");
                            }
                        }
                    }
                    return registerResult(dest,folder);
                } catch (Exception e) {
                    rollback(folder);
                    throw e;
                }
            }
        } finally { temp.delete(); }
    }

    private void addFiles(ZipOutputStream zip, Uri folder, String prefix, String skip, int depth) throws IOException {
        if (depth > 100) throw new IOException("子目录层级过多");
        zip.putNextEntry(new ZipEntry(prefix));
        zip.closeEntry();
        for (Doc doc : children(folder)) {
            if (DocumentsContract.getDocumentId(doc.uri).equals(skip)) continue;
            checkName(doc.name);
            if (doc.directory()) {
                addFiles(zip,doc.uri,prefix+doc.name+"/",skip,depth+1);
            } else {
                ZipEntry entry = new ZipEntry(prefix+doc.name);
                if (doc.modified > 0) entry.setTime(doc.modified);
                zip.putNextEntry(entry);
                try (InputStream input = read(doc.uri)) { copy(input,zip); }
                zip.closeEntry();
            }
        }
    }

    private String pack(String path, String dest) throws Exception {
        Uri folder = lookup(path);
        String name = metadata(folder).name;
        checkName(name);
        Uri output = createResult(dest,"application/zip",name+".zip",existingIds(dest,null));
        try {
            try (ZipOutputStream zip = new ZipOutputStream(write(output))) {
                addFiles(zip,folder,name+"/",DocumentsContract.getDocumentId(output),0);
            }
            return registerResult(dest,output);
        } catch (Exception e) {
            rollback(output);
            throw e;
        }
    }

    Object process(String action, JSONObject request) throws Exception {
        JSONArray paths = request.optJSONArray("paths");
        switch (action) {
            case "docRead": return readDocument(request.getString("path"),request.getLong("offset"));
            case "galleryRead": return galleryRead(request.getInt("generation"),request.getInt("id"));
            case "docSave": return saveDocument(request);
            case "docAbort": close(); return "";
            case "photos": return photos(paths.getString(0),request.getInt("generation"));
            case "folders": return folders(paths.getString(0));
            case "scan": return scan(request);
            case "gallery":
            case "merge": return merge(request,"gallery".equals(action));
            case "pack": return pack(paths.getString(0),request.getString("dest"));
            case "list": return archives(paths.getString(0));
            case "unpack":
                JSONArray folders = new JSONArray(), errors = new JSONArray();
                String dest = request.getString("dest");
                Set<String> existing = existingIds(dest,null);
                for (int i=0; i<paths.length(); i++) {
                    String path = paths.getString(i);
                    String title = path.substring(path.lastIndexOf('/')+1);
                    emit.accept("progress",new JSONArray().put(i).put(title));
                    try { folders.put(extract(path,dest,existing)); }
                    catch (Exception e) { errors.put(title + " · " + e.getMessage()); }
                }
                return new JSONObject().put("paths",folders).put("errors",errors);
            default: throw new IOException("无法识别操作");
        }
    }
}
