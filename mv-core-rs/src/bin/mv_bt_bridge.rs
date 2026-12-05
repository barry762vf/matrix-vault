//! MV Drop Native Windows Bluetooth RFCOMM Bridge (`mv-bt-bridge.exe`)
//!
//! Advertises MV's exact SDP service UUID (`a7d93e10-4b2f-4e9c-9a18-0d6c2f7b1101`) over Windows
//! Bluetooth RFCOMM so Android phones running MV Mobile can perform 100% offline QuickShare
//! Bidirectional Auto-Sync with ZERO Wi-Fi, ZERO router, and ZERO cloud.
//!
//! Security model:
//! - This bridge is a dumb encrypted-frame transport tunnel to `127.0.0.1:<local_http_port>`.
//! - All vault payloads are already authenticated & encrypted end-to-end with Ephemeral ECDH P-256
//!   + Private Pairing Code + HKDF-SHA256 + AES-256-GCM inside MV Drop Protocol v1.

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
        BluetoothEnableIncomingConnections, BluetoothFindFirstRadio, BluetoothFindRadioClose,
        BluetoothGetRadioInfo, BLUETOOTH_FIND_RADIO_PARAMS, BLUETOOTH_RADIO_INFO,
        BTHPROTO_RFCOMM, SOCKADDR_BTH,
    };
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::Networking::WinSock::{
        accept, bind, closesocket, getsockname, listen, recv, send, socket, WSACleanup,
        WSAGetLastError, WSASetServiceW, WSAStartup, CSADDR_INFO, INVALID_SOCKET,
        RNRSERVICE_REGISTER, SOCKET, SOCKET_ADDRESS, SOCKET_ERROR, SOCK_STREAM, WSADATA,
        WSAQUERYSETW,
    };

    const AF_BTH: u16 = 32;
    const NS_BTH: u32 = 16;
    const BT_PORT_ANY: u32 = 0xFFFF_FFFF;

    /// MV Drop Bluetooth RFCOMM UUID: a7d93e10-4b2f-4e9c-9a18-0d6c2f7b1101
    const MV_BT_GUID: GUID = GUID {
        data1: 0xa7d9_3e10,
        data2: 0x4b2f,
        data3: 0x4e9c,
        data4: [0x9a, 0x18, 0x0d, 0x6c, 0x2f, 0x7b, 0x11, 0x01],
    };

    const MAX_FRAME_BYTES: usize = 210 * 1024 * 1024;

    fn to_wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn detect_local_bt_mac() -> Option<String> {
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
            // Ensure Windows Bluetooth radio accepts incoming Android RFCOMM connections
            let _ = BluetoothEnableIncomingConnections(h_radio, 1);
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
        method: &str,
        path: &str,
        body: &[u8],
    ) -> (u32, Vec<u8>) {
        // Only permit MV Drop API routes
        if !path.starts_with("/mv-drop/") || (method != "GET" && method != "POST") {
            return (403, br#"{"error":"Forbidden route"}"#.to_vec());
        }

        let Ok(mut stream) = TcpStream::connect(("127.0.0.1", port)) else {
            return (502, br#"{"error":"MV Drop local server unreachable"}"#.to_vec());
        };
        let _ = stream.set_read_timeout(Some(Duration::from_secs(90)));
        let _ = stream.set_write_timeout(Some(Duration::from_secs(90)));

        let header = format!(
            "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            body.len()
        );
        if stream.write_all(header.as_bytes()).is_err() || stream.write_all(body).is_err() {
            return (502, br#"{"error":"Failed writing to local MV Drop server"}"#.to_vec());
        }

        let mut raw_resp = Vec::new();
        if stream.read_to_end(&mut raw_resp).is_err() {
            return (502, br#"{"error":"Failed reading local MV Drop response"}"#.to_vec());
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
        let is_chunked = head_str
            .lines()
            .any(|l| l.to_ascii_lowercase().starts_with("transfer-encoding:") && l.to_ascii_lowercase().contains("chunked"));
        let body_slice = &raw_resp[sep + 4..];
        let body_bytes = if is_chunked {
            decode_chunked(body_slice)
        } else {
            body_slice.to_vec()
        };
        (status, body_bytes)
    }

    fn handle_bt_client(client_sock: SOCKET, local_port: u16) {
        loop {
            let Ok(method_bytes) = read_sized_bytes(client_sock, 16) else {
                break;
            };
            let Ok(path_bytes) = read_sized_bytes(client_sock, 256) else {
                break;
            };
            let Ok(body_bytes) = read_sized_bytes(client_sock, MAX_FRAME_BYTES) else {
                break;
            };

            let method = String::from_utf8_lossy(&method_bytes);
            let path = String::from_utf8_lossy(&path_bytes);
            let (status, resp_body) =
                forward_to_local_http(local_port, &method, &path, &body_bytes);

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

    pub fn run() {
        let port: u16 = env::args()
            .nth(1)
            .and_then(|s| s.parse().ok())
            .unwrap_or(45821);

        unsafe {
            let mut wsa: WSADATA = zeroed();
            if WSAStartup(0x0202, &mut wsa) != 0 {
                println!(r#"{{"ready":false,"error":"WSAStartup failed"}}"#);
                return;
            }

            let bt_mac = detect_local_bt_mac().unwrap_or_default();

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
                    r#"{{"ready":false,"error":"Bluetooth bind failed (WSA {}). Is Bluetooth turned ON?"}}"#,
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

            if listen(listen_sock, 4) == SOCKET_ERROR {
                let code = WSAGetLastError();
                println!(r#"{{"ready":false,"error":"Bluetooth listen failed (WSA {})"}}"#, code);
                closesocket(listen_sock);
                WSACleanup();
                return;
            }

            let mut service_name = to_wide("MV Drop Encrypted QuickShare");
            let mut comment = to_wide("Zero-Knowledge Offline Vault QuickShare");
            let mut guid = MV_BT_GUID;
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
                let client = accept(listen_sock, null_mut(), null_mut());
                if client == INVALID_SOCKET {
                    break;
                }
                thread::spawn(move || {
                    handle_bt_client(client, port);
                });
            }

            closesocket(listen_sock);
            WSACleanup();
        }
    }
}

#[cfg(windows)]
fn main() {
    win_bt::run();
}
