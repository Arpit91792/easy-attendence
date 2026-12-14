package com.smartattend.student

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.Signature

object DeviceKey {
    private const val KEY_ALIAS = "student_device_p256"

    fun ensureKeyPair(): KeyPair {
        val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        val privateKey = keyStore.getKey(KEY_ALIAS, null) as? java.security.PrivateKey
        val publicKey = keyStore.getCertificate(KEY_ALIAS)?.publicKey
        if (privateKey != null && publicKey != null) return KeyPair(publicKey, privateKey)

        return KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore").run {
            initialize(
                KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY)
                    .setAlgorithmParameterSpec(java.security.spec.ECGenParameterSpec("secp256r1"))
                    .setDigests(KeyProperties.DIGEST_SHA256)
                    .build()
            )
            generateKeyPair()
        }
    }

    fun publicKeyBase64(): String = Base64.encodeToString(ensureKeyPair().public.encoded, Base64.NO_WRAP)

    fun signChallenge(challenge: String): String {
        val signature = Signature.getInstance("SHA256withECDSA")
        signature.initSign(ensureKeyPair().private)
        signature.update(challenge.toByteArray(Charsets.UTF_8))
        return Base64.encodeToString(signature.sign().derToRaw(), Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
    }

    private fun ByteArray.derToRaw(): ByteArray {
        require(size >= 8 && this[0] == 0x30.toByte()) { "Unexpected ECDSA signature encoding." }
        var index = 2
        if ((this[1].toInt() and 0x80) != 0) index += (this[1].toInt() and 0x7f)
        require(this[index] == 0x02.toByte()) { "Invalid ECDSA signature." }
        val rLength = this[index + 1].toInt() and 0xff
        val rStart = index + 2
        val sMarker = rStart + rLength
        require(this[sMarker] == 0x02.toByte()) { "Invalid ECDSA signature." }
        val sLength = this[sMarker + 1].toInt() and 0xff
        val raw = ByteArray(64)
        copyInteger(rStart, rLength, raw, 0)
        copyInteger(sMarker + 2, sLength, raw, 32)
        return raw
    }

    private fun ByteArray.copyInteger(start: Int, length: Int, output: ByteArray, offset: Int) {
        var source = start
        var count = length
        while (count > 32 && this[source] == 0.toByte()) {
            source++
            count--
        }
        require(count in 1..32) { "Invalid ECDSA signature integer." }
        copyInto(output, offset + 32 - count, source, source + count)
    }
}
