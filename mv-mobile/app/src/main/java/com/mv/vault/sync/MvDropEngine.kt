package com.mv.vault.sync

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothServerSocket
import android.bluetooth.BluetoothSocket
import android.os.Build
import com.mv.vault.crypto.MvDropCrypto
import com.mv.vault.crypto.MvVaultCrypto
import com.mv.vault.data.MvFolder
import com.mv.vault.data.MvItem
import com.mv.vault.data.MvManifest
import com.mv.vault.data.VaultRepository
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.InetAddress
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.SocketTimeoutException
import java.net.URL
import java.security.KeyPair
import java.time.Instant
import java.util.Timer
import java.util.TimerTask
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

data class MobileDropSession(
    val sessionId: String,
    val pairingCode: String,
    val localIp: String,
    val port: Int,
    val bluetoothActive: Boolean,
    val relayActive: Boolean = false,
    val relayChannelId: String? = null,
    val qrPayload: String = "",
    val syncToken: String = "",
    val syncDirection: String = "both",
    val askBeforeReceiving: Boolean = false
)

data class TransferProgressState(
    val phase: String, // "idle" | "connecting" | "handshaking" | "sending" | "receiving" | "done" | "error"
    val peerName: String = "",
    val sentCount: Int = 0,
    val receivedCount: Int = 0,
    val detail: String = ""
)

data class PendingMobileDrop(
    val senderDeviceName: String,
    val safetyCode: String,
    val folders: List<MvFolder>,
    val items: List<MvItem>,
    val blobsBase64: Map<String, String>,
    val trustedGrant: TrustedPeer? = null
)

data class ParsedQrDrop(
    val ips: List<String>,
    val port: Int,
    val sessionId: String,
    val deviceName: String,
    val embeddedCode: String?,
    val btMac: String? = null,
    val btChannel: Int? = null,
    val relayChannelId: String? = null,
    val relayUrl: String? = null
)

data class DiscoveredPc(
    val deviceName: String,
    val ips: List<String>,
    val port: Int,
    val btMac: String?,
    val btChannel: Int?,
    val sessionId: String
)

data class BidirectionalSyncResult(
    val peerDeviceName: String,
    val connectedVia: String,
    val safetyCode: String,
    val sentCount: Int,
    val receivedDrop: PendingMobileDrop
)

/**
 * Multi-Transport Zero-Knowledge MV Drop QuickShare Engine for Android (v1.3.1):
 * 1. USB Cable Direct (`127.0.0.1:45821`) & Instant First-Responder Wi-Fi / Hotspot LAN Probe (1.3s)
 * 2. Zero-Knowledge Encrypted Blind Relay (`MV-RELAY-1` over HTTPS 443 — bypasses Kaspersky / Firewalls / AP Isolation / 4G!)
 * 3. Native Bluetooth RFCOMM QuickShare (SDP + Direct Channel Fallback)
 * 4. Air-Gapped Encrypted `.mvdrop` Transfer Files (PBKDF2 + AES-256-GCM)
 */
class MvDropEngine(private val repo: VaultRepository) {
    companion object {
        const val DEFAULT_PORT = 45821
        const val DISCOVERY_PORT = 45822
        const val DEFAULT_RELAY_URL = "https://ppng.io"
        val MV_BLUETOOTH_UUID: UUID = UUID.fromString("a7d93e10-4b2f-4e9c-9a18-0d6c2f7b1101")

        fun parseQrPayload(raw: String): ParsedQrDrop? {
            return try {
                val decoded = MvDropCrypto.decodeSyncToken(raw.trim())
                val obj = JSONObject(decoded)
                val port = obj.optInt("p", DEFAULT_PORT).let { if (it > 0) it else DEFAULT_PORT }
                val list = mutableListOf<String>()
                val h = obj.optString("h")
                if (h.isNotBlank()) list.add(h)
                val ipsArr = obj.optJSONArray("ips")
                if (ipsArr != null) {
                    for (i in 0 until ipsArr.length()) {
                        val ip = ipsArr.optString(i)
                        if (ip.isNotBlank() && ip !in list) list.add(ip)
                    }
                }
                val btMac = obj.optString("bt").ifBlank { null }
                val btChannel = obj.optInt("btCh", 0).takeIf { it > 0 }
                val relayChannelId = obj.optString("r").ifBlank { null }
                val relayUrl = obj.optString("ru").ifBlank { null }
                if (list.isEmpty() && btMac == null && relayChannelId == null) return null
                ParsedQrDrop(
                    ips = list,
                    port = port,
                    sessionId = obj.optString("s"),
                    deviceName = obj.optString("d", "MV PC"),
                    embeddedCode = obj.optString("c").ifBlank { null },
                    btMac = btMac,
                    btChannel = btChannel,
                    relayChannelId = relayChannelId,
                    relayUrl = relayUrl
                )
            } catch (_: Exception) {
                null
            }
        }
    }

    private var serverSocket: ServerSocket? = null
    private var btServerSocket: BluetoothServerSocket? = null
    private val running = AtomicBoolean(false)
    private var expiryTimer: Timer? = null
    private val failedPairAttempts = AtomicInteger(0)

    private var sessionId = ""
    private var pairingCode = ""
    private var sessionSaltBase64 = ""
    private var keyPair: KeyPair? = null
    private var sessionKey: ByteArray? = null
    private var hostRelayChannelId: String? = null
    private var hostSyncDirection: String = "both"
    private var hostAskBeforeReceiving: Boolean = false
    private var hostPeerDirection: String = "both"
    private var hostPeerInventory: Map<String, String> = emptyMap()
    private var hostPairedPeerName: String = "MV Device"
    private var hostPairedSafetyCode: String = "000-000"
    private var activeRelayConn: HttpURLConnection? = null

    fun getLocalIp(): String {
        return try {
            val ifaces = NetworkInterface.getNetworkInterfaces()
            for (ni in ifaces) {
                if (!ni.isUp || ni.isLoopback) continue
                for (addr in ni.inetAddresses) {
                    if (addr is Inet4Address && !addr.isLoopbackAddress) {
                        val ip = addr.hostAddress ?: continue
                        if (!ip.startsWith("169.254.")) return ip
                    }
                }
            }
            "127.0.0.1"
        } catch (_: Exception) {
            "127.0.0.1"
        }
    }

    @SuppressLint("MissingPermission")
    fun listPairedBluetoothDevices(): List<BluetoothDevice> {
        return try {
            @Suppress("DEPRECATION")
            val adapter = BluetoothAdapter.getDefaultAdapter() ?: return emptyList()
            if (!adapter.isEnabled) return emptyList()
            adapter.bondedDevices?.toList() ?: emptyList()
        } catch (_: Exception) {
            emptyList()
        }
    }

    /** Zero-knowledge UDP LAN Nearby PC Discovery on port 45822 (never exposes pairing code). */
    suspend fun discoverNearbyPcsOnLan(): List<DiscoveredPc> = withContext(Dispatchers.IO) {
        val found = LinkedHashMap<String, DiscoveredPc>()
        val probeBytes = "MV-DISCOVER-V1".toByteArray(Charsets.UTF_8)
        val targets = mutableSetOf("255.255.255.255")
        try {
            val ifaces = NetworkInterface.getNetworkInterfaces()
            for (ni in ifaces) {
                if (!ni.isUp || ni.isLoopback) continue
                for (ia in ni.interfaceAddresses) {
                    val bcast = ia.broadcast
                    if (bcast is Inet4Address) {
                        targets.add(bcast.hostAddress ?: continue)
                    }
                }
            }
        } catch (_: Exception) {}

        var sock: DatagramSocket? = null
        try {
            sock = DatagramSocket().apply {
                broadcast = true
                soTimeout = 350
            }
            for (t in targets) {
                try {
                    val addr = InetAddress.getByName(t)
                    sock.send(DatagramPacket(probeBytes, probeBytes.size, addr, DISCOVERY_PORT))
                } catch (_: Exception) {}
            }

            val deadline = System.currentTimeMillis() + 1400L
            val buf = ByteArray(4096)
            while (System.currentTimeMillis() < deadline) {
                try {
                    val pkt = DatagramPacket(buf, buf.size)
                    sock.receive(pkt)
                    val txt = String(pkt.data, 0, pkt.length, Charsets.UTF_8)
                    val parsed = parseQrPayload(txt) ?: continue
                    val senderIp = pkt.address?.hostAddress
                    val mergedIps = if (!senderIp.isNullOrBlank() && senderIp !in parsed.ips) {
                        listOf(senderIp) + parsed.ips
                    } else parsed.ips
                    val sid = parsed.sessionId.ifBlank { "${parsed.deviceName}:${parsed.port}" }
                    found[sid] = DiscoveredPc(
                        deviceName = parsed.deviceName,
                        ips = mergedIps,
                        port = parsed.port,
                        btMac = parsed.btMac,
                        btChannel = parsed.btChannel,
                        sessionId = sid
                    )
                } catch (_: SocketTimeoutException) {
                    // Keep polling until deadline
                } catch (_: Exception) {
                    break
                }
            }
        } catch (_: Exception) {
        } finally {
            try { sock?.close() } catch (_: Exception) {}
        }
        found.values.toList()
    }

    /**
     * Instant First-Responder Parallel Race: returns the VERY FIRST reachable IP (USB `127.0.0.1`
     * or Wi-Fi LAN) immediately without waiting for dead VirtualBox/VMware adapters to time out!
     */
    suspend fun findReachableIpOrNull(candidateIps: List<String>, port: Int): String? =
        withContext(Dispatchers.IO) {
            val allTargets = (listOf("127.0.0.1") + candidateIps).distinct()
            if (allTargets.isEmpty()) return@withContext null

            val winner = CompletableDeferred<String?>()
            coroutineScope {
                val jobs = allTargets.map { ip ->
                    launch {
                        var conn: HttpURLConnection? = null
                        try {
                            conn = (URL("http://$ip:$port/mv-drop/ping").openConnection() as HttpURLConnection).apply {
                                requestMethod = "GET"
                                connectTimeout = 1300
                                readTimeout = 1300
                            }
                            if (conn.responseCode in 200..299) {
                                winner.complete(ip)
                            }
                        } catch (_: Exception) {
                        } finally {
                            try { conn?.disconnect() } catch (_: Exception) {}
                        }
                    }
                }
                val watcher = launch {
                    jobs.forEach { it.join() }
                    winner.complete(null)
                }
                val resolved = winner.await()
                watcher.cancel()
                jobs.forEach { it.cancel() }
                resolved
            }
        }

    private fun buildInventoryArray(manifest: MvManifest): JSONArray {
        return JSONArray().apply {
            for (it in manifest.items) {
                if (it.deletedAt != null) continue
                put(JSONObject().apply {
                    put("id", it.id)
                    put("updatedAt", it.updatedAt)
                })
            }
        }
    }

    private fun buildPhoneBundleJson(
        manifest: MvManifest,
        filterItemIds: Set<String>? = null
    ): JSONObject {
        val activeItems = manifest.items.filter { it.deletedAt == null }
        val itemsToSend = if (filterItemIds != null) {
            activeItems.filter { it.id in filterItemIds }
        } else {
            activeItems
        }
        val blobsObj = JSONObject()
        for (it in itemsToSend) {
            val bid = it.file?.blobId ?: continue
            if (!blobsObj.has(bid) && (it.file.size <= 100L * 1024L * 1024L)) {
                try {
                    val raw = repo.readBlob(bid)
                    blobsObj.put(bid, MvVaultCrypto.b64Encode(raw))
                    raw.fill(0)
                } catch (_: Exception) {}
            }
        }
        return JSONObject().apply {
            put("protocol", "MV-DROP-1")
            put("senderDeviceName", "${Build.MANUFACTURER} ${Build.MODEL}".trim())
            put("sentAt", Instant.now().toString())
            put("folders", JSONArray().apply {
                if (itemsToSend.isNotEmpty()) manifest.folders.forEach { put(it.toJson()) }
            })
            put("items", JSONArray().apply { itemsToSend.forEach { put(it.toJson()) } })
            put("blobs", blobsObj)
        }
    }

    /** Export entire mobile vault as an air-gapped Private-Code-encrypted `.mvdrop` string */
    suspend fun exportOfflineDropFile(code: String, manifest: MvManifest): String =
        withContext(Dispatchers.IO) {
            val bundle = buildPhoneBundleJson(manifest)
            MvDropCrypto.encryptOfflineDropFile(code, bundle.toString())
        }

    /** Decrypt an air-gapped `.mvdrop` file into a mergeable drop */
    suspend fun importOfflineDropFile(code: String, fileJson: String): PendingMobileDrop =
        withContext(Dispatchers.IO) {
            val plain = MvDropCrypto.decryptOfflineDropFile(code, fileJson)
            parseBundleToDrop(JSONObject(plain), "FILE-E2EE")
        }

    /**
     * QuickShare 4-Layer Zero-Knowledge Bidirectional Auto-Sync:
     * 1. Races USB Direct (`127.0.0.1`) + all PC Wi-Fi IPs (1.3s instant first responder, zero internet)
     * 2. If LAN is blocked (Kaspersky / Windows Firewall / AP Isolation / 4G), AUTOMATICALLY switches to
     *    Zero-Knowledge Encrypted Blind Relay (`MV-RELAY-1` over HTTPS 443 — full ECDH + AES-256-GCM E2EE!)
     * 3. If offline / relay unavailable, AUTOMATICALLY falls back to Native Bluetooth RFCOMM (`btMac`, `btChannel`)!
     */
    suspend fun autoSyncWithPc(
        candidateIps: List<String>,
        port: Int,
        code: String,
        manifest: MvManifest,
        btMac: String? = null,
        btChannel: Int? = null,
        relayChannelId: String? = null,
        relayUrl: String? = null,
        direction: String = "both",
        onProgress: (TransferProgressState) -> Unit = {}
    ): BidirectionalSyncResult = withContext(Dispatchers.IO) {
        onProgress(TransferProgressState("connecting", detail = "Finding fastest encrypted path..."))
        // Layer 1: Instant Local USB / Wi-Fi LAN Race (0-1.3s, zero internet)
        val reachableIp = findReachableIpOrNull(candidateIps, port)
        if (reachableIp != null) {
            val base = "http://$reachableIp:$port"
            val label = if (reachableIp == "127.0.0.1") "USB Cable" else "Local Wi-Fi"
            return@withContext runSyncOverTransport(
                code = code,
                manifest = manifest,
                transportLabel = label,
                direction = direction,
                onProgress = onProgress,
                httpCall = { method, path, body ->
                    if (method == "GET") httpGet("$base$path") else httpPost("$base$path", body)
                }
            )
        }

        // Layer 2: Zero-Knowledge Encrypted Blind Relay (HTTPS 443 — works through Kaspersky, Firewalls & 4G/5G!)
        var relayErrMsg: String? = null
        if (!relayChannelId.isNullOrBlank()) {
            try {
                return@withContext autoSyncOverBlindRelay(
                    relayBaseUrl = relayUrl ?: DEFAULT_RELAY_URL,
                    channelId = relayChannelId,
                    code = code,
                    manifest = manifest,
                    direction = direction,
                    onProgress = onProgress
                )
            } catch (relayErr: Exception) {
                val msg = relayErr.message ?: "Relay failed"
                // Never mask a wrong Private Code or cryptographic authentication failure!
                if (
                    msg.contains("Invalid Private", ignoreCase = true) ||
                    msg.contains("Too many failed", ignoreCase = true) ||
                    msg.contains("cryptographic verification", ignoreCase = true)
                ) {
                    throw relayErr
                }
                relayErrMsg = msg
            }
        }

        // Layer 3: Automatic Offline QuickShare Bluetooth RFCOMM Fallback
        if (!btMac.isNullOrBlank()) {
            try {
                return@withContext autoSyncOverBluetoothMac(btMac, code, manifest, btChannel, direction, onProgress)
            } catch (btErr: Exception) {
                val relayNote = if (relayErrMsg != null) " Relay: $relayErrMsg." else ""
                throw IllegalStateException(
                    "Could not reach peer over Wi-Fi,$relayNote or Bluetooth (${btErr.message}). Make sure Sync is open on the other device."
                )
            }
        }

        if (relayErrMsg != null) {
            throw IllegalStateException(
                "Could not connect ($relayErrMsg). Make sure Sync is open on the other device and both devices are online."
            )
        }

        throw IllegalStateException(
            "Could not reach the other device. Make sure Sync is open and scan a fresh QR code."
        )
    }

    suspend fun autoSyncWithTrustedPeer(
        peer: TrustedPeer,
        manifest: MvManifest,
        direction: String = "both",
        onProgress: (TransferProgressState) -> Unit = {}
    ): BidirectionalSyncResult = withContext(Dispatchers.IO) {
        onProgress(TransferProgressState("connecting", peerName = peer.deviceName, detail = "1-Tap re-syncing with ${peer.deviceName}..."))
        val reachableIp = findReachableIpOrNull(peer.lastIps, peer.port)
        if (reachableIp != null) {
            val base = "http://$reachableIp:${peer.port}"
            val label = if (reachableIp == "127.0.0.1") "Trusted USB" else "Trusted Wi-Fi"
            return@withContext runSyncOverTransport(
                code = peer.trustedKeyBase64,
                manifest = manifest,
                transportLabel = label,
                direction = direction,
                trustedPeerId = peer.peerId,
                onProgress = onProgress,
                httpCall = { method, path, body ->
                    if (method == "GET") httpGet("$base$path") else httpPost("$base$path", body)
                }
            )
        }

        val trustedCh = MvDropCrypto.deriveTrustedRelayChannel(peer.trustedKeyBase64)
        autoSyncOverBlindRelay(
            relayBaseUrl = peer.relayUrl.ifBlank { DEFAULT_RELAY_URL },
            channelId = trustedCh,
            code = peer.trustedKeyBase64,
            manifest = manifest,
            direction = direction,
            trustedPeerId = peer.peerId,
            onProgress = onProgress
        )
    }

    /**
     * Zero-Knowledge Encrypted Blind Relay (`MV-RELAY-1`) with Smart Diff & GZIP Compression.
     * Relay never sees Private Pairing Code, ECDH private keys, session keys, or plaintext items.
     */
    suspend fun autoSyncOverBlindRelay(
        relayBaseUrl: String,
        channelId: String,
        code: String,
        manifest: MvManifest,
        direction: String = "both",
        trustedPeerId: String? = null,
        onProgress: (TransferProgressState) -> Unit = {}
    ): BidirectionalSyncResult = withContext(Dispatchers.IO) {
        val cleanBase = relayBaseUrl.trim().trimEnd('/').ifBlank { DEFAULT_RELAY_URL }
        require(
            cleanBase.startsWith("https://") ||
                cleanBase.startsWith("http://127.0.0.1") ||
                cleanBase.startsWith("http://localhost")
        ) { "Encrypted Relay requires HTTPS" }
        require(Regex("^[a-fA-F0-9]{16,64}$").matches(channelId)) { "Invalid relay channel ID" }

        val reqId = MvVaultCrypto.randomBytes(8).joinToString("") { "%02x".format(it) }
        onProgress(TransferProgressState("handshaking", detail = "Securing encrypted tunnel..."))

        // Step 0: Knock on host's blind relay channel
        relayPost("$cleanBase/mv1-$channelId-knock", JSONObject().put("reqId", reqId).toString())

        // Step 1: Receive host ephemeral ECDH hello (public key + salt)
        val hello = JSONObject(relayGet("$cleanBase/mv1-$channelId-s1-hello-$reqId"))
        val sid = hello.getString("sessionId")
        val peerName = hello.optString("deviceName", "MV Device")
        val kp = MvDropCrypto.generateEphemeralKeyPair()
        val key = MvDropCrypto.deriveSessionKey(
            kp.private,
            hello.getString("hostPubSpkiBase64"),
            code,
            hello.getString("sessionSaltBase64")
        )
        try {
            // Step 2: Send Phone ECDH pubkey + Private-Code HMAC proof + tiny inventory & direction!
            val pairReq = JSONObject().apply {
                put("clientPubSpkiBase64", MvDropCrypto.publicKeyToSpkiBase64(kp))
                put("clientProofBase64", MvDropCrypto.computePairProof(key, sid, "client"))
                put("clientDeviceName", "${Build.MANUFACTURER} ${Build.MODEL}".trim())
                put("clientDirection", direction)
                put("clientInventory", buildInventoryArray(manifest))
                if (!trustedPeerId.isNullOrBlank()) put("trustedPeerId", trustedPeerId)
            }.toString()
            relayPost("$cleanBase/mv1-$channelId-s2-pair-$reqId", pairReq)

            // Step 3: Receive host mutual HMAC proof + Smart Diff `needItemIds` BEFORE sending any vault data!
            val pairResp = JSONObject(relayGet("$cleanBase/mv1-$channelId-s3-ack-$reqId"))
            require(pairResp.optBoolean("ok")) { pairResp.optString("error", "Invalid Private Pairing Code") }
            require(MvDropCrypto.verifyPairProof(key, sid, "host", pairResp.getString("hostProofBase64"))) {
                "Device cryptographic verification failed"
            }

            val allowSend = direction != "receive-only" && pairResp.optBoolean("effectiveClientSend", true)
            val allowReceive = direction != "send-only" && pairResp.optBoolean("effectiveClientReceive", true)
            val needArr = pairResp.optJSONArray("needItemIds")
            val needSet: Set<String>? = if (needArr != null) {
                (0 until needArr.length()).map { needArr.getString(it) }.toSet()
            } else null

            // Step 4: Send ONLY missing/newer items (compressed + AES-256-GCM encrypted!)
            val phoneBundle = if (allowSend) {
                buildPhoneBundleJson(manifest, needSet)
            } else {
                buildPhoneBundleJson(manifest, emptySet())
            }
            val sendingCount = phoneBundle.optJSONArray("items")?.length() ?: 0
            onProgress(TransferProgressState("sending", peerName = peerName, sentCount = sendingCount, detail = if (sendingCount > 0) "Sending $sendingCount encrypted item(s)..." else "Checking updates from $peerName..."))

            val reqEnv = MvDropCrypto.encryptEnvelope(
                key,
                sid,
                phoneBundle.toString(),
                enableCompression = MvDropCrypto.shouldCompressBundle(phoneBundle)
            )
            relayPost("$cleanBase/mv1-$channelId-s4-req-$reqId", reqEnv.toString())

            // Step 5: Receive compressed + AES-256-GCM encrypted delta envelope
            onProgress(TransferProgressState("receiving", peerName = peerName, sentCount = sendingCount, detail = "Receiving encrypted updates..."))
            val replyEnv = JSONObject(relayGet("$cleanBase/mv1-$channelId-s5-res-$reqId"))
            val replyPlain = MvDropCrypto.decryptEnvelope(key, replyEnv)
            val safety = MvDropCrypto.computeSafetyCode(key, sid)
            val parsedDrop = parseBundleToDrop(JSONObject(replyPlain), safety)
            val received = if (allowReceive) parsedDrop else parsedDrop.copy(folders = emptyList(), items = emptyList(), blobsBase64 = emptyMap())

            onProgress(TransferProgressState("done", peerName = peerName, sentCount = sendingCount, receivedCount = received.items.size, detail = "Encrypted sync complete"))

            BidirectionalSyncResult(
                peerDeviceName = peerName,
                connectedVia = "Encrypted Relay",
                safetyCode = safety,
                sentCount = sendingCount,
                receivedDrop = received
            )
        } finally {
            key.fill(0)
        }
    }

    @SuppressLint("MissingPermission")
    suspend fun autoSyncOverBluetoothMac(
        btMac: String,
        code: String,
        manifest: MvManifest,
        channelHint: Int? = null,
        direction: String = "both",
        onProgress: (TransferProgressState) -> Unit = {}
    ): BidirectionalSyncResult = withContext(Dispatchers.IO) {
        @Suppress("DEPRECATION")
        val adapter = BluetoothAdapter.getDefaultAdapter()
            ?: throw IllegalStateException("Bluetooth adapter not available on this phone")
        if (!adapter.isEnabled) {
            throw IllegalStateException("Turn ON Bluetooth on your phone first")
        }
        val device = adapter.getRemoteDevice(btMac.uppercase())
        autoSyncOverBluetoothDevice(device, code, manifest, channelHint, direction, onProgress)
    }

    @SuppressLint("MissingPermission")
    private fun tryCreateChannelSocket(device: BluetoothDevice, channel: Int, secure: Boolean): BluetoothSocket? {
        return try {
            val methodName = if (secure) "createRfcommSocket" else "createInsecureRfcommSocket"
            val m = device.javaClass.getMethod(methodName, Int::class.javaPrimitiveType)
            m.invoke(device, channel) as? BluetoothSocket
        } catch (_: Exception) {
            null
        }
    }

    @SuppressLint("MissingPermission")
    private fun openBluetoothRfcommSocket(device: BluetoothDevice, channelHint: Int?): BluetoothSocket {
        val errors = mutableListOf<String>()

        // 1. Standard secure UUID SDP
        try {
            return device.createRfcommSocketToServiceRecord(MV_BLUETOOTH_UUID).also { it.connect() }
        } catch (e: Exception) {
            errors.add("SDP: ${e.message}")
        }

        // 2. Insecure UUID SDP
        try {
            return device.createInsecureRfcommSocketToServiceRecord(MV_BLUETOOTH_UUID).also { it.connect() }
        } catch (e: Exception) {
            errors.add("InsecureSDP: ${e.message}")
        }

        // 3. Direct RFCOMM Channel fallback (bypasses stale Android OEM SDP cache!)
        val channels = buildList {
            if (channelHint != null && channelHint > 0) add(channelHint)
            for (c in listOf(4, 1, 2, 3, 5, 6)) {
                if (c != channelHint) add(c)
            }
        }
        for (ch in channels) {
            for (secure in listOf(true, false)) {
                val cand = tryCreateChannelSocket(device, ch, secure) ?: continue
                try {
                    cand.connect()
                    return cand
                } catch (_: Exception) {
                    try { cand.close() } catch (_: Exception) {}
                }
            }
        }

        throw IllegalStateException(
            "Could not connect Bluetooth RFCOMM to ${device.name ?: device.address}. Ensure PC Bluetooth is ON, MV Drop is started on PC, and devices are paired (${errors.firstOrNull() ?: "no RFCOMM channel"})."
        )
    }

    @SuppressLint("MissingPermission")
    suspend fun autoSyncOverBluetoothDevice(
        device: BluetoothDevice,
        code: String,
        manifest: MvManifest,
        channelHint: Int? = null,
        direction: String = "both",
        onProgress: (TransferProgressState) -> Unit = {}
    ): BidirectionalSyncResult = withContext(Dispatchers.IO) {
        @Suppress("DEPRECATION")
        val adapter = BluetoothAdapter.getDefaultAdapter()
        try { adapter?.cancelDiscovery() } catch (_: Exception) {}

        val sock = openBluetoothRfcommSocket(device, channelHint)
        sock.use { s ->
            val dis = DataInputStream(BufferedInputStream(s.inputStream))
            val dos = DataOutputStream(BufferedOutputStream(s.outputStream))

            fun btRpc(method: String, path: String, body: String): String {
                val mBytes = method.toByteArray(Charsets.UTF_8)
                val pBytes = path.toByteArray(Charsets.UTF_8)
                val bBytes = body.toByteArray(Charsets.UTF_8)
                dos.writeInt(mBytes.size)
                dos.write(mBytes)
                dos.writeInt(pBytes.size)
                dos.write(pBytes)
                dos.writeInt(bBytes.size)
                if (bBytes.isNotEmpty()) dos.write(bBytes)
                dos.flush()

                val status = dis.readInt()
                val respLen = dis.readInt()
                require(respLen in 0..(210 * 1024 * 1024)) { "Invalid Bluetooth frame length" }
                val respBytes = ByteArray(respLen)
                if (respLen > 0) dis.readFully(respBytes)
                val text = String(respBytes, Charsets.UTF_8)
                if (status !in 200..299) {
                    val errMsg = try { JSONObject(text).optString("error", "HTTP $status") } catch (_: Exception) { "HTTP $status" }
                    throw IllegalStateException(errMsg)
                }
                return text
            }

            runSyncOverTransport(
                code = code,
                manifest = manifest,
                transportLabel = "Bluetooth",
                direction = direction,
                onProgress = onProgress,
                httpCall = { method, path, body -> btRpc(method, path, body) }
            )
        }
    }

    private fun runSyncOverTransport(
        code: String,
        manifest: MvManifest,
        transportLabel: String,
        direction: String = "both",
        trustedPeerId: String? = null,
        onProgress: (TransferProgressState) -> Unit = {},
        httpCall: (String, String, String) -> String
    ): BidirectionalSyncResult {
        onProgress(TransferProgressState("handshaking", detail = "Securing encrypted tunnel..."))
        val hello = JSONObject(httpCall("GET", "/mv-drop/hello", ""))
        val sid = hello.getString("sessionId")
        val peerName = hello.optString("deviceName", "MV Device")
        val kp = MvDropCrypto.generateEphemeralKeyPair()
        val key = MvDropCrypto.deriveSessionKey(
            kp.private,
            hello.getString("hostPubSpkiBase64"),
            code,
            hello.getString("sessionSaltBase64")
        )
        try {
            val pairResp = JSONObject(
                httpCall(
                    "POST",
                    "/mv-drop/pair",
                    JSONObject().apply {
                        put("clientPubSpkiBase64", MvDropCrypto.publicKeyToSpkiBase64(kp))
                        put("clientProofBase64", MvDropCrypto.computePairProof(key, sid, "client"))
                        put("clientDeviceName", "${Build.MANUFACTURER} ${Build.MODEL}".trim())
                        put("clientDirection", direction)
                        put("clientInventory", buildInventoryArray(manifest))
                        if (!trustedPeerId.isNullOrBlank()) put("trustedPeerId", trustedPeerId)
                    }.toString()
                )
            )
            require(pairResp.optBoolean("ok")) { pairResp.optString("error", "Invalid Private Code") }
            require(MvDropCrypto.verifyPairProof(key, sid, "host", pairResp.getString("hostProofBase64"))) {
                "Device cryptographic verification failed"
            }

            val allowSend = direction != "receive-only" && pairResp.optBoolean("effectiveClientSend", true)
            val allowReceive = direction != "send-only" && pairResp.optBoolean("effectiveClientReceive", true)
            val needArr = pairResp.optJSONArray("needItemIds")
            val needSet: Set<String>? = if (needArr != null) {
                (0 until needArr.length()).map { needArr.getString(it) }.toSet()
            } else null

            val phoneBundle = if (allowSend) {
                buildPhoneBundleJson(manifest, needSet)
            } else {
                buildPhoneBundleJson(manifest, emptySet())
            }
            val sendingCount = phoneBundle.optJSONArray("items")?.length() ?: 0
            onProgress(TransferProgressState("sending", peerName = peerName, sentCount = sendingCount, detail = if (sendingCount > 0) "Sending $sendingCount encrypted item(s)..." else "Checking updates from $peerName..."))
            val reqEnv = MvDropCrypto.encryptEnvelope(
                key,
                sid,
                phoneBundle.toString(),
                enableCompression = MvDropCrypto.shouldCompressBundle(phoneBundle)
            )

            onProgress(TransferProgressState("receiving", peerName = peerName, sentCount = sendingCount, detail = "Receiving encrypted updates..."))
            val replyEnv = JSONObject(httpCall("POST", "/mv-drop/sync", reqEnv.toString()))
            val replyPlain = MvDropCrypto.decryptEnvelope(key, replyEnv)
            val safety = MvDropCrypto.computeSafetyCode(key, sid)
            val parsedDrop = parseBundleToDrop(JSONObject(replyPlain), safety)
            val received = if (allowReceive) parsedDrop else parsedDrop.copy(folders = emptyList(), items = emptyList(), blobsBase64 = emptyMap())

            onProgress(TransferProgressState("done", peerName = peerName, sentCount = sendingCount, receivedCount = received.items.size, detail = "Encrypted sync complete"))

            return BidirectionalSyncResult(
                peerDeviceName = peerName,
                connectedVia = transportLabel,
                safetyCode = safety,
                sentCount = sendingCount,
                receivedDrop = received
            )
        } finally {
            key.fill(0)
        }
    }

    /**
     * Full Phone Host Mode (Phone <-> Phone AND Phone <-> PC!):
     * Hosts Local Wi-Fi + Zero-Knowledge Encrypted Blind Relay (`MV-RELAY-1`) + scannable Matrix QR + Sync Token.
     */
    @SuppressLint("MissingPermission")
    fun startHostSession(
        enableBluetooth: Boolean,
        enableRelay: Boolean = true,
        syncDirection: String = "both",
        askBeforeReceiving: Boolean = false,
        manifestProvider: () -> MvManifest? = { null },
        onPaired: (String, String) -> Unit,
        onIncomingDrop: (PendingMobileDrop) -> Unit,
        onAutoMergedSync: (PendingMobileDrop, Int, String) -> Unit = { _, _, _ -> },
        onTransferProgress: (TransferProgressState) -> Unit = {}
    ): MobileDropSession {
        stopHostSession()
        sessionId = UUID.randomUUID().toString().replace("-", "").take(16)
        pairingCode = MvDropCrypto.generatePrivatePairingCode()
        sessionSaltBase64 = MvVaultCrypto.b64Encode(MvVaultCrypto.randomBytes(16))
        keyPair = MvDropCrypto.generateEphemeralKeyPair()
        sessionKey = null
        failedPairAttempts.set(0)
        hostSyncDirection = syncDirection
        hostAskBeforeReceiving = askBeforeReceiving
        hostPeerDirection = "both"
        hostPeerInventory = emptyMap()
        hostRelayChannelId = if (enableRelay) MvVaultCrypto.randomBytes(16).joinToString("") { "%02x".format(it) } else null
        running.set(true)

        expiryTimer = Timer(true).apply {
            schedule(object : TimerTask() {
                override fun run() {
                    stopHostSession()
                }
            }, 15 * 60 * 1000L)
        }

        val ss = ServerSocket(0)
        serverSocket = ss
        val localPort = ss.localPort
        val localIp = getLocalIp()
        val deviceName = "${Build.MANUFACTURER} ${Build.MODEL}".trim()

        val qrObj = JSONObject().apply {
            put("v", 2)
            put("h", localIp)
            put("ips", JSONArray().put(localIp))
            put("p", localPort)
            put("s", sessionId)
            put("d", deviceName)
            put("c", pairingCode)
            if (hostRelayChannelId != null) {
                put("r", hostRelayChannelId)
                put("ru", DEFAULT_RELAY_URL)
            }
        }
        val qrPayload = qrObj.toString()
        val syncToken = MvDropCrypto.encodeSyncToken(qrPayload)

        // 1. Local Wi-Fi HTTP Server
        Thread {
            while (running.get()) {
                try {
                    val sock = ss.accept()
                    Thread {
                        handleHttpClient(sock, deviceName, manifestProvider, onPaired, onIncomingDrop, onAutoMergedSync, onTransferProgress)
                    }.start()
                } catch (_: Exception) {
                    break
                }
            }
        }.start()

        // 2. Zero-Knowledge Encrypted Blind Relay Host Loop (enables Phone <-> Phone & Phone <-> PC anywhere!)
        val ch = hostRelayChannelId
        if (enableRelay && ch != null) {
            Thread {
                while (running.get()) {
                    try {
                        val knockRaw = relayGetInterruptible("$DEFAULT_RELAY_URL/mv1-$ch-knock", 110_000)
                        if (!running.get()) break
                        val knockObj = JSONObject(knockRaw)
                        val reqId = knockObj.optString("reqId").trim()
                        if (!Regex("^[a-fA-F0-9]{8,40}$").matches(reqId)) continue

                        // Step 1: Send Hello
                        relayPost("$DEFAULT_RELAY_URL/mv1-$ch-s1-hello-$reqId", buildHostHelloJson(deviceName).toString())

                        // Step 2: Receive Pair
                        val pairBody = JSONObject(relayGetInterruptible("$DEFAULT_RELAY_URL/mv1-$ch-s2-pair-$reqId", 30_000))

                        // Step 3: Verify & Send Ack
                        val (_, ackJson) = handleHostPairJson(pairBody, manifestProvider, onPaired, onTransferProgress)
                        relayPost("$DEFAULT_RELAY_URL/mv1-$ch-s3-ack-$reqId", ackJson.toString())
                        if (!ackJson.optBoolean("ok")) continue

                        // Step 4: Receive Encrypted Peer Envelope
                        val envJson = JSONObject(relayGetInterruptible("$DEFAULT_RELAY_URL/mv1-$ch-s4-req-$reqId", 90_000))

                        // Step 5: Process & Send Compressed Encrypted Reply
                        val replyEnv = handleHostSyncEnvelope(
                            envJson,
                            deviceName,
                            manifestProvider,
                            onIncomingDrop,
                            onAutoMergedSync,
                            onTransferProgress
                        )
                        relayPost("$DEFAULT_RELAY_URL/mv1-$ch-s5-res-$reqId", replyEnv.toString())
                    } catch (_: Exception) {
                        if (!running.get()) break
                        try { Thread.sleep(1500) } catch (_: Exception) { break }
                    }
                }
            }.start()
        }

        // 3. Bluetooth RFCOMM Listener
        var btOk = false
        if (enableBluetooth) {
            try {
                @Suppress("DEPRECATION")
                val adapter = BluetoothAdapter.getDefaultAdapter()
                if (adapter != null && adapter.isEnabled) {
                    val bss = adapter.listenUsingRfcommWithServiceRecord("MV_DROP_E2EE", MV_BLUETOOTH_UUID)
                    btServerSocket = bss
                    btOk = true
                    Thread {
                        while (running.get()) {
                            try {
                                val btSock = bss.accept()
                                handleBluetoothPeer(btSock, deviceName, onPaired, onIncomingDrop)
                            } catch (_: Exception) {
                                break
                            }
                        }
                    }.start()
                }
            } catch (_: Exception) {
                btOk = false
            }
        }

        return MobileDropSession(
            sessionId = sessionId,
            pairingCode = pairingCode,
            localIp = localIp,
            port = localPort,
            bluetoothActive = btOk,
            relayActive = enableRelay && ch != null,
            relayChannelId = ch,
            qrPayload = qrPayload,
            syncToken = syncToken,
            syncDirection = hostSyncDirection,
            askBeforeReceiving = hostAskBeforeReceiving
        )
    }

    fun updateHostOptions(syncDirection: String, askBeforeReceiving: Boolean) {
        hostSyncDirection = syncDirection
        hostAskBeforeReceiving = askBeforeReceiving
    }

    private fun buildHostHelloJson(deviceName: String): JSONObject = JSONObject().apply {
        put("protocol", "MV-DROP-1")
        put("capabilities", JSONArray().put("sync-v2").put("gzip").put("diff-v2").put("relay-v1"))
        put("sessionId", sessionId)
        put("deviceName", deviceName)
        put("hostDirection", hostSyncDirection)
        put("hostPubSpkiBase64", MvDropCrypto.publicKeyToSpkiBase64(keyPair!!))
        put("sessionSaltBase64", sessionSaltBase64)
    }

    private fun handleHostPairJson(
        body: JSONObject,
        manifestProvider: () -> MvManifest?,
        onPaired: (String, String) -> Unit,
        onTransferProgress: (TransferProgressState) -> Unit
    ): Pair<Int, JSONObject> {
        if (failedPairAttempts.get() >= 5) {
            return 429 to JSONObject().put("ok", false).put("error", "Too many failed pairing attempts. Restart session.")
        }
        val derived = MvDropCrypto.deriveSessionKey(
            keyPair!!.private,
            body.getString("clientPubSpkiBase64"),
            pairingCode,
            sessionSaltBase64
        )
        val ok = MvDropCrypto.verifyPairProof(
            derived,
            sessionId,
            "client",
            body.getString("clientProofBase64")
        )
        if (!ok) {
            derived.fill(0)
            failedPairAttempts.incrementAndGet()
            return 403 to JSONObject().put("ok", false).put("error", "Invalid Private Pairing Code")
        }
        sessionKey?.fill(0)
        sessionKey = derived
        val safety = MvDropCrypto.computeSafetyCode(derived, sessionId)
        val peerName = body.optString("clientDeviceName", "MV Device")
        hostPairedPeerName = peerName
        hostPairedSafetyCode = safety

        val cDir = body.optString("clientDirection", "both").let {
            if (it == "send-only" || it == "receive-only") it else "both"
        }
        hostPeerDirection = cDir

        val invMap = HashMap<String, String>()
        val invArr = body.optJSONArray("clientInventory")
        if (invArr != null) {
            for (i in 0 until invArr.length()) {
                val e = invArr.optJSONObject(i) ?: continue
                val id = e.optString("id")
                if (id.isNotBlank()) invMap[id] = e.optString("updatedAt")
            }
        }
        hostPeerInventory = invMap

        val effectiveHostCanReceive = hostSyncDirection != "send-only" && cDir != "receive-only"
        val effectiveHostCanSend = hostSyncDirection != "receive-only" && cDir != "send-only"

        val needIds = JSONArray()
        if (invArr != null && effectiveHostCanReceive) {
            val localById = manifestProvider()?.items?.associate { it.id to it.updatedAt } ?: emptyMap()
            for ((id, upd) in invMap) {
                val localUpd = localById[id]
                if (localUpd == null || upd > localUpd) needIds.put(id)
            }
        }

        onPaired(peerName, safety)
        onTransferProgress(TransferProgressState("handshaking", peerName = peerName, detail = "Paired with $peerName"))
        val ack = JSONObject().apply {
            put("ok", true)
            put("hostProofBase64", MvDropCrypto.computePairProof(derived, sessionId, "host"))
            put("safetyCode", safety)
            put("hostDirection", hostSyncDirection)
            put("effectiveClientSend", effectiveHostCanReceive)
            put("effectiveClientReceive", effectiveHostCanSend)
            if (invArr != null) put("needItemIds", needIds)
        }
        return 200 to ack
    }

    private fun handleHostSyncEnvelope(
        env: JSONObject,
        deviceName: String,
        manifestProvider: () -> MvManifest?,
        onIncomingDrop: (PendingMobileDrop) -> Unit,
        onAutoMergedSync: (PendingMobileDrop, Int, String) -> Unit,
        onTransferProgress: (TransferProgressState) -> Unit
    ): JSONObject {
        val key = sessionKey ?: throw IllegalStateException("Not paired")
        onTransferProgress(TransferProgressState("receiving", peerName = hostPairedPeerName, detail = "Receiving from $hostPairedPeerName..."))
        val bundleText = MvDropCrypto.decryptEnvelope(key, env)
        val incomingDrop = parseBundleToDrop(JSONObject(bundleText), hostPairedSafetyCode)

        val peerKnown = hostPeerInventory.toMutableMap()
        for (it in incomingDrop.items) {
            val prev = peerKnown[it.id] ?: ""
            if (it.updatedAt >= prev) peerKnown[it.id] = it.updatedAt
        }

        val effectiveHostCanReceive = hostSyncDirection != "send-only" && hostPeerDirection != "receive-only"
        val effectiveHostCanSend = hostSyncDirection != "receive-only" && hostPeerDirection != "send-only"

        var sendCount = 0
        val replyBundle = if (effectiveHostCanSend) {
            val cur = manifestProvider()
            if (cur != null) {
                val neededByPeer = cur.items.filter { it ->
                    val peerUpd = peerKnown[it.id]
                    peerUpd == null || it.updatedAt > peerUpd
                }.map { it.id }.toSet()
                sendCount = neededByPeer.size
                onTransferProgress(TransferProgressState("sending", peerName = hostPairedPeerName, receivedCount = incomingDrop.items.size, sentCount = sendCount, detail = "Sending $sendCount encrypted item(s)..."))
                buildPhoneBundleJson(cur, neededByPeer)
            } else {
                JSONObject().apply {
                    put("protocol", "MV-DROP-1")
                    put("senderDeviceName", deviceName)
                    put("sentAt", Instant.now().toString())
                    put("folders", JSONArray())
                    put("items", JSONArray())
                    put("blobs", JSONObject())
                }
            }
        } else {
            JSONObject().apply {
                put("protocol", "MV-DROP-1")
                put("senderDeviceName", deviceName)
                put("sentAt", Instant.now().toString())
                put("folders", JSONArray())
                put("items", JSONArray())
                put("blobs", JSONObject())
            }
        }

        if (effectiveHostCanReceive && incomingDrop.items.isNotEmpty()) {
            if (hostAskBeforeReceiving) {
                onIncomingDrop(incomingDrop)
            } else {
                onAutoMergedSync(incomingDrop, sendCount, hostPairedPeerName)
            }
        } else {
            onAutoMergedSync(
                incomingDrop.copy(folders = emptyList(), items = emptyList(), blobsBase64 = emptyMap()),
                sendCount,
                hostPairedPeerName
            )
        }

        onTransferProgress(
            TransferProgressState(
                "done",
                peerName = hostPairedPeerName,
                sentCount = sendCount,
                receivedCount = if (effectiveHostCanReceive) incomingDrop.items.size else 0,
                detail = "Synced with $hostPairedPeerName"
            )
        )
        return MvDropCrypto.encryptEnvelope(key, sessionId, replyBundle.toString(), enableCompression = true)
    }

    fun stopHostSession() {
        running.set(false)
        try { activeRelayConn?.disconnect() } catch (_: Exception) {}
        activeRelayConn = null
        hostRelayChannelId = null
        try { expiryTimer?.cancel() } catch (_: Exception) {}
        expiryTimer = null
        try { serverSocket?.close() } catch (_: Exception) {}
        try { btServerSocket?.close() } catch (_: Exception) {}
        serverSocket = null
        btServerSocket = null
        sessionKey?.fill(0)
        sessionKey = null
        keyPair = null
    }

    private fun handleHttpClient(
        sock: java.net.Socket,
        deviceName: String,
        manifestProvider: () -> MvManifest?,
        onPaired: (String, String) -> Unit,
        onIncomingDrop: (PendingMobileDrop) -> Unit,
        onAutoMergedSync: (PendingMobileDrop, Int, String) -> Unit,
        onTransferProgress: (TransferProgressState) -> Unit
    ) {
        sock.use { s ->
            val inp = BufferedInputStream(s.getInputStream())
            val out = BufferedOutputStream(s.getOutputStream())
            val headerBytes = ByteArrayOutputStream()
            var matched = 0
            while (true) {
                val b = inp.read()
                if (b == -1) return
                headerBytes.write(b)
                matched = when {
                    matched == 0 && b == '\r'.code -> 1
                    matched == 1 && b == '\n'.code -> 2
                    matched == 2 && b == '\r'.code -> 3
                    matched == 3 && b == '\n'.code -> 4
                    else -> if (b == '\r'.code) 1 else 0
                }
                if (matched == 4) break
            }
            val headerText = headerBytes.toString("UTF-8")
            val lines = headerText.split("\r\n")
            val firstParts = lines.firstOrNull()?.split(" ") ?: return
            val method = firstParts.getOrNull(0) ?: return
            val path = firstParts.getOrNull(1) ?: return
            val contentLength = lines
                .firstOrNull { it.lowercase().startsWith("content-length:") }
                ?.substringAfter(":")?.trim()?.toIntOrNull() ?: 0

            val bodyStr = if (contentLength > 0 && contentLength <= 210 * 1024 * 1024) {
                val buf = ByteArray(contentLength)
                var read = 0
                while (read < contentLength) {
                    val r = inp.read(buf, read, contentLength - read)
                    if (r <= 0) break
                    read += r
                }
                String(buf, 0, read, Charsets.UTF_8)
            } else ""

            fun sendJson(status: Int, json: JSONObject) {
                val bytes = json.toString().toByteArray(Charsets.UTF_8)
                val resp = "HTTP/1.1 $status OK\r\nContent-Type: application/json\r\nContent-Length: ${bytes.size}\r\nConnection: close\r\n\r\n"
                out.write(resp.toByteArray(Charsets.UTF_8))
                out.write(bytes)
                out.flush()
            }

            try {
                when {
                    method == "GET" && path == "/mv-drop/ping" -> sendJson(200, JSONObject().put("ok", true))
                    method == "GET" && path == "/mv-drop/hello" -> {
                        sendJson(200, buildHostHelloJson(deviceName))
                    }
                    method == "POST" && path == "/mv-drop/pair" -> {
                        val (st, resp) = handleHostPairJson(JSONObject(bodyStr), manifestProvider, onPaired, onTransferProgress)
                        sendJson(st, resp)
                    }
                    method == "POST" && path == "/mv-drop/sync" -> {
                        val reply = handleHostSyncEnvelope(
                            JSONObject(bodyStr),
                            deviceName,
                            manifestProvider,
                            onIncomingDrop,
                            onAutoMergedSync,
                            onTransferProgress
                        )
                        sendJson(200, reply)
                    }
                    method == "POST" && path == "/mv-drop/push" -> {
                        val key = sessionKey ?: run {
                            sendJson(403, JSONObject().put("error", "Not paired"))
                            return
                        }
                        val env = JSONObject(bodyStr)
                        val bundleText = MvDropCrypto.decryptEnvelope(key, env)
                        val offer = parseBundleToDrop(JSONObject(bundleText), MvDropCrypto.computeSafetyCode(key, sessionId))
                        onIncomingDrop(offer)
                        sendJson(200, JSONObject().put("ok", true))
                    }
                    else -> sendJson(404, JSONObject().put("error", "Not found"))
                }
            } catch (e: Exception) {
                sendJson(400, JSONObject().put("error", e.message ?: "Drop error"))
            }
        }
    }

    private fun handleBluetoothPeer(
        sock: BluetoothSocket,
        deviceName: String,
        onPaired: (String, String) -> Unit,
        onIncomingDrop: (PendingMobileDrop) -> Unit
    ) {
        sock.use { s ->
            val dis = DataInputStream(s.inputStream)
            val dos = DataOutputStream(s.outputStream)
            val hello = JSONObject().apply {
                put("protocol", "MV-DROP-1")
                put("sessionId", sessionId)
                put("deviceName", deviceName)
                put("hostPubSpkiBase64", MvDropCrypto.publicKeyToSpkiBase64(keyPair!!))
                put("sessionSaltBase64", sessionSaltBase64)
            }.toString().toByteArray(Charsets.UTF_8)
            dos.writeInt(hello.size)
            dos.write(hello)
            dos.flush()

            if (failedPairAttempts.get() >= 5) return
            val pairLen = dis.readInt()
            val pairBytes = ByteArray(pairLen).also { dis.readFully(it) }
            val pairObj = JSONObject(String(pairBytes, Charsets.UTF_8))
            val derived = MvDropCrypto.deriveSessionKey(
                keyPair!!.private,
                pairObj.getString("clientPubSpkiBase64"),
                pairingCode,
                sessionSaltBase64
            )
            if (!MvDropCrypto.verifyPairProof(derived, sessionId, "client", pairObj.getString("clientProofBase64"))) {
                derived.fill(0)
                failedPairAttempts.incrementAndGet()
                return
            }
            val safety = MvDropCrypto.computeSafetyCode(derived, sessionId)
            onPaired(pairObj.optString("clientDeviceName", "Bluetooth Peer"), safety)
            val ack = JSONObject().apply {
                put("ok", true)
                put("hostProofBase64", MvDropCrypto.computePairProof(derived, sessionId, "host"))
                put("safetyCode", safety)
            }.toString().toByteArray(Charsets.UTF_8)
            dos.writeInt(ack.size)
            dos.write(ack)
            dos.flush()

            val envLen = dis.readInt()
            val envBytes = ByteArray(envLen).also { dis.readFully(it) }
            val bundleStr = MvDropCrypto.decryptEnvelope(derived, JSONObject(String(envBytes, Charsets.UTF_8)))
            derived.fill(0)
            onIncomingDrop(parseBundleToDrop(JSONObject(bundleStr), safety))
        }
    }

    @SuppressLint("MissingPermission")
    suspend fun pushOverBluetooth(
        device: BluetoothDevice,
        code: String,
        manifest: MvManifest,
        selectedItemIds: Set<String>
    ): Pair<String, Int> = withContext(Dispatchers.IO) {
        val sock = device.createRfcommSocketToServiceRecord(MV_BLUETOOTH_UUID)
        sock.connect()
        sock.use { s ->
            val dis = DataInputStream(s.inputStream)
            val dos = DataOutputStream(s.outputStream)
            val helloLen = dis.readInt()
            val hello = JSONObject(String(ByteArray(helloLen).also { dis.readFully(it) }, Charsets.UTF_8))
            val sid = hello.getString("sessionId")
            val kp = MvDropCrypto.generateEphemeralKeyPair()
            val key = MvDropCrypto.deriveSessionKey(
                kp.private,
                hello.getString("hostPubSpkiBase64"),
                code,
                hello.getString("sessionSaltBase64")
            )
            try {
                val pairReq = JSONObject().apply {
                    put("clientPubSpkiBase64", MvDropCrypto.publicKeyToSpkiBase64(kp))
                    put("clientProofBase64", MvDropCrypto.computePairProof(key, sid, "client"))
                    put("clientDeviceName", "${Build.MANUFACTURER} ${Build.MODEL}".trim())
                }.toString().toByteArray(Charsets.UTF_8)
                dos.writeInt(pairReq.size)
                dos.write(pairReq)
                dos.flush()

                val ackLen = dis.readInt()
                val ack = JSONObject(String(ByteArray(ackLen).also { dis.readFully(it) }, Charsets.UTF_8))
                require(ack.optBoolean("ok")) { "Bluetooth peer rejected Private Code" }
                require(MvDropCrypto.verifyPairProof(key, sid, "host", ack.getString("hostProofBase64"))) {
                    "Bluetooth peer auth failed"
                }

                val itemsToSend = if (selectedItemIds.isEmpty()) manifest.items else manifest.items.filter { it.id in selectedItemIds }
                val blobsObj = JSONObject()
                for (it in itemsToSend) {
                    val bid = it.file?.blobId ?: continue
                    val raw = repo.readBlob(bid)
                    blobsObj.put(bid, MvVaultCrypto.b64Encode(raw))
                    raw.fill(0)
                }
                val bundle = JSONObject().apply {
                    put("protocol", "MV-DROP-1")
                    put("senderDeviceName", "${Build.MANUFACTURER} ${Build.MODEL}".trim())
                    put("sentAt", Instant.now().toString())
                    put("folders", JSONArray().apply { manifest.folders.forEach { put(it.toJson()) } })
                    put("items", JSONArray().apply { itemsToSend.forEach { put(it.toJson()) } })
                    put("blobs", blobsObj)
                }
                val envBytes = MvDropCrypto.encryptEnvelope(key, sid, bundle.toString()).toString().toByteArray(Charsets.UTF_8)
                dos.writeInt(envBytes.size)
                dos.write(envBytes)
                dos.flush()
                MvDropCrypto.computeSafetyCode(key, sid) to itemsToSend.size
            } finally {
                key.fill(0)
            }
        }
    }

    private fun parseBundleToDrop(bundle: JSONObject, safetyCode: String): PendingMobileDrop {
        val fArr = bundle.optJSONArray("folders") ?: JSONArray()
        val iArr = bundle.optJSONArray("items") ?: JSONArray()
        val blobsObj = bundle.optJSONObject("blobs") ?: JSONObject()
        val blobs = HashMap<String, String>()
        val keys = blobsObj.keys()
        while (keys.hasNext()) {
            val k = keys.next()
            blobs[k] = blobsObj.getString(k)
        }
        val grantObj = bundle.optJSONObject("trustedGrant")
        val trustedGrant = if (grantObj != null) {
            val gId = grantObj.optString("peerId")
            val gKey = grantObj.optString("trustedKeyBase64")
            if (gId.isNotBlank() && gKey.isNotBlank()) {
                val ipsArr = grantObj.optJSONArray("ips") ?: JSONArray()
                val ips = (0 until ipsArr.length()).mapNotNull { j ->
                    ipsArr.optString(j).takeIf { it.isNotBlank() }
                }
                TrustedPeer(
                    peerId = gId,
                    deviceName = grantObj.optString("deviceName", bundle.optString("senderDeviceName", "MV PC")),
                    trustedKeyBase64 = gKey,
                    lastIps = ips,
                    port = grantObj.optInt("port", DEFAULT_PORT).let { if (it > 0) it else DEFAULT_PORT },
                    btMac = grantObj.optString("btMac").ifBlank { null },
                    relayUrl = grantObj.optString("relayUrl", DEFAULT_RELAY_URL).ifBlank { DEFAULT_RELAY_URL },
                    pairedAt = Instant.now().toString()
                )
            } else null
        } else null
        return PendingMobileDrop(
            senderDeviceName = bundle.optString("senderDeviceName", "MV PC"),
            safetyCode = safetyCode,
            folders = (0 until fArr.length()).map { MvFolder.fromJson(fArr.getJSONObject(it)) },
            items = (0 until iArr.length()).map { MvItem.fromJson(iArr.getJSONObject(it)) },
            blobsBase64 = blobs,
            trustedGrant = trustedGrant
        )
    }

    private fun relayGetInterruptible(url: String, readTimeoutMs: Int): String {
        val conn = (URL(url).openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 15000
            readTimeout = readTimeoutMs
            useCaches = false
            setRequestProperty("Cache-Control", "no-cache")
        }
        activeRelayConn = conn
        try {
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader()?.use { it.readText() } ?: "{\"error\":\"Relay HTTP $code\"}"
            if (code !in 200..299) {
                throw IllegalStateException("Relay HTTP $code")
            }
            return text
        } finally {
            if (activeRelayConn === conn) activeRelayConn = null
            conn.disconnect()
        }
    }

    private fun relayGet(url: String): String {
        val conn = (URL(url).openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 15000
            readTimeout = 90000
            useCaches = false
            setRequestProperty("Cache-Control", "no-cache")
        }
        try {
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader()?.use { it.readText() } ?: "{\"error\":\"Relay HTTP $code\"}"
            if (code !in 200..299) {
                throw IllegalStateException("Relay HTTP $code")
            }
            return text
        } finally {
            conn.disconnect()
        }
    }

    private fun relayPost(url: String, body: String): String {
        val bytes = body.toByteArray(Charsets.UTF_8)
        val conn = (URL(url).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            connectTimeout = 15000
            readTimeout = 90000
            useCaches = false
            setFixedLengthStreamingMode(bytes.size)
            setRequestProperty("Content-Type", "application/json")
            setRequestProperty("Cache-Control", "no-cache")
        }
        try {
            conn.outputStream.use { it.write(bytes) }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader()?.use { it.readText() } ?: ""
            if (code !in 200..299) {
                throw IllegalStateException("Relay HTTP $code")
            }
            return text
        } finally {
            conn.disconnect()
        }
    }

    private fun httpGet(url: String): String {
        val conn = (URL(url).openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 5000
            readTimeout = 30000
        }
        val code = conn.responseCode
        val stream = if (code in 200..299) conn.inputStream else conn.errorStream
        val text = stream?.bufferedReader()?.use { it.readText() } ?: "{\"error\":\"HTTP $code\"}"
        if (code !in 200..299) {
            val errMsg = try { JSONObject(text).optString("error", "HTTP $code") } catch (_: Exception) { "HTTP $code" }
            throw IllegalStateException(errMsg)
        }
        return text
    }

    private fun httpPost(url: String, body: String): String {
        val conn = (URL(url).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            connectTimeout = 5000
            readTimeout = 60000
            setRequestProperty("Content-Type", "application/json")
        }
        conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
        val code = conn.responseCode
        val stream = if (code in 200..299) conn.inputStream else conn.errorStream
        val text = stream?.bufferedReader()?.use { it.readText() } ?: "{\"error\":\"HTTP $code\"}"
        if (code !in 200..299) {
            val errMsg = try { JSONObject(text).optString("error", "HTTP $code") } catch (_: Exception) { "HTTP $code" }
            throw IllegalStateException(errMsg)
        }
        return text
    }
}
