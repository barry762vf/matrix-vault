package com.mv.vault.sync

import android.content.Context
import android.net.wifi.WifiManager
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
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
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
import java.net.URLDecoder
import java.net.URLEncoder
import java.security.KeyPair
import java.time.Instant
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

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
    var ip: String,
    var port: Int
)

data class MobileChatSessionSnapshot(
    val chatId: String,
    val status: String, // "pending-outgoing" | "pending-incoming" | "active"
    val peer: MobileChatPeerInfo,
    val safetyCode: String,
    val identiconHex: String,
    val defaultTtlSec: Int,
    val unreadCount: Int,
    val messages: List<MobileChatUiMessage>
)

data class MobileChatNotice(val id: Int, val text: String)

data class MobileChatState(
    val active: Boolean = false,
    val radarVisible: Boolean = true,
    val localIp: String = "127.0.0.1",
    val port: Int = 0,
    val connectCode: String = "",
    val totalUnread: Int = 0,
    val lastNotice: MobileChatNotice? = null,
    val profile: MobileChatProfile = MobileChatProfile("", "Operator", "@operator"),
    val nearbyPeers: List<MobileNearbyPeer> = emptyList(),
    val sessions: List<MobileChatSessionSnapshot> = emptyList()
)

private data class MobileOutboxFrame(
    val id: String,
    val endpoint: String,
    val body: JSONObject,
    val createdAtMs: Long
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("id", id)
        put("endpoint", endpoint)
        put("body", body)
        put("createdAtMs", createdAtMs)
    }
}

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
    @Volatile var unreadCount: Int = 0,
    val sendMutex: Mutex = Mutex(),
    val recvMutex: Mutex = Mutex(),
    val messages: MutableList<MobileChatUiMessage> = mutableListOf(),
    val pendingVaultShares: ConcurrentHashMap<String, JSONObject> = ConcurrentHashMap()
)

/**
 * Hardened, Battery-Safe, 100% Offline Local-Range Secret Chat Engine (`MV-CHAT-1`) for Android:
 * - Acquires WifiManager.MulticastLock ONLY while active so Android Wi-Fi receives PC/Phone UDP beacons.
 * - Broadcasts to every active IPv4 interface's directed subnet broadcast + 255.255.255.255.
 * - Non-destructive forward-secret ratchet + per-session Mutex (zero corruption on retries/double-taps).
 * - Reverse Outbox Pull Queue (`GET /mv-chat/pull`) so strict Windows Firewall / Kaspersky NEVER blocks replies.
 * - Zero background battery drain when no chat is active or when vault locks.
 */
class MvChatEngine(
    private val context: Context,
    private val repo: VaultRepository
) {
    private val prefs = context.getSharedPreferences("mv_chat_profile", Context.MODE_PRIVATE)
    private val startMutex = Mutex()
    private var scope: CoroutineScope? = null
    private var serverSocket: ServerSocket? = null
    private var udpSocket: DatagramSocket? = null
    private var multicastLock: WifiManager.MulticastLock? = null
    private var acceptJob: Job? = null
    private var udpRecvJob: Job? = null
    private var beaconJob: Job? = null
    private var pullJob: Job? = null

    @Volatile private var active = false
    @Volatile private var radarVisible = true
    @Volatile private var localPort = 0

    private val noticeCounter = AtomicInteger(0)
    @Volatile private var lastNotice: MobileChatNotice? = null

    private val nearbyPeers = ConcurrentHashMap<String, MobileNearbyPeer>()
    private val sessions = ConcurrentHashMap<String, InternalMobileChatSession>()
    private val outboxByPeer = ConcurrentHashMap<String, MutableList<MobileOutboxFrame>>()

    private val _state = MutableStateFlow(MobileChatState(profile = ensureProfile()))
    val state: StateFlow<MobileChatState> = _state.asStateFlow()

    private fun pushNotice(text: String) {
        lastNotice = MobileChatNotice(noticeCounter.incrementAndGet(), text)
    }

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

    /** Pause radar broadcasts when leaving Chat tab; stop completely if zero chats are open. */
    fun setRadarVisible(visible: Boolean) {
        radarVisible = visible
        if (!visible && sessions.isEmpty()) {
            stop()
            return
        }
        if (visible && active) {
            scope?.launch(Dispatchers.IO) { sendBeaconOnce() }
        }
        emitState()
    }

    fun markChatRead(chatId: String) {
        val sess = sessions[chatId] ?: return
        if (sess.unreadCount > 0) {
            sess.unreadCount = 0
            emitState()
        }
    }

    fun start() {
        radarVisible = true
        if (active && localPort > 0) {
            scope?.launch(Dispatchers.IO) { sendBeaconOnce() }
            emitState()
            return
        }
        val sc = scope ?: CoroutineScope(SupervisorJob() + Dispatchers.IO).also { scope = it }
        sc.launch { ensureStarted() }
    }

    /** Guarantees ServerSocket is bound & localPort > 0 before sending any invite! */
    suspend fun ensureStarted() = withContext(Dispatchers.IO) {
        startMutex.withLock {
            radarVisible = true
            if (active && serverSocket != null && localPort > 0) {
                emitState()
                return@withLock
            }
            ensureProfile()
            val sc = scope ?: CoroutineScope(SupervisorJob() + Dispatchers.IO).also { scope = it }
            try {
                acquireMulticastLock()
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

                pullJob = sc.launch {
                    while (isActive && active) {
                        pullFromReachablePeers()
                        delay(1200L)
                    }
                }
            } catch (_: Exception) {
                stop()
            }
        }
    }

    private fun acquireMulticastLock() {
        try {
            if (multicastLock?.isHeld == true) return
            val wm = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager ?: return
            val lock = wm.createMulticastLock("mv_chat_radar").apply {
                setReferenceCounted(false)
                acquire()
            }
            multicastLock = lock
        } catch (_: Exception) {
            // Optional on devices without Wi-Fi multicast lock
        }
    }

    private fun releaseMulticastLock() {
        try {
            if (multicastLock?.isHeld == true) multicastLock?.release()
        } catch (_: Exception) {
            // Ignore
        }
        multicastLock = null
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
                        val prev = nearbyPeers.put(id, peer)
                        for (s in sessions.values) {
                            if (s.peer.profileId == id) {
                                s.peer.ip = ip
                                s.peer.port = port
                            }
                        }
                        if (prev == null || prev.ip != ip || prev.port != port || prev.displayName != peer.displayName) {
                            emitState()
                        }
                    } catch (_: Exception) {
                        // Timeout or malformed packet
                    }
                }
            }

            beaconJob = sc.launch {
                while (isActive && active) {
                    if (radarVisible) sendBeaconOnce()
                    pruneExpired()
                    delay(3000L)
                }
            }
        } catch (_: Exception) {
            // Manual IP / QR connect still works even if UDP is restricted
        }
    }

    private fun computeBroadcastAddresses(): List<InetAddress> {
        val result = LinkedHashSet<InetAddress>()
        try {
            val ifaces = NetworkInterface.getNetworkInterfaces()
            while (ifaces.hasMoreElements()) {
                val iface = ifaces.nextElement()
                if (!iface.isUp || iface.isLoopback) continue
                for (ia in iface.interfaceAddresses) {
                    val bcast = ia.broadcast
                    if (bcast is Inet4Address) result.add(bcast)
                }
            }
        } catch (_: Exception) {
            // Fallback below
        }
        try {
            result.add(InetAddress.getByName("255.255.255.255"))
        } catch (_: Exception) {}
        return result.toList()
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
            for (addr in computeBroadcastAddresses()) {
                try {
                    sock.send(DatagramPacket(bytes, bytes.size, addr, MV_CHAT_DISCOVERY_PORT))
                } catch (_: Exception) {
                    // Ignore isolated interfaces
                }
            }
        } catch (_: Exception) {
            // Ignore
        }
    }

    private fun enqueueOutbox(peerProfileId: String, endpoint: String, body: JSONObject) {
        val list = outboxByPeer.getOrPut(peerProfileId) { mutableListOf() }
        synchronized(list) {
            list.add(MobileOutboxFrame(MvChatCrypto.randomHex(6), endpoint, body, System.currentTimeMillis()))
            if (list.size > 64) list.removeAt(0)
        }
    }

    private fun drainOutbox(forProfileId: String): JSONArray {
        val arr = JSONArray()
        if (forProfileId.isBlank()) return arr
        val list = outboxByPeer.remove(forProfileId) ?: return arr
        synchronized(list) {
            for (f in list) arr.put(f.toJson())
        }
        return arr
    }

    private suspend fun pullFromReachablePeers() {
        if (!active) return
        val me = ensureProfile()
        val targets = LinkedHashMap<String, Pair<String, Int>>()
        for (s in sessions.values) {
            if (s.peer.ip.isNotBlank() && s.peer.port > 0) {
                targets[s.peer.profileId] = s.peer.ip to s.peer.port
            }
        }
        if (radarVisible) {
            for (p in nearbyPeers.values) {
                if (p.ip.isNotBlank() && p.port > 0 && !targets.containsKey(p.profileId)) {
                    targets[p.profileId] = p.ip to p.port
                }
            }
        }
        if (targets.isEmpty()) return

        val encodedId = URLEncoder.encode(me.profileId, "UTF-8")
        for ((_, addr) in targets) {
            val (ip, port) = addr
            try {
                val conn = (URL("http://$ip:$port/mv-chat/pull?forProfileId=$encodedId").openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 1500
                    readTimeout = 1800
                }
                try {
                    if (conn.responseCode !in 200..299) continue
                    val body = conn.inputStream.bufferedReader().readText()
                    val data = JSONObject(body)
                    if (!data.optBoolean("ok", false)) continue
                    val frames = data.optJSONArray("frames") ?: continue
                    for (i in 0 until frames.length()) {
                        val frame = frames.getJSONObject(i)
                        val ep = frame.optString("endpoint")
                        val payload = frame.optJSONObject("body") ?: continue
                        when (ep) {
                            "/mv-chat/invite" -> handleIncomingInvite(payload, ip)
                            "/mv-chat/accept" -> handleIncomingAccept(payload)
                            "/mv-chat/decline" -> handleIncomingDecline(payload)
                            "/mv-chat/msg" -> handleIncomingPacket(payload)
                        }
                    }
                } finally {
                    conn.disconnect()
                }
            } catch (_: Exception) {
                // Peer temporarily unreachable or firewalled
            }
        }
    }

    private fun pruneExpired() {
        val now = System.currentTimeMillis()
        var changed = false
        for ((id, peer) in nearbyPeers) {
            if (now - peer.lastSeenMs > 18_000L) {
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
        for ((pid, list) in outboxByPeer) {
            synchronized(list) {
                list.removeAll { now - it.createdAtMs > 90_000L }
                if (list.isEmpty()) outboxByPeer.remove(pid)
            }
        }
        if (changed) emitState()
    }

    /** Accepts either `ip:port` or `MVCHAT:ip:port` (from QR code) */
    suspend fun discoverManualIp(ipOrCode: String, portArg: Int = 0): MobileNearbyPeer = withContext(Dispatchers.IO) {
        ensureStarted()
        var cleanIp = ipOrCode.trim()
        var port = portArg
        if (cleanIp.uppercase().startsWith("MVCHAT:")) {
            val parts = cleanIp.substring(7).split(":")
            cleanIp = parts.getOrNull(0)?.trim() ?: ""
            port = parts.getOrNull(1)?.trim()?.toIntOrNull() ?: 0
        } else if (cleanIp.contains(":") && port <= 0) {
            val parts = cleanIp.split(":")
            cleanIp = parts.getOrNull(0)?.trim() ?: ""
            port = parts.getOrNull(1)?.trim()?.toIntOrNull() ?: 0
        }
        if (cleanIp.isBlank() || port <= 0) {
            throw IllegalArgumentException("Use IP:Port format (example 192.168.1.24:51234)")
        }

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
        ensureStarted()
        val peer = nearbyPeers[peerId] ?: throw IllegalStateException("Person is no longer in local range")
        sessions.values.firstOrNull { it.peer.profileId == peerId }?.let {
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
        deliverToPeer(sess.peer, "/mv-chat/invite", reqBody, timeoutMs = 4500)
        emitState()
        chatId
    }

    suspend fun acceptIncomingChat(chatId: String): String = withContext(Dispatchers.IO) {
        ensureStarted()
        val sess = sessions[chatId] ?: throw IllegalStateException("Invite not found")
        val peerPub = sess.peerPubSpkiBase64 ?: throw IllegalStateException("Missing peer key")
        val me = ensureProfile()
        val kp = MvChatCrypto.generateEcdhKeyPair()
        val rootKey = MvChatCrypto.deriveRootKey(kp.private, peerPub, sess.saltBase64, sess.chatId)
        val authTag = MvChatCrypto.computeAuthTag(rootKey, sess.chatId, "accept")
        val fp = MvChatCrypto.computeSafetyFingerprint(rootKey, sess.chatId)

        val acceptBody = JSONObject().apply {
            put("chatId", sess.chatId)
            put("responderPubSpkiBase64", MvChatCrypto.publicKeySpkiBase64(kp))
            put("authTagBase64", authTag)
        }
        // Push directly; if Windows Firewall blocks inbound on PC, auto-queues in reverse outbox so PC pulls it!
        deliverToPeer(sess.peer, "/mv-chat/accept", acceptBody, timeoutMs = 3500)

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
        val sess = sessions.remove(chatId) ?: return
        val peer = sess.peer
        scope?.launch(Dispatchers.IO) {
            deliverToPeer(peer, "/mv-chat/decline", JSONObject().put("chatId", chatId), timeoutMs = 2500)
        }
        wipeSession(sess)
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
        sess.sendMutex.withLock {
            val chain = sess.sendChainKey ?: throw IllegalStateException("Secret Chat is not active")
            val me = ensureProfile()
            val effectiveTtl = ttlSec ?: sess.defaultTtlSec
            val msgId = MvChatCrypto.randomHex(6)
            val sentAt = Instant.now().toString()
            val seq = sess.sendSeq
            // Non-destructive ratchet step: old key zeroed ONLY after commit!
            val step = MvChatCrypto.deriveRatchetStep(chain, seq)

            val payload = JSONObject().apply {
                put("msgId", msgId)
                put("kind", "text")
                put("text", clean)
                put("ttlSec", effectiveTtl)
                put("sentAt", sentAt)
            }
            val packet = MvChatCrypto.encryptPacket(step.msgKey, sess.chatId, me.profileId, seq, payload)
            deliverToPeer(sess.peer, "/mv-chat/msg", packet, timeoutMs = 4500)

            chain.fill(0)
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
    }

    suspend fun sendVaultItems(chatId: String, items: List<MvItem>) = withContext(Dispatchers.IO) {
        if (items.isEmpty()) return@withContext
        val sess = sessions[chatId] ?: throw IllegalStateException("Chat not found")
        sess.sendMutex.withLock {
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
            val step = MvChatCrypto.deriveRatchetStep(chain, seq)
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
            deliverToPeer(sess.peer, "/mv-chat/msg", packet, timeoutMs = 30_000)

            chain.fill(0)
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
                folderId = null, // Ensure immediately visible in Vault root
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
                val step = MvChatCrypto.deriveRatchetStep(chain, sess.sendSeq)
                val payload = JSONObject().apply {
                    put("msgId", MvChatCrypto.randomHex(6))
                    put("kind", "burn-all")
                    put("sentAt", Instant.now().toString())
                }
                val packet = MvChatCrypto.encryptPacket(step.msgKey, sess.chatId, me.profileId, sess.sendSeq, payload)
                step.nextChainKey.fill(0)
                deliverToPeer(sess.peer, "/mv-chat/msg", packet, timeoutMs = 2500)
            } catch (_: Exception) {
                // Always burn local copy
            }
        } else if (sess.status == "pending-outgoing") {
            deliverToPeer(sess.peer, "/mv-chat/decline", JSONObject().put("chatId", chatId), timeoutMs = 2000)
        }
        wipeSession(sess)
        emitState()
    }

    private fun deliverToPeer(
        peer: MobileChatPeerInfo,
        endpoint: String,
        body: JSONObject,
        timeoutMs: Int
    ) {
        val directOk = if (peer.ip.isNotBlank() && peer.port > 0) {
            postJson("http://${peer.ip}:${peer.port}$endpoint", body, timeoutMs)
        } else false
        if (!directOk) {
            enqueueOutbox(peer.profileId, endpoint, body)
        }
    }

    private fun handleIncomingInvite(body: JSONObject, remoteIp: String): Pair<Int, JSONObject> {
        val chatId = body.optString("chatId")
        val salt = body.optString("saltBase64")
        val pub = body.optString("senderPubSpkiBase64")
        val pObj = body.optJSONObject("senderProfile")
        if (chatId.isBlank() || salt.isBlank() || pub.isBlank() || pObj == null) {
            return 400 to JSONObject().put("ok", false)
        }
        if (sessions.containsKey(chatId)) {
            return 200 to JSONObject().put("ok", true)
        }
        val pid = pObj.getString("profileId")
        val known = nearbyPeers[pid]
        val resolvedPort = body.optInt("senderPort", 0).let { if (it > 0) it else (known?.port ?: 0) }
        val peer = MobileChatPeerInfo(
            profileId = pid,
            displayName = pObj.optString("displayName", "Nearby User").take(32),
            handle = pObj.optString("handle", "@user").take(24),
            avatarColor = pObj.optString("avatarColor", "#10e87a"),
            deviceType = if (body.optString("senderDeviceType") == "android") "android" else "pc",
            ip = remoteIp.ifBlank { known?.ip ?: "127.0.0.1" },
            port = resolvedPort
        )
        sessions[chatId] = InternalMobileChatSession(
            chatId = chatId,
            status = "pending-incoming",
            peer = peer,
            saltBase64 = salt,
            peerPubSpkiBase64 = pub
        )
        pushNotice("${peer.displayName} invited you to Secret Chat")
        emitState()
        return 200 to JSONObject().put("ok", true)
    }

    private fun handleIncomingAccept(body: JSONObject): Pair<Int, JSONObject> {
        val chatId = body.optString("chatId")
        val responderPub = body.optString("responderPubSpkiBase64")
        val authTag = body.optString("authTagBase64")
        val sess = sessions[chatId] ?: return 404 to JSONObject().put("ok", false)
        if (sess.status == "active") return 200 to JSONObject().put("ok", true)
        val kp = sess.myKeyPair
        if (kp == null || responderPub.isBlank()) return 400 to JSONObject().put("ok", false)
        val me = ensureProfile()
        val rootKey = MvChatCrypto.deriveRootKey(kp.private, responderPub, sess.saltBase64, sess.chatId)
        if (!MvChatCrypto.verifyAuthTag(rootKey, sess.chatId, "accept", authTag)) {
            rootKey.fill(0)
            return 403 to JSONObject().put("ok", false)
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
        pushNotice("${sess.peer.displayName} accepted Secret Chat (${fp.safetyCode})")
        emitState()
        return 200 to JSONObject().put("ok", true)
    }

    private fun handleIncomingDecline(body: JSONObject) {
        val chatId = body.optString("chatId")
        val sess = sessions.remove(chatId) ?: return
        val name = sess.peer.displayName
        wipeSession(sess)
        pushNotice("$name declined Secret Chat")
        emitState()
    }

    private suspend fun handleIncomingPacket(packet: JSONObject): Pair<Int, JSONObject> {
        val chatId = packet.optString("chatId")
        val sess = sessions[chatId] ?: return 403 to JSONObject().put("ok", false)
        return sess.recvMutex.withLock {
            val recvKey = sess.recvChainKey
            if (sess.status != "active" || recvKey == null) {
                return@withLock 403 to JSONObject().put("ok", false)
            }
            val senderId = packet.optString("senderId")
            val seq = packet.optInt("seq", -1)
            if (senderId != sess.peer.profileId || seq != sess.recvSeq) {
                return@withLock 409 to JSONObject().put("ok", false)
            }
            // Non-destructive ratchet step: ONLY zero old key AFTER AES-GCM authenticates!
            val step = MvChatCrypto.deriveRatchetStep(recvKey, seq)
            val plain = try {
                MvChatCrypto.decryptPacket(step.msgKey, packet)
            } catch (_: Exception) {
                step.nextChainKey.fill(0)
                return@withLock 403 to JSONObject().put("ok", false)
            }
            recvKey.fill(0)
            sess.recvChainKey = step.nextChainKey
            sess.recvSeq += 1

            val kind = plain.optString("kind", "text")
            if (kind == "burn-all") {
                val peerName = sess.peer.displayName
                sessions.remove(sess.chatId)
                wipeSession(sess)
                pushNotice("$peerName burned the Secret Chat")
                emitState()
                return@withLock 200 to JSONObject().put("ok", true).put("burned", true)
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
            if (!radarVisible) {
                sess.unreadCount += 1
            }
            emitState()
            200 to JSONObject().put("ok", true)
        }
    }

    private suspend fun handlePeerHttp(socket: Socket) {
        socket.use { sock ->
            try {
                sock.soTimeout = 15_000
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
                val rawTarget = reqLine[1]
                val path = rawTarget.substringBefore("?")
                val query = rawTarget.substringAfter("?", "")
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

                if (method == "GET" && path == "/mv-chat/pull") {
                    val forId = query.split("&")
                        .firstOrNull { it.startsWith("forProfileId=") }
                        ?.substringAfter("=")
                        ?.let { URLDecoder.decode(it, "UTF-8") } ?: ""
                    val frames = drainOutbox(forId)
                    writeHttpJson(out, 200, JSONObject().put("ok", true).put("frames", frames))
                    return
                }

                if (method == "POST" && path == "/mv-chat/invite") {
                    val (code, payload) = handleIncomingInvite(JSONObject(String(bodyBytes, Charsets.UTF_8)), remoteIp)
                    writeHttpJson(out, code, payload)
                    return
                }

                if (method == "POST" && path == "/mv-chat/accept") {
                    val (code, payload) = handleIncomingAccept(JSONObject(String(bodyBytes, Charsets.UTF_8)))
                    writeHttpJson(out, code, payload)
                    return
                }

                if (method == "POST" && path == "/mv-chat/decline") {
                    handleIncomingDecline(JSONObject(String(bodyBytes, Charsets.UTF_8)))
                    writeHttpJson(out, 200, JSONObject().put("ok", true))
                    return
                }

                if (method == "POST" && path == "/mv-chat/msg") {
                    val (code, payload) = handleIncomingPacket(JSONObject(String(bodyBytes, Charsets.UTF_8)))
                    writeHttpJson(out, code, payload)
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
        radarVisible = false
        acceptJob?.cancel()
        udpRecvJob?.cancel()
        beaconJob?.cancel()
        pullJob?.cancel()
        acceptJob = null
        udpRecvJob = null
        beaconJob = null
        pullJob = null
        releaseMulticastLock()
        try { serverSocket?.close() } catch (_: Exception) {}
        try { udpSocket?.close() } catch (_: Exception) {}
        serverSocket = null
        udpSocket = null
        localPort = 0
        for (sess in sessions.values) wipeSession(sess)
        sessions.clear()
        nearbyPeers.clear()
        outboxByPeer.clear()
        scope = null
        emitState()
    }

    private fun emitState() {
        val now = System.currentTimeMillis()
        var totalUnread = 0
        val sessionList = sessions.values.map { s ->
            totalUnread += s.unreadCount + if (s.status == "pending-incoming") 1 else 0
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
                unreadCount = s.unreadCount,
                messages = msgs
            )
        }
        val ip = detectLocalIpv4()
        val code = if (active && localPort > 0) "MVCHAT:$ip:$localPort" else ""
        _state.value = MobileChatState(
            active = active,
            radarVisible = radarVisible,
            localIp = ip,
            port = localPort,
            connectCode = code,
            totalUnread = totalUnread,
            lastNotice = lastNotice,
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
            var wifiBest: String? = null
            var lanFallback: String? = null
            var anyFallback = "127.0.0.1"
            while (ifaces.hasMoreElements()) {
                val iface = ifaces.nextElement()
                if (!iface.isUp || iface.isLoopback) continue
                val n = iface.name.lowercase()
                if (n.contains("tun") || n.contains("rmnet") || n.contains("ccmni") || n.contains("dummy")) continue
                val addrs = iface.inetAddresses
                while (addrs.hasMoreElements()) {
                    val addr = addrs.nextElement()
                    if (addr is Inet4Address && !addr.isLoopbackAddress) {
                        val ip = addr.hostAddress ?: continue
                        if ((n.startsWith("wlan") || n.startsWith("ap") || n.startsWith("swlan")) &&
                            (ip.startsWith("192.168.") || ip.startsWith("10.") || ip.startsWith("172."))
                        ) {
                            wifiBest = ip
                        } else if (ip.startsWith("192.168.") || ip.startsWith("10.") || ip.startsWith("172.")) {
                            if (lanFallback == null) lanFallback = ip
                        } else {
                            anyFallback = ip
                        }
                    }
                }
            }
            wifiBest ?: lanFallback ?: anyFallback
        } catch (_: Exception) {
            "127.0.0.1"
        }
    }
}
