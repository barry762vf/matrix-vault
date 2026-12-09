package com.mv.vault.sync

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

data class TrustedPeer(
    val peerId: String,
    val deviceName: String,
    val trustedKeyBase64: String,
    val lastIps: List<String>,
    val port: Int,
    val btMac: String?,
    val relayUrl: String,
    val pairedAt: String
)

/**
 * Local store of Trusted Sync Peers for 1-Tap Re-Sync without re-scanning QR codes.
 * Keys are only ever exchanged inside AES-256-GCM authenticated sync envelopes.
 */
object TrustedPeerStore {
    private const val PREF_NAME = "mv_trusted_peers_v1"
    private const val KEY_JSON = "peers_json"

    fun list(context: Context): List<TrustedPeer> {
        val raw = context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)
            .getString(KEY_JSON, null) ?: return emptyList()
        return try {
            val arr = JSONArray(raw)
            (0 until arr.length()).mapNotNull { i ->
                val o = arr.optJSONObject(i) ?: return@mapNotNull null
                val peerId = o.optString("peerId")
                val key = o.optString("trustedKeyBase64")
                if (peerId.isBlank() || key.isBlank()) return@mapNotNull null
                val ipsArr = o.optJSONArray("lastIps") ?: JSONArray()
                val ips = (0 until ipsArr.length()).mapNotNull { j ->
                    ipsArr.optString(j).takeIf { it.isNotBlank() }
                }
                TrustedPeer(
                    peerId = peerId,
                    deviceName = o.optString("deviceName", "MV PC"),
                    trustedKeyBase64 = key,
                    lastIps = ips,
                    port = o.optInt("port", MvDropEngine.DEFAULT_PORT).let { if (it > 0) it else MvDropEngine.DEFAULT_PORT },
                    btMac = o.optString("btMac").ifBlank { null },
                    relayUrl = o.optString("relayUrl", MvDropEngine.DEFAULT_RELAY_URL).ifBlank { MvDropEngine.DEFAULT_RELAY_URL },
                    pairedAt = o.optString("pairedAt", "")
                )
            }
        } catch (_: Exception) {
            emptyList()
        }
    }

    fun upsert(context: Context, peer: TrustedPeer): List<TrustedPeer> {
        val current = list(context).filterNot { it.peerId == peer.peerId }
        val next = (listOf(peer) + current).take(8)
        saveAll(context, next)
        return next
    }

    fun remove(context: Context, peerId: String): List<TrustedPeer> {
        val next = list(context).filterNot { it.peerId == peerId }
        saveAll(context, next)
        return next
    }

    private fun saveAll(context: Context, peers: List<TrustedPeer>) {
        val arr = JSONArray()
        for (p in peers) {
            arr.put(JSONObject().apply {
                put("peerId", p.peerId)
                put("deviceName", p.deviceName)
                put("trustedKeyBase64", p.trustedKeyBase64)
                put("lastIps", JSONArray().apply { p.lastIps.forEach { put(it) } })
                put("port", p.port)
                if (!p.btMac.isNullOrBlank()) put("btMac", p.btMac)
                put("relayUrl", p.relayUrl)
                put("pairedAt", p.pairedAt)
            })
        }
        context.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_JSON, arr.toString())
            .apply()
    }
}
