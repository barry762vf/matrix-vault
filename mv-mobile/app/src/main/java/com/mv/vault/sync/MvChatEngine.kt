package com.mv.vault.sync

import android.content.Context
import android.os.Build
import android.util.Base64
import com.mv.vault.crypto.MvChatCrypto
import com.mv.vault.data.MvItem
import com.mv.vault.data.MvManifest
import com.mv.vault.data.VaultRepository
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.OutputStream
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.net.URL
import java.security.KeyPair
import java.time.Instant
import java.util.concurrent.ConcurrentHashMap

const val MV_CHAT_DISCOVERY_PORT = 45823

data class MobileChatProfile(
    val profileId: String,
    val displayName: String,
    val handle: String,
    val bio: String = "",
    val avatarColor: String = "#10e87a"
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("profileId", profileId)
        put("displayName", displayName)
        put("handle", handle)
        put("bio", bio)
        put("avatarColor", avatarColor)
    }
}

data class MobileNearbyPeer(
    val profileId: String,
    val displayName: String,
    val handle: String,
    val bio: String,
    val avatarColor: String,
    val deviceType: String,
    val ip: String,
    val port: Int,
    val lastSeenMs: Long
)

data class MobileChatVaultShareMeta(
    val itemCount: Int,
    val titles: List<String>,
    val saved: Boolean = false
)

data class MobileChatUiMessage(
    val msgId: String,
    val chatId: String,
    val senderId: String,
    val fromMe: Boolean,
    val kind: String, // "text" | "vault-share"
    val text: String,
    val sentAt: String,
    val expiresAtMs: Long? = null,
    val vaultShareMeta: MobileChatVaultShareMeta? = null
)

data class MobileChatPeerInfo(
    val profileId: String,
    val displayName: String,
    val handle: String,
    val avatarColor: String,
    val deviceType: String,
    val ip: String,
    val port: Int
)

data class MobileChatSessionSnapshot(
    val chatId: String,
    val status: String, // "pending-outgoing" | "pending-incoming" | "active"
    val peer: MobileChatPeerInfo,
    val safetyCode: String,
    val identiconHex: String,
    val defaultTtlSec: Int,
    val messages: List<MobileChatUiMessage>
)

data class MobileChatState(
    val active: Boolean = false,
    val localIp: String = "127.0.0.1",
    val port: Int = 0,
    val profile: MobileChatProfile = MobileChatProfile("", "Operator", "@operator"),
    val nearbyPeers: List<MobileNearbyPeer> = emptyList(),
    val sessions: List<MobileChatSessionSnapshot> = emptyList()
)

private class InternalMobileChatSession(
    val chatId: String,
    @Volatile var status: String,
    val peer: MobileChatPeerInfo,
    val saltBase64: String,
    @Volatile var myKeyPair: KeyPair? = null,
    @Volatile var peerPubSpkiBase64: String? = null,
    @Volatile var sendChainKey: ByteArray? = null,
    @Volatile var recvChainKey: ByteArray? = null,
    @Volatile var sendSeq: Int = 0,
    @Volatile var recvSeq: Int = 0,
    @Volatile var safetyCode: String = "PENDING",
    @Volatile var identiconHex: String = "",
    @Volatile var defaultTtlSec: Int = 0,
    val messages: MutableList<MobileChatUiMessage> = mutableListOf(),
    val pendingVaultShares: ConcurrentHashMap<String, JSONObject> = ConcurrentHashMap()
)

/**
 * Battery-Safe, 100% Offline Local-Range Secret Chat Engine (`MV-CHAT-1`) for Android.
 * - Starts UDP 45823 nearby discovery & local peer HTTP server ONLY while Secret Chat is open.
 * - Immediately stops all sockets, coroutines, and wipes all RAM ratchet keys on stop() or Vault lock!
 * - 100% wire-compatible with Windows PC `MvChatServer` (Phone <-> Phone & Phone <-> PC).
 */
class MvChatEngine(
    private val context: Context,
    private val repo: VaultRepository
) {
    private val prefs = context.getSharedPreferences("mv_chat_profile", Context.MODE_PRIVATE)
    private var scope: CoroutineScope? = null
    private var serverSocket: ServerSocket? = null
    private var udpSocket: DatagramSocket? = null
    private var acceptJob: Job? = null
    private var udpRecvJob: Job? = null
    private var beaconJob: Job? = null

    @Volatile private var active = false
    @Volatile private var localPort = 0

    private val nearbyPeers = ConcurrentHashMap<String, MobileNearbyPeer>()
    private val sessions = ConcurrentHashMap<String, InternalMobileChatSession>()

    private val _state = MutableStateFlow(MobileChatState(profile = ensureProfile()))
    val state: StateFlow<MobileChatState> = _state.asStateFlow()

    fun ensureProfile(): MobileChatProfile {
        val existingId = prefs.getString("profile_id", null)
        if (!existingId.isNullOrBlank()) {
            return MobileChatProfile(
                profileId = existingId,
                displayName = prefs.getString("display_name", null) ?: defaultDeviceName(),
                handle = prefs.getString("handle", null) ?: "@operator",
                bio = prefs.getString("bio", "") ?: "",
                avatarColor = prefs.getString("avatar_color", "#10e87a") ?: "#10e87a"
            )
        }
        val name = defaultDeviceName()
        val handle = "@" + name.lowercase().replace(Regex("[^a-z0-9]"), "").take(14).ifBlank { "mobile" }
        val created = MobileChatProfile(
            profileId = "mob-${MvChatCrypto.randomHex(6)}",
            displayName = name,
            handle = handle,
            bio = "Offline MV Mobile",
            avatarColor = "#10e87a"
        )
        saveProfile(created)
        return created
    }

    fun updateProfile(displayName: String, handle: String, bio: String, avatarColor: String): MobileChatProfile {
        val cur = ensureProfile()
        val cleanName = displayName.trim().take(28).ifBlank { cur.displayName }
        val rawHandle = handle.trim().removePrefix("@").replace(Regex("[^a-zA-Z0-9_.-]"), "").take(20)
        val updated = cur.copy(
            displayName = cleanName,
            handle = "@${rawHandle.ifBlank { "operator" }}",
            bio = bio.trim().take(60),
            avatarColor = avatarColor.ifBlank { "#10e87a" }
        )
        saveProfile(updated)
        scope?.launch(Dispatchers.IO) { sendBeaconOnce() }
        emitState()
        return updated
    }

    private fun saveProfile(p: MobileChatProfile) {
        prefs.edit()
            .putString("profile_id", p.profileId)
            .putString("display_name", p.displayName)
            .putString("handle", p.handle)
            .putString("bio", p.bio)
            .putString("avatar_color", p.avatarColor)
            .apply()
    }

    fun start() {
        if (active) {
            emitState()
            return
        }
        ensureProfile()
        val sc = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        scope = sc

        sc.launch {
            try {
                val srv = ServerSocket(0)
                serverSocket = srv
                localPort = srv.localPort
                active = true
                emitState()

                acceptJob = sc.launch {
                    while (isActive && active) {
                        try {
                            val client = srv.accept()
                            sc.launch { handlePeerHttp(client) }
                        } catch (_: Exception) {
                            break
                        }
                    }
                }

                startUdpDiscovery(sc)
            } catch (_: Exception) {
                stop()
            }
        }
    }

    private fun startUdpDiscovery(sc: CoroutineScope) {
        try {
            val sock = DatagramSocket(null).apply {
                reuseAddress = true
                broadcast = true
                soTimeout = 2000
                bind(InetSocketAddress(MV_CHAT_DISCOVERY_PORT))
            }
            udpSocket = sock

            udpRecvJob = sc.launch {
                val buf = ByteArray(2048)
                while (isActive && active) {
                    try {
                        val pkt = DatagramPacket(buf, buf.size)
                        sock.receive(pkt)
                        val text = String(pkt.data, 0, pkt.length, Charsets.UTF_8)
                        val obj = JSONObject(text)
                        if (obj.optString("p") != "MV-CHAT-1") continue
                        val id = obj.optString("id")
                        val port = obj.optInt("port", 0)
                        if (id.isBlank() || port <= 0) continue
                        val me = ensureProfile()
                        if (id == me.profileId) continue
                        val ip = pkt.address.hostAddress ?: continue
                        val peer = MobileNearbyPeer(
                            profileId = id,
                            displayName = obj.optString("n", "MV User").take(32),
                            handle = obj.optString("h", "@user").take(24),
                            bio = obj.optString("bio", "").take(60),
                            avatarColor = obj.optString("c", "#10e87a"),
                            deviceType = if (obj.optString("d") == "android") "android" else "pc",
                            ip = ip,
                            port = port,
                            lastSeenMs = System.currentTimeMillis()
                        )
                        nearbyPeers[id] = peer
                        emitState()
                    } catch (_: Exception) {
                        // Socket timeout or malformed packet — keep listening lightly
                    }
                }
            }

            // Battery-friendly 3.5s beacon & self-destruct pruner ONLY while Secret Chat is open
            beaconJob = sc.launch {
                while (isActive && active) {
                    sendBeaconOnce()
                    pruneExpired()
                    delay(3500L)
                }
            }
        } catch (_: Exception) {
            // Manual IP connect still works even if UDP broadcast is restricted
        }
    }

    private fun sendBeaconOnce() {
        val sock = udpSocket ?: return
        if (!active || localPort <= 0) return
        try {
            val me = ensureProfile()
            val bytes = JSONObject().apply {
                put("p", "MV-CHAT-1")
                put("id", me.profileId)
                put("n", me.displayName)
                put("h", me.handle)
                put("c", me.avatarColor)
                put("bio", me.bio)
                put("d", "android")
                put("port", localPort)
            }.toString().toByteArray(Charsets.UTF_8)
            val pkt = DatagramPacket(bytes, bytes.size, InetAddress.getByName("255.255.255.255"), MV_CHAT_DISCOVERY_PORT)
            sock.send(pkt)
        } catch (_: Exception) {
            // Ignore on isolated network interfaces
        }
    }

    private fun pruneExpired() {
        val now = System.currentTimeMillis()
        var changed = false
        for ((id, peer) in nearbyPeers) {
            if (now - peer.lastSeenMs > 12_000L) {
                nearbyPeers.remove(id)
                changed = true
            }
        }
        for (sess in sessions.values) {
            synchronized(sess.messages) {
                val before = sess.messages.size
                sess.messages.removeAll { it.expiresAtMs != null && it.expiresAtMs <= now }
                if (sess.messages.size != before) changed = true
            }
        }
        if (changed) emitState()
    }

    suspend fun discoverManualIp(ip: String, port: Int): MobileNearbyPeer = withContext(Dispatchers.IO) {
        val cleanIp = ip.trim()
        val conn = (URL("http://$cleanIp:$port/mv-chat/profile").openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 4500
            readTimeout = 4500
        }
        try {
            if (conn.responseCode !in 200..299) {
                throw IllegalStateException("Could not reach MV Secret Chat at $cleanIp:$port")
            }
            val body = conn.inputStream.bufferedReader().readText()
            val data = JSONObject(body)
            val pObj = data.optJSONObject("profile") ?: throw IllegalStateException("Invalid peer profile")
            val peer = MobileNearbyPeer(
                profileId = pObj.getString("profileId"),
                displayName = pObj.optString("displayName", "MV User").take(32),
                handle = pObj.optString("handle", "@user").take(24),
                bio = pObj.optString("bio", "").take(60),
                avatarColor = pObj.optString("avatarColor", "#10e87a"),
                deviceType = if (data.optString("deviceType") == "android") "android" else "pc",
                ip = cleanIp,
                port = data.optInt("port", port),
                lastSeenMs = System.currentTimeMillis()
            )
            nearbyPeers[peer.profileId] = peer
            emitState()
            peer
        } finally {
            conn.disconnect()
        }
    }

    suspend fun startChatWithPeer(peerId: String): String = withContext(Dispatchers.IO) {
        if (!active) start()
        val peer = nearbyPeers[peerId] ?: throw IllegalStateException("Person is no longer in local range")
        sessions.values.firstOrNull { it.peer.profileId == peerId && it.status == "active" }?.let {
            return@withContext it.chatId
        }
        val me = ensureProfile()
        val chatId = MvChatCrypto.randomHex(8)
        val saltBase64 = Base64.encodeToString(MvChatCrypto.randomBytes(16), Base64.NO_WRAP)
        val kp = MvChatCrypto.generateEcdhKeyPair()
        val sess = InternalMobileChatSession(
            chatId = chatId,
            status = "pending-outgoing",
            peer = MobileChatPeerInfo(
                profileId = peer.profileId,
                displayName = peer.displayName,
                handle = peer.handle,
                avatarColor = peer.avatarColor,
                deviceType = peer.deviceType,
                ip = peer.ip,
                port = peer.port
            ),
            saltBase64 = saltBase64,
            myKeyPair = kp,
            safetyCode = "WAITING"
        )
        sessions[chatId] = sess

        val reqBody = JSONObject().apply {
            put("chatId", chatId)
            put("saltBase64", saltBase64)
            put("senderPubSpkiBase64", MvChatCrypto.publicKeySpkiBase64(kp))
            put("senderProfile", me.toJson())
            put("senderPort", localPort)
            put("senderDeviceType", "android")
        }
        val ok = postJson("http://${peer.ip}:${peer.port}/mv-chat/invite", reqBody)
        if (!ok) {
            sessions.remove(chatId)
            throw IllegalStateException("Could not deliver Secret Chat invite to peer")
        }
        emitState()
        chatId
    }

    suspend fun acceptIncomingChat(chatId: String): String = withContext(Dispatchers.IO) {
        val sess = sessions[chatId] ?: throw IllegalStateException("Invite not found")
        val peerPub = sess.peerPubSpkiBase64 ?: throw IllegalStateException("Missing peer key")
        val me = ensureProfile()
        val kp = MvChatCrypto.generateEcdhKeyPair()
        val rootKey = MvChatCrypto.deriveRootKey(kp.private, peerPub, sess.saltBase64, sess.chatId)
        val authTag = MvChatCrypto.computeAuthTag(rootKey, sess.chatId, "accept")
        val fp = MvChatCrypto.computeSafetyFingerprint(rootKey, sess.chatId)

        val ok = postJson(
            "http://${sess.peer.ip}:${sess.peer.port}/mv-chat/accept",
            JSONObject().apply {
                put("chatId", sess.chatId)
                put("responderPubSpkiBase64", MvChatCrypto.publicKeySpkiBase64(kp))
                put("authTagBase64", authTag)
            }
        )
        if (!ok) {
            rootKey.fill(0)
            throw IllegalStateException("Could not confirm Secret Chat with sender")
        }
        sess.sendChainKey = MvChatCrypto.deriveInitialChainKey(rootKey, me.profileId)
        sess.recvChainKey = MvChatCrypto.deriveInitialChainKey(rootKey, sess.peer.profileId)
        rootKey.fill(0)
        sess.peerPubSpkiBase64 = null
        sess.safetyCode = fp.safetyCode
        sess.identiconHex = fp.identiconHex
        sess.status = "active"
        emitState()
        sess.chatId
    }

    fun declineChat(chatId: String) {
        sessions.remove(chatId)?.let { wipeSession(it) }
        emitState()
    }

    fun setDefaultTtl(chatId: String, ttlSec: Int) {
        val sess = sessions[chatId] ?: return
        sess.defaultTtlSec = ttlSec.coerceIn(0, 3600)
        emitState()
    }

    suspend fun sendTextMessage(chatId: String, text: String, ttlSec: Int? = null) = withContext(Dispatchers.IO) {
        val clean = text.trim()
        if (clean.isEmpty()) return@withContext
        val sess = sessions[chatId] ?: throw IllegalStateException("Chat not found")
        val chain = sess.sendChainKey ?: throw IllegalStateException("Secret Chat is not active")
        val me = ensureProfile()
        val effectiveTtl = ttlSec ?: sess.defaultTtlSec
        val msgId = MvChatCrypto.randomHex(6)
        val sentAt = Instant.now().toString()
        val seq = sess.sendSeq
        val step = MvChatCrypto.advanceRatchet(chain, seq)

        val payload = JSONObject().apply {
            put("msgId", msgId)
            put("kind", "text")
            put("text", clean)
            put("ttlSec", effectiveTtl)
            put("sentAt", sentAt)
        }
        val packet = MvChatCrypto.encryptPacket(step.msgKey, sess.chatId, me.profileId, seq, payload)
        val ok = postJson("http://${sess.peer.ip}:${sess.peer.port}/mv-chat/msg", packet)
        if (!ok) {
            step.nextChainKey.fill(0)
            throw IllegalStateException("Peer is out of range or closed Secret Chat")
        }

        sess.sendChainKey = step.nextChainKey
        sess.sendSeq += 1
        val expires = if (effectiveTtl > 0) System.currentTimeMillis() + effectiveTtl * 1000L else null
        synchronized(sess.messages) {
            sess.messages.add(
                MobileChatUiMessage(
                    msgId = msgId,
                    chatId = sess.chatId,
                    senderId = me.profileId,
                    fromMe = true,
                    kind = "text",
                    text = clean,
                    sentAt = sentAt,
                    expiresAtMs = expires
                )
            )
            if (sess.messages.size > 120) sess.messages.removeAt(0)
        }
        emitState()
    }

    suspend fun sendVaultItems(chatId: String, items: List<MvItem>) = withContext(Dispatchers.IO) {
        if (items.isEmpty()) return@withContext
        val sess = sessions[chatId] ?: throw IllegalStateException("Chat not found")
        val chain = sess.sendChainKey ?: throw IllegalStateException("Secret Chat is not active")
        val me = ensureProfile()

        val itemsArr = JSONArray()
        val blobsObj = JSONObject()
        for (it in items) {
            itemsArr.put(it.toJson())
            val fp = it.file
            if (it.kind == "file" && fp != null && fp.size <= 35L * 1024L * 1024L && !blobsObj.has(fp.blobId)) {
                try {
                    val bytes = repo.readBlob(fp.blobId)
                    blobsObj.put(fp.blobId, Base64.encodeToString(bytes, Base64.NO_WRAP))
                    bytes.fill(0)
                } catch (_: Exception) {
                    // Skip missing blob
                }
            }
        }

        val msgId = MvChatCrypto.randomHex(6)
        val sentAt = Instant.now().toString()
        val seq = sess.sendSeq
        val step = MvChatCrypto.advanceRatchet(chain, seq)
        val payload = JSONObject().apply {
            put("msgId", msgId)
            put("kind", "vault-share")
            put("text", "Shared ${items.size} encrypted item(s)")
            put("sentAt", sentAt)
            put("vaultShare", JSONObject().apply {
                put("folders", JSONArray())
                put("items", itemsArr)
                put("blobs", blobsObj)
            })
        }
        val packet = MvChatCrypto.encryptPacket(step.msgKey, sess.chatId, me.profileId, seq, payload)
        val ok = postJson("http://${sess.peer.ip}:${sess.peer.port}/mv-chat/msg", packet, timeoutMs = 15_000)
        if (!ok) {
            step.nextChainKey.fill(0)
            throw IllegalStateException("Could not deliver encrypted Vault Share")
        }

        sess.sendChainKey = step.nextChainKey
        sess.sendSeq += 1
        synchronized(sess.messages) {
            sess.messages.add(
                MobileChatUiMessage(
                    msgId = msgId,
                    chatId = sess.chatId,
                    senderId = me.profileId,
                    fromMe = true,
                    kind = "vault-share",
                    text = "Shared ${items.size} encrypted item(s)",
                    sentAt = sentAt,
                    vaultShareMeta = MobileChatVaultShareMeta(
                        itemCount = items.size,
                        titles = items.take(4).map { it.title },
                        saved = true
                    )
                )
            )
        }
        emitState()
    }

    suspend fun saveSharedItemsToVault(
        chatId: String,
        msgId: String,
        currentManifest: MvManifest
    ): Pair<Int, MvManifest> = withContext(Dispatchers.IO) {
        val sess = sessions[chatId] ?: throw IllegalStateException("Chat not found")
        val share = sess.pendingVaultShares.remove(msgId)
            ?: throw IllegalStateException("Shared payload already saved or expired")

        val itemsArr = share.optJSONArray("items") ?: JSONArray()
        val blobsObj = share.optJSONObject("blobs") ?: JSONObject()
        val existingIds = currentManifest.items.map { it.id }.toHashSet()
        val added = mutableListOf<MvItem>()

        for (i in 0 until itemsArr.length()) {
            val rawItem = MvItem.fromJson(itemsArr.getJSONObject(i))
            val newId = if (existingIds.contains(rawItem.id)) "shr-${MvChatCrypto.randomHex(6)}" else rawItem.id
            var finalItem = rawItem.copy(
                id = newId,
                deletedAt = null,
                updatedAt = Instant.now().toString()
            )
            val fp = finalItem.file
            if (finalItem.kind == "file" && fp != null && blobsObj.has(fp.blobId)) {
                val rawBytes = Base64.decode(blobsObj.getString(fp.blobId), Base64.DEFAULT)
                val (newBlobId, size, sha) = repo.storeBlob(rawBytes)
                rawBytes.fill(0)
                finalItem = finalItem.copy(file = fp.copy(blobId = newBlobId, size = size, sha256 = sha))
            }
            added.add(finalItem)
        }

        val updatedManifest = currentManifest.copy(items = added + currentManifest.items)
        repo.saveManifest(updatedManifest)

        synchronized(sess.messages) {
            val idx = sess.messages.indexOfFirst { it.msgId == msgId }
            if (idx >= 0) {
                val m = sess.messages[idx]
                sess.messages[idx] = m.copy(
                    vaultShareMeta = m.vaultShareMeta?.copy(saved = true)
                )
            }
        }
        emitState()
        added.size to updatedManifest
    }

    suspend fun burnChat(chatId: String) = withContext(Dispatchers.IO) {
        val sess = sessions.remove(chatId) ?: return@withContext
        val chain = sess.sendChainKey
        if (sess.status == "active" && chain != null) {
            try {
                val me = ensureProfile()
                val step = MvChatCrypto.advanceRatchet(chain, sess.sendSeq)
                val payload = JSONObject().apply {
                    put("msgId", MvChatCrypto.randomHex(6))
                    put("kind", "burn-all")
                    put("sentAt", Instant.now().toString())
                }
                val packet = MvChatCrypto.encryptPacket(step.msgKey, sess.chatId, me.profileId, sess.sendSeq, payload)
                step.nextChainKey.fill(0)
                postJson("http://${sess.peer.ip}:${sess.peer.port}/mv-chat/msg", packet, timeoutMs = 2500)
            } catch (_: Exception) {
                // Always burn local copy regardless of peer reachability
            }
        }
        wipeSession(sess)
        emitState()
    }

    private fun handlePeerHttp(socket: Socket) {
        socket.use { sock ->
            try {
                sock.soTimeout = 12_000
                val input = BufferedInputStream(sock.getInputStream())
                val out = sock.getOutputStream()
                val remoteIp = sock.inetAddress.hostAddress ?: "127.0.0.1"

                val headerBuf = ByteArrayOutputStream()
                var match = 0
                while (headerBuf.size() < 16384) {
                    val b = input.read()
                    if (b == -1) return
                    headerBuf.write(b)
                    if ((match == 0 && b == '\r'.code) ||
                        (match == 1 && b == '\n'.code) ||
                        (match == 2 && b == '\r'.code) ||
                        (match == 3 && b == '\n'.code)
                    ) {
                        match++
                        if (match == 4) break
                    } else {
                        match = if (b == '\r'.code) 1 else 0
                    }
                }
                val headerText = headerBuf.toString("UTF-8")
                val lines = headerText.split("\r\n")
                val reqLine = lines.firstOrNull()?.split(" ") ?: return
                if (reqLine.size < 2) return
                val method = reqLine[0].uppercase()
                val path = reqLine[1]
                var contentLength = 0
                for (line in lines.drop(1)) {
                    if (line.lowercase().startsWith("content-length:")) {
                        contentLength = line.substringAfter(":").trim().toIntOrNull() ?: 0
                    }
                }
                val bodyBytes = if (contentLength > 0 && contentLength <= 64 * 1024 * 1024) {
                    val arr = ByteArray(contentLength)
                    var read = 0
                    while (read < contentLength) {
                        val n = input.read(arr, read, contentLength - read)
                        if (n == -1) break
                        read += n
                    }
                    arr
                } else ByteArray(0)

                if (method == "GET" && path == "/mv-chat/profile") {
                    val res = JSONObject().apply {
                        put("ok", true)
                        put("profile", ensureProfile().toJson())
                        put("deviceType", "android")
                        put("port", localPort)
                    }
                    writeHttpJson(out, 200, res)
                    return
                }

                if (method == "POST" && path == "/mv-chat/invite") {
                    val body = JSONObject(String(bodyBytes, Charsets.UTF_8))
                    val chatId = body.optString("chatId")
                    val salt = body.optString("saltBase64")
                    val pub = body.optString("senderPubSpkiBase64")
                    val pObj = body.optJSONObject("senderProfile")
                    if (chatId.isBlank() || salt.isBlank() || pub.isBlank() || pObj == null) {
                        writeHttpJson(out, 400, JSONObject().put("ok", false))
                        return
                    }
                    val peer = MobileChatPeerInfo(
                        profileId = pObj.getString("profileId"),
                        displayName = pObj.optString("displayName", "Nearby User").take(32),
                        handle = pObj.optString("handle", "@user").take(24),
                        avatarColor = pObj.optString("avatarColor", "#10e87a"),
                        deviceType = if (body.optString("senderDeviceType") == "android") "android" else "pc",
                        ip = remoteIp,
                        port = body.optInt("senderPort", 0)
                    )
                    sessions[chatId] = InternalMobileChatSession(
                        chatId = chatId,
                        status = "pending-incoming",
                        peer = peer,
                        saltBase64 = salt,
                        peerPubSpkiBase64 = pub
                    )
                    emitState()
                    writeHttpJson(out, 200, JSONObject().put("ok", true))
                    return
                }

                if (method == "POST" && path == "/mv-chat/accept") {
                    val body = JSONObject(String(bodyBytes, Charsets.UTF_8))
                    val chatId = body.optString("chatId")
                    val responderPub = body.optString("responderPubSpkiBase64")
                    val authTag = body.optString("authTagBase64")
                    val sess = sessions[chatId]
                    val kp = sess?.myKeyPair
                    if (sess == null || kp == null || responderPub.isBlank()) {
                        writeHttpJson(out, 404, JSONObject().put("ok", false))
                        return
                    }
                    val me = ensureProfile()
                    val rootKey = MvChatCrypto.deriveRootKey(kp.private, responderPub, sess.saltBase64, sess.chatId)
                    if (!MvChatCrypto.verifyAuthTag(rootKey, sess.chatId, "accept", authTag)) {
                        rootKey.fill(0)
                        writeHttpJson(out, 403, JSONObject().put("ok", false))
                        return
                    }
                    val fp = MvChatCrypto.computeSafetyFingerprint(rootKey, sess.chatId)
                    sess.sendChainKey = MvChatCrypto.deriveInitialChainKey(rootKey, me.profileId)
                    sess.recvChainKey = MvChatCrypto.deriveInitialChainKey(rootKey, sess.peer.profileId)
                    rootKey.fill(0)
                    sess.myKeyPair = null
                    sess.peerPubSpkiBase64 = null
                    sess.safetyCode = fp.safetyCode
                    sess.identiconHex = fp.identiconHex
                    sess.status = "active"
                    emitState()
                    writeHttpJson(out, 200, JSONObject().put("ok", true))
                    return
                }

                if (method == "POST" && path == "/mv-chat/msg") {
                    val packet = JSONObject(String(bodyBytes, Charsets.UTF_8))
                    val chatId = packet.optString("chatId")
                    val sess = sessions[chatId]
                    val recvKey = sess?.recvChainKey
                    if (sess == null || sess.status != "active" || recvKey == null) {
                        writeHttpJson(out, 403, JSONObject().put("ok", false))
                        return
                    }
                    val senderId = packet.optString("senderId")
                    val seq = packet.optInt("seq", -1)
                    if (senderId != sess.peer.profileId || seq != sess.recvSeq) {
                        writeHttpJson(out, 409, JSONObject().put("ok", false))
                        return
                    }
                    val step = MvChatCrypto.advanceRatchet(recvKey, seq)
                    val plain = try {
                        MvChatCrypto.decryptPacket(step.msgKey, packet)
                    } catch (_: Exception) {
                        step.nextChainKey.fill(0)
                        writeHttpJson(out, 403, JSONObject().put("ok", false))
                        return
                    }
                    sess.recvChainKey = step.nextChainKey
                    sess.recvSeq += 1

                    val kind = plain.optString("kind", "text")
                    if (kind == "burn-all") {
                        sessions.remove(sess.chatId)
                        wipeSession(sess)
                        emitState()
                        writeHttpJson(out, 200, JSONObject().put("ok", true).put("burned", true))
                        return
                    }

                    val msgId = plain.optString("msgId").ifBlank { MvChatCrypto.randomHex(6) }
                    val ttl = plain.optInt("ttlSec", 0)
                    val expires = if (ttl > 0) System.currentTimeMillis() + ttl * 1000L else null
                    var shareMeta: MobileChatVaultShareMeta? = null
                    if (kind == "vault-share") {
                        val vs = plain.optJSONObject("vaultShare")
                        if (vs != null) {
                            sess.pendingVaultShares[msgId] = vs
                            val arr = vs.optJSONArray("items") ?: JSONArray()
                            val titles = (0 until minOf(4, arr.length())).map {
                                arr.getJSONObject(it).optString("title", "Item")
                            }
                            shareMeta = MobileChatVaultShareMeta(arr.length(), titles, saved = false)
                        }
                    }

                    synchronized(sess.messages) {
                        sess.messages.add(
                            MobileChatUiMessage(
                                msgId = msgId,
                                chatId = sess.chatId,
                                senderId = senderId,
                                fromMe = false,
                                kind = if (kind == "vault-share") "vault-share" else "text",
                                text = plain.optString("text", ""),
                                sentAt = plain.optString("sentAt", Instant.now().toString()),
                                expiresAtMs = expires,
                                vaultShareMeta = shareMeta
                            )
                        )
                        if (sess.messages.size > 120) sess.messages.removeAt(0)
                    }
                    emitState()
                    writeHttpJson(out, 200, JSONObject().put("ok", true))
                    return
                }

                writeHttpJson(out, 404, JSONObject().put("ok", false))
            } catch (_: Exception) {
                // Ignore broken peer socket
            }
        }
    }

    private fun writeHttpJson(out: OutputStream, status: Int, json: JSONObject) {
        val body = json.toString().toByteArray(Charsets.UTF_8)
        val statusText = when (status) {
            200 -> "OK"
            400 -> "Bad Request"
            403 -> "Forbidden"
            404 -> "Not Found"
            409 -> "Conflict"
            else -> "Error"
        }
        val header = "HTTP/1.1 $status $statusText\r\n" +
            "Content-Type: application/json\r\n" +
            "Content-Length: ${body.size}\r\n" +
            "Connection: close\r\n\r\n"
        out.write(header.toByteArray(Charsets.UTF_8))
        out.write(body)
        out.flush()
    }

    private fun postJson(urlStr: String, body: JSONObject, timeoutMs: Int = 5500): Boolean {
        return try {
            val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                doOutput = true
                connectTimeout = timeoutMs
                readTimeout = timeoutMs
                setRequestProperty("Content-Type", "application/json")
            }
            try {
                val bytes = body.toString().toByteArray(Charsets.UTF_8)
                conn.outputStream.use { it.write(bytes) }
                conn.responseCode in 200..299
            } finally {
                conn.disconnect()
            }
        } catch (_: Exception) {
            false
        }
    }

    private fun wipeSession(sess: InternalMobileChatSession) {
        sess.sendChainKey?.fill(0)
        sess.recvChainKey?.fill(0)
        sess.sendChainKey = null
        sess.recvChainKey = null
        sess.myKeyPair = null
        sess.peerPubSpkiBase64 = null
        synchronized(sess.messages) { sess.messages.clear() }
        sess.pendingVaultShares.clear()
    }

    fun stop() {
        active = false
        acceptJob?.cancel()
        udpRecvJob?.cancel()
        beaconJob?.cancel()
        acceptJob = null
        udpRecvJob = null
        beaconJob = null
        try { serverSocket?.close() } catch (_: Exception) {}
        try { udpSocket?.close() } catch (_: Exception) {}
        serverSocket = null
        udpSocket = null
        localPort = 0
        for (sess in sessions.values) wipeSession(sess)
        sessions.clear()
        nearbyPeers.clear()
        scope = null
        emitState()
    }

    private fun emitState() {
        val now = System.currentTimeMillis()
        val sessionList = sessions.values.map { s ->
            val msgs = synchronized(s.messages) {
                s.messages.filter { it.expiresAtMs == null || it.expiresAtMs > now }.toList()
            }
            MobileChatSessionSnapshot(
                chatId = s.chatId,
                status = s.status,
                peer = s.peer,
                safetyCode = s.safetyCode,
                identiconHex = s.identiconHex,
                defaultTtlSec = s.defaultTtlSec,
                messages = msgs
            )
        }
        _state.value = MobileChatState(
            active = active,
            localIp = detectLocalIpv4(),
            port = localPort,
            profile = ensureProfile(),
            nearbyPeers = nearbyPeers.values.sortedBy { it.displayName.lowercase() },
            sessions = sessionList
        )
    }

    private fun defaultDeviceName(): String {
        val model = (Build.MODEL ?: "Android").replace(Regex("[^a-zA-Z0-9 _-]"), "").trim()
        return model.take(20).ifBlank { "MV Phone" }
    }

    private fun detectLocalIpv4(): String {
        return try {
            val ifaces = NetworkInterface.getNetworkInterfaces()
            var fallback = "127.0.0.1"
            while (ifaces.hasMoreElements()) {
                val iface = ifaces.nextElement()
                if (!iface.isUp || iface.isLoopback) continue
                val addrs = iface.inetAddresses
                while (addrs.hasMoreElements()) {
                    val addr = addrs.nextElement()
                    if (addr is Inet4Address && !addr.isLoopbackAddress) {
                        val ip = addr.hostAddress ?: continue
                        if (ip.startsWith("192.168.") || ip.startsWith("10.") || ip.startsWith("172.")) {
                            return ip
                        }
                        fallback = ip
                    }
                }
            }
            fallback
        } catch (_: Exception) {
            "127.0.0.1"
        }
    }
}
