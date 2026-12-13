//! MV Native Windows Bluetooth RFCOMM Bridge (`mv-bt-bridge.exe`)
//!
//! Modes:
//! 1. `mv-bt-bridge.exe <http_port>`
//!    Advertises MV Drop UUID (`a7d93e10-4b2f-4e9c-9a18-0d6c2f7b1101`) & forwards `/mv-drop/*`.
//! 2. `mv-bt-bridge.exe --chat-server <http_port>`
//!    Advertises MV Secret Chat UUID (`a7d93e10-4b2f-4e9c-9a18-0d6c2f7b1102`) & forwards `/mv-chat/*`
//!    with `X-MV-BT-MAC` peer header so PC <-> Phone & PC <-> PC Secret Chat works 100% over Bluetooth!
//! 3. `mv-bt-bridge.exe --scan [--inquiry]`
//!    Enumerates paired + nearby Windows Bluetooth devices as JSON.
//! 4. `mv-bt-bridge.exe --call <MAC> <METHOD> <PATH> [timeout_ms]`
//!    Connects outbound over Windows Bluetooth RFCOMM to `MV Secret Chat` UUID on `<MAC>`,
//!    reads optional request body from stdin, and writes `<status>\n<body>` to stdout.
//!
//! Security model:
//! - Transport bridge only — all Secret Chat & MV Drop payloads are already end-to-end
//!   encrypted with Ephemeral ECDH P-256 + HKDF-SHA256 + Forward-Secret Ratchet + AES-256-GCM.

#[cfg(not(windows))]
fn main() {
    eprintln!("mv-bt-bridge is Windows-only");
}

#[cfg(windows)]
mod win_bt {
    use std::env;
    use std::io::{self, Read, Write};
    use std::mem::{size_of, zeroed};
    use std::net::TcpStream;
    use std::ptr::null_mut;
    use std::thread;
    use std::time::Duration;

    use windows_sys::core::GUID;
    use windows_sys::Win32::Devices::Bluetooth::{
        BluetoothEnableDiscovery, BluetoothEnableIncomingConnections, BluetoothFindDeviceClose,
        BluetoothFindFirstDevice, BluetoothFindFirstRadio, BluetoothFindNextDevice,
        BluetoothFindRadioClose, BluetoothGetRadioInfo, BLUETOOTH_DEVICE_INFO,
        BLUETOOTH_DEVICE_SEARCH_PARAMS, BLUETOOTH_FIND_RADIO_PARAMS, BLUETOOTH_RADIO_INFO,
        BTHPROTO_RFCOMM, SOCKADDR_BTH,
    };
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::Networking::WinSock::{
        accept, bind, closesocket, connect, getsockname, listen, recv, send, setsockopt, socket,
        WSACleanup, WSAGetLastError, WSASetServiceW, WSAStartup, CSADDR_INFO, INVALID_SOCKET,
        RNRSERVICE_REGISTER, SOCKET, SOCKET_ADDRESS, SOCKET_ERROR, SOCK_STREAM, SOL_SOCKET,
        SO_RCVTIMEO, SO_SNDTIMEO, WSADATA, WSAQUERYSETW,
    };

    const AF_BTH: u16 = 32;
    const NS_BTH: u32 = 16;
    const BT_PORT_ANY: u32 = 0xFFFF_FFFF;

    /// MV Drop Bluetooth RFCOMM UUID: a7d93e10-4b2f-4e9c-9a18-0d6c2f7b1101
    const MV_DROP_BT_GUID: GUID = GUID {
        data1: 0xa7d9_3e10,
        data2: 0x4b2f,
        data3: 0x4e9c,
        data4: [0x9a, 0x18, 0x0d, 0x6c, 0x2f, 0x7b, 0x11, 0x01],
    };

    /// MV Secret Chat Bluetooth RFCOMM UUID: a7d93e10-4b2f-4e9c-9a18-0d6c2f7b1102
    const MV_CHAT_BT_GUID: GUID = GUID {
        data1: 0xa7d9_3e10,
        data2: 0x4b2f,
        data3: 0x4e9c,
        data4: [0x9a, 0x18, 0x0d, 0x6c, 0x2f, 0x7b, 0x11, 0x02],
    };

    const MAX_FRAME_BYTES: usize = 210 * 1024 * 1024;

    fn to_wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn format_bt_mac_u64(addr: u64) -> String {
        format!(
            "{:02X}:{:02X}:{:02X}:{:02X}:{:02X}:{:02X}",
            (addr >> 40) & 0xFF,
            (addr >> 32) & 0xFF,
            (addr >> 24) & 0xFF,
            (addr >> 16) & 0xFF,
            (addr >> 8) & 0xFF,
            addr & 0xFF
        )
    }

    fn parse_bt_mac(mac: &str) -> Option<u64> {
        let hex: String = mac.chars().filter(|c| c.is_ascii_hexdigit()).collect();
        if hex.len() != 12 {
            return None;
        }
        u64::from_str_radix(&hex, 16).ok()
    }

    fn json_escape(s: &str) -> String {
        let mut out = String::with_capacity(s.len());
        for ch in s.chars() {
            match ch {
                '"' => out.push_str("\\\""),
                '\\' => out.push_str("\\\\"),
                '\n' => out.push_str("\\n"),
                '\r' => out.push_str("\\r"),
                '\t' => out.push_str("\\t"),
                c if (c as u32) < 0x20 => {}
                c => out.push(c),
            }
        }
        out
    }

    fn detect_local_bt_mac(enable_discovery: bool) -> Option<String> {
        unsafe {
            let params = BLUETOOTH_FIND_RADIO_PARAMS {
                dwSize: size_of::<BLUETOOTH_FIND_RADIO_PARAMS>() as u32,
            };
            let mut h_radio: HANDLE = null_mut();
            let h_find = BluetoothFindFirstRadio(&params, &mut h_radio);
            if h_find.is_null() || h_radio.is_null() {
                return None;
            }
            let mut info: BLUETOOTH_RADIO_INFO = zeroed();
            info.dwSize = size_of::<BLUETOOTH_RADIO_INFO>() as u32;
            let res = BluetoothGetRadioInfo(h_radio, &mut info);
            let _ = BluetoothEnableIncomingConnections(h_radio, 1);
            if enable_discovery {
                let _ = BluetoothEnableDiscovery(h_radio, 1);
            }
            CloseHandle(h_radio);
            BluetoothFindRadioClose(h_find);
            if res != 0 {
                return None;
            }
            let b = info.address.Anonymous.rgBytes;
            Some(format!(
                "{:02X}:{:02X}:{:02X}:{:02X}:{:02X}:{:02X}",
                b[5], b[4], b[3], b[2], b[1], b[0]
            ))
        }
    }

    fn sock_read_exact(sock: SOCKET, buf: &mut [u8]) -> io::Result<()> {
        let mut offset = 0;
        while offset < buf.len() {
            let chunk = &mut buf[offset..];
            let max_len = chunk.len().min(i32::MAX as usize) as i32;
            let n = unsafe { recv(sock, chunk.as_mut_ptr(), max_len, 0) };
            if n == 0 {
                return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "BT socket EOF"));
            }
            if n < 0 {
                let code = unsafe { WSAGetLastError() };
                return Err(io::Error::other(format!("BT recv error {code}")));
            }
            offset += n as usize;
        }
        Ok(())
    }

    fn sock_write_all(sock: SOCKET, mut buf: &[u8]) -> io::Result<()> {
        while !buf.is_empty() {
            let max_len = buf.len().min(64 * 1024) as i32;
            let n = unsafe { send(sock, buf.as_ptr(), max_len, 0) };
            if n <= 0 {
                let code = unsafe { WSAGetLastError() };
                return Err(io::Error::other(format!("BT send error {code}")));
            }
            buf = &buf[n as usize..];
        }
        Ok(())
    }

    fn read_u32_be(sock: SOCKET) -> io::Result<u32> {
        let mut b = [0u8; 4];
        sock_read_exact(sock, &mut b)?;
        Ok(u32::from_be_bytes(b))
    }

    fn write_u32_be(sock: SOCKET, val: u32) -> io::Result<()> {
        sock_write_all(sock, &val.to_be_bytes())
    }

    fn write_sized_bytes(sock: SOCKET, data: &[u8]) -> io::Result<()> {
        write_u32_be(sock, data.len() as u32)?;
        if !data.is_empty() {
            sock_write_all(sock, data)?;
        }
        Ok(())
    }

    fn read_sized_bytes(sock: SOCKET, max_bytes: usize) -> io::Result<Vec<u8>> {
        let len = read_u32_be(sock)? as usize;
        if len > max_bytes {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "Bluetooth frame exceeds safety limit",
            ));
        }
        let mut buf = vec![0u8; len];
        if len > 0 {
            sock_read_exact(sock, &mut buf)?;
        }
        Ok(buf)
    }

    fn decode_chunked(raw: &[u8]) -> Vec<u8> {
        let mut out = Vec::new();
        let mut pos = 0;
        while pos < raw.len() {
            let Some(crlf) = raw[pos..].windows(2).position(|w| w == b"\r\n") else {
                break;
            };
            let line = std::str::from_utf8(&raw[pos..pos + crlf]).unwrap_or("").trim();
            let size_hex = line.split(';').next().unwrap_or("").trim();
            let Ok(chunk_len) = usize::from_str_radix(size_hex, 16) else {
                break;
            };
            pos += crlf + 2;
            if chunk_len == 0 {
                break;
            }
            let end = (pos + chunk_len).min(raw.len());
            out.extend_from_slice(&raw[pos..end]);
            pos = (end + 2).min(raw.len());
        }
        out
    }

    fn forward_to_local_http(
        port: u16,
        allowed_prefix: &str,
        peer_mac: &str,
        method: &str,
        path: &str,
        body: &[u8],
    ) -> (u32, Vec<u8>) {
        if !path.starts_with(allowed_prefix) || (method != "GET" && method != "POST") {
            return (403, br#"{"error":"Forbidden route"}"#.to_vec());
        }

        let Ok(mut stream) = TcpStream::connect(("127.0.0.1", port)) else {
            return (502, br#"{"error":"Local MV server unreachable"}"#.to_vec());
        };
        let _ = stream.set_read_timeout(Some(Duration::from_secs(90)));
        let _ = stream.set_write_timeout(Some(Duration::from_secs(90)));

        let header = format!(
            "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\nX-MV-BT-MAC: {peer_mac}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            body.len()
        );
        if stream.write_all(header.as_bytes()).is_err() || stream.write_all(body).is_err() {
            return (502, br#"{"error":"Failed writing to local MV server"}"#.to_vec());
        }

        let mut raw_resp = Vec::new();
        if stream.read_to_end(&mut raw_resp).is_err() {
            return (502, br#"{"error":"Failed reading local MV response"}"#.to_vec());
        }

        let Some(sep) = raw_resp.windows(4).position(|w| w == b"\r\n\r\n") else {
            return (502, br#"{"error":"Malformed local HTTP response"}"#.to_vec());
        };
        let head_str = String::from_utf8_lossy(&raw_resp[..sep]);
        let status = head_str
            .lines()
            .next()
            .and_then(|l| l.split_whitespace().nth(1))
            .and_then(|code| code.parse::<u32>().ok())
            .unwrap_or(500);
        let is_chunked = head_str.lines().any(|l| {
            let low = l.to_ascii_lowercase();
            low.starts_with("transfer-encoding:") && low.contains("chunked")
        });
        let body_slice = &raw_resp[sep + 4..];
        let body_bytes = if is_chunked {
            decode_chunked(body_slice)
        } else {
            body_slice.to_vec()
        };
        (status, body_bytes)
    }

    fn handle_bt_client(
        client_sock: SOCKET,
        local_port: u16,
        allowed_prefix: &'static str,
        peer_mac: String,
    ) {
        loop {
            let Ok(method_bytes) = read_sized_bytes(client_sock, 16) else {
                break;
            };
            let Ok(path_bytes) = read_sized_bytes(client_sock, 512) else {
                break;
            };
            let Ok(body_bytes) = read_sized_bytes(client_sock, MAX_FRAME_BYTES) else {
                break;
            };

            let method = String::from_utf8_lossy(&method_bytes);
            let path = String::from_utf8_lossy(&path_bytes);
            let (status, resp_body) = forward_to_local_http(
                local_port,
                allowed_prefix,
                &peer_mac,
                &method,
                &path,
                &body_bytes,
            );

            if write_u32_be(client_sock, status).is_err()
                || write_u32_be(client_sock, resp_body.len() as u32).is_err()
                || sock_write_all(client_sock, &resp_body).is_err()
            {
                break;
            }
        }
        unsafe {
            closesocket(client_sock);
        }
    }

    fn run_scan(issue_inquiry: bool) {
        unsafe {
            let mut params: BLUETOOTH_DEVICE_SEARCH_PARAMS = zeroed();
            params.dwSize = size_of::<BLUETOOTH_DEVICE_SEARCH_PARAMS>() as u32;
            params.fReturnAuthenticated = 1;
            params.fReturnRemembered = 1;
            params.fReturnUnknown = 1;
            params.fReturnConnected = 1;
            params.fIssueInquiry = if issue_inquiry { 1 } else { 0 };
            params.cTimeoutMultiplier = if issue_inquiry { 3 } else { 1 };
            params.hRadio = null_mut();

            let mut dev: BLUETOOTH_DEVICE_INFO = zeroed();
            dev.dwSize = size_of::<BLUETOOTH_DEVICE_INFO>() as u32;

            let mut entries = Vec::<String>::new();
            let h_find = BluetoothFindFirstDevice(&params, &mut dev);
            if !h_find.is_null() {
                loop {
                    let b = dev.Address.Anonymous.rgBytes;
                    let mac = format!(
                        "{:02X}:{:02X}:{:02X}:{:02X}:{:02X}:{:02X}",
                        b[5], b[4], b[3], b[2], b[1], b[0]
                    );
                    let end = dev
                        .szName
                        .iter()
                        .position(|&c| c == 0)
                        .unwrap_or(dev.szName.len());
                    let name = String::from_utf16_lossy(&dev.szName[..end]);
                    let clean_name = if name.trim().is_empty() {
                        mac.clone()
                    } else {
                        name.trim().to_string()
                    };
                    entries.push(format!(
                        r#"{{"name":"{}","mac":"{}","connected":{},"paired":{}}}"#,
                        json_escape(&clean_name),
                        mac,
                        if dev.fConnected != 0 { "true" } else { "false" },
                        if dev.fAuthenticated != 0 { "true" } else { "false" }
                    ));

                    dev = zeroed();
                    dev.dwSize = size_of::<BLUETOOTH_DEVICE_INFO>() as u32;
                    if BluetoothFindNextDevice(h_find, &mut dev) == 0 {
                        break;
                    }
                }
                BluetoothFindDeviceClose(h_find);
            }
            println!("[{}]", entries.join(","));
        }
    }

    fn run_client_call(mac_str: &str, method: &str, path: &str, timeout_ms: i32) {
        let Some(bt_addr) = parse_bt_mac(mac_str) else {
            eprintln!("Invalid Bluetooth MAC");
            std::process::exit(2);
        };
        let mut req_body = Vec::new();
        let _ = io::stdin().read_to_end(&mut req_body);

        unsafe {
            let mut wsa: WSADATA = zeroed();
            if WSAStartup(0x0202, &mut wsa) != 0 {
                eprintln!("WSAStartup failed");
                std::process::exit(3);
            }
            let sock = socket(AF_BTH as i32, SOCK_STREAM, BTHPROTO_RFCOMM as i32);
            if sock == INVALID_SOCKET {
                eprintln!("Bluetooth socket unavailable");
                WSACleanup();
                std::process::exit(4);
            }

            let tv = timeout_ms.max(1500);
            let _ = setsockopt(
                sock,
                SOL_SOCKET,
                SO_RCVTIMEO,
                &tv as *const i32 as *const u8,
                size_of::<i32>() as i32,
            );
            let _ = setsockopt(
                sock,
                SOL_SOCKET,
                SO_SNDTIMEO,
                &tv as *const i32 as *const u8,
                size_of::<i32>() as i32,
            );

            let mut addr: SOCKADDR_BTH = zeroed();
            addr.addressFamily = AF_BTH;
            addr.btAddr = bt_addr;
            addr.serviceClassId = MV_CHAT_BT_GUID;
            addr.port = 0;

            if connect(
                sock,
                &addr as *const SOCKADDR_BTH as *const _,
                size_of::<SOCKADDR_BTH>() as i32,
            ) == SOCKET_ERROR
            {
                let code = WSAGetLastError();
                eprintln!("Bluetooth RFCOMM connect failed (WSA {code})");
                closesocket(sock);
                WSACleanup();
                std::process::exit(5);
            }

            let rpc_res = (|| -> io::Result<(u32, Vec<u8>)> {
                write_sized_bytes(sock, method.as_bytes())?;
                write_sized_bytes(sock, path.as_bytes())?;
                write_sized_bytes(sock, &req_body)?;
                let status = read_u32_be(sock)?;
                let resp = read_sized_bytes(sock, MAX_FRAME_BYTES)?;
                Ok((status, resp))
            })();

            closesocket(sock);
            WSACleanup();

            match rpc_res {
                Ok((status, resp)) => {
                    let mut out = io::stdout().lock();
                    let _ = writeln!(out, "{status}");
                    let _ = out.write_all(&resp);
                    let _ = out.flush();
                }
                Err(e) => {
                    eprintln!("Bluetooth RPC failed: {e}");
                    std::process::exit(6);
                }
            }
        }
    }

    fn run_server(port: u16, chat_mode: bool) {
        let (service_guid, allowed_prefix, svc_name, svc_comment) = if chat_mode {
            (
                MV_CHAT_BT_GUID,
                "/mv-chat/",
                "MV Secret Chat Encrypted Bluetooth",
                "Zero-Knowledge Offline E2EE Bluetooth Secret Chat",
            )
        } else {
            (
                MV_DROP_BT_GUID,
                "/mv-drop/",
                "MV Drop Encrypted QuickShare",
                "Zero-Knowledge Offline Vault QuickShare",
            )
        };

        unsafe {
            let mut wsa: WSADATA = zeroed();
            if WSAStartup(0x0202, &mut wsa) != 0 {
                println!(r#"{{"ready":false,"error":"WSAStartup failed"}}"#);
                return;
            }

            let bt_mac = detect_local_bt_mac(chat_mode).unwrap_or_default();

            let listen_sock = socket(AF_BTH as i32, SOCK_STREAM, BTHPROTO_RFCOMM as i32);
            if listen_sock == INVALID_SOCKET {
                let code = WSAGetLastError();
                println!(
                    r#"{{"ready":false,"error":"Bluetooth RFCOMM socket unavailable (WSA {})"}}"#,
                    code
                );
                WSACleanup();
                return;
            }

            let mut addr: SOCKADDR_BTH = zeroed();
            addr.addressFamily = AF_BTH;
            addr.btAddr = 0;
            addr.port = BT_PORT_ANY;

            if bind(
                listen_sock,
                &addr as *const SOCKADDR_BTH as *const _,
                size_of::<SOCKADDR_BTH>() as i32,
            ) == SOCKET_ERROR
            {
                let code = WSAGetLastError();
                println!(
                    r#"{{"ready":false,"error":"Bluetooth bind failed (WSA {}). Turn Bluetooth ON in Windows Settings."}}"#,
                    code
                );
                closesocket(listen_sock);
                WSACleanup();
                return;
            }

            let mut bound_addr: SOCKADDR_BTH = zeroed();
            let mut addr_len = size_of::<SOCKADDR_BTH>() as i32;
            if getsockname(
                listen_sock,
                &mut bound_addr as *mut SOCKADDR_BTH as *mut _,
                &mut addr_len,
            ) == SOCKET_ERROR
            {
                let code = WSAGetLastError();
                println!(r#"{{"ready":false,"error":"getsockname failed (WSA {})"}}"#, code);
                closesocket(listen_sock);
                WSACleanup();
                return;
            }

            if listen(listen_sock, 8) == SOCKET_ERROR {
                let code = WSAGetLastError();
                println!(r#"{{"ready":false,"error":"Bluetooth listen failed (WSA {})"}}"#, code);
                closesocket(listen_sock);
                WSACleanup();
                return;
            }

            let mut service_name = to_wide(svc_name);
            let mut comment = to_wide(svc_comment);
            let mut guid = service_guid;
            let mut cs_addr = CSADDR_INFO {
                LocalAddr: SOCKET_ADDRESS {
                    lpSockaddr: &mut bound_addr as *mut SOCKADDR_BTH as *mut _,
                    iSockaddrLength: size_of::<SOCKADDR_BTH>() as i32,
                },
                RemoteAddr: SOCKET_ADDRESS {
                    lpSockaddr: &mut bound_addr as *mut SOCKADDR_BTH as *mut _,
                    iSockaddrLength: size_of::<SOCKADDR_BTH>() as i32,
                },
                iSocketType: SOCK_STREAM,
                iProtocol: BTHPROTO_RFCOMM as i32,
            };

            let mut qs: WSAQUERYSETW = zeroed();
            qs.dwSize = size_of::<WSAQUERYSETW>() as u32;
            qs.lpszServiceInstanceName = service_name.as_mut_ptr();
            qs.lpServiceClassId = &mut guid;
            qs.lpszComment = comment.as_mut_ptr();
            qs.dwNameSpace = NS_BTH;
            qs.dwNumberOfCsAddrs = 1;
            qs.lpcsaBuffer = &mut cs_addr;

            if WSASetServiceW(&qs, RNRSERVICE_REGISTER, 0) == SOCKET_ERROR {
                let code = WSAGetLastError();
                println!(
                    r#"{{"ready":false,"error":"Bluetooth SDP registration failed (WSA {})"}}"#,
                    code
                );
                closesocket(listen_sock);
                WSACleanup();
                return;
            }

            let channel = bound_addr.port;
            println!(
                r#"{{"ready":true,"btMac":"{}","channel":{}}}"#,
                bt_mac, channel
            );
            let _ = io::stdout().flush();

            loop {
                let mut peer_addr: SOCKADDR_BTH = zeroed();
                let mut peer_len = size_of::<SOCKADDR_BTH>() as i32;
                let client = accept(
                    listen_sock,
                    &mut peer_addr as *mut SOCKADDR_BTH as *mut _,
                    &mut peer_len,
                );
                if client == INVALID_SOCKET {
                    break;
                }
                let peer_mac = format_bt_mac_u64(peer_addr.btAddr);
                thread::spawn(move || {
                    handle_bt_client(client, port, allowed_prefix, peer_mac);
                });
            }

            closesocket(listen_sock);
            WSACleanup();
        }
    }

    pub fn run() {
        let args: Vec<String> = env::args().collect();
        if args.get(1).map(|s| s.as_str()) == Some("--scan") {
            let inquiry = args.iter().any(|a| a == "--inquiry");
            run_scan(inquiry);
            return;
        }
        if args.get(1).map(|s| s.as_str()) == Some("--call") {
            let mac = args.get(2).map(|s| s.as_str()).unwrap_or("");
            let method = args.get(3).map(|s| s.as_str()).unwrap_or("GET");
            let path = args.get(4).map(|s| s.as_str()).unwrap_or("/mv-chat/profile");
            let timeout = args.get(5).and_then(|s| s.parse::<i32>().ok()).unwrap_or(5000);
            run_client_call(mac, method, path, timeout);
            return;
        }
        if args.get(1).map(|s| s.as_str()) == Some("--chat-server") {
            let port = args.get(2).and_then(|s| s.parse::<u16>().ok()).unwrap_or(45824);
            run_server(port, true);
            return;
        }
        let port: u16 = args
            .get(1)
            .and_then(|s| s.parse().ok())
            .unwrap_or(45821);
        run_server(port, false);
    }
}

#[cfg(windows)]
fn main() {
    win_bt::run();
}
