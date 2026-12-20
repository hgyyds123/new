// ================ E2E 加密工具（Web Crypto API） ================
// 使用 ECDH P-256 密钥交换 + AES-GCM 加密
// 私钥存在 localStorage，公钥存 profiles 表

const CRYPTO_KEY = 'hg_private_key';

// 生成/获取密钥对
async function getCryptoKeys() {
    let privateKey = null;
    let publicKey = null;
    const stored = localStorage.getItem(CRYPTO_KEY);
    if (stored) {
        try {
            const jwk = JSON.parse(stored);
            privateKey = await crypto.subtle.importKey(
                'jwk', jwk.privateKey,
                { name: 'ECDH', namedCurve: 'P-256' },
                true, ['deriveKey']
            );
            publicKey = await crypto.subtle.importKey(
                'jwk', jwk.publicKey,
                { name: 'ECDH', namedCurve: 'P-256' },
                true, ['deriveKey']
            );
        } catch (e) {
            console.error('Failed to import keys', e);
        }
    }
    if (!privateKey || !publicKey) {
        const keyPair = await crypto.subtle.generateKey(
            { name: 'ECDH', namedCurve: 'P-256' },
            true,
            ['deriveKey']
        );
        const privateJwk = await crypto.subtle.exportKey('jwk', keyPair.privateKey);
        const publicJwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
        localStorage.setItem(CRYPTO_KEY, JSON.stringify({
            privateKey: privateJwk,
            publicKey: publicJwk
        }));
        privateKey = keyPair.privateKey;
        publicKey = keyPair.publicKey;
    }
    return { privateKey, publicKey };
}

// 导出公钥为 Base64
async function exportPublicKey() {
    const { publicKey } = await getCryptoKeys();
    const jwk = await crypto.subtle.exportKey('jwk', publicKey);
    return JSON.stringify(jwk);
}

// 从 Base64 JWK 导入对方公钥
async function importPublicKey(jwkStr) {
    const jwk = JSON.parse(jwkStr);
    return await crypto.subtle.importKey(
        'jwk', jwk,
        { name: 'ECDH', namedCurve: 'P-256' },
        true, ['deriveKey']
    );
}

// 派生共享密钥
async function deriveSharedKey(myPrivateKey, otherPublicKey) {
    return await crypto.subtle.deriveKey(
        { name: 'ECDH', public: otherPublicKey },
        myPrivateKey,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
    );
}

// 加密文本
async function encryptText(text, sharedKey) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encoder = new TextEncoder();
    const ciphertext = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv },
        sharedKey,
        encoder.encode(text)
    );
    const combined = new Uint8Array(iv.length + ciphertext.byteLength);
    combined.set(iv, 0);
    combined.set(new Uint8Array(ciphertext), iv.length);
    return btoa(String.fromCharCode(...combined));
}

// 解密文本
async function decryptText(encrypted, sharedKey) {
    try {
        const combined = Uint8Array.from(atob(encrypted), c => c.charCodeAt(0));
        const iv = combined.slice(0, 12);
        const ciphertext = combined.slice(12);
        const decrypted = await crypto.subtle.decrypt(
            { name: 'AES-GCM', iv },
            sharedKey,
            ciphertext
        );
        const decoder = new TextDecoder();
        return decoder.decode(decrypted);
    } catch (e) {
        return '[无法解密]';
    }
}

// 初始化：确保密钥存在并同步到 profiles
async function initCrypto() {
    const keys = await getCryptoKeys();
    const pubKey = await exportPublicKey();
    // 同步公钥到 profiles 表
    const userId = localStorage.getItem('hg_user_id');
    if (userId) {
        try {
            await fetch(`${CONFIG.SUPABASE_URL}/rest/v1/profiles?id=eq.${userId}`, {
                method: 'PATCH',
                headers: {
                    'apikey': CONFIG.SUPABASE_KEY,
                    'Authorization': `Bearer ${CONFIG.SUPABASE_KEY}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ public_key: pubKey })
            });
        } catch (e) { console.error('Sync public key failed', e); }
    }
    return keys;
}

// 获取对方的公钥
async function getOtherPublicKey(otherUserId) {
    try {
        const res = await fetch(`${CONFIG.SUPABASE_URL}/rest/v1/profiles?id=eq.${otherUserId}&select=public_key`, {
            headers: {
                'apikey': CONFIG.SUPABASE_KEY,
                'Authorization': `Bearer ${CONFIG.SUPABASE_KEY}`
            }
        });
        const data = await res.json();
        if (data && data.length > 0 && data[0].public_key) {
            return data[0].public_key;
        }
    } catch (e) { console.error('Get other public key failed', e); }
    return null;
}

// 端到端加密消息发送
async function sendEncryptedMessage(text, conversationId, myUserId, myUsername, otherUserId) {
    const otherPubKeyStr = await getOtherPublicKey(otherUserId);
    if (!otherPubKeyStr) {
        // 对方未初始化加密，退回到明文
        return false;
    }
    const { privateKey } = await getCryptoKeys();
    const otherPubKey = await importPublicKey(otherPubKeyStr);
    const sharedKey = await deriveSharedKey(privateKey, otherPubKey);
    const encrypted = await encryptText(text, sharedKey);
    await fetch(`${CONFIG.SUPABASE_URL}/rest/v1/messages`, {
        method: 'POST',
        headers: {
            'apikey': CONFIG.SUPABASE_KEY,
            'Authorization': `Bearer ${CONFIG.SUPABASE_KEY}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            content: encrypted,
            nickname: myUsername,
            user_id: myUserId,
            conversation_id: conversationId,
            is_encrypted: true
        })
    });
    return true;
}

// 端到端加密消息解密
async function decryptMessage(row, myUserId, otherUserId) {
    if (!row.is_encrypted) return row.content;
    const otherPubKeyStr = await getOtherPublicKey(row.user_id === myUserId ? otherUserId : row.user_id);
    if (!otherPubKeyStr) return '[加密消息，无法解密]';
    try {
        const { privateKey } = await getCryptoKeys();
        const otherPubKey = await importPublicKey(otherPubKeyStr);
        const sharedKey = await deriveSharedKey(privateKey, otherPubKey);
        return await decryptText(row.content, sharedKey);
    } catch (e) {
        return '[解密失败]';
    }
}