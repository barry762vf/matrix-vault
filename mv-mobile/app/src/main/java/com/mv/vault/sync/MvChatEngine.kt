package com.mv.vault.sync

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothServerSocket
import android.bluetooth.BluetoothSocket
import android.bluetooth.le.AdvertiseCallback
import android.bluetooth.le.AdvertiseData
import android.bluetooth.le.AdvertiseSettings
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.wifi.WifiManager
import android.os.Build
import android.os.ParcelUuid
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
import java.io.DataInputStream
import java.io.DataOutputStream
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
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

const val MV_CHAT_DISCOVERY_PORT = 45823
val MV_CHAT_BT_UUID: UUID = UUID.fromString("a7d93e10-4b2f-4e9c-9a18-0d6c2f7b1102")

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

data class MobileBtDevice(
    val name: String,
    val mac: String,
    val paired: Boolean
)

data class MobileNearbyPeer(
    val profileId: String,
    val displayName: String,
    val handle: String,
    val bio: String,
    val avatarColor: String,
    val deviceType: String,
    val transport: String = "bluetooth", // "bluetooth" | "wifi"
    val btMac: String = "",
    val ip: String = "",
    val port: Int = 0,
    val lastSeenMs: Long = System.currentTimeMillis()
)

data class MobileChatVaultShareMeta(
    val itemCount: Int,
    val titles: List<String>,
    val saved: Boolean = false
)

data class MobileChatVoiceMeta(
    val audioBytes: ByteArray,
    val mimeType: String,
    val durationSec: Int
)

data class MobileChatPhotoMeta(
    val mimeType: String,
    val caption: String = "",
    val viewOnce: Boolean = false,
    val consumed: Boolean = false,
    val photoBytes: ByteArray? = null
)

data class MobileChatUiMessage(
    val msgId: String,
    val chatId: String,
    val senderId: String,
    val fromMe: Boolean,
    val kind: String, // "text" | "vault-share" | "voice" | "photo"
    val text: String,
    val sentAt: String,
    val deliveryStatus: String = "delivered", // "sent" | "delivered" | "read"
    val expiresAtMs: Long? = null,
    val vaultShareMeta: MobileChatVaultShareMeta? = null,
    val voiceMeta: MobileChatVoiceMeta? = null,
    val photoMeta: MobileChatPhotoMeta? = null
)

data class MobileChatPeerInfo(
    val profileId: String,
    val displayName: String,
    val handle: String,
    val avatarColor: String,
    val deviceType: String,
    var transport: String = "bluetooth",
    var btMac: String = "",
    var ip: String = "",
    var port: Int = 0
)

data class MobileChatSessionSnapshot(
    val chatId: String,
    val status: String, // "pending-outgoing" | "pending-incoming" | "active"
    val peer: MobileChatPeerInfo,
    val safetyCode: String,
    val identiconHex: String,
    val defaultTtlSec: Int,
    val unreadCount: Int,
    val peerTyping: Boolean = false,
    val verifiedContact: Boolean = false,
    val messages: List<MobileChatUiMessage>
)

data class MobileChatNotice(val id: Int, val text: String)

data class MobileChatState(
    val active: Boolean = false,
    val radarVisible: Boolean = true,
    val btActive: Boolean = false,
    val btScanning: Boolean = false,
    val btStatusText: String = "Bluetooth Ready",
    val btDevices: List<MobileBtDevice> = emptyList(),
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
    @Volatile var peerTypingUntilMs: Long = 0L,
    @Volatile var lastTypingSentMs: Long = 0L,
    val sendMutex: Mutex = Mutex(),
    val recvMutex: Mutex = Mutex(),
    val messages: MutableList<MobileChatUiMessage> = mutableListOf(),
    val pendingVaultShares: ConcurrentHashMap<String, JSONObject> = ConcurrentHashMap(),
    val pendingViewOncePhotos: ConcurrentHashMap<String, ByteArray> = ConcurrentHashMap()
)

/**
 * Bluetooth-First, Battery-Safe, 100% Offline Secret Chat Engine (`MV-CHAT-1`) for Android:
 * - Primary transport: Bluetooth RFCOMM (`MV_CHAT_BT_UUID`, zero Wi-Fi / zero router / zero cloud!)
 *   compatible with both Android Phone <-> Phone AND Android Phone <-> Windows PC (`mv-bt-bridge.exe`).
 * - Real Bluetooth nearby discovery (`ACTION_FOUND` + paired devices probing).
 * - Seamless Wi-Fi LAN + Reverse Outbox Pull Queue backup when Bluetooth is off.
 * - Forward-secret ECDH P-256 + HKDF-SHA256 + per-message Symmetric Ratchet + AES-256-GCM.
 */
class MvChatEngine(
    private val context: Context,
    private val repo: VaultRepository
) {
    private val prefs = context.getSharedPreferences("mv_chat_profile", Context.MODE_PRIVATE)
    private val startMutex = Mutex()
    private val btScanMutex = Mutex()
    private var scope: CoroutineScope? = null
    private var serverSocket: ServerSocket? = null
    private var btServerSocket: BluetoothServerSocket? = null
    private var udpSocket: DatagramSocket? = null
    private var multicastLock: WifiManager.MulticastLock? = null
    private var btReceiver: BroadcastReceiver? = null
    private var bleAdvertiseCallback: AdvertiseCallback? = null
    private var bleScanCallback: ScanCallback? = null
    private var acceptJob: Job? = null
    private var btAcceptJob: Job? = null
    private var udpRecvJob: Job? = null
    private var beaconJob: Job? = null
    private var pullJob: Job? = null

    @Volatile private var active = false
    @Volatile private var radarVisible = true
    @Volatile private var btActive = false
    @Volatile private var btScanning = false
    @Volatile private var btStatusText = "Bluetooth Ready"
    @Volatile private var localPort = 0

    private val noticeCounter = AtomicInteger(0)
    @Volatile private var lastNotice: MobileChatNotice? = null

    private val btDevicesMap = ConcurrentHashMap<String, MobileBtDevice>()
    private val nearbyPeers = ConcurrentHashMap<String, MobileNearbyPeer>()
    private val sessions = ConcurrentHashMap<String, InternalMobileChatSession>()
    private val outboxByPeer = ConcurrentHashMap<String, MutableList<MobileOutboxFrame>>()

    private val _state = MutableStateFlow(MobileChatState(profile = ensureProfile()))
    val state: StateFlow<MobileChatState> = _state.asStateFlow()

    private fun pushNotice(text: String) {
        lastNotice = MobileChatNotice(noticeCounter.incrementAndGet(), text)
    }

    private fun getBluetoothAdapter(): BluetoothAdapter? {
        return try {
            val mgr = context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
            mgr?.adapter
        } catch (_: Exception) {
            null
        }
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
            bio = "Offline Bluetooth MV",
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
        val hadUnread = sess.unreadCount > 0
        if (hadUnread) {
            sess.unreadCount = 0
            emitState()
        }
        val lastPeerMsg = synchronized(sess.messages) { sess.messages.lastOrNull { !it.fromMe } }
        if (hadUnread && lastPeerMsg != null && sess.status == "active" && sess.sendChainKey != null) {
            scope?.launch(Dispatchers.IO) {
                sendControlPacket(
                    chatId,
                    JSONObject().apply {
                        put("msgId", MvChatCrypto.randomHex(6))
                        put("kind", "read-ack")
                        put("readUpToMsgId", lastPeerMsg.msgId)
                        put("sentAt", Instant.now().toString())
                    }
                )
            }
        }
    }

    fun isPeerVerified(peerId: String, safetyCode: String): Boolean {
        val saved = prefs.getString("verified_$peerId", null) ?: return false
        return saved == safetyCode || safetyCode == "WAITING" || safetyCode == "PENDING"
    }

    fun toggleVerifyContact(peerId: String, displayName: String, safetyCode: String): Boolean {
        val currently = isPeerVerified(peerId, safetyCode)
        if (currently) {
            prefs.edit().remove("verified_$peerId").apply()
            pushNotice("Removed verification for $displayName")
        } else {
            prefs.edit().putString("verified_$peerId", safetyCode).apply()
            pushNotice("Verified $displayName ($safetyCode)")
        }
        emitState()
        return !currently
    }

    fun start() {
        radarVisible = true
        if (active && (btActive || localPort > 0)) {
            scope?.launch(Dispatchers.IO) { sendBeaconOnce() }
            emitState()
            return
        }
        val sc = scope ?: CoroutineScope(SupervisorJob() + Dispatchers.IO).also { scope = it }
        sc.launch { ensureStarted() }
    }

    suspend fun ensureStarted() = withContext(Dispatchers.IO) {
        startMutex.withLock {
            radarVisible = true
            if (active && (btActive || (serverSocket != null && localPort > 0))) {
                emitState()
                return@withLock
            }
            ensureProfile()
            val sc = scope ?: CoroutineScope(SupervisorJob() + Dispatchers.IO).also { scope = it }
            try {
                // 1. Primary: Start Bluetooth RFCOMM Secret Chat Server!
                startBluetoothServer(sc)

                // 2. Backup: Start local Wi-Fi HTTP + UDP discovery
                acquireMulticastLock()
                try {
                    val srv = ServerSocket(0)
                    serverSocket = srv
                    localPort = srv.localPort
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
                    // Bluetooth still works even if Wi-Fi is completely disabled!
                }

                active = true
                emitState()

                // Auto-populate paired Bluetooth devices right away
                sc.launch { refreshPairedBluetoothDevices(probeAutomatically = true) }

                pullJob = sc.launch {
                    while (isActive && active) {
                        pullFromReachablePeers()
                        delay(1500L)
                    }
                }
            } catch (_: Exception) {
                stop()
            }
        }
    }

    @SuppressLint("MissingPermission")
    private fun startBluetoothServer(sc: CoroutineScope) {
        try {
            val adapter = getBluetoothAdapter()
            if (adapter == null) {
                btActive = false
                btStatusText = "No Bluetooth hardware"
                return
            }
            if (!adapter.isEnabled) {
                btActive = false
                btStatusText = "Turn Bluetooth ON"
                return
            }
            val srv = adapter.listenUsingInsecureRfcommWithServiceRecord("MV Secret Chat", MV_CHAT_BT_UUID)
            btServerSocket = srv
            btActive = true
            btStatusText = "Bluetooth RFCOMM + BLE ON"
            startBleDiscovery(adapter, sc)
            btAcceptJob = sc.launch {
                while (isActive && active) {
                    try {
                        val client = srv.accept()
                        sc.launch { handleBluetoothClient(client) }
                    } catch (_: Exception) {
                        break
                    }
                }
            }
        } catch (_: SecurityException) {
            btActive = false
            btStatusText = "Grant Bluetooth permission"
        } catch (_: Exception) {
            btActive = false
            btStatusText = "Bluetooth standby"
        }
    }

    /** Ultra-low-power BLE passive advertising & scanning for instant <1s Android MV discovery! */
    @SuppressLint("MissingPermission")
    private fun startBleDiscovery(adapter: BluetoothAdapter, sc: CoroutineScope) {
        try {
            val parcelUuid = ParcelUuid(MV_CHAT_BT_UUID)
            val advertiser = adapter.bluetoothLeAdvertiser
            if (advertiser != null && bleAdvertiseCallback == null) {
                val advSettings = AdvertiseSettings.Builder()
                    .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_POWER)
                    .setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_MEDIUM)
                    .setConnectable(false)
                    .build()
                val advData = AdvertiseData.Builder()
                    .setIncludeDeviceName(false)
                    .addServiceUuid(parcelUuid)
                    .build()
                val cb = object : AdvertiseCallback() {}
                bleAdvertiseCallback = cb
                advertiser.startAdvertising(advSettings, advData, cb)
            }

            val scanner = adapter.bluetoothLeScanner
            if (scanner != null && bleScanCallback == null) {
                val filter = ScanFilter.Builder().setServiceUuid(parcelUuid).build()
                val scanSettings = ScanSettings.Builder()
                    .setScanMode(ScanSettings.SCAN_MODE_LOW_POWER)
                    .build()
                val seenBle = ConcurrentHashMap.newKeySet<String>()
                val cb = object : ScanCallback() {
                    override fun onScanResult(callbackType: Int, result: ScanResult?) {
                        val dev = result?.device ?: return
                        val mac = dev.address?.uppercase() ?: return
                        val name = try { dev.name?.ifBlank { mac } ?: mac } catch (_: Exception) { mac }
                        val paired = try { dev.bondState == BluetoothDevice.BOND_BONDED } catch (_: Exception) { false }
                        btDevicesMap[mac] = MobileBtDevice(name, mac, paired)
                        emitState()
                        if (seenBle.add(mac)) {
                            sc.launch {
                                try { probeBluetoothMac(mac) } catch (_: Exception) {}
                            }
                        }
                    }
                }
                bleScanCallback = cb
                scanner.startScan(listOf(filter), scanSettings, cb)
            }
        } catch (_: Exception) {
            // BLE optional — classic RFCOMM & Wi-Fi continue seamlessly!
        }
    }

    @SuppressLint("MissingPermission")
    private fun stopBleDiscovery() {
        try {
            val adapter = getBluetoothAdapter()
            bleAdvertiseCallback?.let { adapter?.bluetoothLeAdvertiser?.stopAdvertising(it) }
            bleScanCallback?.let { adapter?.bluetoothLeScanner?.stopScan(it) }
        } catch (_: Exception) {}
        bleAdvertiseCallback = null
        bleScanCallback = null
    }

    @SuppressLint("MissingPermission")
    private suspend fun handleBluetoothClient(socket: BluetoothSocket) {
        socket.use { sock ->
            try {
                val peerMac = sock.remoteDevice?.address?.uppercase() ?: ""
                val dis = DataInputStream(BufferedInputStream(sock.inputStream))
                val dos = DataOutputStream(sock.outputStream)

                while (active) {
                    val methodLen = try { dis.readInt() } catch (_: Exception) { break }
                    if (methodLen <= 0 || methodLen > 16) break
                    val methodBytes = ByteArray(methodLen)
                    dis.readFully(methodBytes)

                    val pathLen = dis.readInt()
                    if (pathLen <= 0 || pathLen > 512) break
                    val pathBytes = ByteArray(pathLen)
                    dis.readFully(pathBytes)

                    val bodyLen = dis.readInt()
                    if (bodyLen < 0 || bodyLen > 64 * 1024 * 1024) break
                    val bodyBytes = ByteArray(bodyLen)
                    if (bodyLen > 0) dis.readFully(bodyBytes)

                    val method = String(methodBytes, Charsets.UTF_8).uppercase()
                    val rawTarget = String(pathBytes, Charsets.UTF_8)
                    val (status, respJson) = dispatchChatRoute(method, rawTarget, bodyBytes, "", peerMac)
                    val respBytes = respJson.toString().toByteArray(Charsets.UTF_8)

                    dos.writeInt(status)
                    dos.writeInt(respBytes.size)
                    if (respBytes.isNotEmpty()) dos.write(respBytes)
                    dos.flush()
                }
            } catch (_: Exception) {
                // Client closed RFCOMM stream cleanly
            }
        }
    }

    @SuppressLint("MissingPermission")
    private fun callBluetoothPeer(
        btMac: String,
        method: String,
        path: String,
        body: JSONObject? = null
    ): Pair<Int, JSONObject>? {
        val adapter = getBluetoothAdapter() ?: return null
        if (!adapter.isEnabled) return null
        return try {
            // Cancel active inquiry before connecting (Android Bluetooth best practice!)
            try { if (adapter.isDiscovering) adapter.cancelDiscovery() } catch (_: Exception) {}
            val device = adapter.getRemoteDevice(btMac.uppercase())
            val sock = device.createInsecureRfcommSocketToServiceRecord(MV_CHAT_BT_UUID)
            sock.use { s ->
                s.connect()
                val dos = DataOutputStream(s.outputStream)
                val dis = DataInputStream(BufferedInputStream(s.inputStream))

                val methodBytes = method.toByteArray(Charsets.UTF_8)
                val pathBytes = path.toByteArray(Charsets.UTF_8)
                val bodyBytes = (body?.toString() ?: "").toByteArray(Charsets.UTF_8)

                dos.writeInt(methodBytes.size)
                dos.write(methodBytes)
                dos.writeInt(pathBytes.size)
                dos.write(pathBytes)
                dos.writeInt(bodyBytes.size)
                if (bodyBytes.isNotEmpty()) dos.write(bodyBytes)
                dos.flush()

                val status = dis.readInt()
                val respLen = dis.readInt()
                if (respLen < 0 || respLen > 64 * 1024 * 1024) return null
                val respBytes = ByteArray(respLen)
                if (respLen > 0) dis.readFully(respBytes)
                val respJson = try {
                    JSONObject(String(respBytes, Charsets.UTF_8))
                } catch (_: Exception) {
                    JSONObject()
                }
                status to respJson
            }
        } catch (_: Exception) {
            null
        }
    }

    @SuppressLint("MissingPermission")
    private suspend fun refreshPairedBluetoothDevices(probeAutomatically: Boolean) = withContext(Dispatchers.IO) {
        val adapter = getBluetoothAdapter() ?: return@withContext
        if (!adapter.isEnabled) return@withContext
        try {
            val bonded = adapter.bondedDevices ?: emptySet()
            for (d in bonded) {
                val mac = d.address?.uppercase() ?: continue
                val name = d.name?.takeIf { it.isNotBlank() } ?: mac
                btDevicesMap[mac] = MobileBtDevice(name = name, mac = mac, paired = true)
            }
            emitState()
            if (probeAutomatically) {
                val candidates = btDevicesMap.values
                    .filter { !isLikelyPeripheral(it.name) }
                    .take(5)
                for (dev in candidates) {
                    if (!active) break
                    try { probeBluetoothMac(dev.mac) } catch (_: Exception) {}
                }
            }
        } catch (_: SecurityException) {
            btStatusText = "Grant Bluetooth permission"
            emitState()
        } catch (_: Exception) {}
    }

    private fun isLikelyPeripheral(name: String): Boolean {
        val low = name.lowercase()
        return listOf("mouse", "keyboard", "airpods", "buds", "earbud", "headset", "headphone", "speaker", "watch", "band", "jbl", "sony wh", "bose", "car", "tv")
            .any { low.contains(it) }
    }

    /** Real nearby Bluetooth scan (discovers BOTH paired and nearby unpaired devices over Bluetooth!) */
    @SuppressLint("MissingPermission")
    suspend fun scanBluetoothNearby(): Int = withContext(Dispatchers.IO) {
        ensureStarted()
        btScanMutex.withLock {
            val adapter = getBluetoothAdapter()
                ?: throw IllegalStateException("This device has no Bluetooth adapter")
            if (!adapter.isEnabled) {
                throw IllegalStateException("Turn Bluetooth ON to search nearby people")
            }
            btScanning = true
            btStatusText = "Scanning Bluetooth..."
            emitState()

            // Refresh paired list immediately
            try {
                adapter.bondedDevices?.forEach { d ->
                    val mac = d.address?.uppercase() ?: return@forEach
                    btDevicesMap[mac] = MobileBtDevice(d.name?.ifBlank { mac } ?: mac, mac, paired = true)
                }
                emitState()
            } catch (_: SecurityException) {
                btScanning = false
                btStatusText = "Grant Bluetooth permission"
                emitState()
                throw IllegalStateException("Please allow Nearby Devices / Bluetooth permission")
            }

            // Register live Bluetooth discovery receiver for 5 seconds
            val receiver = object : BroadcastReceiver() {
                override fun onReceive(ctx: Context?, intent: Intent?) {
                    if (intent?.action == BluetoothDevice.ACTION_FOUND) {
                        val dev: BluetoothDevice? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                            intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE, BluetoothDevice::class.java)
                        } else {
                            @Suppress("DEPRECATION")
                            intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE)
                        }
                        val mac = dev?.address?.uppercase() ?: return
                        val name = try { dev.name?.ifBlank { mac } ?: mac } catch (_: Exception) { mac }
                        val paired = try { dev.bondState == BluetoothDevice.BOND_BONDED } catch (_: Exception) { false }
                        btDevicesMap[mac] = MobileBtDevice(name, mac, paired)
                        emitState()
                    }
                }
            }
            btReceiver = receiver
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    context.registerReceiver(receiver, IntentFilter(BluetoothDevice.ACTION_FOUND), Context.RECEIVER_NOT_EXPORTED)
                } else {
                    context.registerReceiver(receiver, IntentFilter(BluetoothDevice.ACTION_FOUND))
                }
                if (adapter.isDiscovering) adapter.cancelDiscovery()
                adapter.startDiscovery()
                delay(5500L)
                if (adapter.isDiscovering) adapter.cancelDiscovery()
            } catch (_: Exception) {
                // Continue with bonded devices if discovery blocked
            } finally {
                try { context.unregisterReceiver(receiver) } catch (_: Exception) {}
                btReceiver = null
            }

            // Probe discovered non-peripheral devices for MV Secret Chat!
            var found = 0
            val candidates = btDevicesMap.values.filter { !isLikelyPeripheral(it.name) }.take(8)
            for (dev in candidates) {
                if (!active) break
                try {
                    probeBluetoothMac(dev.mac)
                    found++
                } catch (_: Exception) {
                    // Device isn't currently running MV Secret Chat
                }
            }

            btScanning = false
            btStatusText = if (btActive) "Bluetooth RFCOMM ON" else "Bluetooth Ready"
            emitState()
            found
        }
    }

    /** Probe a specific Bluetooth MAC for an active MV Secret Chat peer (Phone or PC!) */
    suspend fun probeBluetoothMac(btMac: String): MobileNearbyPeer = withContext(Dispatchers.IO) {
        ensureStarted()
        val cleanMac = btMac.trim().uppercase()
        val res = callBluetoothPeer(cleanMac, "GET", "/mv-chat/profile")
            ?: throw IllegalStateException("Open Secret Chat on that device (Bluetooth)")
        val (status, data) = res
        if (status !in 200..299 || !data.optBoolean("ok", false)) {
            throw IllegalStateException("MV Secret Chat not active on that device")
        }
        val pObj = data.optJSONObject("profile") ?: throw IllegalStateException("Invalid peer profile")
        val pid = pObj.getString("profileId")
        if (pid == ensureProfile().profileId) throw IllegalStateException("That is this device")
        val peer = MobileNearbyPeer(
            profileId = pid,
            displayName = pObj.optString("displayName", "MV User").take(32),
            handle = pObj.optString("handle", "@user").take(24),
            bio = pObj.optString("bio", "").take(60),
            avatarColor = pObj.optString("avatarColor", "#10e87a"),
            deviceType = if (data.optString("deviceType") == "android") "android" else "pc",
            transport = "bluetooth",
            btMac = cleanMac,
            ip = data.optString("localIp", ""),
            port = data.optInt("port", 0),
            lastSeenMs = System.currentTimeMillis()
        )
        nearbyPeers[peer.profileId] = peer
        for (s in sessions.values) {
            if (s.peer.profileId == peer.profileId) {
                s.peer.btMac = cleanMac
                s.peer.transport = "bluetooth"
            }
        }
        emitState()
        peer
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
        } catch (_: Exception) {}
    }

    private fun releaseMulticastLock() {
        try { if (multicastLock?.isHeld == true) multicastLock?.release() } catch (_: Exception) {}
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
                        val prev = nearbyPeers[id]
                        val btMac = obj.optString("bt", "").uppercase().ifBlank { prev?.btMac ?: "" }
                        val peer = MobileNearbyPeer(
                            profileId = id,
                            displayName = obj.optString("n", "MV User").take(32),
                            handle = obj.optString("h", "@user").take(24),
                            bio = obj.optString("bio", "").take(60),
                            avatarColor = obj.optString("c", "#10e87a"),
                            deviceType = if (obj.optString("d") == "android") "android" else "pc",
                            transport = if (prev?.transport == "bluetooth" || btMac.isNotBlank()) "bluetooth" else "wifi",
                            btMac = btMac,
                            ip = ip,
                            port = port,
                            lastSeenMs = System.currentTimeMillis()
                        )
                        nearbyPeers[id] = peer
                        for (s in sessions.values) {
                            if (s.peer.profileId == id) {
                                s.peer.ip = ip
                                s.peer.port = port
                                if (btMac.isNotBlank() && s.peer.btMac.isBlank()) s.peer.btMac = btMac
                            }
                        }
                        if (prev == null || prev.ip != ip || prev.port != port || prev.displayName != peer.displayName) {
                            emitState()
                        }
                    } catch (_: Exception) {}
                }
            }

            beaconJob = sc.launch {
                while (isActive && active) {
                    if (radarVisible) sendBeaconOnce()
                    pruneExpired()
                    delay(3500L)
                }
            }
        } catch (_: Exception) {}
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
        } catch (_: Exception) {}
        try { result.add(InetAddress.getByName("255.255.255.255")) } catch (_: Exception) {}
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
                try { sock.send(DatagramPacket(bytes, bytes.size, addr, MV_CHAT_DISCOVERY_PORT)) } catch (_: Exception) {}
            }
        } catch (_: Exception) {}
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
        synchronized(list) { for (f in list) arr.put(f.toJson()) }
        return arr
    }

    private suspend fun pullFromReachablePeers() {
        if (!active) return
        val me = ensureProfile()
        val encodedId = URLEncoder.encode(me.profileId, "UTF-8")
        for (sess in sessions.values) {
            val p = sess.peer
            try {
                var frames: JSONArray? = null
                if (p.btMac.isNotBlank()) {
                    val res = callBluetoothPeer(p.btMac, "GET", "/mv-chat/pull?forProfileId=$encodedId")
                    if (res != null && res.first in 200..299 && res.second.optBoolean("ok", false)) {
                        frames = res.second.optJSONArray("frames")
                    }
                }
                if (frames == null && p.ip.isNotBlank() && p.port > 0) {
                    val conn = (URL("http://${p.ip}:${p.port}/mv-chat/pull?forProfileId=$encodedId").openConnection() as HttpURLConnection).apply {
                        requestMethod = "GET"
                        connectTimeout = 1500
                        readTimeout = 1800
                    }
                    try {
                        if (conn.responseCode in 200..299) {
                            val data = JSONObject(conn.inputStream.bufferedReader().readText())
                            if (data.optBoolean("ok", false)) frames = data.optJSONArray("frames")
                        }
                    } finally {
                        conn.disconnect()
                    }
                }
                if (frames != null) {
                    for (i in 0 until frames.length()) {
                        val frame = frames.getJSONObject(i)
                        val ep = frame.optString("endpoint")
                        val payload = frame.optJSONObject("body") ?: continue
                        when (ep) {
                            "/mv-chat/invite" -> handleIncomingInvite(payload, p.ip, p.btMac)
                            "/mv-chat/accept" -> handleIncomingAccept(payload)
                            "/mv-chat/decline" -> handleIncomingDecline(payload)
                            "/mv-chat/msg" -> handleIncomingPacket(payload)
                        }
                    }
                }
            } catch (_: Exception) {}
        }
    }

    private fun pruneExpired() {
        val now = System.currentTimeMillis()
        var changed = false
        for ((id, peer) in nearbyPeers) {
            val maxAge = if (peer.transport == "bluetooth") 60_000L else 18_000L
            if (now - peer.lastSeenMs > maxAge) {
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

    /** Accepts Bluetooth MAC (`AA:BB:CC:DD:EE:FF`), `ip:port`, or `MVCHAT:ip:port:btMac` (Bluetooth first!) */
    suspend fun discoverManualIp(ipOrCode: String, portArg: Int = 0): MobileNearbyPeer = withContext(Dispatchers.IO) {
        ensureStarted()
        val raw = ipOrCode.trim()
        if (Regex("^[0-9a-fA-F]{2}(:[0-9a-fA-F]{2}){5}$").matches(raw)) {
            return@withContext probeBluetoothMac(raw)
        }
        var cleanIp = raw
        var port = portArg
        var btMac = ""
        if (raw.uppercase().startsWith("MVCHAT:")) {
            val rest = raw.substring(7)
            val c1 = rest.indexOf(':')
            val c2 = if (c1 >= 0) rest.indexOf(':', c1 + 1) else -1
            cleanIp = if (c1 >= 0) rest.substring(0, c1).trim() else ""
            port = if (c1 >= 0) {
                (if (c2 >= 0) rest.substring(c1 + 1, c2) else rest.substring(c1 + 1)).trim().toIntOrNull() ?: 0
            } else 0
            btMac = if (c2 >= 0) rest.substring(c2 + 1).trim().uppercase() else ""
        } else if (raw.contains(":") && port <= 0) {
            val parts = raw.split(":")
            cleanIp = parts.getOrNull(0)?.trim() ?: ""
            port = parts.getOrNull(1)?.trim()?.toIntOrNull() ?: 0
        }

        // Try Bluetooth first if QR included a Bluetooth MAC!
        if (btMac.isNotBlank() && Regex("^[0-9A-F]{2}(:[0-9A-F]{2}){5}$").matches(btMac)) {
            try {
                return@withContext probeBluetoothMac(btMac)
            } catch (_: Exception) {
                // Fall back to Wi-Fi IP below
            }
        }

        if (cleanIp.isBlank() || port <= 0) {
            throw IllegalArgumentException("Enter Bluetooth MAC or IP:Port")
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
            val data = JSONObject(conn.inputStream.bufferedReader().readText())
            val pObj = data.optJSONObject("profile") ?: throw IllegalStateException("Invalid peer profile")
            val remoteBtMac = data.optString("btMac", "").uppercase().ifBlank { btMac }
            val peer = MobileNearbyPeer(
                profileId = pObj.getString("profileId"),
                displayName = pObj.optString("displayName", "MV User").take(32),
                handle = pObj.optString("handle", "@user").take(24),
                bio = pObj.optString("bio", "").take(60),
                avatarColor = pObj.optString("avatarColor", "#10e87a"),
                deviceType = if (data.optString("deviceType") == "android") "android" else "pc",
                transport = if (remoteBtMac.isNotBlank()) "bluetooth" else "wifi",
                btMac = remoteBtMac,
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
                transport = peer.transport,
                btMac = peer.btMac,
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
        deliverToPeer(sess.peer, "/mv-chat/invite", reqBody, timeoutMs = 5500)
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
        deliverToPeer(sess.peer, "/mv-chat/accept", acceptBody, timeoutMs = 5000)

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
            val step = MvChatCrypto.deriveRatchetStep(chain, seq)

            val payload = JSONObject().apply {
                put("msgId", msgId)
                put("kind", "text")
                put("text", clean)
                put("ttlSec", effectiveTtl)
                put("sentAt", sentAt)
            }
            val packet = MvChatCrypto.encryptPacket(step.msgKey, sess.chatId, me.profileId, seq, payload)
            val via = deliverToPeer(sess.peer, "/mv-chat/msg", packet, timeoutMs = 5500)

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
                        deliveryStatus = if (via == "queued") "sent" else "delivered",
                        expiresAtMs = expires
                    )
                )
                if (sess.messages.size > 120) sess.messages.removeAt(0)
            }
            emitState()
        }
    }

    private suspend fun sendControlPacket(chatId: String, payload: JSONObject) = withContext(Dispatchers.IO) {
        val sess = sessions[chatId] ?: return@withContext
        sess.sendMutex.withLock {
            val chain = sess.sendChainKey ?: return@withContext
            if (sess.status != "active") return@withContext
            val me = ensureProfile()
            val seq = sess.sendSeq
            val step = MvChatCrypto.deriveRatchetStep(chain, seq)
            val packet = MvChatCrypto.encryptPacket(step.msgKey, sess.chatId, me.profileId, seq, payload)
            val via = deliverToPeer(sess.peer, "/mv-chat/msg", packet, timeoutMs = 2500, allowOutbox = false)
            if (via != "failed") {
                chain.fill(0)
                sess.sendChainKey = step.nextChainKey
                sess.sendSeq += 1
            } else {
                step.nextChainKey.fill(0)
            }
        }
    }

    fun sendTyping(chatId: String) {
        val sess = sessions[chatId] ?: return
        if (sess.status != "active") return
        val now = System.currentTimeMillis()
        if (now - sess.lastTypingSentMs < 2600L) return
        sess.lastTypingSentMs = now
        scope?.launch(Dispatchers.IO) {
            sendControlPacket(
                chatId,
                JSONObject().apply {
                    put("msgId", MvChatCrypto.randomHex(6))
                    put("kind", "typing")
                    put("typing", true)
                    put("sentAt", Instant.now().toString())
                }
            )
        }
    }

    suspend fun sendVoiceNote(
        chatId: String,
        audioBytes: ByteArray,
        mimeType: String,
        durationSec: Int
    ) = withContext(Dispatchers.IO) {
        if (audioBytes.isEmpty()) return@withContext
        val sess = sessions[chatId] ?: throw IllegalStateException("Chat not found")
        sess.sendMutex.withLock {
            val chain = sess.sendChainKey ?: throw IllegalStateException("Secret Chat is not active")
            val me = ensureProfile()
            val effectiveTtl = sess.defaultTtlSec
            val msgId = MvChatCrypto.randomHex(6)
            val sentAt = Instant.now().toString()
            val seq = sess.sendSeq
            val dur = durationSec.coerceAtLeast(1)
            val b64 = Base64.encodeToString(audioBytes, Base64.NO_WRAP)
            val step = MvChatCrypto.deriveRatchetStep(chain, seq)
            val payload = JSONObject().apply {
                put("msgId", msgId)
                put("kind", "voice")
                put("text", "Voice Note (${dur}s)")
                put("ttlSec", effectiveTtl)
                put("sentAt", sentAt)
                put("voice", JSONObject().apply {
                    put("audioBase64", b64)
                    put("mimeType", mimeType.ifBlank { "audio/mp4" })
                    put("durationSec", dur)
                })
            }
            val packet = MvChatCrypto.encryptPacket(step.msgKey, sess.chatId, me.profileId, seq, payload)
            val via = deliverToPeer(sess.peer, "/mv-chat/msg", packet, timeoutMs = 20_000)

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
                        kind = "voice",
                        text = "Voice Note (${dur}s)",
                        sentAt = sentAt,
                        deliveryStatus = if (via == "queued") "sent" else "delivered",
                        expiresAtMs = expires,
                        voiceMeta = MobileChatVoiceMeta(audioBytes.copyOf(), mimeType.ifBlank { "audio/mp4" }, dur)
                    )
                )
                if (sess.messages.size > 120) sess.messages.removeAt(0)
            }
            emitState()
        }
    }

    suspend fun sendPhoto(
        chatId: String,
        photoBytes: ByteArray,
        mimeType: String,
        caption: String,
        viewOnce: Boolean
    ) = withContext(Dispatchers.IO) {
        if (photoBytes.isEmpty()) return@withContext
        val sess = sessions[chatId] ?: throw IllegalStateException("Chat not found")
        sess.sendMutex.withLock {
            val chain = sess.sendChainKey ?: throw IllegalStateException("Secret Chat is not active")
            val me = ensureProfile()
            val effectiveTtl = sess.defaultTtlSec
            val msgId = MvChatCrypto.randomHex(6)
            val sentAt = Instant.now().toString()
            val seq = sess.sendSeq
            val b64 = Base64.encodeToString(photoBytes, Base64.NO_WRAP)
            val step = MvChatCrypto.deriveRatchetStep(chain, seq)
            val payload = JSONObject().apply {
                put("msgId", msgId)
                put("kind", "photo")
                put("text", if (viewOnce) "View-Once Photo" else caption.ifBlank { "Encrypted Photo" })
                put("ttlSec", effectiveTtl)
                put("sentAt", sentAt)
                put("photo", JSONObject().apply {
                    put("photoBase64", b64)
                    put("mimeType", mimeType.ifBlank { "image/jpeg" })
                    put("caption", caption)
                    put("viewOnce", viewOnce)
                })
            }
            val packet = MvChatCrypto.encryptPacket(step.msgKey, sess.chatId, me.profileId, seq, payload)
            val via = deliverToPeer(sess.peer, "/mv-chat/msg", packet, timeoutMs = 25_000)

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
                        kind = "photo",
                        text = if (viewOnce) "View-Once Photo" else caption.ifBlank { "Photo" },
                        sentAt = sentAt,
                        deliveryStatus = if (via == "queued") "sent" else "delivered",
                        expiresAtMs = expires,
                        photoMeta = MobileChatPhotoMeta(
                            mimeType = mimeType.ifBlank { "image/jpeg" },
                            caption = caption,
                            viewOnce = viewOnce,
                            consumed = false,
                            photoBytes = if (viewOnce) null else photoBytes.copyOf()
                        )
                    )
                )
                if (sess.messages.size > 120) sess.messages.removeAt(0)
            }
            emitState()
        }
    }

    /** Returns a View-Once photo's bytes ONCE and immediately destroys it from session RAM! */
    fun revealViewOncePhoto(chatId: String, msgId: String): ByteArray? {
        val sess = sessions[chatId] ?: return null
        val raw = sess.pendingViewOncePhotos.remove(msgId) ?: return null
        synchronized(sess.messages) {
            val idx = sess.messages.indexOfFirst { it.msgId == msgId }
            if (idx >= 0) {
                val m = sess.messages[idx]
                sess.messages[idx] = m.copy(
                    photoMeta = m.photoMeta?.copy(consumed = true, photoBytes = null)
                )
            }
        }
        emitState()
        return raw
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
                    } catch (_: Exception) {}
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
            deliverToPeer(sess.peer, "/mv-chat/msg", packet, timeoutMs = 45_000)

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
                folderId = null,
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
            } catch (_: Exception) {}
        } else if (sess.status == "pending-outgoing") {
            deliverToPeer(sess.peer, "/mv-chat/decline", JSONObject().put("chatId", chatId), timeoutMs = 2000)
        }
        wipeSession(sess)
        emitState()
    }

    /** Bluetooth-first delivery with automatic Wi-Fi & reverse-outbox fallback! */
    private fun deliverToPeer(
        peer: MobileChatPeerInfo,
        endpoint: String,
        body: JSONObject,
        timeoutMs: Int,
        allowOutbox: Boolean = true
    ): String {
        // 1. Primary: Bluetooth RFCOMM (zero Wi-Fi!)
        if (peer.btMac.isNotBlank()) {
            val btRes = callBluetoothPeer(peer.btMac, "POST", endpoint, body)
            if (btRes != null && btRes.first in 200..299) return "bluetooth"
        }
        // 2. Backup: Direct Wi-Fi LAN HTTP
        val wifiOk = if (peer.ip.isNotBlank() && peer.port > 0) {
            postJson("http://${peer.ip}:${peer.port}$endpoint", body, timeoutMs)
        } else false
        if (wifiOk) return "wifi"
        if (allowOutbox) {
            enqueueOutbox(peer.profileId, endpoint, body)
            return "queued"
        }
        return "failed"
    }

    private suspend fun dispatchChatRoute(
        method: String,
        rawTarget: String,
        bodyBytes: ByteArray,
        remoteIp: String,
        peerBtMac: String
    ): Pair<Int, JSONObject> {
        val path = rawTarget.substringBefore("?")
        val query = rawTarget.substringAfter("?", "")

        if (method == "GET" && path == "/mv-chat/profile") {
            return 200 to JSONObject().apply {
                put("ok", true)
                put("profile", ensureProfile().toJson())
                put("deviceType", "android")
                put("localIp", detectLocalIpv4())
                put("port", localPort)
            }
        }
        if (method == "GET" && path == "/mv-chat/pull") {
            val forId = query.split("&")
                .firstOrNull { it.startsWith("forProfileId=") }
                ?.substringAfter("=")
                ?.let { URLDecoder.decode(it, "UTF-8") } ?: ""
            return 200 to JSONObject().put("ok", true).put("frames", drainOutbox(forId))
        }
        if (method == "POST" && path == "/mv-chat/invite") {
            return handleIncomingInvite(JSONObject(String(bodyBytes, Charsets.UTF_8)), remoteIp, peerBtMac)
        }
        if (method == "POST" && path == "/mv-chat/accept") {
            return handleIncomingAccept(JSONObject(String(bodyBytes, Charsets.UTF_8)))
        }
        if (method == "POST" && path == "/mv-chat/decline") {
            handleIncomingDecline(JSONObject(String(bodyBytes, Charsets.UTF_8)))
            return 200 to JSONObject().put("ok", true)
        }
        if (method == "POST" && path == "/mv-chat/msg") {
            return handleIncomingPacket(JSONObject(String(bodyBytes, Charsets.UTF_8)))
        }
        return 404 to JSONObject().put("ok", false)
    }

    private fun handleIncomingInvite(
        body: JSONObject,
        remoteIp: String,
        peerBtMac: String
    ): Pair<Int, JSONObject> {
        val chatId = body.optString("chatId")
        val salt = body.optString("saltBase64")
        val pub = body.optString("senderPubSpkiBase64")
        val pObj = body.optJSONObject("senderProfile")
        if (chatId.isBlank() || salt.isBlank() || pub.isBlank() || pObj == null) {
            return 400 to JSONObject().put("ok", false)
        }
        if (sessions.containsKey(chatId)) return 200 to JSONObject().put("ok", true)
        val pid = pObj.getString("profileId")
        val known = nearbyPeers[pid]
        val resolvedBt = peerBtMac.ifBlank { body.optString("senderBtMac", "").uppercase() }.ifBlank { known?.btMac ?: "" }
        val resolvedPort = body.optInt("senderPort", 0).let { if (it > 0) it else (known?.port ?: 0) }
        val transport = if (resolvedBt.isNotBlank()) "bluetooth" else "wifi"
        val peer = MobileChatPeerInfo(
            profileId = pid,
            displayName = pObj.optString("displayName", "Nearby User").take(32),
            handle = pObj.optString("handle", "@user").take(24),
            avatarColor = pObj.optString("avatarColor", "#10e87a"),
            deviceType = if (body.optString("senderDeviceType") == "android") "android" else "pc",
            transport = transport,
            btMac = resolvedBt,
            ip = remoteIp.ifBlank { known?.ip ?: "" },
            port = resolvedPort
        )
        sessions[chatId] = InternalMobileChatSession(
            chatId = chatId,
            status = "pending-incoming",
            peer = peer,
            saltBase64 = salt,
            peerPubSpkiBase64 = pub
        )
        pushNotice("${peer.displayName} invited you over ${if (transport == "bluetooth") "Bluetooth" else "Wi-Fi"}")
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

            if (kind == "typing") {
                sess.peerTypingUntilMs = if (plain.optBoolean("typing", true)) System.currentTimeMillis() + 4500L else 0L
                emitState()
                return@withLock 200 to JSONObject().put("ok", true)
            }

            if (kind == "read-ack") {
                synchronized(sess.messages) {
                    for (i in sess.messages.indices) {
                        val m = sess.messages[i]
                        if (m.fromMe && m.deliveryStatus != "read") {
                            sess.messages[i] = m.copy(deliveryStatus = "read")
                        }
                    }
                }
                emitState()
                return@withLock 200 to JSONObject().put("ok", true)
            }

            sess.peerTypingUntilMs = 0L

            val msgId = plain.optString("msgId").ifBlank { MvChatCrypto.randomHex(6) }
            val ttl = plain.optInt("ttlSec", 0)
            val expires = if (ttl > 0) System.currentTimeMillis() + ttl * 1000L else null
            var shareMeta: MobileChatVaultShareMeta? = null
            var voiceMeta: MobileChatVoiceMeta? = null
            var photoMeta: MobileChatPhotoMeta? = null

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
            } else if (kind == "voice") {
                val vo = plain.optJSONObject("voice")
                val b64 = vo?.optString("audioBase64", "") ?: ""
                if (b64.isNotBlank()) {
                    val raw = Base64.decode(b64, Base64.DEFAULT)
                    voiceMeta = MobileChatVoiceMeta(
                        audioBytes = raw,
                        mimeType = vo?.optString("mimeType", "audio/mp4") ?: "audio/mp4",
                        durationSec = (vo?.optInt("durationSec", 1) ?: 1).coerceAtLeast(1)
                    )
                }
            } else if (kind == "photo") {
                val po = plain.optJSONObject("photo")
                val b64 = po?.optString("photoBase64", "") ?: ""
                if (b64.isNotBlank()) {
                    val raw = Base64.decode(b64, Base64.DEFAULT)
                    val vo = po?.optBoolean("viewOnce", false) ?: false
                    if (vo) {
                        sess.pendingViewOncePhotos[msgId] = raw
                        photoMeta = MobileChatPhotoMeta(
                            mimeType = po?.optString("mimeType", "image/jpeg") ?: "image/jpeg",
                            caption = po?.optString("caption", "") ?: "",
                            viewOnce = true,
                            consumed = false,
                            photoBytes = null
                        )
                    } else {
                        photoMeta = MobileChatPhotoMeta(
                            mimeType = po?.optString("mimeType", "image/jpeg") ?: "image/jpeg",
                            caption = po?.optString("caption", "") ?: "",
                            viewOnce = false,
                            consumed = false,
                            photoBytes = raw
                        )
                    }
                }
            }

            val uiKind = when (kind) {
                "vault-share", "voice", "photo" -> kind
                else -> "text"
            }

            synchronized(sess.messages) {
                sess.messages.add(
                    MobileChatUiMessage(
                        msgId = msgId,
                        chatId = sess.chatId,
                        senderId = senderId,
                        fromMe = false,
                        kind = uiKind,
                        text = plain.optString("text", ""),
                        sentAt = plain.optString("sentAt", Instant.now().toString()),
                        expiresAtMs = expires,
                        vaultShareMeta = shareMeta,
                        voiceMeta = voiceMeta,
                        photoMeta = photoMeta
                    )
                )
                if (sess.messages.size > 120) sess.messages.removeAt(0)
            }
            if (!radarVisible) {
                sess.unreadCount += 1
            } else {
                scope?.launch(Dispatchers.IO) {
                    sendControlPacket(
                        sess.chatId,
                        JSONObject().apply {
                            put("msgId", MvChatCrypto.randomHex(6))
                            put("kind", "read-ack")
                            put("readUpToMsgId", msgId)
                            put("sentAt", Instant.now().toString())
                        }
                    )
                }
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

                val (code, payload) = dispatchChatRoute(method, rawTarget, bodyBytes, remoteIp, "")
                writeHttpJson(out, code, payload)
            } catch (_: Exception) {}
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
        sess.pendingViewOncePhotos.values.forEach { it.fill(0) }
        sess.pendingViewOncePhotos.clear()
    }

    @SuppressLint("MissingPermission")
    fun stop() {
        active = false
        radarVisible = false
        btActive = false
        btScanning = false
        stopBleDiscovery()
        acceptJob?.cancel()
        btAcceptJob?.cancel()
        udpRecvJob?.cancel()
        beaconJob?.cancel()
        pullJob?.cancel()
        acceptJob = null
        btAcceptJob = null
        udpRecvJob = null
        beaconJob = null
        pullJob = null
        try { btReceiver?.let { context.unregisterReceiver(it) } } catch (_: Exception) {}
        btReceiver = null
        try { getBluetoothAdapter()?.let { if (it.isDiscovering) it.cancelDiscovery() } } catch (_: Exception) {}
        releaseMulticastLock()
        try { btServerSocket?.close() } catch (_: Exception) {}
        try { serverSocket?.close() } catch (_: Exception) {}
        try { udpSocket?.close() } catch (_: Exception) {}
        btServerSocket = null
        serverSocket = null
        udpSocket = null
        localPort = 0
        for (sess in sessions.values) wipeSession(sess)
        sessions.clear()
        nearbyPeers.clear()
        btDevicesMap.clear()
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
                peerTyping = s.peerTypingUntilMs > now,
                verifiedContact = isPeerVerified(s.peer.profileId, s.safetyCode),
                messages = msgs
            )
        }
        val ip = detectLocalIpv4()
        val code = if (active && localPort > 0) "MVCHAT:$ip:$localPort" else ""
        _state.value = MobileChatState(
            active = active,
            radarVisible = radarVisible,
            btActive = btActive,
            btScanning = btScanning,
            btStatusText = btStatusText,
            btDevices = btDevicesMap.values.sortedWith(compareByDescending<MobileBtDevice> { it.paired }.thenBy { it.name.lowercase() }),
            localIp = ip,
            port = localPort,
            connectCode = code,
            totalUnread = totalUnread,
            lastNotice = lastNotice,
            profile = ensureProfile(),
            nearbyPeers = nearbyPeers.values.sortedWith(compareBy<MobileNearbyPeer> { if (it.transport == "bluetooth") 0 else 1 }.thenBy { it.displayName.lowercase() }),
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
