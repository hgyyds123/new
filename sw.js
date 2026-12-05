// Service Worker for Web Push - Version 2 (Cache busting)
const CACHE_VERSION = 'v2';
const CACHE_NAME = `hg-cache-${CACHE_VERSION}`;

// 清理旧缓存
self.addEventListener('install', function(event) {
    console.log('[SW] Installed', CACHE_VERSION);
    self.skipWaiting();
    // 清理旧缓存
    event.waitUntil(
        caches.keys().then(function(keyList) {
            return Promise.all(
                keyList.map(function(key) {
                    if (key !== CACHE_NAME) {
                        console.log('[SW] Deleting old cache:', key);
                        return caches.delete(key);
                    }
                })
            );
        })
    );
});

self.addEventListener('activate', function(event) {
    console.log('[SW] Activated', CACHE_VERSION);
    event.waitUntil(clients.claim());
    // 通知所有页面有新版本
    event.waitUntil(
        clients.matchAll({includeUncontrolled: true}).then(function(clients) {
            clients.forEach(function(client) {
                client.postMessage({type: 'SW_UPDATE', version: CACHE_VERSION});
            });
        })
    );
});

// 拦截所有非第三方请求，绕过缓存（始终从网络获取最新内容）
self.addEventListener('fetch', function(event) {
    const url = new URL(event.request.url);
    
    // 放行第三方请求（Cloudflare Analytics 等）
    if (
        url.hostname.includes('cloudflareinsights.com') ||
        url.pathname.includes('/beacon.min.js') ||
        url.pathname.includes('/cdn-cgi/rum/') ||
        event.request.method !== 'GET' ||
        url.origin !== location.origin
    ) {
        return;
    }
    
    // 始终从网络获取，不使用缓存，确保更新立即生效
    event.respondWith(fetch(event.request));
});

self.addEventListener('push', function(event) {
    console.log('[SW] Push received:', event);
    
    let data = { title: 'hg 通知', body: '你有新消息', icon: '/icons/icon-192x192.png', url: '/' };
    
    if (event.data) {
        try {
            data = { ...data, ...event.data.json() };
        } catch(e) {
            data.body = event.data.text();
        }
    }
    
    const options = {
        body: data.body,
        icon: data.icon || '/icons/icon-192x192.png',
        badge: '/icons/icon-72x72.png',
        tag: data.tag || 'hg-notification',
        requireInteraction: true,
        actions: [
            { action: 'open', title: '查看' },
            { action: 'close', title: '关闭' }
        ],
        data: { url: data.url || '/' }
    };
    
    event.waitUntil(
        self.registration.showNotification(data.title, options)
    );
});

self.addEventListener('notificationclick', function(event) {
    console.log('[SW] Notification clicked:', event.notification);
    
    event.notification.close();
    
    if (event.action === 'close') return;
    
    const url = event.notification.data.url || '/';
    
    event.waitUntil(
        clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function(clientList) {
            for (let client of clientList) {
                if (client.url === url && 'focus' in client) {
                    return client.focus();
                }
            }
            if (clients.openWindow) {
                return clients.openWindow(url);
            }
        })
    );
});
