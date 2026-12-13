use aes_gcm::{
    aead::{Aead, KeyInit, Payload},
    Aes256Gcm, Nonce,
};
use hkdf::Hkdf;
use hmac::{Hmac, Mac};
use pbkdf2::pbkdf2_hmac;
use rand::RngCore;
use sha2::{Digest, Sha256};
#[cfg(target_os = "android")]
use zeroize::Zeroize;

type HmacSha256 = Hmac<Sha256>;

pub const ENGINE_VERSION: &str = "Rust Native Core v2.0.0 (AES-256-GCM + Zeroize)";

pub fn derive_key_pbkdf2(password: &[u8], salt: &[u8], iterations: u32) -> [u8; 32] {
    let mut out = [0u8; 32];
    pbkdf2_hmac::<Sha256>(password, salt, iterations, &mut out);
    out
}

pub fn encrypt_aes_gcm(key: &[u8], plaintext: &[u8], aad: &[u8]) -> Result<Vec<u8>, &'static str> {
    if key.len() != 32 {
        return Err("AES-256-GCM requires a 32-byte key");
    }
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| "Invalid AES key")?;
    let mut nonce_bytes = [0u8; 12];
    rand::thread_rng().fill_bytes(&mut nonce_bytes);
    let nonce = Nonce::from_slice(&nonce_bytes);
    let ct = cipher
        .encrypt(
            nonce,
            Payload {
                msg: plaintext,
                aad,
            },
        )
        .map_err(|_| "AES-256-GCM encryption failed")?;
    let mut framed = Vec::with_capacity(12 + ct.len());
    framed.extend_from_slice(&nonce_bytes);
    framed.extend_from_slice(&ct);
    Ok(framed)
}

pub fn decrypt_aes_gcm(key: &[u8], framed: &[u8], aad: &[u8]) -> Result<Vec<u8>, &'static str> {
    if key.len() != 32 {
        return Err("AES-256-GCM requires a 32-byte key");
    }
    if framed.len() < 28 {
        return Err("Ciphertext frame too short");
    }
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| "Invalid AES key")?;
    let nonce = Nonce::from_slice(&framed[..12]);
    let ct = &framed[12..];
    cipher
        .decrypt(nonce, Payload { msg: ct, aad })
        .map_err(|_| "AES-256-GCM authentication failed")
}

pub fn hkdf_sha256(ikm: &[u8], salt: &[u8], info: &[u8], out_len: usize) -> Result<Vec<u8>, &'static str> {
    let hk = Hkdf::<Sha256>::new(Some(salt), ikm);
    let mut okm = vec![0u8; out_len];
    hk.expand(info, &mut okm)
        .map_err(|_| "HKDF-SHA256 expand failed")?;
    Ok(okm)
}

pub fn hmac_sha256(key: &[u8], data: &[u8]) -> Result<[u8; 32], &'static str> {
    let mut mac = <HmacSha256 as Mac>::new_from_slice(key).map_err(|_| "Invalid HMAC key")?;
    mac.update(data);
    let result = mac.finalize().into_bytes();
    let mut out = [0u8; 32];
    out.copy_from_slice(&result);
    Ok(out)
}

pub fn sha256_hex(data: &[u8]) -> String {
    let digest = Sha256::digest(data);
    let mut hex = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write;
        let _ = write!(&mut hex, "{:02x}", b);
    }
    hex
}

#[cfg(target_os = "android")]
mod android_jni {
    use super::*;
    use jni::objects::{JByteArray, JClass, JString};
    use jni::sys::{jint, jstring};
    use jni::JNIEnv;

    #[no_mangle]
    pub extern "system" fn Java_com_mv_vault_crypto_RustCryptoBridge_nativeEngineVersion(
        env: JNIEnv,
        _class: JClass,
    ) -> jstring {
        env.new_string(ENGINE_VERSION)
            .map(|s| s.into_raw())
            .unwrap_or(std::ptr::null_mut())
    }

    #[no_mangle]
    pub extern "system" fn Java_com_mv_vault_crypto_RustCryptoBridge_nativeDerivePbkdf2<'local>(
        mut env: JNIEnv<'local>,
        _class: JClass<'local>,
        password: JString<'local>,
        salt: JByteArray<'local>,
        iterations: jint,
    ) -> JByteArray<'local> {
        let mut pwd_str: String = match env.get_string(&password) {
            Ok(s) => s.into(),
            Err(_) => return env.new_byte_array(0).unwrap(),
        };
        let salt_bytes = match env.convert_byte_array(&salt) {
            Ok(b) => b,
            Err(_) => {
                pwd_str.zeroize();
                return env.new_byte_array(0).unwrap();
            }
        };
        let mut key = derive_key_pbkdf2(pwd_str.as_bytes(), &salt_bytes, iterations.max(1) as u32);
        pwd_str.zeroize();
        let arr = env.byte_array_from_slice(&key).unwrap();
        key.zeroize();
        arr
    }

    #[no_mangle]
    pub extern "system" fn Java_com_mv_vault_crypto_RustCryptoBridge_nativeEncryptAesGcm<'local>(
        env: JNIEnv<'local>,
        _class: JClass<'local>,
        key: JByteArray<'local>,
        plaintext: JByteArray<'local>,
        aad: JByteArray<'local>,
    ) -> JByteArray<'local> {
        let mut k = env.convert_byte_array(&key).unwrap_or_default();
        let mut p = env.convert_byte_array(&plaintext).unwrap_or_default();
        let a = env.convert_byte_array(&aad).unwrap_or_default();
        let res = encrypt_aes_gcm(&k, &p, &a);
        k.zeroize();
        p.zeroize();
        match res {
            Ok(framed) => env.byte_array_from_slice(&framed).unwrap(),
            Err(_) => env.new_byte_array(0).unwrap(),
        }
    }

    #[no_mangle]
    pub extern "system" fn Java_com_mv_vault_crypto_RustCryptoBridge_nativeDecryptAesGcm<'local>(
        env: JNIEnv<'local>,
        _class: JClass<'local>,
        key: JByteArray<'local>,
        framed: JByteArray<'local>,
        aad: JByteArray<'local>,
    ) -> JByteArray<'local> {
        let mut k = env.convert_byte_array(&key).unwrap_or_default();
        let f = env.convert_byte_array(&framed).unwrap_or_default();
        let a = env.convert_byte_array(&aad).unwrap_or_default();
        let res = decrypt_aes_gcm(&k, &f, &a);
        k.zeroize();
        match res {
            Ok(mut plain) => {
                let arr = env.byte_array_from_slice(&plain).unwrap();
                plain.zeroize();
                arr
            }
            Err(_) => env.new_byte_array(0).unwrap(),
        }
    }

    #[no_mangle]
    pub extern "system" fn Java_com_mv_vault_crypto_RustCryptoBridge_nativeHkdfSha256<'local>(
        env: JNIEnv<'local>,
        _class: JClass<'local>,
        ikm: JByteArray<'local>,
        salt: JByteArray<'local>,
        info: JByteArray<'local>,
        out_len: jint,
    ) -> JByteArray<'local> {
        let mut ikm_b = env.convert_byte_array(&ikm).unwrap_or_default();
        let salt_b = env.convert_byte_array(&salt).unwrap_or_default();
        let info_b = env.convert_byte_array(&info).unwrap_or_default();
        let res = hkdf_sha256(&ikm_b, &salt_b, &info_b, out_len.max(1) as usize);
        ikm_b.zeroize();
        match res {
            Ok(mut derived) => {
                let arr = env.byte_array_from_slice(&derived).unwrap();
                derived.zeroize();
                arr
            }
            Err(_) => env.new_byte_array(0).unwrap(),
        }
    }

    #[no_mangle]
    pub extern "system" fn Java_com_mv_vault_crypto_RustCryptoBridge_nativeHmacSha256<'local>(
        env: JNIEnv<'local>,
        _class: JClass<'local>,
        key: JByteArray<'local>,
        data: JByteArray<'local>,
    ) -> JByteArray<'local> {
        let mut k = env.convert_byte_array(&key).unwrap_or_default();
        let d = env.convert_byte_array(&data).unwrap_or_default();
        let res = hmac_sha256(&k, &d);
        k.zeroize();
        match res {
            Ok(mac) => env.byte_array_from_slice(&mac).unwrap(),
            Err(_) => env.new_byte_array(0).unwrap(),
        }
    }

    #[no_mangle]
    pub extern "system" fn Java_com_mv_vault_crypto_RustCryptoBridge_nativeSha256Hex<'local>(
        env: JNIEnv<'local>,
        _class: JClass<'local>,
        data: JByteArray<'local>,
    ) -> jstring {
        let d = env.convert_byte_array(&data).unwrap_or_default();
        let hex = sha256_hex(&d);
        env.new_string(hex)
            .map(|s| s.into_raw())
            .unwrap_or(std::ptr::null_mut())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_aes_256_gcm_with_aad_and_tamper_rejection() {
        let key = derive_key_pbkdf2(b"MasterVaultPass!2026", b"0123456789abcdef", 10_000);
        let msg = b"MV Matrix Vault Rust Native Core secret payload";
        let aad = b"MV-BLOB:test-01";
        let mut enc = encrypt_aes_gcm(&key, msg, aad).expect("encrypt");
        let dec = decrypt_aes_gcm(&key, &enc, aad).expect("decrypt");
        assert_eq!(dec, msg);

        // Wrong AAD fails authentication
        assert!(decrypt_aes_gcm(&key, &enc, b"WRONG-AAD").is_err());

        // Single bit flip fails authentication
        enc[15] ^= 0x01;
        assert!(decrypt_aes_gcm(&key, &enc, aad).is_err());
    }

    #[test]
    fn hkdf_and_hmac_consistency() {
        let k1 = hkdf_sha256(b"ecdh-shared", b"salt-16", b"MV-DROP-v1:ABCD1234", 32).unwrap();
        let k2 = hkdf_sha256(b"ecdh-shared", b"salt-16", b"MV-DROP-v1:WRONG999", 32).unwrap();
        assert_ne!(k1, k2);
        let mac = hmac_sha256(&k1, b"MV-PAIR-PROOF:sess1:client").unwrap();
        assert_eq!(mac.len(), 32);
        assert_eq!(sha256_hex(b"mv").len(), 64);
    }
}
