import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// Photos and files waiting to go with a message. Each one goes up to the Mac as soon as you pick
/// it, so Send only has to name them.
@MainActor @Observable final class Tray {
    struct Item: Identifiable {
        let id = UUID()
        let name: String
        var thumb: UIImage?
        var sent: Attachment?
        var error: String?
    }
    var items: [Item] = []
    var uploading: Bool { items.contains { $0.sent == nil && $0.error == nil } }
    var ready: [Attachment] { items.compactMap(\.sent) }
    var isEmpty: Bool { items.isEmpty }
    func clear() { items = [] }
    func remove(_ id: UUID) { items.removeAll { $0.id == id } }
    /// Put back files that already went up (a send the Mac turned down).
    func restore(_ files: [Attachment]) { items += files.map { Item(name: $0.name, sent: $0) } }

    /// The relay takes 2 MB a message. The file is base64 inside a sealed message that is base64 again
    /// (about 1.78 times the size), so each file stays under 1 MB.
    static let limit = 1_000_000

    func add(_ data: Data, name: String, thumb: UIImage?, link: Link) {
        var item = Item(name: name, thumb: thumb)
        guard data.count <= Self.limit else {
            item.error = "Too big for the phone. Send it from \(Machine.your)."
            items.append(item)
            return
        }
        items.append(item)
        let id = item.id
        link.attach(data, name: name) { [weak self] att, err in
            guard let self, let i = self.items.firstIndex(where: { $0.id == id }) else { return }
            if let att { self.items[i].sent = att } else { self.items[i].error = err ?? "Didn't upload." }
        }
    }

    /// A photo, made small enough to send: at most 2000 px on its long side, JPEG, under the limit.
    func addPhoto(_ image: UIImage, link: Link) {
        var small = image
        var data = Data()
        // Smaller sides until it fits: most screenshots fit at 2000 px.
        for edge in [2000.0, 1500, 1100] {
            let side = max(image.size.width, image.size.height)
            let k = min(1, edge / max(side, 1))
            let size = CGSize(width: image.size.width * k, height: image.size.height * k)
            let format = UIGraphicsImageRendererFormat()
            format.scale = 1
            small = UIGraphicsImageRenderer(size: size, format: format).image { _ in image.draw(in: CGRect(origin: .zero, size: size)) }
            var q: CGFloat = 0.8
            data = small.jpegData(compressionQuality: q) ?? Data()
            while data.count > Self.limit && q > 0.4 {
                q -= 0.15
                data = small.jpegData(compressionQuality: q) ?? data
            }
            if data.count <= Self.limit { break }
        }
        let n = items.count + 1
        add(data, name: "photo-\(n).jpg", thumb: small, link: link)
    }
}

/// The paperclip: photos or a file.
struct AttachButton: View {
    @Environment(Link.self) private var link
    let tray: Tray
    @State private var photos = false
    @State private var picked: [PhotosPickerItem] = []
    @State private var files = false

    var body: some View {
        Menu {
            Button { photos = true } label: { Label("Photos", systemImage: "photo.on.rectangle") }
            Button { files = true } label: { Label("Files", systemImage: "folder") }
        } label: {
            Image(systemName: "paperclip")
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(Color.fsDim)
                .frame(width: 34, height: 34)
                .contentShape(Rectangle())
        }
        .accessibilityLabel("Attach")
        .photosPicker(isPresented: $photos, selection: $picked, maxSelectionCount: 5, matching: .images)
        .onChange(of: picked) { _, list in
            guard !list.isEmpty else { return }
            picked = []
            for p in list {
                Task {
                    if let d = try? await p.loadTransferable(type: Data.self), let img = UIImage(data: d) {
                        await MainActor.run { tray.addPhoto(img, link: link) }
                    }
                }
            }
        }
        .fileImporter(isPresented: $files, allowedContentTypes: [.item], allowsMultipleSelection: true) { r in
            guard case .success(let urls) = r else { return }
            for u in urls {
                let open = u.startAccessingSecurityScopedResource()
                defer { if open { u.stopAccessingSecurityScopedResource() } }
                guard let d = try? Data(contentsOf: u) else { continue }
                if let img = UIImage(data: d), d.count > Tray.limit { tray.addPhoto(img, link: link); continue }
                tray.add(d, name: u.lastPathComponent, thumb: UIImage(data: d), link: link)
            }
        }
    }
}

/// What's attached, above the box: a thumbnail or the file name, with a cross to take it off.
struct TrayRow: View {
    let tray: Tray
    var body: some View {
        if !tray.isEmpty {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(tray.items) { it in
                        HStack(spacing: 6) {
                            if let t = it.thumb {
                                Image(uiImage: t).resizable().scaledToFill().frame(width: 28, height: 28).clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                            } else {
                                Image(systemName: "doc").foregroundStyle(Color.fsDim).frame(width: 28, height: 28)
                            }
                            VStack(alignment: .leading, spacing: 1) {
                                Text(it.name).font(.fs(.caption)).lineLimit(1)
                                if let e = it.error { Text(e).font(.fs(.caption2)).foregroundStyle(Color.fsDel).lineLimit(1) }
                                else if it.sent == nil { Text("Sending…").font(.fs(.caption2)).foregroundStyle(Color.fsDim) }
                            }
                            .frame(maxWidth: 140, alignment: .leading)
                            Button { tray.remove(it.id) } label: {
                                Image(systemName: "xmark.circle.fill").foregroundStyle(Color.fsDim)
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel("Remove \(it.name)")
                        }
                        .padding(.leading, 6).padding(.trailing, 8).padding(.vertical, 6)
                        .background(Color.fsPanel, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(it.error != nil ? Color.fsDel.opacity(0.5) : Color.fsLine))
                    }
                }
                .padding(.horizontal, 2).padding(.vertical, 1)
            }
            .scrollClipDisabled()
        }
    }
}
