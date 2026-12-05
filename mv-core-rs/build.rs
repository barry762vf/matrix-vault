fn main() {
    #[cfg(windows)]
    {
        if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
            let mut res = winresource::WindowsResource::new();
            res.set("ProductName", "MV — Matrix Vault");
            res.set("FileDescription", "MV Matrix Vault Bluetooth RFCOMM Bridge");
            res.set("CompanyName", "MV Open Source Contributors");
            res.set("LegalCopyright", "Copyright (C) 2026 MV Open Source Contributors (GPL-3.0)");
            res.set("OriginalFilename", "mv-bt-bridge.exe");
            res.set("InternalName", "mv-bt-bridge");
            let _ = res.compile();
        }
    }
}
