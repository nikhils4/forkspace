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

    static func load() -> Pairing? { read("pairing").flatMap { try? JSONDecoder().decode(Pairing.self, from: $0) } }

    @discardableResult
    static func save(_ p: Pairing?) -> Bool {
        let ok = write("pairing", p.flatMap { try? JSONEncoder().encode($0) })
        // The extension only needs the Mac → phone key, never the private key.
        let inn = p.flatMap { try? Crypto.linkKeys($0).inn }.map { $0.withUnsafeBytes { Data($0) } }
        write("notify", inn)
        return ok
    }

    /// The key the notification extension opens sealed notifications with.
    static func notifyKey() -> SymmetricKey? { read("notify").map { SymmetricKey(data: $0) } }
}

/// What the Mac seals into a notification.
struct SealedNote: Codable {
    let title: String
    let body: String
    let agent: String
    let kind: String
}

enum NoteOpener {
    /// The relay sends the sealed blob as "nonce.ciphertext".
    static func open(_ blob: String) -> SealedNote? {
        let parts = blob.split(separator: ".", maxSplits: 1).map(String.init)
        guard parts.count == 2, let key = Keychain.notifyKey(), let d = try? Crypto.open(key, n: parts[0], c: parts[1]) else { return nil }
        return try? JSONDecoder().decode(SealedNote.self, from: d)
    }
}
