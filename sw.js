// Service Worker for Web Push
self.addEventListener('install', function(event) {
    console.log('[SW] Installed');
    self.skipWaiting();
});

self.addEventListener('activate', function(event) {
    console.log('[SW] Activated');
    event.waitUntil(clients.claim());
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