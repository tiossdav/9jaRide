package com.ninejaride.core.data

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Keeps the sign-in tokens unreadable to anything but this app on this phone. They are encrypted with a key that is made inside the Android Keystore:
 * it never leaves the phone's secure storage, so a copy of the app's files (a rooted phone, a stolen backup, a file-manager exploit) holds only
 * scrambled text that cannot be opened anywhere else.
 *
 * If the key is ever gone (some phones lose Keystore keys after a lock-screen reset or a system restore) the tokens simply cannot be opened: the person
 * signs in again and nothing else is lost. If the Keystore refuses to work at all on a phone, a token is kept as it was before rather than locking the person out.
 */
object TokenVault {
    /** Every sealed value starts with this, so a value saved as plain text by an older version of the app is recognised and sealed on first use. */
    const val PREFIX = "v1:"
    private const val ALIAS = "ninejaride_session_v1"
    private const val PROVIDER = "AndroidKeyStore"
    private const val IV_BYTES = 12

    private fun key(): SecretKey {
        val store = KeyStore.getInstance(PROVIDER).apply { load(null) }
        (store.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER)
        generator.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return generator.generateKey()
    }

    /** The text, scrambled, or null if the Keystore would not do it (the caller then keeps the text as it was). */
    fun seal(plain: String): String? = runCatching {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key()) }
        PREFIX + Base64.encodeToString(cipher.iv + cipher.doFinal(plain.toByteArray(Charsets.UTF_8)), Base64.NO_WRAP)
    }.getOrNull()

    /**
     * The text behind a stored value. A value that is not sealed (saved by an older version) is returned as it is. A sealed value that cannot be opened
     * (its key is gone, or it was altered) gives null.
     */
    fun open(stored: String): String? {
        if (!stored.startsWith(PREFIX)) return stored
        return runCatching {
            val raw = Base64.decode(stored.removePrefix(PREFIX), Base64.NO_WRAP)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, raw, 0, IV_BYTES)) }
            String(cipher.doFinal(raw, IV_BYTES, raw.size - IV_BYTES), Charsets.UTF_8)
        }.getOrNull()
    }
}
