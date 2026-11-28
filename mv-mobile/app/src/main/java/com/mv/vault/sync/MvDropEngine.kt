package com.mv.vault.sync

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothServerSocket
import android.os.Build
import com.mv.vault.crypto.MvDropCrypto
import com.mv.vault.crypto.MvVaultCrypto
import com.mv.vault.data.MvFolder
import com.mv.vault.data.MvItem
import com.mv.vault.data.MvManifest
import com.mv.vault.data.VaultRepository
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.URL
import java.security.KeyPair
import java.time.Instant
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean

data class MobileDropSession(
    val sessionId: String,
    val pairingCode: String,
    val localIp: String,
    val port: Int,
    val bluetoothActive: Boolean
)

data class PendingMobileDrop(
    val senderDeviceName: String,
    val safetyCode: String,
    val folders: List<MvFolder>,
    val items: List<MvItem>,
    val blobsBase64: Map<String, String>
)

data class ParsedQrDrop(
    val ips: List<String>,
    val port: Int,
    val sessionId: String,
    val deviceName: String,
    val embeddedCode: String?
)

data class BidirectionalSyncResult(
    val peerDeviceName: String,
    val connectedIp: String,
    val safetyCode: String,
    val sentCount: Int,
    val receivedDrop: PendingMobileDrop
)

/**
 * Dual-Transport Zero-Knowledge MV Drop Engine for Android (v1.1.0):
 * 1. 1-Scan QR Multi-IP Auto-Discovery + Bidirectional Auto-Sync (PC <-> Phone)
 * 2. Direct Local Wi-Fi / Hotspot / Bluetooth PAN Encrypted Tunnel
 * 3. Native Android Bluetooth RFCOMM QuickShare (custom MV UUID)
 */
class MvDropEngine(private val repo: VaultRepository) {
    companion object {
        val MV_BLUETOOTH_UUID: UUID = UUID.fromString("a7d93e10-4b2f-4e9c-9a18-0d6c2f7b1101")

        fun parseQrPayload(raw: String): ParsedQrDrop? {
            return try {
                val obj = JSONObject(raw.trim())
                val port = obj.optInt("p", 0)
                if (port <= 0) return null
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
                if (list.isEmpty()) return null
                ParsedQrDrop(
                    ips = list,
                    port = port,
                    sessionId = obj.optString("s"),
                    deviceName = obj.optString("d", "MV PC"),
                    embeddedCode = obj.optString("c").ifBlank { null }
                )
            } catch (_: Exception) {
                null
            }
        }
    }

    private var serverSocket: ServerSocket? = null
    private var btServerSocket: BluetoothServerSocket? = null
    private val running = AtomicBoolean(false)

    private var sessionId = ""
    private var pairingCode = ""
    private var sessionSaltBase64 = ""
    private var keyPair: KeyPair? = null
    private var sessionKey: ByteArray? = null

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

    /** Probe all candidate PC IPs in parallel and return the first responsive LAN IP */
    suspend fun resolveReachableIp(candidateIps: List<String>, port: Int): String =
        withContext(Dispatchers.IO) {
            val probes = candidateIps.distinct().map { ip ->
                async {
                    try {
                        val conn = (URL("http://$ip:$port/mv-drop/ping").openConnection() as HttpURLConnection).apply {
                            requestMethod = "GET"
                            connectTimeout = 1800
                            readTimeout = 1800
                        }
                        if (conn.responseCode in 200..299) ip else null
                    } catch (_: Exception) {
                        null
                    }
                }
            }
            val found = probes.awaitAll().firstOrNull { it != null }
            found ?: throw IllegalStateException(
                "Could not reach PC (${candidateIps.joinToString(", ")}:$port). Make sure PC & Phone are on the same Wi-Fi/Hotspot and click 'Allow Firewall' on PC."
            )
        }

    /**
     * 1-Scan QR Bidirectional Auto-Sync:
     * 1. Probes all IPs embedded in PC QR in parallel
     * 2. Authenticates via ECDH P-256 + Private Code + HMAC-SHA256 (Rust core)
     * 3. Sends Phone vault -> PC merges -> PC returns PC delta -> Phone merges!
     */
    suspend fun autoSyncWithPc(
        candidateIps: List<String>,
        port: Int,
        code: String,
        manifest: MvManifest
    ): BidirectionalSyncResult = withContext(Dispatchers.IO) {
        val reachableIp = resolveReachableIp(candidateIps, port)
        val base = "http://$reachableIp:$port"
        val hello = JSONObject(httpGet("$base/mv-drop/hello"))
        val sid = hello.getString("sessionId")
        val peerName = hello.optString("deviceName", "MV PC")
        val kp = MvDropCrypto.generateEphemeralKeyPair()
        val key = MvDropCrypto.deriveSessionKey(
            kp.private,
            hello.getString("hostPubSpkiBase64"),
            code,
            hello.getString("sessionSaltBase64")
        )
        try {
            val pairResp = JSONObject(
                httpPost(
                    "$base/mv-drop/pair",
                    JSONObject().apply {
                        put("clientPubSpkiBase64", MvDropCrypto.publicKeyToSpkiBase64(kp))
                        put("clientProofBase64", MvDropCrypto.computePairProof(key, sid, "client"))
                        put("clientDeviceName", "${Build.MANUFACTURER} ${Build.MODEL}".trim())
                    }.toString()
                )
            )
            require(pairResp.optBoolean("ok")) { pairResp.optString("error", "Invalid Private Code") }
            require(MvDropCrypto.verifyPairProof(key, sid, "host", pairResp.getString("hostProofBase64"))) {
                "PC cryptographic verification failed"
            }

            // Build Phone's encrypted bundle (all folders, items, and file blobs <= 25MB)
            val blobsObj = JSONObject()
            for (it in manifest.items) {
                val bid = it.file?.blobId ?: continue
                if (!blobsObj.has(bid) && (it.file.size <= 25L * 1024L * 1024L)) {
                    try {
                        val raw = repo.readBlob(bid)
                        blobsObj.put(bid, MvVaultCrypto.b64Encode(raw))
                        raw.fill(0)
                    } catch (_: Exception) {}
                }
            }
            val phoneBundle = JSONObject().apply {
                put("protocol", "MV-DROP-1")
                put("senderDeviceName", "${Build.MANUFACTURER} ${Build.MODEL}".trim())
                put("sentAt", Instant.now().toString())
                put("folders", JSONArray().apply { manifest.folders.forEach { put(it.toJson()) } })
                put("items", JSONArray().apply { manifest.items.forEach { put(it.toJson()) } })
                put("blobs", blobsObj)
            }

            val reqEnv = MvDropCrypto.encryptEnvelope(key, sid, phoneBundle.toString())
            val replyEnv = JSONObject(httpPost("$base/mv-drop/sync", reqEnv.toString()))
            val replyPlain = MvDropCrypto.decryptEnvelope(key, replyEnv)
            val safety = MvDropCrypto.computeSafetyCode(key, sid)
            val received = parseBundleToDrop(JSONObject(replyPlain), safety)

            BidirectionalSyncResult(
                peerDeviceName = peerName,
                connectedIp = reachableIp,
                safetyCode = safety,
                sentCount = manifest.items.size,
                receivedDrop = received
            )
        } finally {
            key.fill(0)
        }
    }

    @SuppressLint("MissingPermission")
    fun startHostSession(
        enableBluetooth: Boolean,
        onPaired: (String, String) -> Unit,
        onIncomingDrop: (PendingMobileDrop) -> Unit
    ): MobileDropSession {
        stopHostSession()
        sessionId = UUID.randomUUID().toString().replace("-", "").take(16)
        pairingCode = MvDropCrypto.generatePrivatePairingCode()
        sessionSaltBase64 = MvVaultCrypto.b64Encode(MvVaultCrypto.randomBytes(16))
        keyPair = MvDropCrypto.generateEphemeralKeyPair()
        sessionKey = null
        running.set(true)

        val ss = ServerSocket(0)
        serverSocket = ss
        val localPort = ss.localPort
        val deviceName = "${Build.MANUFACTURER} ${Build.MODEL}".trim()

        Thread {
            while (running.get()) {
                try {
                    val sock = ss.accept()
                    Thread {
                        handleHttpClient(sock, deviceName, onPaired, onIncomingDrop)
                    }.start()
                } catch (_: Exception) {
                    break
                }
            }
        }.start()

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
            localIp = getLocalIp(),
            port = localPort,
            bluetoothActive = btOk
        )
    }

    fun stopHostSession() {
        running.set(false)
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
        onPaired: (String, String) -> Unit,
        onIncomingDrop: (PendingMobileDrop) -> Unit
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

            val bodyStr = if (contentLength > 0) {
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
                        sendJson(200, JSONObject().apply {
                            put("protocol", "MV-DROP-1")
                            put("sessionId", sessionId)
                            put("deviceName", deviceName)
                            put("hostPubSpkiBase64", MvDropCrypto.publicKeyToSpkiBase64(keyPair!!))
                            put("sessionSaltBase64", sessionSaltBase64)
                        })
                    }
                    method == "POST" && path == "/mv-drop/pair" -> {
                        val body = JSONObject(bodyStr)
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
                            sendJson(403, JSONObject().put("error", "Invalid Private Pairing Code"))
                            return
                        }
                        sessionKey?.fill(0)
                        sessionKey = derived
                        val safety = MvDropCrypto.computeSafetyCode(derived, sessionId)
                        onPaired(body.optString("clientDeviceName", "MV PC"), safety)
                        sendJson(200, JSONObject().apply {
                            put("ok", true)
                            put("hostProofBase64", MvDropCrypto.computePairProof(derived, sessionId, "host"))
                            put("safetyCode", safety)
                        })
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
        sock: android.bluetooth.BluetoothSocket,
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
        return PendingMobileDrop(
            senderDeviceName = bundle.optString("senderDeviceName", "MV PC"),
            safetyCode = safetyCode,
            folders = (0 until fArr.length()).map { MvFolder.fromJson(fArr.getJSONObject(it)) },
            items = (0 until iArr.length()).map { MvItem.fromJson(iArr.getJSONObject(it)) },
            blobsBase64 = blobs
        )
    }

    private fun httpGet(url: String): String {
        val conn = (URL(url).openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 5000
            readTimeout = 30000
        }
        val stream = if (conn.responseCode in 200..299) conn.inputStream else conn.errorStream
        return stream.bufferedReader().use { it.readText() }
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
        val stream = if (conn.responseCode in 200..299) conn.inputStream else conn.errorStream
        return stream.bufferedReader().use { it.readText() }
    }
}
