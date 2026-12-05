// D:\hgproject\new\sw.js
// 修复版本 - 忽略 Cloudflare Analytics 等第三方请求

self.addEventListener('install', function(event) {
    console.log('[SW] Installed');
    self.skipWaiting();
});

self.addEventListener('activate', function(event) {
    console.log('[SW] Activated');
    event.waitUntil(clients.claim());
});

self.addEventListener('fetch', function(event) {
    const url = new URL(event.request.url);
    
    // 忽略 Cloudflare Analytics 等第三方分析请求，直接放行
    if (url.hostname === 'static.cloudflareinsights.com' ||
        url.hostname === 'cloudflareinsights.com' ||
        url.pathname.includes('/cdn-cgi/rum/') ||
        url.pathname.includes('/beacon.min.js')) {
        return; // 不拦截，让浏览器直接处理
    }
    
    // 忽略非 GET 请求
    if (event.request.method !== 'GET') {
        return;
    }
    
    // 静态资源缓存策略（可选）
    event.respondWith(
        caches.match(event.request).then(function(response) {
            return response || fetch(event.request);
        }).catch(function() {
            return fetch(event.request);
        })
    );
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
