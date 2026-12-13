package com.nikhils4.forkspace

import android.content.Context
import android.util.Base64
import com.google.crypto.tink.subtle.ChaCha20Poly1305
import com.google.crypto.tink.subtle.Hkdf
import com.google.crypto.tink.subtle.X25519
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.security.KeyStore
import java.security.MessageDigest
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties

// Keys, sealing and safe storage, the same as the iPhone app's Shared/Wire.swift.
// The Mac and this phone share a key (X25519, then HKDF) and seal every message with
// ChaCha20-Poly1305. The relay only ever sees ciphertext.

object B64 {
    fun enc(d: ByteArray): String = Base64.encodeToString(d, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
    fun dec(s: String): ByteArray? = try { Base64.decode(s, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP) } catch (_: IllegalArgumentException) { null }
}

/** Everything needed to reach one Mac. Kept on this device only, sealed by the Android Keystore. */
@Serializable
data class Pairing(
    val relay: String,
    val room: String,
    val macKey: String,
    var macName: String,
    /** This phone's private key (X25519, raw, base64url). */
    val phoneKey: String,
    /** Your own name for this Mac, on this phone only. Null: the Mac's own name. */
    val nick: String? = null,
) {
    val shownName: String get() = nick ?: macName
    val phonePublic: ByteArray get() = X25519.publicFromPrivate(B64.dec(phoneKey) ?: ByteArray(32))
    val deviceId: String get() = B64.enc(MessageDigest.getInstance("SHA-256").digest(phonePublic)).take(16)
}

object Crypto {
    class Keys(val out: ByteArray, val inn: ByteArray)

    fun newPrivateKey(): ByteArray = X25519.generatePrivateKey()
    fun publicOf(priv: ByteArray): ByteArray = X25519.publicFromPrivate(priv)

    fun shared(phoneKey: String, macKey: String): ByteArray =
        X25519.computeSharedSecret(B64.dec(phoneKey) ?: error("bad key"), B64.dec(macKey) ?: error("bad key"))

    fun derive(secret: ByteArray, salt: ByteArray, info: String): ByteArray =
        Hkdf.computeHkdf("HMACSHA256", secret, salt, info.toByteArray(), 32)

    fun linkKeys(p: Pairing): Keys {
        val s = shared(p.phoneKey, p.macKey)
        val salt = p.room.toByteArray()
        return Keys(out = derive(s, salt, "forkspace link v1 p2m"), inn = derive(s, salt, "forkspace link v1 m2p"))
    }

    /** Returns base64url nonce and ciphertext+tag, like CryptoKit's ChaChaPoly box. */
    fun seal(key: ByteArray, body: ByteArray): Pair<String, String> {
        val all = ChaCha20Poly1305(key).encrypt(body, ByteArray(0)) // nonce(12) || ct || tag(16)
        return B64.enc(all.copyOfRange(0, 12)) to B64.enc(all.copyOfRange(12, all.size))
    }

    fun open(key: ByteArray, n: String, c: String): ByteArray {
        val nonce = B64.dec(n) ?: error("bad nonce")
        val ct = B64.dec(c) ?: error("bad box")
        require(nonce.size == 12 && ct.size >= 16)
        return ChaCha20Poly1305(key).decrypt(nonce + ct, ByteArray(0))
    }
}

/** Like the iPhone's Keychain: the pairing, sealed with a key that never leaves this phone, not backed up. */
object Vault {
    private const val ALIAS = "forkspace.vault"
    private const val FILE = "vault"
    val json = Json { ignoreUnknownKeys = true }

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        val g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        g.init(KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
        return g.generateKey()
    }

    private fun write(ctx: Context, name: String, data: ByteArray?): Boolean = try {
        val prefs = ctx.getSharedPreferences(FILE, Context.MODE_PRIVATE)
        if (data == null) prefs.edit().remove(name).commit()
        else {
            val c = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key()) }
            prefs.edit().putString(name, B64.enc(c.iv) + "." + B64.enc(c.doFinal(data))).commit()
        }
    } catch (_: Exception) { false }

    private fun read(ctx: Context, name: String): ByteArray? = try {
        val s = ctx.getSharedPreferences(FILE, Context.MODE_PRIVATE).getString(name, null) ?: return null
        val (iv, ct) = s.split(".", limit = 2)
        val c = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, B64.dec(iv))) }
        c.doFinal(B64.dec(ct))
    } catch (_: Exception) { null }

    private fun decode(b: ByteArray?): Pairing? = b?.let { runCatching { json.decodeFromString<Pairing>(it.decodeToString()) }.getOrNull() }
    private fun rooms(ctx: Context): List<String> =
        ctx.getSharedPreferences(FILE, Context.MODE_PRIVATE).getString("pairings", null)?.split(",")?.filter { it.isNotBlank() } ?: emptyList()
    private fun setRooms(ctx: Context, r: List<String>) =
        ctx.getSharedPreferences(FILE, Context.MODE_PRIVATE).edit().putString("pairings", r.distinct().joinToString(",")).commit()

    /** Every paired Mac, each kept apart under its own room. The old single pairing moves over once. */
    fun loadAll(ctx: Context): List<Pairing> {
        decode(read(ctx, "pairing"))?.let { old -> if (save(ctx, old)) write(ctx, "pairing", null) }
        return rooms(ctx).mapNotNull { decode(read(ctx, "pairing.$it")) }
    }

    fun save(ctx: Context, p: Pairing): Boolean {
        if (!write(ctx, "pairing.${p.room}", json.encodeToString(Pairing.serializer(), p).toByteArray())) return false
        return setRooms(ctx, rooms(ctx) + p.room)
    }

    fun remove(ctx: Context, room: String) {
        write(ctx, "pairing.$room", null)
        setRooms(ctx, rooms(ctx) - room)
    }
}
