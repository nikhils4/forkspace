import CryptoKit
import Foundation

// Shared by the app and its notification extension: keys, sealing, and the Keychain.
// The Mac and this phone share a key (X25519, then HKDF) and seal every message with
// ChaCha20-Poly1305. The relay and Apple only ever see ciphertext.

enum B64 {
    static func enc(_ d: Data) -> String {
        d.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
    static func dec(_ s: String) -> Data? {
        var t = s.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while t.count % 4 != 0 { t += "=" }
        return Data(base64Encoded: t)
    }
}

/// Everything needed to reach one Mac. Kept in the Keychain, on this device only.
struct Pairing: Codable, Equatable {
    var relay: String
    var room: String
    var macKey: String
    var macName: String
    /// This phone's private key (X25519, raw, base64url).
    var phoneKey: String
    /// Your own name for this Mac, on this phone only. Nil: the Mac's own name.
    var nick: String?

    var shownName: String { nick ?? macName }
    var phonePublic: Data? { (try? Curve25519.KeyAgreement.PrivateKey(rawRepresentation: B64.dec(phoneKey) ?? Data()))?.publicKey.rawRepresentation }
    var deviceId: String { B64.enc(Data(SHA256.hash(data: phonePublic ?? Data()))).prefix(16).description }
}

enum Crypto {
    struct Keys { let out: SymmetricKey; let inn: SymmetricKey }

    static func shared(_ phoneKey: String, _ macKey: String) throws -> SharedSecret {
        let sk = try Curve25519.KeyAgreement.PrivateKey(rawRepresentation: B64.dec(phoneKey) ?? Data())
        let pk = try Curve25519.KeyAgreement.PublicKey(rawRepresentation: B64.dec(macKey) ?? Data())
        return try sk.sharedSecretFromKeyAgreement(with: pk)
    }
    static func derive(_ s: SharedSecret, salt: Data, info: String) -> SymmetricKey {
        s.hkdfDerivedSymmetricKey(using: SHA256.self, salt: salt, sharedInfo: Data(info.utf8), outputByteCount: 32)
    }
    static func linkKeys(_ p: Pairing) throws -> Keys {
        let s = try shared(p.phoneKey, p.macKey)
        let salt = Data(p.room.utf8)
        return Keys(out: derive(s, salt: salt, info: "forkspace link v1 p2m"), inn: derive(s, salt: salt, info: "forkspace link v1 m2p"))
    }
    static func seal(_ key: SymmetricKey, _ body: Data) throws -> (n: String, c: String) {
        let box = try ChaChaPoly.seal(body, using: key)
        return (B64.enc(Data(box.nonce)), B64.enc(box.ciphertext + box.tag))
    }
    static func open(_ key: SymmetricKey, n: String, c: String) throws -> Data {
        guard let nonce = B64.dec(n), let all = B64.dec(c), all.count >= 16 else { throw CryptoKitError.incorrectParameterSize }
        let box = try ChaChaPoly.SealedBox(nonce: ChaChaPoly.Nonce(data: nonce), ciphertext: all.dropLast(16), tag: all.suffix(16))
        return try ChaChaPoly.open(box, using: key)
    }
}

enum Keychain {
    private static let service = "dev.forkspace.ios"
    /// Shared with the notification extension so it can open sealed notifications.
    static let group = "T42QZMX8D9.com.nikhils4.forkspace.shared"

    private static func read(_ account: String) -> Data? {
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account, kSecReturnData as String: true]
        var out: AnyObject?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess else { return nil }
        return out as? Data
    }

    @discardableResult
    private static func write(_ account: String, _ data: Data?) -> Bool {
        let base: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account]
        SecItemDelete(base as CFDictionary)
        guard let data else { return true }
        var add = base
        add[kSecValueData as String] = data
        // Never leaves this phone: not in backups, not in iCloud Keychain.
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        var shared = add
        shared[kSecAttrAccessGroup as String] = group
        if SecItemAdd(shared as CFDictionary, nil) == errSecSuccess { return true }
        // Builds without the shared group (the simulator) keep it in the app's own group.
        return SecItemAdd(add as CFDictionary, nil) == errSecSuccess
    }

    /// The one pairing from before a phone could pair with more than one Mac.
    private static func legacy() -> Pairing? { read("pairing").flatMap { try? JSONDecoder().decode(Pairing.self, from: $0) } }

    /// Each paired Mac has its own slot, named by its relay room. "pairings" lists them in order.
    private static func slots() -> [String] { read("pairings").flatMap { try? JSONDecoder().decode([String].self, from: $0) } ?? [] }
    private static func loadSlot(_ id: String) -> Pairing? { read("pairing.\(id)").flatMap { try? JSONDecoder().decode(Pairing.self, from: $0) } }

    /// Every paired Mac, in the order they were paired. Moves a pairing from before 0.137 into its slot.
    static func loadAll() -> [Pairing] {
        if slots().isEmpty, let old = legacy(), save(old) { write("pairing", nil) }
        return slots().compactMap(loadSlot)
    }

    /// Adds or updates this Mac's slot.
    @discardableResult
    static func save(_ p: Pairing) -> Bool {
        guard write("pairing.\(p.room)", try? JSONEncoder().encode(p)) else { return false }
        var ids = slots()
        if !ids.contains(p.room) { ids.append(p.room) }
        write("pairings", try? JSONEncoder().encode(ids))
        writeNotify()
        return true
    }

    static func remove(_ room: String) {
        write("pairing.\(room)", nil)
        write("pairings", try? JSONEncoder().encode(slots().filter { $0 != room }))
        writeNotify()
    }

    /// The extension only needs each Mac's Mac → phone key, never a private key.
    private static func writeNotify() {
        let keys = slots().compactMap(loadSlot).compactMap { p in
            (try? Crypto.linkKeys(p).inn).map { NotifyKey(key: $0.withUnsafeBytes { Data($0) }, mac: p.shownName, room: p.room) }
        }
        write("notify", keys.isEmpty ? nil : try? JSONEncoder().encode(keys))
    }

    /// The keys the notification extension opens sealed notifications with, one per Mac.
    static func notifyKeys() -> [NotifyKey] {
        guard let d = read("notify") else { return [] }
        if d.count == 32 { return [NotifyKey(key: d, mac: "", room: "")] } // one Mac, before 0.137
        return (try? JSONDecoder().decode([NotifyKey].self, from: d)) ?? []
    }
}

struct NotifyKey: Codable {
    let key: Data
    let mac: String
    let room: String
}

/// What the Mac seals into a notification.
struct SealedNote: Codable {
    let title: String
    let body: String
    let agent: String
    let kind: String
    /// Which Mac sent it (filled in on the phone, not sent).
    var mac: String?
    var room: String?
}

enum NoteOpener {
    /// The relay sends the sealed blob as "nonce.ciphertext". Each paired Mac's key is tried.
    static func open(_ blob: String) -> SealedNote? {
        let parts = blob.split(separator: ".", maxSplits: 1).map(String.init)
        guard parts.count == 2 else { return nil }
        for k in Keychain.notifyKeys() {
            guard let d = try? Crypto.open(SymmetricKey(data: k.key), n: parts[0], c: parts[1]), var note = try? JSONDecoder().decode(SealedNote.self, from: d) else { continue }
            note.mac = k.mac
            note.room = k.room
            return note
        }
        return nil
    }
}
