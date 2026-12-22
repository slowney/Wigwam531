// Shows a notification that arrives while the app is closed. Newer iPhones do it
// by themselves from the same message, and never ask this. It's part of the
// service worker (see `importScripts` in vite.config.ts).
self.addEventListener('push', (event) => {
  // The phone has it ready, and shows it if nothing else does.
  if (event.notification) return
  const { title, body, tag, navigate } = event.data?.json().notification ?? {}
  // Whatever comes in has to show something, or iOS takes the permission away.
  event.waitUntil(self.registration.showNotification(title ?? 'Wigwam531', { body, tag, icon: 'icon-192.png', data: { navigate } }))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const to = event.notification.data?.navigate ?? self.registration.scope
  const show = async () => {
    const [open] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    if (!open) return self.clients.openWindow(to)
    // The page goes there itself. Sending it there from here would load it again, maybe in the middle of a set.
    open.postMessage({ goTo: to })
    return open.focus()
  }
  event.waitUntil(show())
})
